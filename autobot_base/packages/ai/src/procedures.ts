import { and, eq, sql } from "drizzle-orm";
import { schema, withTenant, type Db } from "@agentbase/db";
import type { ProcedureEngine, ProcedureResult, ToolContext, ToolRuntime } from "./runtime.js";

export type Step =
  | { type: "say"; text: string }
  | { type: "ask"; var: string; prompt: string }
  | { type: "confirm"; prompt: string }
  | { type: "action"; action: string; args: Record<string, string> }
  | { type: "branch"; left: string; equals: string; then: number; else?: number }
  | { type: "handoff" }
  | { type: "end" };

const slug = (s: string) => s.toLowerCase().replace(/^(the|your|a|an)\s+/, "").replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40) || "value";

/**
 * Compiles plain-language steps (one per line) into a structured state machine. Supported phrasings:
 *   Ask for the order number | Say "text" | Confirm with the user that ... | Call lookup_order with order_id = order_number
 *   If result.status is shipped, go to step 6 otherwise go to step 7 | Escalate to a human | End
 * Lines that match nothing are kept as "say" steps and reported as warnings. (No LLM is involved.)
 */
export function compileProcedure(text: string, knownActions: string[] = []): { steps: Step[]; warnings: string[] } {
  const steps: Step[] = []; const warnings: string[] = [];
  const lines = text.split("\n").map((l) => l.replace(/^\s*(?:\d+[.)]|[-*•])\s*/, "").trim()).filter(Boolean);
  lines.forEach((line, idx) => {
    let m: RegExpExecArray | null;
    if ((m = /^ask\s+(?:the\s+(?:user|customer)\s+)?(?:for|about)\s+(.+?)\.?$/i.exec(line))) steps.push({ type: "ask", var: slug(m[1]!), prompt: `Could you share ${m[1]}?` });
    else if ((m = /^say\s+["“]?(.+?)["”]?\.?$/i.exec(line))) steps.push({ type: "say", text: m[1]! });
    else if ((m = /^confirm(?:\s+with\s+the\s+(?:user|customer))?(?:\s+that)?\s*(.*?)\.?$/i.exec(line))) steps.push({ type: "confirm", prompt: m[1] ? `Please confirm: ${m[1]}. Reply "yes" to continue or "no" to cancel.` : 'Shall I go ahead? Reply "yes" to continue or "no" to cancel.' });
    else if ((m = /^call\s+([a-z0-9_]+)(?:\s+with\s+(.+?))?\.?$/i.exec(line))) {
      const args: Record<string, string> = {};
      for (const pair of (m[2] ?? "").split(/,|\band\b/)) { const kv = /^\s*([\w]+)\s*(?:=|from)\s*["“]?([\w.\s-]+?)["”]?\s*$/.exec(pair); if (kv) args[kv[1]!] = slug(kv[2]!); }
      if (knownActions.length && !knownActions.includes(m[1]!)) warnings.push(`Step ${idx + 1}: action "${m[1]}" does not exist for this agent`);
      steps.push({ type: "action", action: m[1]!, args });
    } else if ((m = /^if\s+(.+?)\s+(?:is|equals|=|==)\s+["“]?(.+?)["”]?,?\s*(?:then\s+)?go\s+to\s+step\s+(\d+)(?:,?\s*(?:otherwise|else)\s+go\s+to\s+step\s+(\d+))?\.?$/i.exec(line))) steps.push({ type: "branch", left: m[1]!.trim().replace(/\s+/g, "_"), equals: m[2]!, then: Number(m[3]) - 1, ...(m[4] ? { else: Number(m[4]) - 1 } : {}) });
    else if (/^(escalate|hand\s?(off|over)|transfer).*(human|person|agent|team)/i.test(line)) steps.push({ type: "handoff" });
    else if (/^(end|finish|done|stop)\b/i.test(line)) steps.push({ type: "end" });
    else { warnings.push(`Step ${idx + 1}: not understood, treated as a message: "${line.slice(0, 60)}"`); steps.push({ type: "say", text: line }); }
  });
  steps.forEach((s, i) => { if (s.type === "branch" && (s.then < 0 || s.then >= steps.length || (s.else !== undefined && (s.else < 0 || s.else >= steps.length)))) warnings.push(`Step ${i + 1}: branch target out of range`); });
  if (steps.length > 40) warnings.push("More than 40 steps; only the first 40 are used");
  return { steps: steps.slice(0, 40), warnings };
}

const getPath = (o: unknown, path: string) => path.split(".").reduce<unknown>((x, k) => (x && typeof x === "object" ? (x as Record<string, unknown>)[k] : undefined), o);
const extract = (varName: string, msg: string) => (/(order|id|number|code|ref)/.test(varName) ? (/[A-Za-z0-9][A-Za-z0-9-]{3,}/.exec(msg.replace(/^(it'?s|my \w+ is|is)\s+/i, ""))?.[0] ?? msg.trim()) : msg.trim()).slice(0, 500);

export function createProcedureEngine(db: Db, tools: ToolRuntime): ProcedureEngine {
  return {
    async handle(ctx: ToolContext): Promise<ProcedureResult | null> {
      const ws = ctx.workspaceId;
      const msg = ctx.userMessage;
      let [run] = await withTenant(db, { workspaceId: ws }, (tx) => tx.select().from(schema.procedureRuns).where(and(eq(schema.procedureRuns.conversationId, ctx.conversationId), eq(schema.procedureRuns.status, "active"))));
      let proc: typeof schema.procedures.$inferSelect | undefined;
      if (run) {
        [proc] = await withTenant(db, { workspaceId: ws }, (tx) => tx.select().from(schema.procedures).where(eq(schema.procedures.id, run!.procedureId)));
      } else {
        const procs = await withTenant(db, { workspaceId: ws }, (tx) => tx.select().from(schema.procedures).where(and(eq(schema.procedures.agentId, ctx.agentId), eq(schema.procedures.enabled, true))));
        const low = msg.toLowerCase();
        proc = procs.find((p) => p.triggers.some((t) => low.includes(t.toLowerCase())));
        if (!proc) return null;
        [run] = await withTenant(db, { workspaceId: ws }, (tx) => tx.insert(schema.procedureRuns).values({ workspaceId: ws, conversationId: ctx.conversationId, procedureId: proc!.id, vars: {}, trace: [{ at: new Date().toISOString(), event: "started", procedure: proc!.name }] }).returning());
      }
      if (!proc || !run) return null;
      const steps = proc.steps as Step[];
      const vars = { ...(run.vars as Record<string, unknown>) }; const trace = [...(run.trace as object[])];
      let step = run.step; let status = "active"; let handoff: string | undefined;
      const out: string[] = []; const toolEvents: NonNullable<ProcedureResult["steps"]> = [];
      const t = (event: string, detail?: unknown) => trace.push({ at: new Date().toISOString(), step: step + 1, event, ...(detail === undefined ? {} : { detail }) });

      // consume the user's reply to the question we were waiting on
      const awaiting = vars._awaiting as string | undefined; const awaitingConfirm = vars._awaitingConfirm as boolean | undefined;
      const isFresh = run.step === 0 && trace.length === 1 && !awaiting && !awaitingConfirm;
      if (awaiting && !isFresh) { vars[awaiting] = extract(awaiting, msg); delete vars._awaiting; t("answer", { var: awaiting }); step++; }
      else if (awaitingConfirm && !isFresh) {
        delete vars._awaitingConfirm;
        if (/^\s*(y|yes|yep|yeah|sure|ok|okay|confirm|go ahead|please do)\b/i.test(msg)) { vars._confirmed = true; t("confirmed"); step++; }
        else { out.push("Okay, I've cancelled that."); t("declined"); status = "completed"; }
      }

      for (let guard = 0; guard < 60 && status === "active" && step < steps.length; guard++) {
        const s = steps[step]!;
        if (s.type === "say") { out.push(s.text); t("say"); step++; }
        else if (s.type === "ask") { if (vars[s.var] !== undefined) { step++; continue; } out.push(s.prompt); vars._awaiting = s.var; t("ask", { var: s.var }); break; }
        else if (s.type === "confirm") { out.push(s.prompt); vars._awaitingConfirm = true; t("confirm"); break; }
        else if (s.type === "action") {
          const [a] = await withTenant(db, { workspaceId: ws }, (tx) => tx.select({ requiresConfirmation: schema.actions.requiresConfirmation, parameters: schema.actions.parameters }).from(schema.actions).where(and(eq(schema.actions.agentId, ctx.agentId), eq(schema.actions.name, s.action))));
          if (a?.requiresConfirmation && !vars._confirmed) { out.push(`This will run "${s.action}". Reply "yes" to continue or "no" to cancel.`); vars._awaitingConfirm = true; t("confirm", { implicit: true }); break; }
          const props = Object.keys(((a?.parameters as { properties?: object } | undefined)?.properties) ?? {});
          const args: Record<string, unknown> = {};
          for (const p of props) { const from = s.args[p] ?? p; if (vars[from] !== undefined) args[p] = vars[from]; }
          const id = `proc-${step}-${Date.now()}`;
          const o = await tools.execute({ id, name: s.action, args }, ctx, { confirmed: true });
          const result = o.kind === "result" ? o.result : o.kind === "handoff" ? { ok: true } : { ok: false, error: "Unsupported outcome in a procedure" };
          toolEvents.push({ id, name: s.action, args, result }); vars.result = (result as { data?: unknown })?.data ?? result; delete vars._confirmed;
          t("action", { action: s.action, ok: (result as { ok?: boolean })?.ok });
          if ((result as { ok?: boolean })?.ok === false) { out.push("Sorry, I couldn't complete that step."); handoff = "action_failure"; status = "handoff"; break; }
          step++;
        } else if (s.type === "branch") {
          const v = s.left.startsWith("result") ? getPath(vars, s.left) : vars[s.left];
          const hit = String(v ?? "").toLowerCase() === s.equals.toLowerCase();
          t("branch", { left: s.left, value: v, took: hit ? "then" : "else" });
          step = hit ? s.then : s.else !== undefined ? s.else : step + 1;
        } else if (s.type === "handoff") {
          await tools.execute({ id: `proc-h-${step}`, name: "escalate_to_human", args: { reason: `Procedure ${proc.name}` } }, ctx);
          out.push("I've asked a team member to take over from here."); handoff = `procedure:${proc.name}`; status = "handoff"; t("handoff");
        } else { t("end"); status = "completed"; }
      }
      if (status === "active" && step >= steps.length && !vars._awaiting && !vars._awaitingConfirm) status = "completed";
      await withTenant(db, { workspaceId: ws }, (tx) => tx.update(schema.procedureRuns).set({ step, vars, trace, status, updatedAt: new Date() }).where(eq(schema.procedureRuns.id, run!.id)));
      void sql;
      return { text: out.join("\n\n") || "Okay.", steps: toolEvents, handoff };
    },
  };
}
