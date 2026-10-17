import { createHmac } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { Redis } from "ioredis";
import { sql } from "drizzle-orm";
import { createDb, withTenant } from "@agentbase/db";
import { appUrlFrom, resetDb } from "@agentbase/db/testing";
import { hashingEmbedder, processSource } from "@agentbase/ingest";
import { registryFromEnv } from "@agentbase/ai";
import { createApp } from "./app.js";

const ORIGIN = "http://web.test";
const { db, close } = createDb(appUrlFrom(), { max: 5 });
const redis = new Redis(process.env.REDIS_URL ?? "redis://localhost:6379");
const pending: Promise<unknown>[] = [];
const app = createApp({
  db, redis, mailer: { async send() {} }, embedder: hashingEmbedder, providers: registryFromEnv({}),
  jobs: { async enqueue(_n, d) { pending.push(processSource({ db, embedder: hashingEmbedder }, d.workspaceId, d.sourceId)); } },
  config: { webOrigin: ORIGIN, secureCookies: false, apiKeyRatePerMin: 600, signingKey: "test-signing-key-test-signing-key-123", masterKey: Buffer.alloc(32, 7), publicUrl: "http://api.test" },
});
type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
async function call(method: string, path: string, o: { body?: unknown; cookie?: string; bearer?: string; ip?: string } = {}) {
  const headers: Record<string, string> = { "content-type": "application/json", "x-forwarded-for": o.ip ?? "9.9.9.9" };
  if (o.cookie) { headers.cookie = o.cookie; headers.origin = ORIGIN; }
  if (o.bearer) headers.authorization = `Bearer ${o.bearer}`;
  const res = await app.request(path, { method, headers, body: o.body === undefined ? undefined : JSON.stringify(o.body) });
  const text = await res.text(); let json: Json = {}; try { json = text ? JSON.parse(text) : {}; } catch { /* html/sse */ }
  return { status: res.status, json, text, res, cookie: res.headers.get("set-cookie")?.split(";")[0] };
}
const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
const jwt = (secret: string, payload: object, alg = "HS256") => { const h = b64({ alg, typ: "JWT" }), p = b64(payload); return `${h}.${p}.${createHmac("sha256", secret).update(`${h}.${p}`).digest("base64url")}`; };


async function goPublic(db_: typeof db, wid: string, aid: string, base: string, cookie: string) {
  await withTenant(db_, { workspaceId: wid }, (tx) => tx.execute(sql`UPDATE workspaces SET plan = 'standard' WHERE id = ${wid}::uuid`));
  const r = await app.request(`${base}/agents/${aid}/publish`, { method: "POST", headers: { cookie, origin: ORIGIN } });
  if (r.status !== 200) throw new Error("publish failed " + r.status);
}

let n = 0;
async function setup(config: object = {}) {
  const su = await call("POST", "/v1/auth/signup", { body: { email: `p${++n}@example.com`, password: "correct-horse-battery" } });
  const cookie = su.cookie!;
  const wid = (await call("POST", "/v1/workspaces", { cookie, body: { name: "W", slug: `pub-ws-${n}` } })).json.workspace.id as string;
  const agent = (await call("POST", `/v1/workspaces/${wid}/agents`, { cookie, body: { name: "Pub" } })).json.agent;
  await call("PATCH", `/v1/workspaces/${wid}/agents/${agent.id}`, { cookie, body: { config } });
  await call("POST", `/v1/workspaces/${wid}/agents/${agent.id}/sources`, { cookie, body: { type: "text", title: "Policies", text: "Refunds are available within thirty days of purchase for unused items." } });
  await Promise.all(pending.splice(0));
  await goPublic(db, wid, agent.id as string, `/v1/workspaces/${wid}`, cookie);
  return { cookie, wid, aid: agent.id as string, key: agent.publicKey as string, base: `/v1/workspaces/${wid}` };
}
const events = (text: string) => [...text.matchAll(/event: (\S+)\ndata: (.*)/g)].map((m) => ({ type: m[1]!, data: JSON.parse(m[2]!) }));

beforeAll(async () => { await resetDb(); });
beforeEach(async () => { await redis.flushdb(); });
afterAll(async () => { await close(); redis.disconnect(); });

describe("public widget API", () => {
  it("serves config, creates sessions and streams chat with persistence + restore", async () => {
    const t = await setup({ greeting: "Welcome!", suggestedQuestions: ["Refunds?"], theme: { title: "Help" } });
    const cfg = await call("GET", `/public/agents/${t.key}/config`);
    expect(cfg.json).toMatchObject({ greeting: "Welcome!", suggestedQuestions: ["Refunds?"], theme: { title: "Help" } });
    expect(JSON.stringify(cfg.json)).not.toMatch(/identity|instructions|secret/i);
    const s = await call("POST", `/public/agents/${t.key}/session`, { body: {} });
    const chat = await call("POST", `/public/agents/${t.key}/chat`, { bearer: s.json.session, body: { message: "What is the refund window?" } });
    const ev = events(chat.text);
    expect(ev.at(-1)!.type).toBe("finish");
    expect(ev.filter((e) => e.type === "text-delta").map((e) => e.data.text).join("")).toMatch(/thirty days/);
    const restored = await call("GET", `/public/agents/${t.key}/conversation`, { bearer: s.json.session });
    expect(restored.json.messages.map((m: Json) => m.role)).toEqual(["user", "assistant"]);
    const aMsg = restored.json.messages[1];
    expect((await call("POST", `/public/agents/${t.key}/feedback`, { bearer: s.json.session, body: { message_id: aMsg.id, rating: 1 } })).status).toBe(204);
  });

  it("rejects bad/forged/expired sessions and cross-agent or cross-visitor access", async () => {
    const a = await setup(), b = await setup();
    expect((await call("POST", `/public/agents/${a.key}/chat`, { body: { message: "hi" } })).status).toBe(401);
    expect((await call("POST", `/public/agents/${a.key}/chat`, { bearer: "x.y", body: { message: "hi" } })).status).toBe(401);
    const sa = (await call("POST", `/public/agents/${a.key}/session`, { body: {} })).json.session;
    expect((await call("POST", `/public/agents/${b.key}/chat`, { bearer: sa, body: { message: "hi" } })).status).toBe(401); // session bound to agent a
    const tampered = sa.replace(/.$/, (c: string) => (c === "A" ? "B" : "A"));
    expect((await call("POST", `/public/agents/${a.key}/chat`, { bearer: tampered, body: { message: "hi" } })).status).toBe(401);
    const first = await call("POST", `/public/agents/${a.key}/chat`, { bearer: sa, body: { message: "refund window?" } });
    const convId = events(first.text)[0]!.data.conversationId;
    const other = (await call("POST", `/public/agents/${a.key}/session`, { body: {} })).json.session; // different visitor
    expect((await call("POST", `/public/agents/${a.key}/chat`, { bearer: other, body: { message: "hi", conversation_id: convId } })).status).toBe(404);
    expect((await call("GET", "/public/agents/not-a-key/config")).status).toBe(404);
  });

  it("verifies identity tokens (HS256 only, signed, unexpired) and links contacts", async () => {
    const t = await setup();
    const secret = (await call("GET", `${t.base}/agents/${t.aid}/identity-secret`, { cookie: t.cookie })).json.identity_secret as string;
    const exp = Math.floor(Date.now() / 1000) + 600;
    const ok = await call("POST", `/public/agents/${t.key}/session`, { body: { identity_token: jwt(secret, { sub: "user-42", email: "u42@example.com", name: "U", exp }) } });
    expect(ok.status).toBe(200); expect(ok.json.identified).toBe(true);
    const chat = await call("POST", `/public/agents/${t.key}/chat`, { bearer: ok.json.session, body: { message: "refund window?", stream: false } });
    const contacts = await call("GET", `${t.base}/contacts`, { cookie: t.cookie });
    expect(contacts.json.data.find((c: Json) => c.externalId === "user-42")).toMatchObject({ email: "u42@example.com" });
    const convs = await call("GET", `${t.base}/conversations?contact_id=${contacts.json.data[0].id}`, { cookie: t.cookie });
    expect(convs.json.data).toHaveLength(1); void chat;
    for (const bad of [jwt("wrong-secret", { sub: "x", exp }), jwt(secret, { sub: "x", exp: 1 }), jwt(secret, { sub: "x" }), jwt(secret, { sub: "x", exp }, "none"), "a.b.c"])
      expect((await call("POST", `/public/agents/${t.key}/session`, { body: { identity_token: bad } })).status).toBe(401);
    const rot = await call("POST", `${t.base}/agents/${t.aid}/identity-secret/rotate`, { cookie: t.cookie });
    expect(rot.json.identity_secret).not.toBe(secret);
    expect((await call("POST", `/public/agents/${t.key}/session`, { body: { identity_token: jwt(secret, { sub: "x", exp }) } })).status).toBe(401); // old secret dead
  });

  it("rate limits public chat per visitor", async () => {
    const t = await setup();
    const s = (await call("POST", `/public/agents/${t.key}/session`, { body: {} })).json.session;
    let last = 0;
    for (let i = 0; i < 22; i++) last = (await call("POST", `/public/agents/${t.key}/chat`, { bearer: s, body: { message: "refund window?", stream: false } })).status;
    expect(last).toBe(429);
  });

  it("serves the embed page with frame-ancestors from allowedOrigins and no inline script", async () => {
    const t = await setup({ allowedOrigins: ["https://shop.example.com"] });
    const e = await call("GET", `/embed/${t.key}`);
    const csp = e.res.headers.get("content-security-policy")!;
    expect(csp).toContain("frame-ancestors https://shop.example.com"); expect(csp).toContain("script-src 'self'"); expect(csp).not.toContain("unsafe-inline");
    expect(e.text).not.toMatch(/<script>[^<]/);
    const open = await setup();
    expect((await call("GET", `/embed/${open.key}`)).res.headers.get("content-security-policy")).toContain("frame-ancestors *");
  });

  it("serves the built widget assets", async () => {
    const w = await call("GET", "/widget.js");
    expect(w.status).toBe(200); expect(w.res.headers.get("content-type")).toContain("javascript");
    expect((await call("GET", "/embed.css")).status).toBe(200);
  });
});

describe("analytics & improve loop", () => {
  it("reports metrics, unanswered questions, and turns an unanswered question into a source", async () => {
    const t = await setup();
    const chat = (m: string) => call("POST", `${t.base}/agents/${t.aid}/chat`, { cookie: t.cookie, body: { message: m } });
    const a1 = await chat("What is the refund window?");
    await call("POST", `${t.base}/messages/${a1.json.message.id}/feedback`, { cookie: t.cookie, body: { rating: 1 } });
    await chat("Do you sell espresso machines?"); await chat("Do you sell espresso machines?");
    const o = (await call("GET", `${t.base}/analytics`, { cookie: t.cookie })).json;
    expect(o.conversations).toBe(3); expect(o.csat).toBe(1); expect(o.by_channel).toEqual([{ channel: "api", conversations: 3 }]);
    expect(o.unanswered[0]).toMatchObject({ question: "do you sell espresso machines?", count: 2 });
    expect(o.top_topics.length).toBeGreaterThan(0); expect(o.credits).toBeGreaterThan(0);
    expect((await call("GET", `${t.base}/analytics?format=csv`, { cookie: t.cookie })).text).toMatch(/^day,conversations/);
    const imp = await call("POST", `${t.base}/agents/${t.aid}/improve`, { cookie: t.cookie, body: { question: "Do you sell espresso machines?", answer: "Yes, we sell espresso machines in our kitchen category." } });
    expect(imp.status).toBe(202); await Promise.all(pending.splice(0));
    expect((await chat("Do you sell espresso machines?")).json.message.content).toMatch(/espresso machines/i);
  });
});
