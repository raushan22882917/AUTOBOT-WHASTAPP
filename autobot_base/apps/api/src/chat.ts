import type { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { and, desc, eq, lt, or, sql } from "drizzle-orm";
import { z } from "zod";
import { AppError, MODELS, can, type Role } from "@agentbase/core";
import { runTurn, type TurnEvent } from "@agentbase/ai";
import { schema, withTenant } from "@agentbase/db";
import type { Deps } from "./deps.js";
import { authorize, workspaceScope } from "./auth.js";
import { parseBody, parseWith, type Env } from "./http.js";
import { hit } from "./ratelimit.js";

const uuid = z.string().uuid();
const ChatBody = z.object({
  message: z.string().trim().min(1).max(8000),
  conversation_id: uuid.optional(),
  contact_id: uuid.optional(),
  stream: z.boolean().default(false),
  draft_config: z.record(z.unknown()).optional(),
  metadata: z.record(z.unknown()).optional(),
});
const STATUS: Record<string, number> = { not_found: 404, credits_exhausted: 402, model_error: 502 };

/** Collapses a turn into the JSON shape returned by non-streaming chat. */
export async function collectTurn(events: AsyncIterable<TurnEvent>) {
  const out = { conversation_id: "", message: { id: null as string | null, content: "" }, citations: [] as unknown[], tool_calls: [] as unknown[], handoff: null as string | null, confirmation: null as unknown, client_action: null as unknown, finish_reason: "stop", usage: { inputTokens: 0, outputTokens: 0, credits: 0 }, credits_warning: false, error: null as { code: string; message: string } | null };
  for await (const e of events) {
    if (e.type === "conversation") out.conversation_id = e.conversationId;
    else if (e.type === "text-delta") out.message.content += e.text;
    else if (e.type === "citation") out.citations.push({ index: e.index, source_id: e.sourceId, title: e.title, url: e.url, snippet: e.snippet });
    else if (e.type === "tool-call") out.tool_calls.push({ id: e.id, name: e.name, args: e.args });
    else if (e.type === "tool-result") { const t = out.tool_calls.find((x) => (x as { id: string }).id === e.id) as Record<string, unknown> | undefined; if (t) t.result = e.result; }
    else if (e.type === "handoff") out.handoff = e.reason;
    else if (e.type === "confirmation-required") out.confirmation = { id: e.confirmationId, summary: e.summary, tool_call_id: e.toolCallId };
    else if (e.type === "client-action") out.client_action = { tool_call_id: e.toolCallId, name: e.name, args: e.args };
    else if (e.type === "finish") { out.message.id = e.messageId; out.finish_reason = e.reason; out.usage = e.usage; out.credits_warning = Boolean(e.creditsWarning); }
    else if (e.type === "error") out.error = { code: e.code, message: e.message };
  }
  return out;
}

export function registerChatRoutes(app: Hono<Env>, deps: Deps) {
  const ws = workspaceScope(deps);
  const W = "/v1/workspaces/:wid";
  const rt = () => ({ db: deps.db, embedder: deps.embedder, providers: deps.providers, tools: deps.tools });

  app.get("/v1/models", (c) => c.json({ data: deps.providers.available() }));

  app.post(`${W}/agents/:aid/chat`, ws, async (c) => {
    authorize(c, "chat:write");
    const { id: wid, role } = c.get("ws")!; const p = c.get("principal")!;
    const aid = parseWith(uuid, c.req.param("aid"));
    await hit(deps.redis, `chat:${wid}`, 120, 60);
    const b = await parseBody(c, ChatBody);
    if (b.draft_config) {
      const mayDraft = p.type === "apikey" ? p.scopes.includes("agents:write") : can(role as Role, "agents:write");
      if (!mayDraft) throw new AppError("forbidden", "draft_config requires agents:write");
      const m = b.draft_config.model; if (typeof m === "string" && !(m in MODELS) && !m.startsWith("custom:")) throw new AppError("validation_error", "Unknown model");
    }
    const input = { workspaceId: wid, agentId: aid, message: b.message, conversationId: b.conversation_id, contactId: b.contact_id, channel: "api", configOverride: b.draft_config, metadata: b.metadata, signal: c.req.raw.signal };
    const events = runTurn(rt(), input);

    if (!b.stream) {
      const r = await collectTurn(events);
      if (r.error) throw new AppError(r.error.code === "credits_exhausted" ? "forbidden" : r.error.code === "not_found" ? "not_found" : "internal_error", r.error.message, { code: r.error.code });
      return c.json(r);
    }
    return streamSSE(c, async (stream) => {
      for await (const e of events) {
        const { type, ...data } = e;
        await stream.writeSSE({ event: type, data: JSON.stringify(data) });
      }
    });
  });

  // ---- conversations
  const CC = { id: schema.conversations.id, agentId: schema.conversations.agentId, contactId: schema.conversations.contactId, channel: schema.conversations.channel, status: schema.conversations.status, title: schema.conversations.title, createdAt: schema.conversations.createdAt, updatedAt: schema.conversations.updatedAt };
  const enc = (o: { t: Date; id: string }) => Buffer.from(JSON.stringify({ t: o.t.toISOString(), id: o.id })).toString("base64url");
  const dec = (s?: string) => { if (!s) return undefined; try { const o = z.object({ t: z.string().datetime(), id: uuid }).parse(JSON.parse(Buffer.from(s, "base64url").toString())); return { t: new Date(o.t), id: o.id }; } catch { throw new AppError("validation_error", "Invalid cursor"); } };

  function convFilters(c: { req: { query: (k: string) => string | undefined } }) {
    const conds = [];
    const agent = c.req.query("agent_id"); if (agent) conds.push(eq(schema.conversations.agentId, parseWith(uuid, agent)));
    const channel = c.req.query("channel"); if (channel) conds.push(eq(schema.conversations.channel, channel));
    const status = c.req.query("status"); if (status) conds.push(eq(schema.conversations.status, status));
    const contact = c.req.query("contact_id"); if (contact) conds.push(eq(schema.conversations.contactId, parseWith(uuid, contact)));
    const q = c.req.query("q");
    if (q) conds.push(sql`exists (select 1 from messages m where m.conversation_id = ${schema.conversations.id} and m.tsv @@ websearch_to_tsquery('english', ${q}))`);
    const from = c.req.query("from"); if (from) conds.push(sql`${schema.conversations.createdAt} >= ${new Date(from)}`);
    const to = c.req.query("to"); if (to) conds.push(sql`${schema.conversations.createdAt} <= ${new Date(to)}`);
    return conds;
  }

  app.get(`${W}/conversations`, ws, async (c) => {
    authorize(c, "conversations:read");
    const limit = Math.min(Math.max(Number(c.req.query("limit") ?? 20) || 20, 1), 100);
    const cur = dec(c.req.query("cursor"));
    const conds = convFilters(c);
    if (cur) conds.push(or(lt(schema.conversations.updatedAt, cur.t), and(eq(schema.conversations.updatedAt, cur.t), lt(schema.conversations.id, cur.id)))!);
    const rows = await withTenant(deps.db, { workspaceId: c.get("ws")!.id }, (tx) =>
      tx.select(CC).from(schema.conversations).where(and(...conds, sql`${schema.conversations.channel} <> 'eval'`)).orderBy(desc(schema.conversations.updatedAt), desc(schema.conversations.id)).limit(limit + 1));
    const page = rows.slice(0, limit); const last = page.at(-1);
    return c.json({ data: page, next_cursor: rows.length > limit && last ? enc({ t: last.updatedAt, id: last.id }) : null });
  });

  app.get(`${W}/conversations/export`, ws, async (c) => {
    authorize(c, "conversations:read");
    const format = c.req.query("format") === "csv" ? "csv" : "json";
    const rows = await withTenant(deps.db, { workspaceId: c.get("ws")!.id }, (tx) =>
      tx.select({ conversationId: schema.messages.conversationId, role: schema.messages.role, content: schema.messages.content, createdAt: schema.messages.createdAt, agentId: schema.conversations.agentId, channel: schema.conversations.channel })
        .from(schema.messages).innerJoin(schema.conversations, eq(schema.conversations.id, schema.messages.conversationId))
        .where(and(...convFilters(c), sql`${schema.conversations.channel} <> 'eval'`)).orderBy(schema.messages.createdAt).limit(10_000));
    if (format === "json") return c.json({ data: rows });
    const esc = (v: unknown) => { let s = String(v ?? ""); if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; return `"${s.replace(/"/g, '""')}"`; }; // CSV-injection safe
    const csv = ["conversation_id,agent_id,channel,role,created_at,content", ...rows.map((r) => [r.conversationId, r.agentId, r.channel, r.role, r.createdAt.toISOString(), r.content].map(esc).join(","))].join("\n");
    return new Response(csv, { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": 'attachment; filename="conversations.csv"' } });
  });

  app.get(`${W}/conversations/:id`, ws, async (c) => {
    authorize(c, "conversations:read");
    const id = parseWith(uuid, c.req.param("id"));
    const [row] = await withTenant(deps.db, { workspaceId: c.get("ws")!.id }, (tx) => tx.select(CC).from(schema.conversations).where(eq(schema.conversations.id, id)));
    if (!row) throw new AppError("not_found", "Conversation not found");
    return c.json({ conversation: row });
  });

  app.get(`${W}/conversations/:id/messages`, ws, async (c) => {
    authorize(c, "conversations:read");
    const id = parseWith(uuid, c.req.param("id"));
    const rows = await withTenant(deps.db, { workspaceId: c.get("ws")!.id }, async (tx) => {
      const [cv] = await tx.select({ id: schema.conversations.id }).from(schema.conversations).where(eq(schema.conversations.id, id));
      if (!cv) return null;
      return tx.select({ id: schema.messages.id, role: schema.messages.role, content: schema.messages.content, parts: schema.messages.parts, model: schema.messages.model, inputTokens: schema.messages.inputTokens, outputTokens: schema.messages.outputTokens, latencyMs: schema.messages.latencyMs, createdAt: schema.messages.createdAt, rating: schema.feedback.rating })
        .from(schema.messages).leftJoin(schema.feedback, eq(schema.feedback.messageId, schema.messages.id)).where(eq(schema.messages.conversationId, id)).orderBy(schema.messages.createdAt, schema.messages.id);
    });
    if (!rows) throw new AppError("not_found", "Conversation not found");
    return c.json({ data: rows });
  });

  app.delete(`${W}/conversations/:id`, ws, async (c) => {
    authorize(c, "conversations:write");
    const id = parseWith(uuid, c.req.param("id"));
    const r = await withTenant(deps.db, { workspaceId: c.get("ws")!.id }, (tx) => tx.delete(schema.conversations).where(eq(schema.conversations.id, id)).returning({ id: schema.conversations.id }));
    if (!r[0]) throw new AppError("not_found", "Conversation not found");
    return c.body(null, 204);
  });

  // retry: regenerate the last assistant answer for the last user message
  app.post(`${W}/conversations/:id/retry`, ws, async (c) => {
    authorize(c, "chat:write");
    const { id: wid } = c.get("ws")!; const id = parseWith(uuid, c.req.param("id"));
    const stream = c.req.query("stream") === "true";
    const prep = await withTenant(deps.db, { workspaceId: wid }, async (tx) => {
      const [cv] = await tx.select().from(schema.conversations).where(eq(schema.conversations.id, id));
      if (!cv) return null;
      const msgs = await tx.select().from(schema.messages).where(eq(schema.messages.conversationId, id)).orderBy(desc(schema.messages.createdAt), desc(schema.messages.id)).limit(2);
      const lastUserIdx = msgs.findIndex((m) => m.role === "user"); const lastUser = msgs[lastUserIdx];
      if (!lastUser) return { cv, text: null as string | null };
      // drop trailing assistant turn and the user message (runTurn re-adds the user message)
      for (const m of msgs.slice(0, lastUserIdx + 1)) await tx.delete(schema.messages).where(eq(schema.messages.id, m.id));
      return { cv, text: lastUser.content };
    });
    if (!prep) throw new AppError("not_found", "Conversation not found");
    if (!prep.text) throw new AppError("validation_error", "Nothing to retry");
    const events = runTurn(rt(), { workspaceId: wid, agentId: prep.cv.agentId, conversationId: id, message: prep.text, channel: prep.cv.channel });
    if (!stream) return c.json(await collectTurn(events));
    return streamSSE(c, async (s) => { for await (const e of events) { const { type, ...data } = e; await s.writeSSE({ event: type, data: JSON.stringify(data) }); } });
  });

  // ---- feedback
  app.post(`${W}/messages/:id/feedback`, ws, async (c) => {
    authorize(c, "chat:write");
    const { id: wid } = c.get("ws")!; const id = parseWith(uuid, c.req.param("id"));
    const b = await parseBody(c, z.object({ rating: z.union([z.literal(1), z.literal(-1)]), comment: z.string().max(2000).optional() }));
    const r = await withTenant(deps.db, { workspaceId: wid }, async (tx) => {
      const [m] = await tx.select({ id: schema.messages.id, conv: schema.messages.conversationId, role: schema.messages.role }).from(schema.messages).where(eq(schema.messages.id, id));
      if (!m || m.role !== "assistant") return null;
      await tx.insert(schema.feedback).values({ workspaceId: wid, messageId: id, conversationId: m.conv, rating: b.rating, comment: b.comment ?? null })
        .onConflictDoUpdate({ target: schema.feedback.messageId, set: { rating: b.rating, comment: b.comment ?? null } });
      return m;
    });
    if (!r) throw new AppError("not_found", "Message not found");
    return c.body(null, 204);
  });
}
