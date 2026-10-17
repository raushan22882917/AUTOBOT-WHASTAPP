import type { Hono } from "hono";
import { and, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { AppError } from "@agentbase/core";
import { runTurn } from "@agentbase/ai";
import { schema, withTenant } from "@agentbase/db";
import { runtimeOf, type Deps } from "./deps.js";
import { authorize, workspaceScope } from "./auth.js";
import { collectTurn } from "./chat.js";
import { parseBody, parseWith, type Env } from "./http.js";

const uuid = z.string().uuid();

export function registerMoreRoutes(app: Hono<Env>, deps: Deps) {
  const ws = workspaceScope(deps);
  const W = "/v1/workspaces/:wid";

  // ---- contacts (bulk create up to 1000, upsert by external_id)
  const ContactIn = z.object({ external_id: z.string().max(200).optional(), email: z.string().email().max(254).optional(), name: z.string().max(200).optional(), attributes: z.record(z.union([z.string().max(1000), z.number(), z.boolean(), z.null()])).default({}) });
  app.post(`${W}/contacts`, ws, async (c) => {
    authorize(c, "conversations:write");
    const wid = c.get("ws")!.id;
    const b = await parseBody(c, z.object({ contacts: z.array(ContactIn).min(1).max(1000) }));
    const ids = await withTenant(deps.db, { workspaceId: wid }, async (tx) => {
      const out: string[] = [];
      for (const x of b.contacts) {
        if (x.external_id) {
          const [r] = await tx.insert(schema.contacts).values({ workspaceId: wid, externalId: x.external_id, email: x.email, name: x.name, attributes: x.attributes })
            .onConflictDoUpdate({ target: [schema.contacts.workspaceId, schema.contacts.externalId], targetWhere: sql`external_id IS NOT NULL`, set: { email: x.email, name: x.name, attributes: x.attributes, updatedAt: new Date() } }).returning({ id: schema.contacts.id });
          out.push(r!.id);
        } else { const [r] = await tx.insert(schema.contacts).values({ workspaceId: wid, email: x.email, name: x.name, attributes: x.attributes }).returning({ id: schema.contacts.id }); out.push(r!.id); }
      }
      return out;
    });
    return c.json({ ids }, 201);
  });
  app.get(`${W}/contacts`, ws, async (c) => {
    authorize(c, "conversations:read");
    const rows = await withTenant(deps.db, { workspaceId: c.get("ws")!.id }, (tx) => tx.select().from(schema.contacts).orderBy(desc(schema.contacts.createdAt)).limit(200));
    return c.json({ data: rows });
  });
  app.patch(`${W}/contacts/:id`, ws, async (c) => {
    authorize(c, "conversations:write");
    const id = parseWith(uuid, c.req.param("id"));
    const b = await parseBody(c, z.object({ name: z.string().max(200).optional(), email: z.string().email().optional(), attributes: z.record(z.union([z.string().max(1000), z.number(), z.boolean(), z.null()])).optional() }));
    const [row] = await withTenant(deps.db, { workspaceId: c.get("ws")!.id }, async (tx) => {
      const [cur] = await tx.select().from(schema.contacts).where(eq(schema.contacts.id, id));
      if (!cur) return [];
      return tx.update(schema.contacts).set({ name: b.name ?? cur.name, email: b.email ?? cur.email, attributes: { ...(cur.attributes as object), ...(b.attributes ?? {}) }, updatedAt: new Date() }).where(eq(schema.contacts.id, id)).returning();
    });
    if (!row) throw new AppError("not_found", "Contact not found");
    return c.json({ contact: row });
  });

  // ---- usage
  app.get(`${W}/usage`, ws, async (c) => {
    authorize(c, "workspace:read");
    const wid = c.get("ws")!.id;
    const [r] = await withTenant(deps.db, { workspaceId: wid }, async (tx) => {
      const [u] = await tx.select({ credits: sql<string>`coalesce(sum(credits),0)`, input: sql<number>`coalesce(sum(input_tokens),0)::int`, output: sql<number>`coalesce(sum(output_tokens),0)::int`, turns: sql<number>`count(*)::int` }).from(schema.usageEvents).where(sql`created_at >= date_trunc('month', now())`);
      const [w] = await tx.select({ plan: schema.workspaces.plan }).from(schema.workspaces).where(eq(schema.workspaces.id, wid));
      return [{ ...u!, plan: w!.plan }];
    });
    return c.json({ month: { credits: Number(r!.credits), input_tokens: r!.input, output_tokens: r!.output, turns: r!.turns }, plan: r!.plan });
  });

  // ---- evaluation harness
  const A = `${W}/agents/:aid`;
  app.get(`${A}/evals`, ws, async (c) => {
    authorize(c, "agents:read");
    const aid = parseWith(uuid, c.req.param("aid"));
    const [cases, runs] = await withTenant(deps.db, { workspaceId: c.get("ws")!.id }, async (tx) => [
      await tx.select().from(schema.evalCases).where(eq(schema.evalCases.agentId, aid)).orderBy(schema.evalCases.createdAt),
      await tx.select({ id: schema.evalRuns.id, agentVersion: schema.evalRuns.agentVersion, model: schema.evalRuns.model, passed: schema.evalRuns.passed, total: schema.evalRuns.total, createdAt: schema.evalRuns.createdAt }).from(schema.evalRuns).where(eq(schema.evalRuns.agentId, aid)).orderBy(desc(schema.evalRuns.createdAt)).limit(20),
    ] as const);
    return c.json({ cases, runs });
  });
  app.post(`${A}/evals`, ws, async (c) => {
    authorize(c, "agents:write");
    const wid = c.get("ws")!.id; const aid = parseWith(uuid, c.req.param("aid"));
    const b = await parseBody(c, z.object({ question: z.string().trim().min(1).max(1000), expectedKeywords: z.array(z.string().min(1).max(100)).max(10).default([]), expectedSource: z.string().max(200).optional() }));
    const [row] = await withTenant(deps.db, { workspaceId: wid }, (tx) => tx.insert(schema.evalCases).values({ workspaceId: wid, agentId: aid, question: b.question, expectedKeywords: b.expectedKeywords, expectedSource: b.expectedSource ?? null }).returning());
    return c.json({ case: row }, 201);
  });
  app.delete(`${A}/evals/:id`, ws, async (c) => {
    authorize(c, "agents:write");
    const id = parseWith(uuid, c.req.param("id"));
    const r = await withTenant(deps.db, { workspaceId: c.get("ws")!.id }, (tx) => tx.delete(schema.evalCases).where(eq(schema.evalCases.id, id)).returning({ id: schema.evalCases.id }));
    if (!r[0]) throw new AppError("not_found", "Eval case not found");
    return c.body(null, 204);
  });
  /**
   * Runs every golden case through the real runtime (optionally with a draft config). A case passes when all
   * expected keywords appear (case-insensitive) AND, if given, the expected source is cited. Reports regressions
   * versus the previous run. (LLM-as-judge scoring is not implemented; this is a deterministic check.)
   */
  app.post(`${A}/evals/run`, ws, async (c) => {
    authorize(c, "agents:write");
    const wid = c.get("ws")!.id; const aid = parseWith(uuid, c.req.param("aid"));
    const b = await parseBody(c, z.object({ draft_config: z.record(z.unknown()).optional() }).default({}));
    const [agent] = await withTenant(deps.db, { workspaceId: wid }, (tx) => tx.select({ version: schema.agents.version, config: schema.agents.config }).from(schema.agents).where(eq(schema.agents.id, aid)));
    if (!agent) throw new AppError("not_found", "Agent not found");
    const cases = await withTenant(deps.db, { workspaceId: wid }, (tx) => tx.select().from(schema.evalCases).where(eq(schema.evalCases.agentId, aid)));
    if (!cases.length) throw new AppError("validation_error", "Add at least one eval case first");
    const results = [] as { caseId: string; question: string; passed: boolean; answer: string; missing: string[]; sourceCited: boolean | null; noMatch: boolean }[];
    for (const cs of cases) {
      const r = await collectTurn(runTurn({ ...runtimeOf(deps), tools: undefined, procedures: undefined }, { workspaceId: wid, agentId: aid, message: cs.question, channel: "eval", configOverride: b.draft_config }));
      if (r.conversation_id) await withTenant(deps.db, { workspaceId: wid }, (tx) => tx.delete(schema.conversations).where(eq(schema.conversations.id, r.conversation_id)));
      const ans = (r.message.content || "").toLowerCase();
      const missing = cs.expectedKeywords.filter((k) => !ans.includes(k.toLowerCase()));
      const sourceCited = cs.expectedSource ? (r.citations as { title: string }[]).some((x) => x.title === cs.expectedSource) : null;
      const noMatch = r.finish_reason === "no_match";
      results.push({ caseId: cs.id, question: cs.question, passed: !r.error && !noMatch && missing.length === 0 && sourceCited !== false, answer: r.message.content, missing, sourceCited, noMatch });
    }
    const [prev] = await withTenant(deps.db, { workspaceId: wid }, (tx) => tx.select().from(schema.evalRuns).where(eq(schema.evalRuns.agentId, aid)).orderBy(desc(schema.evalRuns.createdAt)).limit(1));
    const prevPass = new Set(((prev?.results ?? []) as { caseId: string; passed: boolean }[]).filter((x) => x.passed).map((x) => x.caseId));
    const regressions = results.filter((x) => !x.passed && prevPass.has(x.caseId)).map((x) => x.caseId);
    const model = String((b.draft_config?.model ?? (agent.config as { model?: string }).model) ?? "demo-extractive");
    const passed = results.filter((x) => x.passed).length;
    const [run] = await withTenant(deps.db, { workspaceId: wid }, (tx) => tx.insert(schema.evalRuns).values({ workspaceId: wid, agentId: aid, agentVersion: agent.version, model, passed, total: results.length, results }).returning({ id: schema.evalRuns.id }));
    return c.json({ run_id: run!.id, passed, total: results.length, regressions, results });
  });

  void and;
}
