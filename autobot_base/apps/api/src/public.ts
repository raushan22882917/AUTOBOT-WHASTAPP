import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Hono } from "hono";
import { cors } from "hono/cors";
import { streamSSE } from "hono/streaming";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { AgentConfig, AppError, canPublishPublicly } from "@agentbase/core";
import { runTurn } from "@agentbase/ai";
import { schema, withTenant } from "@agentbase/db";
import { runtimeOf, type Deps } from "./deps.js";
import { collectTurn } from "./chat.js";
import { clientIp, parseBody, type Env } from "./http.js";
import { hit } from "./ratelimit.js";
import { convChannel, sseChannel } from "./realtime.js";
import { signSession, verifyIdentityToken, verifySession, type VisitorSession } from "./signing.js";

const here = dirname(fileURLToPath(import.meta.url));
function widgetFile(name: string): Buffer | null {
  for (const dir of [join(here, "widget"), join(here, "../widget"), join(here, "../../../packages/widget/dist")]) {
    const f = join(dir, name);
    if (existsSync(f)) return readFileSync(f);
  }
  return null;
}

async function resolveAgent(deps: Deps, key: string) {
  if (!/^[a-f0-9]{32}$/.test(key)) throw new AppError("not_found", "Agent not found");
  const r = (await deps.db.execute(sql`SELECT agent_id, ws_id, identity_secret FROM agent_by_public_key(${key})`)) as unknown as { agent_id: string; ws_id: string; identity_secret: string }[];
  const row = r[0];
  if (!row) throw new AppError("not_found", "Agent not found");
  const [a] = await withTenant(deps.db, { workspaceId: row.ws_id }, (tx) => tx.select({ name: schema.agents.name, config: schema.agents.config, instructions: schema.agents.instructions, published: schema.agents.published }).from(schema.agents).where(eq(schema.agents.id, row.agent_id)));
  if (!a) throw new AppError("not_found", "Agent not found");
  // Public surfaces serve only published agents on paid (or complimentary) workspaces; a downgrade stops public use immediately.
  const [w] = await withTenant(deps.db, { workspaceId: row.ws_id }, (tx) => tx.select({ plan: schema.workspaces.plan, planStatus: schema.workspaces.planStatus, slug: schema.workspaces.slug }).from(schema.workspaces).where(eq(schema.workspaces.id, row.ws_id)));
  if (!a.published || !w || !canPublishPublicly(w, deps.config.complimentarySlugs)) throw new AppError("not_found", "This agent is not available");
  return { agentId: row.agent_id, workspaceId: row.ws_id, identitySecret: row.identity_secret, name: a.name, config: AgentConfig.parse({ instructions: a.instructions, ...(a.config as object) }) };
}

export function registerPublicRoutes(app: Hono<Env>, deps: Deps) {
  app.use("/public/*", cors({ origin: "*", allowHeaders: ["authorization", "content-type"], allowMethods: ["GET", "POST", "OPTIONS"], maxAge: 600 }));

  app.get("/widget.js", () => { const f = widgetFile("widget.js"); if (!f) throw new AppError("not_found", "Widget not built"); return new Response(f, { headers: { "content-type": "application/javascript; charset=utf-8", "cache-control": "public, max-age=300", "access-control-allow-origin": "*" } }); });
  app.get("/embed.js", () => { const f = widgetFile("embed.js"); if (!f) throw new AppError("not_found", "Widget not built"); return new Response(f, { headers: { "content-type": "application/javascript; charset=utf-8", "cache-control": "public, max-age=300" } }); });
  app.get("/embed.css", () => { const f = widgetFile("embed.css"); if (!f) throw new AppError("not_found", "Widget not built"); return new Response(f, { headers: { "content-type": "text/css; charset=utf-8", "cache-control": "public, max-age=300" } }); });

  // The iframe document. frame-ancestors restricts which sites may embed it; no inline script/style.
  app.get("/embed/:key", async (c) => {
    const a = await resolveAgent(deps, c.req.param("key"));
    const origins = a.config.allowedOrigins.filter((o) => /^https?:\/\/[\w.*-]+(:\d+)?$/.test(o));
    const ancestors = origins.length ? origins.join(" ") : "*";
    const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(a.config.theme.title)}</title><link rel="stylesheet" href="/embed.css"></head><body><div id="app" data-key="${c.req.param("key")}"></div><script src="/embed.js"></script></body></html>`;
    return new Response(html, { headers: { "content-type": "text/html; charset=utf-8", "content-security-policy": `default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' https: data:; frame-ancestors ${ancestors}; base-uri 'none'; form-action 'none'`, "x-content-type-options": "nosniff", "referrer-policy": "no-referrer" } });
  });

  app.get("/public/agents/:key/config", async (c) => {
    const a = await resolveAgent(deps, c.req.param("key"));
    const t = a.config;
    return c.json({ name: a.name, greeting: t.greeting, suggestedQuestions: t.suggestedQuestions, theme: t.theme, avatarUrl: t.avatarUrl, languages: t.languages });
  });

  app.post("/public/agents/:key/session", async (c) => {
    await hit(deps.redis, `pubsess:${clientIp(c)}`, 30, 60);
    const a = await resolveAgent(deps, c.req.param("key"));
    const b = await parseBody(c, z.object({ visitor_id: z.string().regex(/^[\w-]{8,64}$/).optional(), identity_token: z.string().max(4000).optional(), captcha: z.string().max(4000).optional() }).default({}));
    if (process.env.TURNSTILE_SECRET) { // optional bot protection; not exercised against Cloudflare in tests
      const r = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", body: new URLSearchParams({ secret: process.env.TURNSTILE_SECRET, response: b.captcha ?? "", remoteip: clientIp(c) }) }).then((x) => x.json() as Promise<{ success: boolean }>).catch(() => ({ success: false }));
      if (!r.success) throw new AppError("forbidden", "Captcha verification failed");
    }
    let contactId: string | null = null; let verified = false;
    if (b.identity_token) {
      const id = verifyIdentityToken(a.identitySecret, b.identity_token);
      if (!id) throw new AppError("unauthenticated", "Invalid identity token");
      verified = true;
      const [ct] = await withTenant(deps.db, { workspaceId: a.workspaceId }, (tx) => tx.insert(schema.contacts).values({ workspaceId: a.workspaceId, externalId: id.sub, email: id.email, name: id.name, attributes: id.attributes ?? {} })
        .onConflictDoUpdate({ target: [schema.contacts.workspaceId, schema.contacts.externalId], targetWhere: sql`external_id IS NOT NULL`, set: { email: id.email, name: id.name, attributes: id.attributes ?? {}, updatedAt: new Date() } }).returning({ id: schema.contacts.id }));
      contactId = ct!.id;
    }
    const visitor = b.visitor_id ?? crypto.randomUUID();
    const session = signSession(deps.config.signingKey, { a: a.agentId, w: a.workspaceId, v: visitor, c: contactId });
    return c.json({ session, visitor_id: visitor, identified: verified });
  });

  async function session(c: { req: { header: (n: string) => string | undefined; param: (n: string) => string } }): Promise<VisitorSession & { key: string }> {
    const tok = /^Bearer (.+)$/.exec(c.req.header("authorization") ?? "")?.[1];
    const s = tok ? verifySession(deps.config.signingKey, tok) : null;
    if (!s) throw new AppError("unauthenticated", "Invalid or expired session");
    const a = await resolveAgent(deps, c.req.param("key"));
    if (a.agentId !== s.a) throw new AppError("unauthenticated", "Session does not match this agent");
    return { ...s, key: c.req.param("key") };
  }
  async function ownsConversation(s: VisitorSession, convId: string): Promise<boolean> {
    const [r] = await withTenant(deps.db, { workspaceId: s.w }, (tx) => tx.select({ id: schema.conversations.id }).from(schema.conversations)
      .where(and(eq(schema.conversations.id, convId), eq(schema.conversations.agentId, s.a), s.c ? sql`(visitor_id = ${s.v} OR contact_id = ${s.c}::uuid)` : eq(schema.conversations.visitorId, s.v))));
    return Boolean(r);
  }

  app.post("/public/agents/:key/chat", async (c) => {
    const s = await session(c);
    await hit(deps.redis, `pubchat-ip:${clientIp(c)}`, 60, 60);
    await hit(deps.redis, `pubchat-v:${s.v}`, 20, 60);
    const b = await parseBody(c, z.object({ message: z.string().trim().min(1).max(4000), conversation_id: z.string().uuid().optional(), stream: z.boolean().default(true) }));
    if (b.conversation_id && !(await ownsConversation(s, b.conversation_id))) throw new AppError("not_found", "Conversation not found");
    const events = runTurn(runtimeOf(deps), { workspaceId: s.w, agentId: s.a, message: b.message, conversationId: b.conversation_id, contactId: s.c, visitorId: s.v, channel: "widget", signal: c.req.raw.signal });
    if (!b.stream) return c.json(await collectTurn(events));
    return streamSSE(c, async (stream) => { for await (const e of events) { const { type, ...data } = e; await stream.writeSSE({ event: type, data: JSON.stringify(data) }); } });
  });

  // restore a visitor's latest conversation (persistent chat across page loads)
  app.get("/public/agents/:key/conversation", async (c) => {
    const s = await session(c);
    const msgs = await withTenant(deps.db, { workspaceId: s.w }, async (tx) => {
      const [cv] = await tx.select({ id: schema.conversations.id, status: schema.conversations.status }).from(schema.conversations)
        .where(and(eq(schema.conversations.agentId, s.a), s.c ? sql`(visitor_id = ${s.v} OR contact_id = ${s.c}::uuid)` : eq(schema.conversations.visitorId, s.v), sql`channel = 'widget'`)).orderBy(sql`updated_at DESC`).limit(1);
      if (!cv) return null;
      const rows = await tx.select({ id: schema.messages.id, role: schema.messages.role, content: schema.messages.content, parts: schema.messages.parts, rating: schema.feedback.rating }).from(schema.messages)
        .leftJoin(schema.feedback, eq(schema.feedback.messageId, schema.messages.id)).where(eq(schema.messages.conversationId, cv.id)).orderBy(schema.messages.createdAt, schema.messages.id);
      return { conversation_id: cv.id, status: cv.status, messages: rows.map((m) => ({ id: m.id, role: m.role === "human" ? "assistant" : m.role, content: m.content, citations: (m.parts as { citations?: unknown }).citations ?? [], rating: m.rating })).filter((m) => m.role === "user" || m.role === "assistant") };
    });
    return c.json(msgs ?? { conversation_id: null, status: "open", messages: [] });
  });


  async function publicResume(c: import("hono").Context<Env>, s: VisitorSession, convId: string, resume: { toolCallId?: string; approve?: boolean; clientResult?: unknown }, confirmationId?: string) {
    if (!(await ownsConversation(s, convId))) throw new AppError("not_found", "Conversation not found");
    let toolCallId = resume.toolCallId ?? "";
    if (confirmationId) {
      const claimed = await withTenant(deps.db, { workspaceId: s.w }, (tx) => tx.update(schema.pendingConfirmations).set({ status: resume.approve ? "approved" : "denied", resolvedAt: new Date() })
        .where(and(eq(schema.pendingConfirmations.id, confirmationId), eq(schema.pendingConfirmations.conversationId, convId), eq(schema.pendingConfirmations.status, "pending"))).returning({ toolCallId: schema.pendingConfirmations.toolCallId }));
      if (!claimed[0]) throw new AppError("not_found", "Confirmation not found or already resolved");
      toolCallId = claimed[0].toolCallId;
    }
    const events = runTurn(runtimeOf(deps), { workspaceId: s.w, agentId: s.a, message: "", conversationId: convId, contactId: s.c, visitorId: s.v, channel: "widget", resume: { toolCallId, approve: resume.approve, clientResult: resume.clientResult } });
    return streamSSE(c, async (stream) => { for await (const e of events) { const { type, ...data } = e; await stream.writeSSE({ event: type, data: JSON.stringify(data) }); } });
  }
  app.post("/public/agents/:key/confirm", async (c) => {
    const s = await session(c); await hit(deps.redis, `pubchat-v:${s.v}`, 20, 60);
    const b = await parseBody(c, z.object({ confirmation_id: z.string().uuid(), approve: z.boolean(), conversation_id: z.string().uuid().optional() }));
    const convId = b.conversation_id ?? (await withTenant(deps.db, { workspaceId: s.w }, (tx) => tx.select({ c: schema.pendingConfirmations.conversationId }).from(schema.pendingConfirmations).where(eq(schema.pendingConfirmations.id, b.confirmation_id))))[0]?.c;
    if (!convId) throw new AppError("not_found", "Confirmation not found");
    return publicResume(c, s, convId, { approve: b.approve }, b.confirmation_id);
  });
  app.post("/public/agents/:key/tool-result", async (c) => {
    const s = await session(c); await hit(deps.redis, `pubchat-v:${s.v}`, 20, 60);
    const b = await parseBody(c, z.object({ conversation_id: z.string().uuid(), tool_call_id: z.string().min(1).max(200), result: z.unknown() }));
    return publicResume(c, s, b.conversation_id, { toolCallId: b.tool_call_id, clientResult: b.result });
  });

  // Human replies / handoff state pushed to the visitor's widget.
  app.get("/public/agents/:key/conversation/stream", async (c) => {
    const s = await session(c);
    const convId = c.req.query("conversation_id") ?? "";
    if (!/^[0-9a-f-]{36}$/i.test(convId) || !(await ownsConversation(s, convId))) throw new AppError("not_found", "Conversation not found");
    return sseChannel(c, deps.redis, [convChannel(convId)]);
  });

  app.post("/public/agents/:key/feedback", async (c) => {
    const s = await session(c);
    const b = await parseBody(c, z.object({ message_id: z.string().uuid(), rating: z.union([z.literal(1), z.literal(-1)]) }));
    const ok = await withTenant(deps.db, { workspaceId: s.w }, async (tx) => {
      const [m] = await tx.select({ conv: schema.messages.conversationId, role: schema.messages.role }).from(schema.messages).where(eq(schema.messages.id, b.message_id));
      if (!m || m.role !== "assistant") return false;
      const [own] = await tx.select({ id: schema.conversations.id }).from(schema.conversations).where(and(eq(schema.conversations.id, m.conv), s.c ? sql`(visitor_id = ${s.v} OR contact_id = ${s.c}::uuid)` : eq(schema.conversations.visitorId, s.v)));
      if (!own) return false;
      await tx.insert(schema.feedback).values({ workspaceId: s.w, messageId: b.message_id, conversationId: m.conv, rating: b.rating }).onConflictDoUpdate({ target: schema.feedback.messageId, set: { rating: b.rating } });
      return true;
    });
    if (!ok) throw new AppError("not_found", "Message not found");
    return c.body(null, 204);
  });
}

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]!);
