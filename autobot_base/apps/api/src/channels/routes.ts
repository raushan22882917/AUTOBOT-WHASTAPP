import type { Context, Hono } from "hono";
import { and, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { AppError, canPublishPublicly, randomToken } from "@agentbase/core";
import { loadSecrets, runTurn } from "@agentbase/ai";
import { schema, withTenant } from "@agentbase/db";
import { runtimeOf, type Deps } from "../deps.js";
import { audit, authorize, workspaceScope } from "../auth.js";
import { collectTurn } from "../chat.js";
import { clientIp, parseBody, parseWith, type Env } from "../http.js";
import { hit } from "../ratelimit.js";
import { ADAPTERS, twilioSignatureValid, xml, type Adapter, type ChannelRow, type Inbound } from "./adapters.js";

const uuid = z.string().uuid();
const TYPES = ["telegram", "slack", "whatsapp", "messenger", "email", "twilio_voice"] as const;
const SECRET = z.string().regex(/^[A-Z][A-Z0-9_]{1,63}$/);
const ConfigByType: Record<(typeof TYPES)[number], z.ZodTypeAny> = {
  telegram: z.object({ botTokenSecret: SECRET }),
  slack: z.object({ botTokenSecret: SECRET, signingSecret: SECRET }),
  whatsapp: z.object({ accessTokenSecret: SECRET, appSecretSecret: SECRET, phoneNumberId: z.string().regex(/^\d{5,30}$/) }),
  messenger: z.object({ pageTokenSecret: SECRET, appSecretSecret: SECRET }),
  email: z.object({ resendKeySecret: SECRET, fromAddress: z.string().email(), reviewMode: z.boolean().default(false) }),
  twilio_voice: z.object({ authTokenSecret: SECRET, voice: z.string().max(40).default("Polly.Joanna"), language: z.string().max(10).default("en-US") }),
};
const toRow = (r: typeof schema.channels.$inferSelect): ChannelRow => ({ id: r.id, workspaceId: r.workspaceId, agentId: r.agentId, type: r.type, name: r.name, config: r.config as Record<string, unknown>, webhookToken: r.webhookToken });

export function registerChannelRoutes(app: Hono<Env>, deps: Deps) {
  const ws = workspaceScope(deps); const W = "/v1/workspaces/:wid";
  const baseOf = (host: string) => deps.config.channelBases?.[host] ?? `https://${host}`;
  const secretsOf = (a: Adapter | undefined, ch: ChannelRow) => loadSecrets(deps.db, deps.config.masterKey, ch.workspaceId, (a?.secretNames(ch) ?? []).filter(Boolean));
  const hookUrl = (ch: { type: string; webhookToken: string }) => `${deps.config.publicUrl}/channels/hooks/${ch.type}/${ch.webhookToken}`;
  const event = (ch: ChannelRow, direction: "in" | "out", status: string, error?: string) =>
    withTenant(deps.db, { workspaceId: ch.workspaceId }, (tx) => tx.insert(schema.channelEvents).values({ workspaceId: ch.workspaceId, channelId: ch.id, direction, status, error: error?.slice(0, 300) ?? null })).catch(() => {});

  // ---- management
  app.get(`${W}/channels`, ws, async (c) => {
    authorize(c, "agents:read");
    const rows = await withTenant(deps.db, { workspaceId: c.get("ws")!.id }, (tx) => tx.select().from(schema.channels).orderBy(desc(schema.channels.createdAt)));
    return c.json({ data: rows.map((r) => ({ id: r.id, agentId: r.agentId, type: r.type, name: r.name, enabled: r.enabled, webhook_url: hookUrl(r), config: publicConfig(r.config as Record<string, unknown>) })) });
  });
  app.post(`${W}/channels`, ws, async (c) => {
    authorize(c, "agents:write"); authorize(c, "apikeys:manage"); const wid = c.get("ws")!.id;
    const b = await parseBody(c, z.object({ agent_id: uuid, type: z.enum(TYPES), name: z.string().trim().min(1).max(100), config: z.record(z.unknown()) }));
    const cfg = ConfigByType[b.type].safeParse(b.config);
    if (!cfg.success) throw new AppError("validation_error", "Invalid channel config", cfg.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })));
    const config = { ...(cfg.data as object), ...(b.type === "telegram" ? { webhookSecret: randomToken(24) } : {}), ...(b.type === "whatsapp" || b.type === "messenger" ? { verifyToken: randomToken(16) } : {}) };
    const row = await withTenant(deps.db, { workspaceId: wid }, async (tx) => {
      const [a] = await tx.select({ id: schema.agents.id }).from(schema.agents).where(eq(schema.agents.id, b.agent_id));
      if (!a) return null;
      const [r] = await tx.insert(schema.channels).values({ workspaceId: wid, agentId: b.agent_id, type: b.type, name: b.name, config, webhookToken: randomToken(24) }).returning();
      return r!;
    });
    if (!row) throw new AppError("not_found", "Agent not found");
    await audit(deps, wid, c.get("principal"), "channel.created", row.id, { type: b.type }, clientIp(c));
    const setup = b.type === "telegram" ? { telegram_secret_token: (config as { webhookSecret: string }).webhookSecret, note: "Call setWebhook with url and secret_token." } : b.type === "whatsapp" || b.type === "messenger" ? { verify_token: (config as { verifyToken: string }).verifyToken } : {};
    return c.json({ channel: { id: row.id, type: row.type, webhook_url: hookUrl(row), ...(b.type === "email" ? { inbound_address: `${row.webhookToken.slice(0, 12).toLowerCase()}@${process.env.EMAIL_INBOUND_DOMAIN ?? "inbound.example.com"}` } : {}) }, setup }, 201);
  });
  app.patch(`${W}/channels/:id`, ws, async (c) => {
    authorize(c, "agents:write"); const id = parseWith(uuid, c.req.param("id"));
    const b = await parseBody(c, z.object({ enabled: z.boolean().optional(), name: z.string().trim().min(1).max(100).optional() }));
    const [r] = await withTenant(deps.db, { workspaceId: c.get("ws")!.id }, (tx) => tx.update(schema.channels).set(b).where(eq(schema.channels.id, id)).returning({ id: schema.channels.id, enabled: schema.channels.enabled }));
    if (!r) throw new AppError("not_found", "Channel not found");
    return c.json({ channel: r });
  });
  app.delete(`${W}/channels/:id`, ws, async (c) => {
    authorize(c, "agents:write");
    const r = await withTenant(deps.db, { workspaceId: c.get("ws")!.id }, (tx) => tx.delete(schema.channels).where(eq(schema.channels.id, parseWith(uuid, c.req.param("id")))).returning({ id: schema.channels.id }));
    if (!r[0]) throw new AppError("not_found", "Channel not found");
    return c.body(null, 204);
  });
  app.get(`${W}/channels/:id/events`, ws, async (c) => {
    authorize(c, "audit:read");
    const rows = await withTenant(deps.db, { workspaceId: c.get("ws")!.id }, (tx) => tx.select().from(schema.channelEvents).where(eq(schema.channelEvents.channelId, parseWith(uuid, c.req.param("id")))).orderBy(desc(schema.channelEvents.createdAt)).limit(100));
    return c.json({ data: rows });
  });

  // ---- shared pipeline: normalized inbound -> same runtime as every other surface -> outbound
  async function findChannel(type: string, token: string): Promise<ChannelRow | null> {
    if (!/^[\w-]{20,64}$/.test(token)) return null;
    const r = (await deps.db.execute(sql`SELECT channel_id, ws_id FROM channel_by_token(${type}, ${token})`)) as unknown as { channel_id: string; ws_id: string }[];
    if (!r[0]) return null;
    const [row] = await withTenant(deps.db, { workspaceId: r[0].ws_id }, (tx) => tx.select().from(schema.channels).where(eq(schema.channels.id, r[0]!.channel_id)));
    return row ? toRow(row) : null;
  }

  async function threadFor(ch: ChannelRow, inb: Inbound) {
    return withTenant(deps.db, { workspaceId: ch.workspaceId }, async (tx) => {
      const [t] = await tx.select().from(schema.channelThreads).where(and(eq(schema.channelThreads.channelId, ch.id), eq(schema.channelThreads.externalId, inb.threadId)));
      if (t) return t;
      const ext = `${ch.type}:${inb.userId}`;
      const [ct] = await tx.insert(schema.contacts).values({ workspaceId: ch.workspaceId, externalId: ext, name: inb.userName ?? null, email: ch.type === "email" ? inb.userId : null, attributes: { channel: ch.type } })
        .onConflictDoUpdate({ target: [schema.contacts.workspaceId, schema.contacts.externalId], targetWhere: sql`external_id IS NOT NULL`, set: { updatedAt: new Date() } }).returning({ id: schema.contacts.id });
      return { conversationId: null as string | null, contactId: ct!.id, meta: {} as Record<string, unknown>, id: null as string | null };
    });
  }

  async function processInbound(ch: ChannelRow, adapter: Adapter, inb: Inbound): Promise<string> {
    const [gate] = await withTenant(deps.db, { workspaceId: ch.workspaceId }, (tx) => tx.select({ published: schema.agents.published, plan: schema.workspaces.plan, planStatus: schema.workspaces.planStatus, slug: schema.workspaces.slug }).from(schema.agents).innerJoin(schema.workspaces, eq(schema.workspaces.id, schema.agents.workspaceId)).where(eq(schema.agents.id, ch.agentId)));
    if (!gate?.published || !canPublishPublicly(gate, deps.config.complimentarySlugs)) { await event(ch, "in", "agent_unpublished"); return ""; } // channels only answer for published agents on paid workspaces
    const secrets = await secretsOf(adapter, ch);
    const t = await threadFor(ch, inb);
    const existingConv = "channelId" in t ? (t as { conversationId: string }).conversationId : null;
    const contactId = "contactId" in t ? (t as { contactId: string | null }).contactId : (await withTenant(deps.db, { workspaceId: ch.workspaceId }, (tx) => tx.select({ c: schema.conversations.contactId }).from(schema.conversations).where(eq(schema.conversations.id, existingConv!))))[0]?.c ?? null;
    const r = await collectTurn(runTurn(runtimeOf(deps), { workspaceId: ch.workspaceId, agentId: ch.agentId, message: inb.text, channel: ch.type, conversationId: existingConv, contactId, metadata: { thread: inb.threadId } }));
    if (!existingConv && r.conversation_id) {
      await withTenant(deps.db, { workspaceId: ch.workspaceId }, (tx) => tx.insert(schema.channelThreads).values({ workspaceId: ch.workspaceId, channelId: ch.id, externalId: inb.threadId, externalUser: inb.userId, conversationId: r.conversation_id, meta: inb.meta ?? {} }).onConflictDoNothing());
    }
    const reply = r.message.content.trim();
    if (!reply || r.error) { await event(ch, "in", r.error ? "error" : "no_reply", r.error?.message); return reply; }
    if (ch.type === "email" && ch.config.reviewMode) { // human review: park the draft on a ticket instead of sending
      const { escalateConversation } = await import("@agentbase/ai");
      const tk = await escalateConversation(deps.db, { workspaceId: ch.workspaceId, agentId: ch.agentId, conversationId: r.conversation_id }, "Email draft awaiting review", 240);
      await withTenant(deps.db, { workspaceId: ch.workspaceId }, (tx) => tx.insert(schema.ticketNotes).values({ workspaceId: ch.workspaceId, ticketId: tk.ticketId, body: `DRAFT REPLY (not sent):\n${reply}` }));
      await event(ch, "out", "held_for_review"); return reply;
    }
    try { await adapter.send({ channel: ch, secrets, threadId: inb.threadId, userId: inb.userId, text: reply, meta: inb.meta ?? {}, baseOf, fetchOpts: deps.config.channelFetch }); await event(ch, "out", "sent"); }
    catch (e) { await event(ch, "out", "error", (e as Error).message); }
    return reply;
  }

  /** Delivers a human agent's reply into the customer's original channel. Called by the helpdesk. */
  deps.deliverToChannel = async (wid: string, conversationId: string, text: string) => {
    const th = await withTenant(deps.db, { workspaceId: wid }, async (tx) => {
      const [t] = await tx.select().from(schema.channelThreads).where(eq(schema.channelThreads.conversationId, conversationId));
      if (!t) return null;
      const [ch] = await tx.select().from(schema.channels).where(eq(schema.channels.id, t.channelId));
      return ch ? { t, ch: toRow(ch) } : null;
    });
    if (!th) return false;
    const adapter = ADAPTERS[th.ch.type]; if (!adapter) return false;
    await adapter.send({ channel: th.ch, secrets: await secretsOf(adapter, th.ch), threadId: th.t.externalId, userId: th.t.externalUser, text, meta: th.t.meta as Record<string, unknown>, baseOf, fetchOpts: deps.config.channelFetch });
    await event(th.ch, "out", "sent_human");
    return true;
  };

  const handle = async (c: Context<Env>, ch: ChannelRow, adapter: Adapter, raw: string, payload: unknown) => {
    const inbound = adapter.parse(payload, ch);
    const run = async () => {
      for (const m of inbound) {
        if (m.messageId && !(await deps.redis.set(`chdup:${ch.id}:${m.messageId}`, "1", "EX", 3600, "NX"))) continue; // provider retries
        await processInbound(ch, adapter, m).catch((e) => event(ch, "in", "error", (e as Error).message));
      }
    };
    if (deps.config.channelSync) await run(); else void run();
    void raw; return c.json({ ok: true });
  };

  // Meta (WhatsApp/Messenger) subscription handshake
  app.get("/channels/hooks/:type/:token", async (c) => {
    const type = c.req.param("type");
    if (type !== "whatsapp" && type !== "messenger") throw new AppError("not_found", "Not found");
    const ch = await findChannel(type, c.req.param("token"));
    if (!ch || c.req.query("hub.mode") !== "subscribe" || c.req.query("hub.verify_token") !== ch.config.verifyToken) throw new AppError("forbidden", "Verification failed");
    return c.text(c.req.query("hub.challenge") ?? "");
  });

  app.post("/channels/hooks/:type/:token", async (c) => {
    const type = c.req.param("type");
    const ch = await findChannel(type, c.req.param("token"));
    if (!ch) throw new AppError("not_found", "Unknown channel"); // same response for bad type/token
    await hit(deps.redis, `chhook:${ch.id}`, 300, 60);
    const raw = await c.req.text();
    if (raw.length > 1_000_000) throw new AppError("validation_error", "Payload too large");

    if (type === "twilio_voice") return voice(c, ch, raw);
    const adapter = ADAPTERS[type]; if (!adapter) throw new AppError("not_found", "Unknown channel");
    const secrets = await secretsOf(adapter, ch);
    if (!adapter.verify({ headers: c.req.raw.headers, raw, url: c.req.url, query: new URL(c.req.url).searchParams }, ch, secrets)) { await event(ch, "in", "bad_signature"); throw new AppError("unauthenticated", "Invalid signature"); }
    let payload: unknown; try { payload = JSON.parse(raw || "{}"); } catch { throw new AppError("validation_error", "Invalid JSON"); }
    if (type === "slack" && (payload as { type?: string }).type === "url_verification") return c.json({ challenge: (payload as { challenge: string }).challenge });
    return handle(c, ch, adapter, raw, payload);
  });

  // ---- Voice via Twilio <Gather input="speech"> (Twilio performs STT/TTS; this is not WebRTC)
  async function voice(c: Context<Env>, ch: ChannelRow, raw: string) {
    const params = Object.fromEntries(new URLSearchParams(raw)) as Record<string, string>;
    const secrets = await loadSecrets(deps.db, deps.config.masterKey, ch.workspaceId, [ch.config.authTokenSecret]);
    const url = `${deps.config.publicUrl}${new URL(c.req.url).pathname}`;
    if (!twilioSignatureValid(secrets[ch.config.authTokenSecret] ?? "\0", url + (new URL(c.req.url).search || ""), params, c.req.header("x-twilio-signature") ?? "")) { await event(ch, "in", "bad_signature"); throw new AppError("unauthenticated", "Invalid signature"); }
    const lang = String(ch.config.language ?? "en-US"); const voiceName = String(ch.config.voice ?? "Polly.Joanna");
    const gather = (say: string) => `<Gather input="speech" language="${xml(lang)}" speechTimeout="auto" action="${xml(url)}" method="POST"><Say voice="${xml(voiceName)}" language="${xml(lang)}">${xml(say)}</Say></Gather><Say voice="${xml(voiceName)}">I didn't hear anything. Goodbye.</Say><Hangup/>`;
    const twiml = (body: string) => c.body(`<?xml version="1.0" encoding="UTF-8"?><Response>${body}</Response>`, 200, { "content-type": "text/xml; charset=utf-8" });
    const callSid = params.CallSid ?? "";
    if (!/^CA[0-9a-f]{32}$/i.test(callSid) && !callSid) throw new AppError("validation_error", "Missing CallSid");

    if (params.CallStatus === "completed") { // status callback -> summary event
      const conv = await withTenant(deps.db, { workspaceId: ch.workspaceId }, (tx) => tx.select({ id: schema.channelThreads.conversationId }).from(schema.channelThreads).where(and(eq(schema.channelThreads.channelId, ch.id), eq(schema.channelThreads.externalId, callSid))));
      if (conv[0]) {
        const msgs = await withTenant(deps.db, { workspaceId: ch.workspaceId }, (tx) => tx.select({ role: schema.messages.role, content: schema.messages.content }).from(schema.messages).where(eq(schema.messages.conversationId, conv[0]!.id)).orderBy(schema.messages.createdAt));
        const first = msgs.find((m) => m.role === "user")?.content ?? "";
        await deps.emit?.("call.summary", ch.workspaceId, { conversation_id: conv[0].id, call_sid: callSid, from: params.From ?? null, duration_s: Number(params.CallDuration ?? 0), turns: msgs.filter((m) => m.role === "user").length, summary: `Caller asked: ${first.slice(0, 200)}` });
        await withTenant(deps.db, { workspaceId: ch.workspaceId }, (tx) => tx.update(schema.conversations).set({ status: "closed", endedAt: new Date() }).where(and(eq(schema.conversations.id, conv[0]!.id), sql`status <> 'handoff'`)));
      }
      return c.body(null, 204);
    }
    const speech = (params.SpeechResult ?? "").trim();
    if (!speech) {
      const [a] = await withTenant(deps.db, { workspaceId: ch.workspaceId }, (tx) => tx.select({ config: schema.agents.config }).from(schema.agents).where(eq(schema.agents.id, ch.agentId)));
      return twiml(gather(String((a?.config as { greeting?: string })?.greeting ?? "Hello! How can I help you today?")));
    }
    const adapter: Adapter = { secretNames: () => [], verify: () => true, parse: () => [], send: async () => {} };
    const reply = await processInbound(ch, adapter, { threadId: callSid, userId: params.From ?? "caller", text: speech, messageId: `${callSid}:${params.SequenceNumber ?? Date.now()}` });
    return twiml(reply ? gather(reply.replace(/\[\d+\]/g, "").slice(0, 1500)) : `<Say voice="${xml(voiceName)}">Connecting you to a team member. Goodbye.</Say><Hangup/>`);
  }
}

function publicConfig(c: Record<string, unknown>) {
  const { webhookSecret: _w, verifyToken: _v, ...rest } = c as Record<string, unknown>; void _w; void _v;
  return rest;
}
