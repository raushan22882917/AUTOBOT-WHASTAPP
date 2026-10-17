/* eslint-disable @typescript-eslint/no-explicit-any */
import { createHmac } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { Redis } from "ioredis";
import { sql } from "drizzle-orm";
import { createDb, withTenant } from "@agentbase/db";
import { appUrlFrom, resetDb } from "@agentbase/db/testing";
import { hashingEmbedder, processSource } from "@agentbase/ingest";
import { registryFromEnv } from "@agentbase/ai";
import { createApp } from "./app.js";

const ORIGIN = "http://web.test"; const PUBLIC = "http://api.test";
const { db, close } = createDb(appUrlFrom(), { max: 6 });
const redis = new Redis(process.env.REDIS_URL ?? "redis://localhost:6379");
const pending: Promise<unknown>[] = [];
const out: { path: string; headers: Record<string, any>; body: any }[] = [];  
const emitted: { event: string; payload: any }[] = [];  
let srv: Server; let app: ReturnType<typeof createApp>;
type Json = Record<string, any>;  

async function call(method: string, path: string, o: { body?: unknown; cookie?: string; raw?: string; headers?: Record<string, string> } = {}) {
  const headers: Record<string, string> = { "x-forwarded-for": "5.5.5.5", ...(o.raw === undefined ? { "content-type": "application/json" } : {}), ...(o.headers ?? {}) };
  if (o.cookie) { headers.cookie = o.cookie; headers.origin = ORIGIN; }
  const res = await app.request(path, { method, headers, body: o.raw ?? (o.body === undefined ? undefined : JSON.stringify(o.body)) });
  const text = await res.text(); let json: Json = {}; try { json = text ? JSON.parse(text) : {}; } catch { /* xml/plain */ }
  return { status: res.status, json, text, cookie: res.headers.get("set-cookie")?.split(";")[0] };
}
const hex = (algo: string, key: string, data: string) => createHmac(algo, key).update(data).digest("hex");


async function goPublic(db_: any, wid: string, aid: string, base: string, cookie: string) {
  await withTenant(db_, { workspaceId: wid }, (tx) => tx.execute(sql`UPDATE workspaces SET plan = 'standard' WHERE id = ${wid}::uuid`));
  const r = await app.request(`${base}/agents/${aid}/publish`, { method: "POST", headers: { cookie, origin: ORIGIN } });
  if (r.status !== 200) throw new Error("publish failed " + r.status);
}

let n = 0;
async function setup(handoff: object = {}) {
  const cookie = (await call("POST", "/v1/auth/signup", { body: { email: `ch${++n}@example.com`, password: "correct-horse-battery" } })).cookie!;
  const wid = (await call("POST", "/v1/workspaces", { cookie, body: { name: "W", slug: `chan-ws-${n}` } })).json.workspace.id as string;
  const aid = (await call("POST", `/v1/workspaces/${wid}/agents`, { cookie, body: { name: "Omni" } })).json.agent.id as string;
  const b = `/v1/workspaces/${wid}`;
  await call("PATCH", `${b}/agents/${aid}`, { cookie, body: { config: { handoff, greeting: "Welcome to Omni support." } } });
  await call("POST", `${b}/agents/${aid}/sources`, { cookie, body: { type: "text", title: "KB", text: "Our support hours are nine to five on weekdays, and refunds take five business days." } });
  await Promise.all(pending.splice(0));
  await goPublic(db, wid, aid, b, cookie);
  const secret = (name: string, value: string) => call("POST", `${b}/secrets`, { cookie, body: { name, value } });
  const channel = async (type: string, config: object): Promise<Json> => { const r = await call("POST", `${b}/channels`, { cookie, body: { agent_id: aid, type, name: type, config } }); expect(r.status, JSON.stringify(r.json)).toBe(201); return { ...(r.json as Json), path: new URL(r.json.channel.webhook_url).pathname, token: r.json.channel.webhook_url.split("/").pop() as string }; };
  return { cookie, wid, aid, b, secret, channel };
}

beforeAll(async () => {
  await resetDb();
  srv = createServer((req, res) => { let b = ""; req.on("data", (c) => (b += c)); req.on("end", () => { let body: any = b; try { body = JSON.parse(b); } catch { /* keep */ } out.push({ path: req.url!, headers: req.headers, body }); res.writeHead(200, { "content-type": "application/json" }); res.end('{"ok":true}'); }); });
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
  const base = `http://localhost:${(srv.address() as AddressInfo).port}`;
  app = createApp({
    db, redis, mailer: { async send() {} }, embedder: hashingEmbedder, providers: registryFromEnv({}),
    jobs: { async enqueue(_n, d) { pending.push(processSource({ db, embedder: hashingEmbedder }, d.workspaceId, d.sourceId)); } },
    emit: async (event, _w, payload) => { emitted.push({ event, payload }); },
    config: { webOrigin: ORIGIN, secureCookies: false, apiKeyRatePerMin: 600, signingKey: "test-signing-key-test-signing-key-123", masterKey: Buffer.alloc(32, 5), publicUrl: PUBLIC, channelSync: true,
      channelBases: Object.fromEntries(["api.telegram.org", "slack.com", "graph.facebook.com", "api.resend.com"].map((h) => [h, base])),
      channelFetch: { allowPrivateHosts: ["localhost"], resolver: async () => [{ address: "127.0.0.1", family: 4 }] } },
  });
});
beforeEach(async () => { await redis.flushdb(); out.length = 0; emitted.length = 0; });
afterAll(async () => { srv.close(); await close(); redis.disconnect(); });

describe("Telegram", () => {
  it("authenticates, answers from the knowledge base, dedupes retries, ignores bots", async () => {
    const t = await setup(); await t.secret("TG_TOKEN", "123:abc");
    const ch = await t.channel("telegram", { botTokenSecret: "TG_TOKEN" });
    const upd = (id: number, extra: object = {}) => ({ update_id: id, message: { chat: { id: 77 }, from: { id: 5, first_name: "Ann" }, text: "When is support open? refunds?", ...extra } });
    const good = { "x-telegram-bot-api-secret-token": ch.setup.telegram_secret_token };
    expect((await call("POST", ch.path, { body: upd(1), headers: { "x-telegram-bot-api-secret-token": "wrong" } })).status).toBe(401);
    expect(out).toHaveLength(0);
    expect((await call("POST", ch.path, { body: upd(1), headers: good })).status).toBe(200);
    expect(out[0]).toMatchObject({ path: "/bot123:abc/sendMessage", body: { chat_id: "77" } }); expect(out[0]!.body.text).toMatch(/nine to five|five business days/);
    await call("POST", ch.path, { body: upd(1), headers: good }); expect(out).toHaveLength(1); // duplicate update_id
    await call("POST", ch.path, { body: upd(2, { from: { id: 9, is_bot: true } }), headers: good }); expect(out).toHaveLength(1);
    await call("POST", ch.path, { body: upd(3), headers: good });
    const convs = (await call("GET", `${t.b}/conversations?channel=telegram`, { cookie: t.cookie })).json.data;
    expect(convs).toHaveLength(1); // same chat -> same conversation
    expect((await call("POST", "/channels/hooks/telegram/does-not-exist-token-xxxx", { body: upd(9) })).status).toBe(404);
    const contacts = (await call("GET", `${t.b}/contacts`, { cookie: t.cookie })).json.data; expect(contacts[0]).toMatchObject({ externalId: "telegram:5", name: "Ann" });
  });
  it("delivers a human agent's reply into the Telegram chat after handoff", async () => {
    const t = await setup(); await t.secret("TG_TOKEN", "123:abc");
    const ch = await t.channel("telegram", { botTokenSecret: "TG_TOKEN" });
    const h = { "x-telegram-bot-api-secret-token": ch.setup.telegram_secret_token };
    await call("POST", ch.path, { headers: h, body: { update_id: 10, message: { chat: { id: 88 }, from: { id: 6 }, text: "I need to speak to a real person" } } });
    expect(out[0]!.body.text).toMatch(/connecting you/i); out.length = 0;
    const cid = (await call("GET", `${t.b}/conversations?channel=telegram`, { cookie: t.cookie })).json.data[0].id;
    await call("POST", `${t.b}/conversations/${cid}/human-reply`, { cookie: t.cookie, body: { text: "Hi Ann, it's Sam." } });
    expect(out[0]).toMatchObject({ path: "/bot123:abc/sendMessage", body: { chat_id: "88", text: "Hi Ann, it's Sam." } });
    await call("POST", ch.path, { headers: h, body: { update_id: 11, message: { chat: { id: 88 }, from: { id: 6 }, text: "thanks" } } });
    expect(out).toHaveLength(1); // agent stays quiet while a human owns the thread
  });
});

describe("Slack", () => {
  const sign = (secret: string, body: string, ts = Math.floor(Date.now() / 1000)) => ({ "x-slack-request-timestamp": String(ts), "x-slack-signature": `v0=${hex("sha256", secret, `v0:${ts}:${body}`)}` });
  it("verifies signatures (with replay protection), handles the URL challenge, replies in-thread, ignores bots", async () => {
    const t = await setup(); await t.secret("SLACK_BOT", "xoxb-1"); await t.secret("SLACK_SIGN", "signing-secret");
    const ch = await t.channel("slack", { botTokenSecret: "SLACK_BOT", signingSecret: "SLACK_SIGN" });
    const post = (body: object, headers: Record<string, string>) => { const raw = JSON.stringify(body); return call("POST", ch.path, { raw, headers: { "content-type": "application/json", ...headers } }); };
    const ch1 = JSON.stringify({ type: "url_verification", challenge: "abc123" });
    expect((await call("POST", ch.path, { raw: ch1, headers: { "content-type": "application/json", ...sign("signing-secret", ch1) } })).json.challenge).toBe("abc123");
    const ev = { type: "event_callback", event_id: "Ev1", event: { type: "message", channel: "C1", user: "U1", text: "<@UBOT> what are your support hours?", ts: "1700000000.0001" } };
    const raw = JSON.stringify(ev);
    expect((await call("POST", ch.path, { raw, headers: { "content-type": "application/json", ...sign("wrong", raw) } })).status).toBe(401);
    expect((await call("POST", ch.path, { raw, headers: { "content-type": "application/json", ...sign("signing-secret", raw, Math.floor(Date.now() / 1000) - 3600) } })).status).toBe(401); // replay
    expect((await post(ev, sign("signing-secret", raw))).status).toBe(200);
    expect(out[0]).toMatchObject({ path: "/api/chat.postMessage", headers: { authorization: "Bearer xoxb-1" }, body: { channel: "C1", thread_ts: "1700000000.0001" } });
    expect(out[0]!.body.text).toMatch(/nine to five/);
    out.length = 0;
    const bot = { ...ev, event_id: "Ev2", event: { ...ev.event, bot_id: "B1" } }; await post(bot, sign("signing-secret", JSON.stringify(bot))); expect(out).toHaveLength(0);
  });
});

describe("WhatsApp & Messenger (Meta)", () => {
  it("completes the subscription handshake, verifies HMAC, and replies", async () => {
    const t = await setup(); await t.secret("WA_TOKEN", "EAAtoken"); await t.secret("WA_APP_SECRET", "appsecret");
    const ch = await t.channel("whatsapp", { accessTokenSecret: "WA_TOKEN", appSecretSecret: "WA_APP_SECRET", phoneNumberId: "1234567890" });
    expect((await call("GET", `${ch.path}?hub.mode=subscribe&hub.verify_token=nope&hub.challenge=999`)).status).toBe(403);
    expect((await call("GET", `${ch.path}?hub.mode=subscribe&hub.verify_token=${ch.setup.verify_token}&hub.challenge=999`)).text).toBe("999");
    const body = { entry: [{ changes: [{ value: { contacts: [{ wa_id: "9198", profile: { name: "Ravi" } }], messages: [{ from: "9198", id: "wamid.1", type: "text", text: { body: "how long do refunds take?" } }] } }] }] };
    const raw = JSON.stringify(body);
    expect((await call("POST", ch.path, { raw, headers: { "content-type": "application/json", "x-hub-signature-256": "sha256=deadbeef" } })).status).toBe(401);
    expect((await call("POST", ch.path, { raw, headers: { "content-type": "application/json", "x-hub-signature-256": `sha256=${hex("sha256", "appsecret", raw)}` } })).status).toBe(200);
    expect(out[0]).toMatchObject({ path: "/v20.0/1234567890/messages", headers: { authorization: "Bearer EAAtoken" }, body: { messaging_product: "whatsapp", to: "9198" } });
    expect(out[0]!.body.text.body).toMatch(/five business days/);
  });
  it("handles Messenger text messages and ignores echoes", async () => {
    const t = await setup(); await t.secret("PAGE_TOKEN", "pagetok"); await t.secret("FB_SECRET", "fbsecret");
    const ch = await t.channel("messenger", { pageTokenSecret: "PAGE_TOKEN", appSecretSecret: "FB_SECRET" });
    const send = (m: object) => { const raw = JSON.stringify({ entry: [{ messaging: [m] }] }); return call("POST", ch.path, { raw, headers: { "content-type": "application/json", "x-hub-signature-256": `sha256=${hex("sha256", "fbsecret", raw)}` } }); };
    await send({ sender: { id: "u1" }, message: { mid: "m1", text: "when are you open? support hours" } });
    expect(out[0]).toMatchObject({ path: "/v20.0/me/messages", body: { recipient: { id: "u1" } } });
    out.length = 0; await send({ sender: { id: "u1" }, message: { mid: "m2", text: "echo", is_echo: true } }); expect(out).toHaveLength(0);
  });
});

describe("Email", () => {
  it("threads replies, strips quoted history, and replies with proper headers", async () => {
    const t = await setup(); await t.secret("RESEND_KEY", "re_123");
    const ch = await t.channel("email", { resendKeySecret: "RESEND_KEY", fromAddress: "support@acme.test" });
    expect(ch.channel.inbound_address).toMatch(/@/);
    await call("POST", ch.path, { body: { from: "Ann <ann@example.com>", subject: "Refund question", text: "How long do refunds take?\n\nOn Mon, Bob wrote:\n> old stuff", messageId: "<m1@mail>" } });
    expect(out[0]).toMatchObject({ path: "/emails", headers: { authorization: "Bearer re_123" }, body: { from: "support@acme.test", to: ["ann@example.com"], subject: "Re: Refund question" } });
    expect(out[0]!.body.headers["In-Reply-To"]).toBe("<m1@mail>"); expect(out[0]!.body.text).toMatch(/five business days/);
    await call("POST", ch.path, { body: { from: "ann@example.com", subject: "RE: Refund question", text: "And support hours?", messageId: "<m2@mail>" } });
    expect((await call("GET", `${t.b}/conversations?channel=email`, { cookie: t.cookie })).json.data).toHaveLength(1); // same thread
  });
  it("holds drafts for human review when reviewMode is on, and sends the human's reply", async () => {
    const t = await setup(); await t.secret("RESEND_KEY", "re_123");
    const ch = await t.channel("email", { resendKeySecret: "RESEND_KEY", fromAddress: "support@acme.test", reviewMode: true });
    await call("POST", ch.path, { body: { from: "ann@example.com", subject: "Hours", text: "What are your support hours?", messageId: "<h1@mail>" } });
    expect(out).toHaveLength(0);
    const tk = (await call("GET", `${t.b}/tickets`, { cookie: t.cookie })).json.data[0];
    const detail = (await call("GET", `${t.b}/tickets/${tk.id}`, { cookie: t.cookie })).json;
    expect(detail.notes[0].body).toMatch(/DRAFT REPLY/);
    await call("POST", `${t.b}/conversations/${tk.conversation_id}/human-reply`, { cookie: t.cookie, body: { text: "We're open nine to five." } });
    expect(out[0]).toMatchObject({ path: "/emails", body: { to: ["ann@example.com"], text: "We're open nine to five." } });
  });
});

describe("Voice (Twilio speech webhooks)", () => {
  const twilioSig = (token: string, url: string, params: Record<string, string>) => createHmac("sha1", token).update(url + Object.keys(params).sort().map((k) => k + params[k]).join("")).digest("base64");
  it("validates signatures, greets, answers speech turns with TwiML, and emits a call summary", async () => {
    const t = await setup(); await t.secret("TW_AUTH", "twilio-auth-token");
    const ch = await t.channel("twilio_voice", { authTokenSecret: "TW_AUTH" });
    const sid = "CA" + "a".repeat(32);
    const post = (params: Record<string, string>, sig?: string) => call("POST", ch.path, { raw: new URLSearchParams(params).toString(), headers: { "content-type": "application/x-www-form-urlencoded", "x-twilio-signature": sig ?? twilioSig("twilio-auth-token", PUBLIC + ch.path, params) } });
    expect((await post({ CallSid: sid, From: "+15551234" }, "bad")).status).toBe(401);
    const hello = await post({ CallSid: sid, From: "+15551234" });
    expect(hello.text).toContain("<Gather input=\"speech\""); expect(hello.text).toContain("Welcome to Omni support.");
    const turn = await post({ CallSid: sid, From: "+15551234", SpeechResult: "what are your support hours", SequenceNumber: "1" });
    expect(turn.text).toMatch(/<Say[^>]*>[^<]*nine to five/); expect(turn.text).toContain("<Gather");
    expect(turn.text).not.toMatch(/\[\d\]/);
    const done = await post({ CallSid: sid, From: "+15551234", CallStatus: "completed", CallDuration: "42" });
    expect(done.status).toBe(204);
    expect(emitted.find((e) => e.event === "call.summary")?.payload).toMatchObject({ call_sid: sid, duration_s: 42, turns: 1 });
  });
});

describe("channel management", () => {
  it("never returns provider secrets, validates configs, and enforces tenancy", async () => {
    const a = await setup(), b = await setup(); await a.secret("TG_TOKEN", "123:abc");
    expect((await call("POST", `${a.b}/channels`, { cookie: a.cookie, body: { agent_id: a.aid, type: "telegram", name: "x", config: {} } })).status).toBe(400);
    expect((await call("POST", `${a.b}/channels`, { cookie: a.cookie, body: { agent_id: b.aid, type: "telegram", name: "x", config: { botTokenSecret: "TG_TOKEN" } } })).status).toBe(404);
    const ch = await a.channel("telegram", { botTokenSecret: "TG_TOKEN" });
    const list = await call("GET", `${a.b}/channels`, { cookie: a.cookie });
    expect(JSON.stringify(list.json)).not.toContain(ch.setup.telegram_secret_token); expect(list.json.data[0].webhook_url).toContain(ch.token);
    expect((await call("GET", `${b.b}/channels`, { cookie: b.cookie })).json.data).toHaveLength(0);
    expect((await call("PATCH", `${a.b}/channels/${ch.channel.id}`, { cookie: a.cookie, body: { enabled: false } })).status).toBe(200);
    expect((await call("POST", ch.path, { body: {}, headers: {} })).status).toBe(404); // disabled channels vanish
  });
});
