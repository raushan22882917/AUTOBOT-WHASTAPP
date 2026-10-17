import type { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { AppError, encryptSecret } from "@agentbase/core";
import { ACTION_PRESETS, assertValidHttpConfig, assertValidParameterSchema, compileProcedure, runTurn, type HttpActionConfig } from "@agentbase/ai";
import { schema, withTenant } from "@agentbase/db";
import { runtimeOf, type Deps } from "./deps.js";
import { audit, authorize, requireUser, workspaceScope } from "./auth.js";
import { collectTurn } from "./chat.js";
import { clientIp, parseBody, parseWith, type Env } from "./http.js";

const uuid = z.string().uuid();
const Http = z.object({
  method: z.enum(["GET", "POST", "PUT", "PATCH", "DELETE"]), url: z.string().min(8).max(2000),
  headers: z.record(z.string().max(1000)).optional(), body: z.unknown().optional(),
  auth: z.object({ type: z.enum(["bearer", "api_key"]), secret: z.string().regex(/^[A-Z][A-Z0-9_]{1,63}$/), header: z.string().regex(/^[\w-]{1,60}$/).optional() }).optional(),
  responseMap: z.record(z.string().max(200)).optional(), timeoutMs: z.number().int().min(500).max(30000).optional(), retries: z.number().int().min(0).max(2).optional(),
});
const ActionIn = z.object({
  name: z.string().regex(/^[a-z][a-z0-9_]{2,40}$/), description: z.string().trim().min(5).max(500), kind: z.enum(["http", "client", "builtin"]).default("http"),
  builtin: z.enum(["collect_lead", "calendly_link"]).optional(), parameters: z.record(z.unknown()).default({ type: "object", properties: {} }),
  http: Http.optional(), requiresConfirmation: z.boolean().default(false), rateLimitPerMin: z.number().int().min(1).max(600).default(30), enabled: z.boolean().default(true),
});

export function registerActionRoutes(app: Hono<Env>, deps: Deps) {
  const ws = workspaceScope(deps);
  const W = "/v1/workspaces/:wid"; const A = `${W}/agents/:aid`;
  const pub = (a: typeof schema.actions.$inferSelect) => ({ id: a.id, name: a.name, kind: a.kind, builtin: a.builtin, description: a.description, parameters: a.parameters, http: a.http, requiresConfirmation: a.requiresConfirmation, rateLimitPerMin: a.rateLimitPerMin, enabled: a.enabled });

  // ---- secrets (write-only: values can never be read back)
  app.post(`${W}/secrets`, ws, async (c) => {
    authorize(c, "apikeys:manage"); const p = requireUser(c); const wid = c.get("ws")!.id;
    const b = await parseBody(c, z.object({ name: z.string().regex(/^[A-Z][A-Z0-9_]{1,63}$/), value: z.string().min(1).max(8000) }));
    const envelope = encryptSecret(deps.config.masterKey, b.value, wid);
    await withTenant(deps.db, { workspaceId: wid }, (tx) => tx.insert(schema.secrets).values({ workspaceId: wid, name: b.name, envelope, createdBy: p.userId }).onConflictDoUpdate({ target: [schema.secrets.workspaceId, schema.secrets.name], set: { envelope, createdBy: p.userId } }));
    await audit(deps, wid, p, "secret.set", b.name, {}, clientIp(c));
    return c.json({ name: b.name }, 201);
  });
  app.get(`${W}/secrets`, ws, async (c) => {
    authorize(c, "apikeys:manage");
    const rows = await withTenant(deps.db, { workspaceId: c.get("ws")!.id }, (tx) => tx.select({ name: schema.secrets.name, createdAt: schema.secrets.createdAt }).from(schema.secrets).orderBy(schema.secrets.name));
    return c.json({ data: rows });
  });
  app.delete(`${W}/secrets/:name`, ws, async (c) => {
    authorize(c, "apikeys:manage"); const p = requireUser(c); const wid = c.get("ws")!.id;
    const r = await withTenant(deps.db, { workspaceId: wid }, (tx) => tx.delete(schema.secrets).where(eq(schema.secrets.name, c.req.param("name"))).returning({ id: schema.secrets.id }));
    if (!r[0]) throw new AppError("not_found", "Secret not found");
    await audit(deps, wid, p, "secret.deleted", c.req.param("name"), {}, clientIp(c));
    return c.body(null, 204);
  });

  // ---- actions
  app.get(`${W}/action-presets`, ws, (c) => { authorize(c, "agents:read"); return c.json({ data: Object.entries(ACTION_PRESETS).map(([key, p]) => ({ key, ...p })) }); });
  app.get(`${A}/actions`, ws, async (c) => {
    authorize(c, "agents:read");
    const rows = await withTenant(deps.db, { workspaceId: c.get("ws")!.id }, (tx) => tx.select().from(schema.actions).where(eq(schema.actions.agentId, parseWith(uuid, c.req.param("aid")))).orderBy(schema.actions.name));
    return c.json({ data: rows.map(pub) });
  });
  async function createAction(wid: string, aid: string, b: z.infer<typeof ActionIn>) {
    try {
      assertValidParameterSchema(b.parameters);
      if (b.kind === "http") { if (!b.http) throw new Error("http configuration is required"); assertValidHttpConfig(b.http as HttpActionConfig); }
      if (b.kind === "builtin" && !b.builtin) throw new Error("builtin is required");
    } catch (e) { throw new AppError("validation_error", (e as Error).message); }
    try {
      const [row] = await withTenant(deps.db, { workspaceId: wid }, async (tx) => {
        const [a] = await tx.select({ id: schema.agents.id }).from(schema.agents).where(eq(schema.agents.id, aid));
        if (!a) return [];
        return tx.insert(schema.actions).values({ workspaceId: wid, agentId: aid, name: b.name, kind: b.kind, builtin: b.builtin ?? null, description: b.description, parameters: b.parameters, http: b.http ?? null, requiresConfirmation: b.requiresConfirmation, rateLimitPerMin: b.rateLimitPerMin, enabled: b.enabled }).returning();
      });
      if (!row) throw new AppError("not_found", "Agent not found");
      return row;
    } catch (e) { if (String((e as { code?: string; cause?: { code?: string } }).cause?.code ?? (e as { code?: string }).code) === "23505") throw new AppError("conflict", "An action with that name already exists"); throw e; }
  }
  app.post(`${A}/actions`, ws, async (c) => {
    authorize(c, "agents:write"); const wid = c.get("ws")!.id;
    const row = await createAction(wid, parseWith(uuid, c.req.param("aid")), await parseBody(c, ActionIn));
    await audit(deps, wid, c.get("principal"), "action.created", row.id, { name: row.name }, clientIp(c));
    return c.json({ action: pub(row) }, 201);
  });
  app.post(`${A}/actions/from-preset`, ws, async (c) => {
    authorize(c, "agents:write"); const wid = c.get("ws")!.id;
    const b = await parseBody(c, z.object({ preset: z.string(), name: z.string().regex(/^[a-z][a-z0-9_]{2,40}$/).optional(), http: Http.partial().optional(), requiresConfirmation: z.boolean().optional() }));
    const p = ACTION_PRESETS[b.preset]; if (!p) throw new AppError("validation_error", "Unknown preset");
    const http = p.http ? { ...p.http, ...(b.http ?? {}) } : undefined;
    const row = await createAction(wid, parseWith(uuid, c.req.param("aid")), ActionIn.parse({ name: b.name ?? b.preset, description: p.description, kind: p.builtin === "collect_lead" ? "builtin" : p.builtin ? "builtin" : "http", builtin: p.builtin as "collect_lead" | "calendly_link" | undefined, parameters: p.parameters, http, requiresConfirmation: b.requiresConfirmation ?? p.requiresConfirmation ?? false }));
    return c.json({ action: pub(row) }, 201);
  });
  app.patch(`${A}/actions/:id`, ws, async (c) => {
    authorize(c, "agents:write"); const wid = c.get("ws")!.id; const id = parseWith(uuid, c.req.param("id"));
    const b = await parseBody(c, ActionIn.partial().omit({ name: true, kind: true }));
    try { if (b.parameters) assertValidParameterSchema(b.parameters); if (b.http) assertValidHttpConfig(b.http as HttpActionConfig); } catch (e) { throw new AppError("validation_error", (e as Error).message); }
    const [row] = await withTenant(deps.db, { workspaceId: wid }, (tx) => tx.update(schema.actions).set({ ...b }).where(eq(schema.actions.id, id)).returning());
    if (!row) throw new AppError("not_found", "Action not found");
    return c.json({ action: pub(row) });
  });
  app.delete(`${A}/actions/:id`, ws, async (c) => {
    authorize(c, "agents:write");
    const r = await withTenant(deps.db, { workspaceId: c.get("ws")!.id }, (tx) => tx.delete(schema.actions).where(eq(schema.actions.id, parseWith(uuid, c.req.param("id")))).returning({ id: schema.actions.id }));
    if (!r[0]) throw new AppError("not_found", "Action not found");
    return c.body(null, 204);
  });
  app.get(`${W}/action-calls`, ws, async (c) => {
    authorize(c, "audit:read");
    const rows = await withTenant(deps.db, { workspaceId: c.get("ws")!.id }, (tx) => tx.select().from(schema.actionCalls).orderBy(desc(schema.actionCalls.createdAt)).limit(100));
    return c.json({ data: rows });
  });
  app.get(`${W}/leads`, ws, async (c) => {
    authorize(c, "conversations:read");
    const rows = await withTenant(deps.db, { workspaceId: c.get("ws")!.id }, (tx) => tx.select().from(schema.leads).orderBy(desc(schema.leads.createdAt)).limit(200));
    return c.json({ data: rows });
  });

  // ---- procedures
  app.post(`${A}/procedures/compile`, ws, async (c) => {
    authorize(c, "agents:read");
    const b = await parseBody(c, z.object({ text: z.string().min(3).max(8000) }));
    const names = (await withTenant(deps.db, { workspaceId: c.get("ws")!.id }, (tx) => tx.select({ n: schema.actions.name }).from(schema.actions).where(eq(schema.actions.agentId, parseWith(uuid, c.req.param("aid")))))).map((r) => r.n);
    return c.json(compileProcedure(b.text, [...names, "escalate_to_human"]));
  });
  app.get(`${A}/procedures`, ws, async (c) => {
    authorize(c, "agents:read");
    return c.json({ data: await withTenant(deps.db, { workspaceId: c.get("ws")!.id }, (tx) => tx.select().from(schema.procedures).where(eq(schema.procedures.agentId, parseWith(uuid, c.req.param("aid")))).orderBy(schema.procedures.name)) });
  });
  app.post(`${A}/procedures`, ws, async (c) => {
    authorize(c, "agents:write"); const wid = c.get("ws")!.id; const aid = parseWith(uuid, c.req.param("aid"));
    const b = await parseBody(c, z.object({ name: z.string().trim().min(1).max(100), triggers: z.array(z.string().trim().min(2).max(60)).min(1).max(20), text: z.string().min(3).max(8000) }));
    const names = (await withTenant(deps.db, { workspaceId: wid }, (tx) => tx.select({ n: schema.actions.name }).from(schema.actions).where(eq(schema.actions.agentId, aid)))).map((r) => r.n);
    const { steps, warnings } = compileProcedure(b.text, [...names, "escalate_to_human"]);
    if (!steps.length) throw new AppError("validation_error", "No steps found");
    const [row] = await withTenant(deps.db, { workspaceId: wid }, (tx) => tx.insert(schema.procedures).values({ workspaceId: wid, agentId: aid, name: b.name, triggers: b.triggers, sourceText: b.text, steps }).returning());
    return c.json({ procedure: row, warnings }, 201);
  });
  app.delete(`${A}/procedures/:id`, ws, async (c) => {
    authorize(c, "agents:write");
    const r = await withTenant(deps.db, { workspaceId: c.get("ws")!.id }, (tx) => tx.delete(schema.procedures).where(eq(schema.procedures.id, parseWith(uuid, c.req.param("id")))).returning({ id: schema.procedures.id }));
    if (!r[0]) throw new AppError("not_found", "Procedure not found");
    return c.body(null, 204);
  });
  app.get(`${W}/conversations/:id/procedure-runs`, ws, async (c) => {
    authorize(c, "conversations:read");
    const rows = await withTenant(deps.db, { workspaceId: c.get("ws")!.id }, (tx) => tx.select({ id: schema.procedureRuns.id, procedure: schema.procedures.name, status: schema.procedureRuns.status, step: schema.procedureRuns.step, vars: schema.procedureRuns.vars, trace: schema.procedureRuns.trace }).from(schema.procedureRuns).innerJoin(schema.procedures, eq(schema.procedures.id, schema.procedureRuns.procedureId)).where(eq(schema.procedureRuns.conversationId, parseWith(uuid, c.req.param("id")))));
    return c.json({ data: rows });
  });

  // ---- resuming paused turns
  async function resumeFlow(wid: string, convId: string, mk: (pendingToolCallId?: string) => { toolCallId: string; approve?: boolean; clientResult?: unknown }, confirmationId?: string, approve?: boolean) {
    const [cv] = await withTenant(deps.db, { workspaceId: wid }, (tx) => tx.select().from(schema.conversations).where(eq(schema.conversations.id, convId)));
    if (!cv) throw new AppError("not_found", "Conversation not found");
    let toolCallId = "";
    if (confirmationId) {
      const claimed = await withTenant(deps.db, { workspaceId: wid }, (tx) => tx.update(schema.pendingConfirmations).set({ status: approve ? "approved" : "denied", resolvedAt: new Date() })
        .where(and(eq(schema.pendingConfirmations.id, confirmationId), eq(schema.pendingConfirmations.conversationId, convId), eq(schema.pendingConfirmations.status, "pending"))).returning({ toolCallId: schema.pendingConfirmations.toolCallId }));
      if (!claimed[0]) throw new AppError("not_found", "Confirmation not found or already resolved"); // one-time use
      toolCallId = claimed[0].toolCallId;
    }
    return { cv, input: { workspaceId: wid, agentId: cv.agentId, message: "", conversationId: convId, channel: cv.channel, contactId: cv.contactId, resume: mk(toolCallId) } };
  }
  const respond = async (c: import("hono").Context<Env>, events: AsyncIterable<import("@agentbase/ai").TurnEvent>) =>
    c.req.query("stream") === "true" ? streamSSE(c, async (s) => { for await (const e of events) { const { type, ...data } = e; await s.writeSSE({ event: type, data: JSON.stringify(data) }); } }) : c.json(await collectTurn(events));

  app.post(`${W}/conversations/:id/confirm`, ws, async (c) => {
    authorize(c, "chat:write"); const wid = c.get("ws")!.id;
    const b = await parseBody(c, z.object({ confirmation_id: uuid, approve: z.boolean() }));
    const { input } = await resumeFlow(wid, parseWith(uuid, c.req.param("id")), (t) => ({ toolCallId: t!, approve: b.approve }), b.confirmation_id, b.approve);
    await audit(deps, wid, c.get("principal"), b.approve ? "action.approved" : "action.denied", b.confirmation_id, {}, clientIp(c));
    return respond(c, runTurn(runtimeOf(deps), input));
  });
  app.post(`${W}/conversations/:id/tool-result`, ws, async (c) => {
    authorize(c, "chat:write"); const wid = c.get("ws")!.id;
    const b = await parseBody(c, z.object({ tool_call_id: z.string().min(1).max(200), result: z.unknown() }));
    const { input } = await resumeFlow(wid, parseWith(uuid, c.req.param("id")), () => ({ toolCallId: b.tool_call_id, clientResult: b.result }));
    return respond(c, runTurn(runtimeOf(deps), input));
  });
}
