import { and, desc, eq, sql } from "drizzle-orm";
import { validateUi } from "@agentbase/core/ui-spec";
import { redactPii } from "@agentbase/core";
import { AgentConfig, CREDITS_PER_TURN, MODELS, PLAN_LIMITS, type Plan } from "@agentbase/core";
import { schema, withTenant, type Db } from "@agentbase/db";
import { retrieve, type Embedder, type Retrieved } from "@agentbase/ingest";
import { buildSystemPrompt, rewriteQuery } from "./prompt.js";
import { detectEscalation, escalateConversation } from "./handoff.js";
import type { ProviderRegistry } from "./registry.js";
import type { ChatMessage, ToolCall, ToolDef } from "./types.js";

export type ToolOutcome =
  | { kind: "result"; result: unknown }
  | { kind: "confirmation"; confirmationId: string; summary: string }
  | { kind: "client"; action: { name: string; args: Record<string, unknown> } }
  | { kind: "handoff"; reason: string; result?: unknown };

export interface ToolContext { workspaceId: string; agentId: string; conversationId: string; contactId: string | null; channel: string; userMessage: string }
export interface ToolRuntime {
  list(c: { workspaceId: string; agentId: string }): Promise<ToolDef[]>;
  execute(call: ToolCall, ctx: ToolContext, opts?: { confirmed?: boolean }): Promise<ToolOutcome>;
}
export const noTools: ToolRuntime = { async list() { return []; }, async execute(call) { return { kind: "result", result: { ok: false, error: `Unknown tool ${call.name}` } }; } };

export interface ProcedureResult { text: string; steps?: { id: string; name: string; args: unknown; result: unknown }[]; handoff?: string }
export interface ProcedureEngine { handle(ctx: ToolContext): Promise<ProcedureResult | null> }

export interface RuntimeDeps { db: Db; embedder: Embedder; providers: ProviderRegistry; tools?: ToolRuntime; procedures?: ProcedureEngine; onEvent?: (e: TurnEvent, c: { workspaceId: string; conversationId: string }) => void; /** Realtime fan-out for staff inbox / visitors. */ publish?: (channel: "ws" | "conv", workspaceId: string, conversationId: string, event: Record<string, unknown>) => void }

export interface RunInput {
  workspaceId: string; agentId: string; message: string; channel?: string; conversationId?: string | null; contactId?: string | null; visitorId?: string | null;
  /** Draft config merged over the published config (Playground "test before publishing"). */
  configOverride?: Record<string, unknown>; signal?: AbortSignal; metadata?: Record<string, unknown>;
  /** Continue a turn that paused for user confirmation or a client-side action. */
  resume?: { toolCallId: string; approve?: boolean; clientResult?: unknown };
}

export interface Citation { index: number; sourceId: string; title: string; url?: string; snippet: string }
export type TurnEvent =
  | { type: "conversation"; conversationId: string; userMessageId: string }
  | { type: "text-delta"; text: string }
  | { type: "tool-call"; id: string; name: string; args: Record<string, unknown> }
  | { type: "tool-result"; id: string; name: string; result: unknown }
  | { type: "citation" } & Citation
  | { type: "ui"; spec: unknown }
  | { type: "handoff"; reason: string }
  | { type: "confirmation-required"; confirmationId: string; summary: string; toolCallId: string }
  | { type: "client-action"; toolCallId: string; name: string; args: Record<string, unknown> }
  | { type: "finish"; messageId: string | null; reason: string; noMatch?: boolean; usage: { inputTokens: number; outputTokens: number; credits: number }; creditsWarning?: boolean }
  | { type: "error"; code: string; message: string };

const MAX_TOOL_STEPS = 5;
const HISTORY = 12;

export async function loadAgentConfig(db: Db, workspaceId: string, agentId: string, override?: Record<string, unknown>) {
  const [a] = await withTenant(db, { workspaceId }, (tx) => tx.select().from(schema.agents).where(eq(schema.agents.id, agentId)));
  if (!a) return null;
  const merged = { instructions: a.instructions, ...(a.config as object), ...(override ?? {}) };
  return { agent: a, config: AgentConfig.parse(merged) };
}

/** Monthly credits: usage vs. (plan allowance + purchased top-up credits), further capped by the workspace spend cap. */
export async function monthCredits(db: Db, workspaceId: string, agentId?: string): Promise<{ used: number; limit: number; planLimit: number; grants: number; agentUsed: number }> {
  return withTenant(db, { workspaceId }, async (tx) => {
    const [w] = await tx.select({ plan: schema.workspaces.plan, cap: schema.workspaces.spendCapCredits }).from(schema.workspaces).where(eq(schema.workspaces.id, workspaceId));
    const [u] = await tx.select({ n: sql<string>`coalesce(sum(credits), 0)`, a: sql<string>`coalesce(sum(credits) filter (where agent_id = ${agentId ?? null}::uuid), 0)` }).from(schema.usageEvents).where(sql`created_at >= date_trunc('month', now())`);
    const [g] = (await tx.execute(sql`SELECT coalesce(sum(remaining), 0) AS n FROM credit_grants WHERE remaining > 0`)) as unknown as { n: string }[];
    const planLimit = PLAN_LIMITS[(w?.plan ?? "free") as Plan].credits; const grants = Number(g?.n ?? 0);
    const total = planLimit + grants;
    return { used: Number(u?.n ?? 0), limit: w?.cap != null ? Math.min(total, w.cap) : total, planLimit, grants, agentUsed: Number(u?.a ?? 0) };
  });
}

export async function workspacePrivacy(db: Db, workspaceId: string) {
  const [w] = await withTenant(db, { workspaceId }, (tx) => tx.select({ redactStorage: schema.workspaces.redactStorage, redactModel: schema.workspaces.redactModel, hipaa: schema.workspaces.hipaaMode }).from(schema.workspaces).where(eq(schema.workspaces.id, workspaceId)));
  return { redactStorage: Boolean(w?.redactStorage || w?.hipaa), redactModel: Boolean(w?.redactModel || w?.hipaa), hipaa: Boolean(w?.hipaa) };
}

export async function* runTurn(deps: RuntimeDeps, input: RunInput): AsyncGenerator<TurnEvent> {
  const { db } = deps; const ws = input.workspaceId; const started = Date.now();
  const tools = deps.tools ?? noTools;
  const loaded = await loadAgentConfig(db, ws, input.agentId, input.configOverride);
  if (!loaded) { yield { type: "error", code: "not_found", message: "Agent not found" }; return; }
  const { agent, config } = loaded;
  const privacy = await workspacePrivacy(db, ws);
  // HIPAA mode: only the customer's own endpoint (custom:*) or the local demo model may see conversation text.
  if (privacy.hipaa && !config.model.startsWith("custom:") && config.model !== "demo-extractive") { yield { type: "error", code: "hipaa_provider_not_allowed", message: "HIPAA mode requires a custom (customer-controlled) model endpoint." }; return; }
  const store = (t: string) => (privacy.redactStorage ? redactPii(t).text : t);

  // ---- conversation + user message
  let convId = input.conversationId ?? null; let status = "open";
  if (input.resume && !convId) { yield { type: "error", code: "not_found", message: "Conversation not found" }; return; }
  if (convId) {
    const [c] = await withTenant(db, { workspaceId: ws }, (tx) => tx.select().from(schema.conversations).where(and(eq(schema.conversations.id, convId!), eq(schema.conversations.agentId, agent.id))));
    if (!c) { yield { type: "error", code: "not_found", message: "Conversation not found" }; return; }
    status = c.status;
  } else {
    const [c] = await withTenant(db, { workspaceId: ws }, (tx) => tx.insert(schema.conversations).values({ workspaceId: ws, agentId: agent.id, contactId: input.contactId ?? null, visitorId: input.visitorId ?? null, channel: input.channel ?? "api", title: store(input.message).slice(0, 80), metadata: input.metadata ?? {} }).returning());
    convId = c!.id;
  }
  const conversationId = convId;
  let userMessageId = ""; let userText = input.message;
  if (!input.resume) {
    const [um] = await withTenant(db, { workspaceId: ws }, async (tx) => {
      await tx.update(schema.conversations).set({ updatedAt: new Date(), ...(status === "closed" ? { status: "open", endedAt: null } : {}) }).where(eq(schema.conversations.id, conversationId));
      return tx.insert(schema.messages).values({ workspaceId: ws, conversationId, role: "user", content: store(input.message) }).returning({ id: schema.messages.id });
    });
    userMessageId = um!.id;
  }
  const emit = (e: TurnEvent) => { deps.onEvent?.(e, { workspaceId: ws, conversationId }); return e; };
  yield emit({ type: "conversation", conversationId, userMessageId });

  const zero = { inputTokens: 0, outputTokens: 0, credits: 0 };
  if (status === "handoff") { // a human owns this conversation: the agent stays quiet
    if (!input.resume) deps.publish?.("ws", ws, conversationId, { type: "visitor-message", conversationId, text: input.message });
    yield emit({ type: "finish", messageId: null, reason: "handoff_pending", usage: zero });
    return;
  }

  // ---- deterministic escalation rules (cheap and reliable: no model call)
  if (!input.resume) {
    const esc = detectEscalation(config.handoff, input.message);
    if (esc) {
      const t = await escalateConversation(db, { workspaceId: ws, agentId: agent.id, conversationId }, esc.reason, config.handoff.slaFirstResponseMinutes, esc.trigger === "sentiment" ? "high" : "normal");
      const text = "I'm connecting you with a member of our team. They'll join this conversation shortly.";
      yield emit({ type: "text-delta", text });
      const [am] = await withTenant(db, { workspaceId: ws }, (tx) => tx.insert(schema.messages).values({ workspaceId: ws, conversationId, role: "assistant", content: text, parts: { handoff: esc.trigger }, latencyMs: Date.now() - started }).returning({ id: schema.messages.id }));
      yield emit({ type: "handoff", reason: esc.reason });
      if (t.created) deps.publish?.("ws", ws, conversationId, { type: "ticket-created", ticketId: t.ticketId, conversationId, reason: esc.reason });
      yield emit({ type: "finish", messageId: am!.id, reason: "handoff", usage: zero });
      return;
    }
  }

  // ---- resume a paused tool call (user confirmation / client-side action result)
  let resumedTool = false;
  if (input.resume) {
    const [pend] = await withTenant(db, { workspaceId: ws }, (tx) => tx.select().from(schema.messages).where(and(eq(schema.messages.conversationId, conversationId), eq(schema.messages.role, "assistant"), sql`parts->>'pendingTool' = 'true'`)).orderBy(desc(schema.messages.createdAt)).limit(1));
    const pc = (pend?.parts as { toolCalls?: ToolCall[] } | undefined)?.toolCalls?.find((c) => c.id === input.resume!.toolCallId);
    if (!pend || !pc) { yield emit({ type: "error", code: "not_found", message: "Nothing is waiting for that response" }); return; }
    let result: unknown = input.resume.clientResult;
    if (input.resume.approve !== undefined) {
      if (!input.resume.approve) result = { ok: false, error: "The user declined this action." };
      else {
        const o = await tools.execute(pc, { workspaceId: ws, agentId: agent.id, conversationId, contactId: input.contactId ?? null, channel: input.channel ?? "api", userMessage: "" }, { confirmed: true });
        result = o.kind === "result" || o.kind === "handoff" ? (o.kind === "handoff" ? { ok: true, ...(o.result as object | undefined) } : o.result) : { ok: false, error: "Action could not be completed" };
        if (o.kind === "handoff") yield emit({ type: "handoff", reason: o.reason });
      }
    }
    yield emit({ type: "tool-call", id: pc.id, name: pc.name, args: pc.args });
    yield emit({ type: "tool-result", id: pc.id, name: pc.name, result });
    const ui = validateUi((result as { ui?: unknown } | null)?.ui); if (ui) yield emit({ type: "ui", spec: ui });
    await withTenant(db, { workspaceId: ws }, async (tx) => {
      await tx.update(schema.messages).set({ parts: { ...(pend.parts as object), pendingTool: false } }).where(eq(schema.messages.id, pend.id));
      await tx.insert(schema.messages).values({ workspaceId: ws, conversationId, role: "tool", content: JSON.stringify(result), parts: { toolCallId: pc.id, name: pc.name } });
    });
    resumedTool = true;
  }

  // ---- deterministic procedures (state machines) take precedence over the model
  if (deps.procedures && !resumedTool) {
    const p = await deps.procedures.handle({ workspaceId: ws, agentId: agent.id, conversationId, contactId: input.contactId ?? null, channel: input.channel ?? "api", userMessage: input.message });
    if (p) {
      for (const st of p.steps ?? []) { yield emit({ type: "tool-call", id: st.id, name: st.name, args: st.args as Record<string, unknown> }); yield emit({ type: "tool-result", id: st.id, name: st.name, result: st.result }); }
      yield emit({ type: "text-delta", text: p.text });
      const [am] = await withTenant(db, { workspaceId: ws }, (tx) => tx.insert(schema.messages).values({ workspaceId: ws, conversationId, role: "assistant", content: p.text, parts: { procedure: true }, model: "procedure", latencyMs: Date.now() - started }).returning({ id: schema.messages.id }));
      if (p.handoff) yield emit({ type: "handoff", reason: p.handoff });
      yield emit({ type: "finish", messageId: am!.id, reason: "procedure", usage: zero });
      return;
    }
  }

  // ---- credits (hard stop, soft warning at 80%)
  const model = MODELS[config.model as keyof typeof MODELS];
  const tier = model?.tier ?? "standard";
  const cost = CREDITS_PER_TURN[tier];
  const credits = await monthCredits(db, ws, agent.id);
  if (credits.used + cost > credits.limit) {
    yield emit({ type: "error", code: "credits_exhausted", message: "This workspace has used all of its message credits for the month." });
    return;
  }
  if (config.monthlyCreditCap != null && credits.agentUsed + cost > config.monthlyCreditCap) {
    yield emit({ type: "error", code: "credits_exhausted", message: "This agent has reached its monthly credit cap." });
    return;
  }

  // ---- retrieval
  const history = await withTenant(db, { workspaceId: ws }, (tx) =>
    tx.select({ role: schema.messages.role, content: schema.messages.content, parts: schema.messages.parts, id: schema.messages.id }).from(schema.messages)
      .where(eq(schema.messages.conversationId, conversationId)).orderBy(desc(schema.messages.createdAt), desc(schema.messages.id)).limit(HISTORY + 3));
  const prior = (input.resume ? history : history.filter((m) => m.id !== userMessageId)).reverse();
  if (input.resume) userText = [...prior].reverse().find((m) => m.role === "user")?.content ?? "";
  const query = rewriteQuery(input.resume ? prior.filter((m) => m.role === "user").slice(0, -1) : prior, userText);
  const rt = await retrieve(db, deps.embedder, { workspaceId: ws, agentId: agent.id, query, minSimilarity: config.minSimilarity });
  const toolEventsFirst = resumedTool;

  // ---- no-match fallback. Agents that have real actions (not just built-in escalation/UI) still go to the model so it can act.
  const toolDefsEarly = await tools.list({ workspaceId: ws, agentId: agent.id });
  const hasActionTools = toolDefsEarly.some((d) => d.name !== "escalate_to_human" && d.name !== "show_ui");
  if (rt.noMatch && !toolEventsFirst && !hasActionTools) {
    const text = config.fallbackMessage;
    yield emit({ type: "text-delta", text });
    const [am] = await withTenant(db, { workspaceId: ws }, (tx) => tx.insert(schema.messages).values({ workspaceId: ws, conversationId, role: "assistant", content: text, parts: { noMatch: true }, latencyMs: Date.now() - started }).returning({ id: schema.messages.id }));
    if (config.handoff.onNoMatch) { const t = await escalateConversation(db, { workspaceId: ws, agentId: agent.id, conversationId }, "No good knowledge match", config.handoff.slaFirstResponseMinutes); if (t.created) deps.publish?.("ws", ws, conversationId, { type: "ticket-created", ticketId: t.ticketId, conversationId, reason: "no_match" }); yield emit({ type: "handoff", reason: "no_match" }); }
    yield emit({ type: "finish", messageId: am!.id, reason: "no_match", noMatch: true, usage: zero });
    return;
  }

  // ---- model call(s) with tool loop
  const toolDefs = toolDefsEarly;
  const system = buildSystemPrompt({ agentName: agent.name, config, chunks: rt.chunks, hasTools: toolDefs.length > 0 });
  const msgs: ChatMessage[] = [];
  for (const m of prior) {
    const parts = m.parts as { toolCalls?: ToolCall[]; toolCallId?: string; name?: string };
    if (m.role === "user") msgs.push({ role: "user", content: m.content });
    else if (m.role === "tool") msgs.push({ role: "tool", content: m.content, toolCallId: parts.toolCallId, name: parts.name });
    else if (m.role === "assistant" && parts.toolCalls?.length) msgs.push({ role: "assistant", content: m.content, toolCalls: parts.toolCalls });
    else if ((m.role === "assistant" || m.role === "human") && m.content) msgs.push({ role: "assistant", content: m.content });
  }
  if (!input.resume) msgs.push({ role: "user", content: input.message });
  if (privacy.redactModel) for (const m of msgs) if (m.role === "user" || m.role === "assistant") m.content = redactPii(m.content).text;

  let text = ""; let inTok = 0; let outTok = 0; let reason = "stop"; let usedModel = config.model;
  const toolTrace: { id: string; name: string; args: unknown; result?: unknown }[] = [];
  let pendingCall: ToolCall | null = null;

  for (let step = 0; step < MAX_TOOL_STEPS; step++) {
    const chain = [config.model, ...(config.fallbackModel ? [config.fallbackModel] : [])];
    let pendingCalls: ToolCall[] = []; let produced = false; let lastErr: unknown = null;
    for (const m of chain) {
      const provider = deps.providers.forModel(m);
      if (!provider) { lastErr = new Error(`Model ${m} is not configured`); continue; }
      usedModel = m; pendingCalls = [];
      try {
        for await (const ev of provider.stream({ model: m, system, messages: msgs, tools: toolDefs, temperature: config.temperature, maxTokens: config.maxResponseTokens, signal: input.signal })) {
          produced = true;
          if (ev.type === "text-delta") { text += ev.text; yield emit({ type: "text-delta", text: ev.text }); }
          else if (ev.type === "tool-call") pendingCalls.push(ev.call);
          else if (ev.type === "usage") { inTok += ev.inputTokens; outTok += ev.outputTokens; }
          else if (ev.type === "finish") reason = ev.reason;
        }
        lastErr = null; break;
      } catch (e) {
        lastErr = e;
        if (produced) break; // never fall back after partial output
      }
    }
    if (lastErr) {
      yield emit({ type: "error", code: "model_error", message: lastErr instanceof Error ? lastErr.message.slice(0, 200) : "Model request failed" });
      return;
    }
    if (!pendingCalls.length) break;

    msgs.push({ role: "assistant", content: "", toolCalls: pendingCalls });
    let stop = false;
    for (const call of pendingCalls) {
      yield emit({ type: "tool-call", id: call.id, name: call.name, args: call.args });
      const outcome = await tools.execute(call, { workspaceId: ws, agentId: agent.id, conversationId, contactId: input.contactId ?? null, channel: input.channel ?? "api", userMessage: input.message });
      if (outcome.kind === "confirmation" || outcome.kind === "client") {
        pendingCall = call;
        if (outcome.kind === "confirmation") { yield emit({ type: "confirmation-required", confirmationId: outcome.confirmationId, summary: outcome.summary, toolCallId: call.id }); reason = "confirmation_required"; }
        else { yield emit({ type: "client-action", toolCallId: call.id, name: outcome.action.name, args: outcome.action.args }); reason = "client_action"; }
        stop = true; break;
      }
      const result = outcome.kind === "handoff" ? { ok: true, message: "I've asked a team member to join this conversation.", ...(outcome.result as object | undefined) } : outcome.result;
      toolTrace.push({ id: call.id, name: call.name, args: call.args, result });
      if (config.handoff.onActionFailure && call.name !== "escalate_to_human" && (result as { ok?: boolean } | null)?.ok === false && outcome.kind === "result") { const t = await escalateConversation(db, { workspaceId: ws, agentId: agent.id, conversationId }, `Action failed: ${call.name}`, config.handoff.slaFirstResponseMinutes); if (t.created) deps.publish?.("ws", ws, conversationId, { type: "ticket-created", ticketId: t.ticketId, conversationId, reason: "action_failure" }); yield emit({ type: "handoff", reason: "action_failure" }); }
      yield emit({ type: "tool-result", id: call.id, name: call.name, result });
      const ui = call.name === "show_ui" ? validateUi((result as { ui?: unknown } | null)?.ui) : null; if (ui) yield emit({ type: "ui", spec: ui });
      if (outcome.kind === "handoff") yield emit({ type: "handoff", reason: outcome.reason });
      msgs.push({ role: "tool", toolCallId: call.id, name: call.name, content: JSON.stringify(result) });
    }
    if (stop) break;
  }

  // ---- citations: only passages the model actually referenced as [n]
  const cited = [...new Set([...text.matchAll(/\[(\d+)\]/g)].map((m) => Number(m[1])))].filter((n) => n >= 1 && n <= rt.chunks.length).sort((a, b) => a - b);
  const citations: Citation[] = cited.map((n) => { const c = rt.chunks[n - 1] as Retrieved; return { index: n, sourceId: c.sourceId, title: c.sourceTitle, url: (c.metadata as { url?: string }).url || undefined, snippet: c.content.slice(0, 240) }; });
  for (const c of citations) yield emit({ type: "citation", ...c });

  const spent = CREDITS_PER_TURN[(MODELS[usedModel as keyof typeof MODELS]?.tier ?? tier)];
  const latency = Date.now() - started;
  const am = await withTenant(db, { workspaceId: ws }, async (tx) => {
    const [row] = await tx.insert(schema.messages).values({ workspaceId: ws, conversationId, role: "assistant", content: store(text), parts: { citations, toolTrace, ...(pendingCall ? { toolCalls: [pendingCall], pendingTool: true } : {}), retrieved: rt.chunks.map((c, i) => ({ index: i + 1, id: c.id, score: c.score, similarity: c.similarity })) }, model: usedModel, inputTokens: inTok, outputTokens: outTok, latencyMs: latency }).returning({ id: schema.messages.id });
    await tx.insert(schema.usageEvents).values({ workspaceId: ws, agentId: agent.id, conversationId, kind: "chat", model: usedModel, inputTokens: inTok, outputTokens: outTok, credits: String(spent), latencyMs: latency });
    const overflow = Math.min(spent, Math.max(0, credits.used + spent - credits.planLimit)); // part of this turn beyond the plan allowance
    if (overflow > 0) await tx.execute(sql`SELECT consume_grants(${ws}::uuid, ${overflow}::numeric)`);
    return row!;
  });
  yield emit({ type: "finish", messageId: am.id, reason, usage: { inputTokens: inTok, outputTokens: outTok, credits: spent }, creditsWarning: credits.used + spent >= credits.limit * 0.8 });
}
