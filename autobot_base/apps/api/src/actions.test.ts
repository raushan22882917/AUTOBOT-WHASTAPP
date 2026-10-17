import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { Redis } from "ioredis";
import { sql } from "drizzle-orm";
import { createDb, withTenant } from "@agentbase/db";
import { appUrlFrom, resetDb } from "@agentbase/db/testing";
import { hashingEmbedder, processSource } from "@agentbase/ingest";
import { createProcedureEngine, createToolRuntime, registryFromEnv, type LlmEvent, type LlmProvider } from "@agentbase/ai";
import { createApp } from "./app.js";

const ORIGIN = "http://web.test";
const { db, close } = createDb(appUrlFrom(), { max: 6 });
const redis = new Redis(process.env.REDIS_URL ?? "redis://localhost:6379");
const pending: Promise<unknown>[] = [];
const masterKey = Buffer.alloc(32, 9);
const hits: { method: string; url: string; auth?: string; body: string }[] = [];
let srv: Server; let base = "";

/** Scripted "model": first turn calls the tool named in the last user message ("use <tool> <json>"); after a tool result it summarises it. */
const scripted: LlmProvider = {
  name: "scripted",
  async *stream(req): AsyncGenerator<LlmEvent> {
    const last = req.messages.at(-1)!;
    if (last.role === "tool") { yield { type: "text-delta", text: `Tool said: ${last.content}` }; yield { type: "finish", reason: "stop" }; return; }
    const m = /use (\w+)(?: (\{.*\}))?/.exec(last.content);
    if (m && req.tools?.some((t) => t.name === m[1])) { yield { type: "tool-call", call: { id: `call-${Date.now()}`, name: m[1]!, args: m[2] ? JSON.parse(m[2]) : {} } }; yield { type: "finish", reason: "tool_use" }; return; }
    yield { type: "text-delta", text: "ok" }; yield { type: "finish", reason: "stop" };
  },
};
const tools = createToolRuntime({
  db, masterKey, fetchOptions: { allowPrivateHosts: ["localhost"], resolver: async () => [{ address: "127.0.0.1", family: 4 }] },
  rateLimit: async (key, limit, win) => { const n = await redis.incr(`rl:${key}`); if (n === 1) await redis.expire(`rl:${key}`, win); return n <= limit; },
});
const app = createApp({
  db, redis, mailer: { async send() {} }, embedder: hashingEmbedder, providers: registryFromEnv({}, { "scripted-model": scripted }), tools, procedures: createProcedureEngine(db, tools),
  jobs: { async enqueue(_n, d) { pending.push(processSource({ db, embedder: hashingEmbedder }, d.workspaceId, d.sourceId)); } },
  config: { webOrigin: ORIGIN, secureCookies: false, apiKeyRatePerMin: 600, signingKey: "test-signing-key-test-signing-key-123", masterKey, publicUrl: "http://api.test" },
});
type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
async function call(method: string, path: string, o: { body?: unknown; cookie?: string; bearer?: string } = {}) {
  const headers: Record<string, string> = { "content-type": "application/json", "x-forwarded-for": "8.8.4.4" };
  if (o.cookie) { headers.cookie = o.cookie; headers.origin = ORIGIN; }
  if (o.bearer) headers.authorization = `Bearer ${o.bearer}`;
  const res = await app.request(path, { method, headers, body: o.body === undefined ? undefined : JSON.stringify(o.body) });
  const text = await res.text(); let json: Json = {}; try { json = text ? JSON.parse(text) : {}; } catch { /* sse */ }
  return { status: res.status, json, text, cookie: res.headers.get("set-cookie")?.split(";")[0] };
}
const events = (t: string) => [...t.matchAll(/event: (\S+)\ndata: (.*)/g)].map((m) => ({ type: m[1]!, data: JSON.parse(m[2]!) }));

let n = 0;
async function setup(config: object = {}) {
  const cookie = (await call("POST", "/v1/auth/signup", { body: { email: `a${++n}@example.com`, password: "correct-horse-battery" } })).cookie!;
  const wid = (await call("POST", "/v1/workspaces", { cookie, body: { name: "W", slug: `act-ws-${n}` } })).json.workspace.id as string;
  const aid = (await call("POST", `/v1/workspaces/${wid}/agents`, { cookie, body: { name: "Actor" } })).json.agent.id as string;
  await call("PATCH", `/v1/workspaces/${wid}/agents/${aid}`, { cookie, body: { config: { model: "scripted-model", ...config } } });
  await call("POST", `/v1/workspaces/${wid}/agents/${aid}/sources`, { cookie, body: { type: "text", title: "KB", text: "Orders ship within two business days and can be tracked online with the order number." } });
  await Promise.all(pending.splice(0));
  const b = `/v1/workspaces/${wid}`;
  return { cookie, wid, aid, b, chat: (message: string, extra: object = {}) => call("POST", `${b}/agents/${aid}/chat`, { cookie, body: { message, ...extra } }), act: `${b}/agents/${aid}/actions` };
}
const mkOrderAction = (t: Awaited<ReturnType<typeof setup>>, extra: object = {}) => call("POST", t.act, { cookie: t.cookie, body: {
  name: "lookup_order", description: "Look up an order by id", parameters: { type: "object", properties: { order_id: { type: "string", pattern: "^[A-Z]-\\d+$" } }, required: ["order_id"] },
  http: { method: "GET", url: `${base}/orders/{{args.order_id}}`, auth: { type: "bearer", secret: "ORDERS_KEY" }, responseMap: { status: "status", eta: "meta.eta" } }, ...extra } });

beforeAll(async () => {
  await resetDb();
  srv = createServer((req, res) => {
    let body = ""; req.on("data", (c) => (body += c)); req.on("end", () => {
      hits.push({ method: req.method!, url: req.url!, auth: req.headers.authorization, body });
      if (req.url!.startsWith("/orders/") && req.headers.authorization === "Bearer sk-orders-123456") { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify({ status: "shipped", meta: { eta: "Friday" }, echo: "sk-orders-123456" })); }
      else if (req.url === "/refund") { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify({ refunded: true, order: JSON.parse(body || "{}").order_id })); }
      else { res.writeHead(401); res.end("no"); }
    });
  });
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r)); base = `http://localhost:${(srv.address() as AddressInfo).port}`;
});
beforeEach(async () => { await redis.flushdb(); hits.length = 0; });
afterAll(async () => { srv.close(); await close(); redis.disconnect(); });

describe("secrets vault", () => {
  it("encrypts at rest, never returns values, and is tenant-bound", async () => {
    const t = await setup();
    expect((await call("POST", `${t.b}/secrets`, { cookie: t.cookie, body: { name: "ORDERS_KEY", value: "sk-orders-123456" } })).status).toBe(201);
    const list = await call("GET", `${t.b}/secrets`, { cookie: t.cookie });
    expect(JSON.stringify(list.json)).not.toContain("sk-orders"); expect(list.json.data[0].name).toBe("ORDERS_KEY");
    const raw = await withTenant(db, { workspaceId: t.wid }, (tx) => tx.execute(sql`SELECT envelope::text AS e FROM secrets`)) as unknown as { e: string }[];
    expect(raw[0]!.e).not.toContain("sk-orders-123456");
    expect((await call("POST", `${t.b}/secrets`, { cookie: t.cookie, body: { name: "lowercase", value: "x" } })).status).toBe(400);
    const viewer = await call("POST", `${t.b}/secrets`, { body: { name: "X1", value: "v" } });
    expect(viewer.status).toBe(401);
  });
});

describe("custom HTTP actions", () => {
  it("calls the API with templated args + secret auth, maps the response, hides the secret from the model", async () => {
    const t = await setup();
    await call("POST", `${t.b}/secrets`, { cookie: t.cookie, body: { name: "ORDERS_KEY", value: "sk-orders-123456" } });
    expect((await mkOrderAction(t)).status).toBe(201);
    const r = await t.chat('use lookup_order {"order_id":"A-1042"}');
    expect(r.json.tool_calls[0].result).toMatchObject({ ok: true, data: { status: "shipped", eta: "Friday" } });
    expect(hits[0]).toMatchObject({ method: "GET", url: "/orders/A-1042", auth: "Bearer sk-orders-123456" });
    expect(r.json.message.content).not.toContain("sk-orders"); // never reaches the model or the user
    const calls = await call("GET", `${t.b}/action-calls`, { cookie: t.cookie });
    expect(calls.json.data[0]).toMatchObject({ actionName: "lookup_order", status: "ok" });
    expect(JSON.stringify(calls.json)).not.toContain("sk-orders");
  });

  it("validates arguments strictly against the JSON Schema (no request is made)", async () => {
    const t = await setup();
    await call("POST", `${t.b}/secrets`, { cookie: t.cookie, body: { name: "ORDERS_KEY", value: "sk-orders-123456" } });
    await mkOrderAction(t);
    for (const bad of ['{"order_id":"../../etc/passwd"}', '{"order_id":"A-1","extra":1}', "{}", '{"order_id":42}']) {
      const r = await t.chat(`use lookup_order ${bad}`);
      expect(r.json.tool_calls[0].result.ok).toBe(false); expect(r.json.tool_calls[0].result.error).toMatch(/Invalid arguments/);
    }
    expect(hits).toHaveLength(0);
    expect((await call("GET", `${t.b}/action-calls`, { cookie: t.cookie })).json.data.every((c: Json) => c.status === "invalid_args")).toBe(true);
  });

  it("blocks SSRF targets configured in actions, and rejects malformed configs", async () => {
    const t = await setup();
    await call("POST", t.act, { cookie: t.cookie, body: { name: "meta", description: "internal fetch", parameters: { type: "object", properties: {} }, http: { method: "GET", url: "http://169.254.169.254/latest/meta-data/" } } });
    const r = await t.chat("use meta");
    expect(r.json.tool_calls[0].result).toMatchObject({ ok: false, error: expect.stringMatching(/not allowed/) });
    expect((await call("POST", t.act, { cookie: t.cookie, body: { name: "bad1", description: "bad headers here", parameters: { type: "object", properties: {} }, http: { method: "GET", url: "https://x.test", headers: { Host: "evil" } } } })).status).toBe(400);
    expect((await call("POST", t.act, { cookie: t.cookie, body: { name: "bad2", description: "bad schema here", parameters: { type: "array" }, http: { method: "GET", url: "https://x.test" } } })).status).toBe(400);
    expect((await call("POST", t.act, { cookie: t.cookie, body: { name: "bad3", description: "bad url scheme", parameters: { type: "object", properties: {} }, http: { method: "GET", url: "file:///etc/passwd" } } })).status).toBe(400);
  });

  it("rate limits per action", async () => {
    const t = await setup();
    await call("POST", `${t.b}/secrets`, { cookie: t.cookie, body: { name: "ORDERS_KEY", value: "sk-orders-123456" } });
    await mkOrderAction(t, { rateLimitPerMin: 2 });
    const results = [];
    for (let i = 0; i < 3; i++) results.push((await t.chat('use lookup_order {"order_id":"A-1"}')).json.tool_calls[0].result);
    expect(results.map((r) => r.ok)).toEqual([true, true, false]);
  });
});

describe("human confirmation for side-effecting actions", () => {
  async function refundSetup() {
    const t = await setup();
    await call("POST", t.act, { cookie: t.cookie, body: { name: "create_refund", description: "Refund an order", requiresConfirmation: true, parameters: { type: "object", properties: { order_id: { type: "string" } }, required: ["order_id"] }, http: { method: "POST", url: `${base}/refund`, body: { order_id: "{{args.order_id}}" } } } });
    return t;
  }
  it("pauses, then executes exactly once after approval, and continues the turn", async () => {
    const t = await refundSetup();
    const r = await t.chat('use create_refund {"order_id":"A-7"}', { stream: true });
    const ev = events(r.text); const conf = ev.find((e) => e.type === "confirmation-required")!;
    expect(conf).toBeTruthy(); expect(hits).toHaveLength(0); // nothing executed yet
    const conv = ev[0]!.data.conversationId;
    const ok = await call("POST", `${t.b}/conversations/${conv}/confirm`, { cookie: t.cookie, body: { confirmation_id: conf.data.confirmationId, approve: true } });
    expect(ok.json.tool_calls[0]).toMatchObject({ name: "create_refund", result: { ok: true, data: { refunded: true, order: "A-7" } } });
    expect(ok.json.message.content).toMatch(/refunded/);
    expect(hits).toHaveLength(1);
    const replay = await call("POST", `${t.b}/conversations/${conv}/confirm`, { cookie: t.cookie, body: { confirmation_id: conf.data.confirmationId, approve: true } });
    expect(replay.status).toBe(404); expect(hits).toHaveLength(1); // one-time use
  });
  it("does nothing when the user declines", async () => {
    const t = await refundSetup();
    const r = await t.chat('use create_refund {"order_id":"A-8"}', { stream: true });
    const ev = events(r.text); const conf = ev.find((e) => e.type === "confirmation-required")!;
    const no = await call("POST", `${t.b}/conversations/${ev[0]!.data.conversationId}/confirm`, { cookie: t.cookie, body: { confirmation_id: conf.data.confirmationId, approve: false } });
    expect(no.json.message.content).toMatch(/declined/); expect(hits).toHaveLength(0);
  });
  it("a confirmation cannot be approved from another conversation or tenant", async () => {
    const a = await refundSetup(), b = await refundSetup();
    const ev = events((await a.chat('use create_refund {"order_id":"A-9"}', { stream: true })).text);
    const conf = ev.find((e) => e.type === "confirmation-required")!;
    const other = events((await b.chat("hello orders", { stream: true })).text)[0]!.data.conversationId;
    expect((await call("POST", `${b.b}/conversations/${other}/confirm`, { cookie: b.cookie, body: { confirmation_id: conf.data.confirmationId, approve: true } })).status).toBe(404);
    expect(hits).toHaveLength(0);
  });
});

describe("client actions, interactive UI, leads, escalation", () => {
  it("round-trips a client-side action result", async () => {
    const t = await setup();
    await call("POST", t.act, { cookie: t.cookie, body: { name: "open_cart", kind: "client", description: "Open the shopping cart page", parameters: { type: "object", properties: {} } } });
    const ev = events((await t.chat("use open_cart", { stream: true })).text);
    const ca = ev.find((e) => e.type === "client-action")!; expect(ca.data.name).toBe("open_cart");
    const done = await call("POST", `${t.b}/conversations/${ev[0]!.data.conversationId}/tool-result`, { cookie: t.cookie, body: { tool_call_id: ca.data.toolCallId, result: { ok: true, opened: true } } });
    expect(done.json.message.content).toContain('"opened":true');
  });
  it("emits only validated declarative UI specs", async () => {
    const t = await setup({ enableInteractiveUi: true });
    const good = events((await t.chat('use show_ui {"spec":{"type":"buttons","buttons":[{"label":"Track order","action":{"type":"message","value":"track my order"}}]}}', { stream: true })).text);
    expect(good.find((e) => e.type === "ui")!.data.spec.type).toBe("buttons");
    const bad = events((await t.chat('use show_ui {"spec":{"type":"html","html":"<script>alert(1)</script>"}}', { stream: true })).text);
    expect(bad.find((e) => e.type === "ui")).toBeUndefined();
  });
  it("collects leads (preset) and escalates (handoff status)", async () => {
    const t = await setup({ model: "demo-extractive" });
    expect((await call("POST", `${t.act}/from-preset`, { cookie: t.cookie, body: { preset: "collect_lead" } })).status).toBe(201);
    const r = await t.chat("Please contact me at jane@example.com about a quote for orders");
    expect(r.json.tool_calls[0]).toMatchObject({ name: "collect_lead", result: { ok: true } });
    expect((await call("GET", `${t.b}/leads`, { cookie: t.cookie })).json.data[0]).toMatchObject({ email: "jane@example.com" });
    const esc = await t.chat("I want to talk to a human please");
    expect(esc.json.handoff).toBeTruthy();
    expect((await call("GET", `${t.b}/conversations/${esc.json.conversation_id}`, { cookie: t.cookie })).json.conversation.status).toBe("handoff");
    const after = await call("POST", `${t.b}/agents/${t.aid}/chat`, { cookie: t.cookie, body: { message: "hello?", conversation_id: esc.json.conversation_id } });
    expect(after.json.finish_reason).toBe("handoff_pending"); expect(after.json.message.content).toBe(""); // agent stays quiet
  });
});

describe("procedures", () => {
  it("compiles plain language, runs the state machine, branches on tool results, and records a trace", async () => {
    const t = await setup({ model: "demo-extractive" });
    await call("POST", `${t.b}/secrets`, { cookie: t.cookie, body: { name: "ORDERS_KEY", value: "sk-orders-123456" } });
    await mkOrderAction(t);
    const text = `1. Ask for the order number
2. Call lookup_order with order_id = order_number
3. If result.status is shipped, go to step 5 otherwise go to step 4
4. Say Your order hasn't shipped yet.
5. Say It shipped and arrives {eta}.
6. End`;
    const prev = await call("POST", `${t.act}/../procedures/compile`.replace("/actions/..", ""), { cookie: t.cookie, body: { text } });
    expect(prev.json.warnings).toEqual([]);
    const created = await call("POST", `${t.b}/agents/${t.aid}/procedures`, { cookie: t.cookie, body: { name: "Order status", triggers: ["where is my order"], text } });
    expect(created.status).toBe(201);
    const a = await t.chat("where is my order?");
    expect(a.json.message.content).toMatch(/order number/i); expect(a.json.usage.credits).toBe(0);
    const b = await call("POST", `${t.b}/agents/${t.aid}/chat`, { cookie: t.cookie, body: { message: "it's A-1042", conversation_id: a.json.conversation_id } });
    expect(b.json.tool_calls[0]).toMatchObject({ name: "lookup_order" }); expect(b.json.message.content).toMatch(/shipped/i);
    const runs = (await call("GET", `${t.b}/conversations/${a.json.conversation_id}/procedure-runs`, { cookie: t.cookie })).json.data;
    expect(runs[0]).toMatchObject({ procedure: "Order status", status: "completed" });
    expect(runs[0].trace.map((x: Json) => x.event)).toEqual(expect.arrayContaining(["started", "ask", "answer", "action", "branch", "say"]));
    expect(runs[0].trace.find((x: Json) => x.event === "branch").detail.took).toBe("then");
  });
  it("flags unknown actions and unparseable steps at compile time", async () => {
    const t = await setup();
    const r = await call("POST", `${t.b}/agents/${t.aid}/procedures/compile`, { cookie: t.cookie, body: { text: "1. Call nonexistent_action\n2. Frobnicate the widget" } });
    expect(r.json.warnings.length).toBe(2);
  });
});
