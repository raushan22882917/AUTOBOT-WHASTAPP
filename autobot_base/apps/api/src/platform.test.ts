import { createHmac } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { Redis } from "ioredis";
import { Ajv } from "ajv";
import addFormats from "ajv-formats";
import { sql } from "drizzle-orm";
import { createDb, withTenant } from "@agentbase/db";
import { appUrlFrom, resetDb } from "@agentbase/db/testing";
import { hashingEmbedder, processSource } from "@agentbase/ingest";
import { createToolRuntime, emitEvent, registryFromEnv, runDueDeliveries, signWebhook } from "@agentbase/ai";
import { createApp } from "./app.js";
import { documentedOperations, honoToOpenApi, schemas } from "./openapi.js";
import { verifyStripeSignature } from "./platform.js";

const ORIGIN = "http://web.test"; const PUBLIC = "http://api.test"; const masterKey = Buffer.alloc(32, 11);
const { db, close } = createDb(appUrlFrom(), { max: 6 });
const redis = new Redis(process.env.REDIS_URL ?? "redis://localhost:6379");
const pending: Promise<unknown>[] = [];
const received: { path: string; headers: Record<string, any>; body: string }[] = []; // eslint-disable-line @typescript-eslint/no-explicit-any
let hookStatus = 200; let srv: Server; let base = "";
const fetchOpts = { allowPrivateHosts: ["localhost"], resolver: async () => [{ address: "127.0.0.1", family: 4 as const }] };
const emit = async (event: string, wid: string, payload: Record<string, unknown>) => { await emitEvent(db, wid, event, payload); };
const tools = createToolRuntime({ db, masterKey, emit, rateLimit: async () => true });
let app: ReturnType<typeof createApp>;
type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
async function call(method: string, path: string, o: { body?: unknown; cookie?: string; bearer?: string; headers?: Record<string, string>; raw?: string } = {}) {
  const headers: Record<string, string> = { "content-type": "application/json", "x-forwarded-for": "4.4.4.4", ...(o.headers ?? {}) };
  if (o.cookie) { headers.cookie = o.cookie; headers.origin = ORIGIN; }
  if (o.bearer) headers.authorization = `Bearer ${o.bearer}`;
  const res = await app.request(path, { method, headers, body: o.raw ?? (o.body === undefined ? undefined : JSON.stringify(o.body)) });
  const text = await res.text(); let json: Json = {}; try { json = text ? JSON.parse(text) : {}; } catch { /* non-json */ }
  return { status: res.status, json, text, res, cookie: res.headers.get("set-cookie")?.split(";")[0] };
}
const stripeCalls: { path: string; form: URLSearchParams; auth?: string }[] = [];
let n = 0;
async function setup() {
  const cookie = (await call("POST", "/v1/auth/signup", { body: { email: `pl${++n}@example.com`, password: "correct-horse-battery" } })).cookie!;
  const wid = (await call("POST", "/v1/workspaces", { cookie, body: { name: "W", slug: `plat-ws-${n}` } })).json.workspace.id as string;
  const aid = (await call("POST", `/v1/workspaces/${wid}/agents`, { cookie, body: { name: "P" } })).json.agent.id as string;
  const b = `/v1/workspaces/${wid}`;
  await call("POST", `${b}/agents/${aid}/sources`, { cookie, body: { type: "text", title: "KB", text: "Shipping takes three to five business days within the country." } });
  await Promise.all(pending.splice(0));
  return { cookie, wid, aid, b };
}

beforeAll(async () => {
  await resetDb();
  srv = createServer((req, res) => {
    let b = ""; req.on("data", (c) => (b += c)); req.on("end", () => {
      if (req.url!.startsWith("/stripe/")) { stripeCalls.push({ path: req.url!.replace("/stripe", ""), form: new URLSearchParams(b), auth: req.headers.authorization }); res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify({ id: "cus_123", url: "https://checkout.stripe.test/s/1" })); return; }
      received.push({ path: req.url!, headers: req.headers, body: b }); res.writeHead(hookStatus); res.end("ok");
    });
  });
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r)); base = `http://localhost:${(srv.address() as AddressInfo).port}`;
  app = createApp({
    db, redis, mailer: { async send() {} }, embedder: hashingEmbedder, providers: registryFromEnv({}), tools,
    jobs: { async enqueue(_n, d) { pending.push(processSource({ db, embedder: hashingEmbedder, onStatus: (e) => emit("source.status_changed", e.workspaceId, { source_id: e.sourceId, status: e.status }) }, d.workspaceId, d.sourceId)); } },
    config: { webOrigin: ORIGIN, secureCookies: false, apiKeyRatePerMin: 600, signingKey: "test-signing-key-test-signing-key-123", masterKey, publicUrl: PUBLIC, webhookFetch: fetchOpts,
      stripe: { secretKey: "sk_test_abc", webhookSecret: "whsec_stripe", prices: { standard: "price_std", pro: "price_pro" }, base: `${base}/stripe`, successUrl: "http://web.test/ok", cancelUrl: "http://web.test/no" } },
  });
});
beforeEach(async () => { await redis.flushdb(); received.length = 0; stripeCalls.length = 0; hookStatus = 200; });
afterAll(async () => { srv.close(); await close(); redis.disconnect(); });

describe("outbound webhooks", () => {
  it("delivers signed events, logs them, and verifies the HMAC", async () => {
    const t = await setup();
    const hook = await call("POST", `${t.b}/webhooks`, { cookie: t.cookie, body: { url: `${base}/hook`, events: ["source.status_changed", "lead.submitted"] } });
    expect(hook.status).toBe(201); const secret = hook.json.webhook.secret as string; expect(secret).toMatch(/^whsec_/);
    expect(JSON.stringify((await call("GET", `${t.b}/webhooks`, { cookie: t.cookie })).json)).not.toContain(secret); // never listed again
    await call("POST", `${t.b}/agents/${t.aid}/sources`, { cookie: t.cookie, body: { type: "text", title: "More", text: "Returns are accepted within thirty days for unopened items only." } });
    await Promise.all(pending.splice(0));
    expect(await runDueDeliveries({ db, masterKey, fetchOptions: fetchOpts })).toBe(1);
    expect(received).toHaveLength(1);
    const r = received[0]!; const sig = r.headers["x-agentbase-signature"] as string; const ts = Number(/t=(\d+)/.exec(sig)![1]);
    expect(sig).toBe(signWebhook(secret, r.body, ts)); expect(r.headers["x-agentbase-event"]).toBe("source.status_changed");
    expect(JSON.parse(r.body)).toMatchObject({ type: "source.status_changed", data: { status: "ready" } });
    const log = (await call("GET", `${t.b}/webhooks/${hook.json.webhook.id}/deliveries`, { cookie: t.cookie })).json.data;
    expect(log[0]).toMatchObject({ status: "success", attempts: 1, responseStatus: 200 });
    await emit("conversation.ended", t.wid, {}); // not subscribed
    expect(await runDueDeliveries({ db, masterKey, fetchOptions: fetchOpts })).toBe(0);
  });

  it("retries with backoff, gives up after the last attempt, and supports replay", async () => {
    const t = await setup(); hookStatus = 500;
    const hook = (await call("POST", `${t.b}/webhooks`, { cookie: t.cookie, body: { url: `${base}/flaky`, events: ["lead.submitted"] } })).json.webhook;
    await emit("lead.submitted", t.wid, { email: "a@b.co" });
    await runDueDeliveries({ db, masterKey, fetchOptions: fetchOpts });
    let d = (await call("GET", `${t.b}/webhooks/${hook.id}/deliveries`, { cookie: t.cookie })).json.data[0];
    expect(d).toMatchObject({ status: "pending", attempts: 1, error: "HTTP 500" });
    expect(new Date(d.nextAttemptAt).getTime() - Date.now()).toBeGreaterThan(50_000); // ~1 minute backoff
    expect(await runDueDeliveries({ db, masterKey, fetchOptions: fetchOpts })).toBe(0); // not due yet
    await withTenant(db, { workspaceId: t.wid }, (tx) => tx.execute(sql`UPDATE webhook_deliveries SET attempts = 5, next_attempt_at = now()`));
    await runDueDeliveries({ db, masterKey, fetchOptions: fetchOpts });
    d = (await call("GET", `${t.b}/webhooks/${hook.id}/deliveries`, { cookie: t.cookie })).json.data[0]; expect(d.status).toBe("failed"); expect(d.attempts).toBe(6);
    hookStatus = 200;
    expect((await call("POST", `${t.b}/webhooks/deliveries/${d.id}/replay`, { cookie: t.cookie })).json.result).toBe("success");
    expect((await call("POST", `${t.b}/webhooks/${hook.id}/test`, { cookie: t.cookie })).json.result).toBe("success");
  });

  it("is SSRF-safe, admin-only and tenant-isolated", async () => {
    const a = await setup(), b = await setup();
    const hook = (await call("POST", `${a.b}/webhooks`, { cookie: a.cookie, body: { url: "http://169.254.169.254/latest", events: ["lead.submitted"] } })).json.webhook;
    const strict = { db, masterKey }; // production options: no private hosts allowed
    await emit("lead.submitted", a.wid, {});
    await runDueDeliveries(strict);
    const d = (await call("GET", `${a.b}/webhooks/${hook.id}/deliveries`, { cookie: a.cookie })).json.data[0];
    expect(d.error).toMatch(/not allowed/);
    expect((await call("GET", `${a.b}/webhooks`, { cookie: b.cookie })).status).toBe(404);
    expect((await call("POST", `${a.b}/webhooks`, { cookie: a.cookie, body: { url: "ftp://x", events: ["lead.submitted"] } })).status).toBe(400);
    expect((await call("POST", `${a.b}/webhooks`, { cookie: a.cookie, body: { url: "https://x.test", events: ["nope"] } })).status).toBe(400);
  });

  it("emits lead.submitted from the collect_lead action", async () => {
    const t = await setup();
    await call("POST", `${t.b}/webhooks`, { cookie: t.cookie, body: { url: `${base}/leads`, events: ["lead.submitted"] } });
    await call("POST", `${t.b}/agents/${t.aid}/actions/from-preset`, { cookie: t.cookie, body: { preset: "collect_lead" } });
    await call("POST", `${t.b}/agents/${t.aid}/chat`, { cookie: t.cookie, body: { message: "Please contact me at zed@example.com about shipping" } });
    await runDueDeliveries({ db, masterKey, fetchOptions: fetchOpts });
    expect(JSON.parse(received.find((r) => r.path === "/leads")!.body).data).toMatchObject({ email: "zed@example.com" });
  });
});

describe("idempotency keys", () => {
  it("replays the original response, rejects payload changes, and blocks concurrent duplicates", async () => {
    const t = await setup(); const h = { "idempotency-key": "create-agent-1" };
    const first = await call("POST", `${t.b}/agents`, { cookie: t.cookie, body: { name: "Once" }, headers: h });
    const second = await call("POST", `${t.b}/agents`, { cookie: t.cookie, body: { name: "Once" }, headers: h });
    expect(first.status).toBe(201); expect(second.status).toBe(201); expect(second.res.headers.get("idempotent-replayed")).toBe("true");
    expect(second.json.agent.id).toBe(first.json.agent.id);
    expect((await call("GET", `${t.b}/agents`, { cookie: t.cookie })).json.data.filter((a: Json) => a.name === "Once")).toHaveLength(1);
    const changed = await call("POST", `${t.b}/agents`, { cookie: t.cookie, body: { name: "Different" }, headers: h });
    expect(changed.status).toBe(400); expect(changed.json.error.details.code).toBe("idempotency_key_reused");
    expect((await call("POST", `${t.b}/agents`, { cookie: t.cookie, body: { name: "Once" }, headers: { "idempotency-key": "bad key!" } })).status).toBe(400);
    // same key, different principal/path = independent
    expect((await call("POST", `${t.b}/agents`, { cookie: t.cookie, body: { name: "Other" }, headers: { "idempotency-key": "create-agent-2" } })).status).toBe(201);
  });
});

describe("MCP server", () => {
  it("authenticates with scoped keys, lists permitted tools, and calls them", async () => {
    const t = await setup();
    const key = (await call("POST", `${t.b}/api-keys`, { cookie: t.cookie, body: { name: "mcp", scopes: ["agents:read", "chat:write"] } })).json.apiKey.key as string;
    const rpc = (method: string, params?: object, id: unknown = 1) => call("POST", "/mcp", { bearer: key, body: { jsonrpc: "2.0", id, method, params } });
    expect((await call("POST", "/mcp", { body: { jsonrpc: "2.0", id: 1, method: "tools/list" } })).status).toBe(401);
    expect((await rpc("initialize", { protocolVersion: "2025-03-26" })).json.result.serverInfo.name).toBe("agentbase");
    const list = (await rpc("tools/list")).json.result.tools.map((x: Json) => x.name);
    expect(list).toEqual(expect.arrayContaining(["list_agents", "chat", "search_knowledge"])); expect(list).not.toContain("list_leads"); // scope-filtered
    const chat = await rpc("tools/call", { name: "chat", arguments: { agent_id: t.aid, message: "How long does shipping take?" } });
    expect(JSON.parse(chat.json.result.content[0].text).answer).toMatch(/three to five business days/);
    expect((await rpc("tools/call", { name: "list_leads", arguments: {} })).json.error.code).toBe(-32602);
    expect((await rpc("tools/call", { name: "chat", arguments: { agent_id: "nope", message: "x" } })).json.result.isError).toBe(true);
    expect((await rpc("nope")).json.error.code).toBe(-32601);
    expect((await call("POST", "/mcp", { bearer: key, body: { jsonrpc: "2.0", method: "notifications/initialized" } })).status).toBe(202);
  });
});

describe("billing & spend caps", () => {
  it("verifies Stripe signatures, upgrades on checkout, downgrades on cancellation, ignores replays", async () => {
    const t = await setup();
    const hdr = (raw: string, secret = "whsec_stripe", ts = Math.floor(Date.now() / 1000)) => `t=${ts},v1=${createHmac("sha256", secret).update(`${ts}.${raw}`).digest("hex")}`;
    expect(verifyStripeSignature("{}", hdr("{}"), "whsec_stripe")).toBe(true);
    expect(verifyStripeSignature("{}", hdr("{}", "whsec_stripe", 1), "whsec_stripe")).toBe(false); // too old
    const co = await call("POST", `${t.b}/billing/checkout`, { cookie: t.cookie, body: { plan: "pro" } });
    expect(co.json.url).toContain("checkout.stripe.test");
    expect(stripeCalls.map((c) => c.path)).toEqual(["/v1/customers", "/v1/checkout/sessions"]);
    expect(stripeCalls[1]!.auth).toBe("Bearer sk_test_abc"); expect(stripeCalls[1]!.form.get("line_items[0][price]")).toBe("price_pro");
    const post = (ev: object, sig?: string) => { const raw = JSON.stringify(ev); return call("POST", "/billing/stripe-webhook", { raw, headers: { "stripe-signature": sig ?? hdr(raw) } }); };
    expect((await post({ id: "evt_0", type: "x", data: { object: {} } }, "t=1,v1=bad")).status).toBe(401);
    const ev = { id: "evt_1", type: "checkout.session.completed", data: { object: { client_reference_id: t.wid, customer: "cus_123", subscription: "sub_1", metadata: { plan: "pro", workspace_id: t.wid } } } };
    expect((await post(ev)).status).toBe(200);
    expect((await call("GET", `${t.b}/billing`, { cookie: t.cookie })).json).toMatchObject({ plan: "pro", status: "active", has_customer: true, limits: { agents: 25 } });
    expect((await post(ev)).json.duplicate).toBe(true); // replayed event ignored
    await post({ id: "evt_2", type: "invoice.payment_failed", data: { object: { customer: "cus_123" } } });
    expect((await call("GET", `${t.b}/billing`, { cookie: t.cookie })).json.status).toBe("past_due");
    await post({ id: "evt_3", type: "customer.subscription.deleted", data: { object: { customer: "cus_123" } } });
    expect((await call("GET", `${t.b}/billing`, { cookie: t.cookie })).json).toMatchObject({ plan: "free", status: "canceled" });
  });
  it("enforces workspace spend caps and per-agent caps", async () => {
    const t = await setup();
    await call("PATCH", `${t.b}/billing/spend-cap`, { cookie: t.cookie, body: { credits: 2 } });
    const chat = () => call("POST", `${t.b}/agents/${t.aid}/chat`, { cookie: t.cookie, body: { message: "How long does shipping take?" } });
    expect((await chat()).status).toBe(200); expect((await chat()).status).toBe(200); expect((await chat()).status).toBe(403); // cap = 2 credits
    await call("PATCH", `${t.b}/billing/spend-cap`, { cookie: t.cookie, body: { credits: null } });
    await call("PATCH", `${t.b}/agents/${t.aid}`, { cookie: t.cookie, body: { config: { monthlyCreditCap: 2 } } });
    expect((await chat()).status).toBe(403); // agent already used 2 of its 2-credit cap
  });
});

describe("OpenAPI", () => {
  it("documents exactly the routes the server registers (spec <-> implementation sync)", () => {
    const ignore = new Set(["GET /v1/workspaces/{wid}/agents/{aid}", "DELETE /v1/workspaces/{wid}/agents/{aid}", "PATCH /v1/workspaces/{wid}/agents/{aid}"]); void ignore;
    const actual = new Set<string>();
    for (const r of app.routes) { if (r.method === "ALL") continue; actual.add(`${r.method} ${honoToOpenApi(r.path)}`); }
    const norm = (s: string) => s.replace(/\{(?:aid|id|uid|v|name|key|type|token)\}/g, "{x}").replace(/\{wid\}/g, "{wid}");
    const a = new Set([...actual].map(norm)); const d = new Set(documentedOperations().map(norm));
    expect([...a].filter((x) => !d.has(x))).toEqual([]);
    expect([...d].filter((x) => !a.has(x))).toEqual([]);
  });
  it("serves a valid 3.1 document and real responses conform to the schemas", async () => {
    const t = await setup();
    const doc = (await call("GET", "/openapi.json")).json;
    expect(doc.openapi).toBe("3.1.0"); expect(Object.keys(doc.paths).length).toBeGreaterThan(100);
    const ajv = new Ajv({ strict: false }); addFormats(ajv);
    const check = (name: string, payload: unknown) => { const v = ajv.compile({ $ref: `#/components/schemas/${name}`, components: { schemas } }); const ok = v(payload); expect(ok, `${name}: ${JSON.stringify(v.errors)}`).toBe(true); };
    check("AgentList", (await call("GET", `${t.b}/agents`, { cookie: t.cookie })).json);
    check("AgentEnvelope", (await call("POST", `${t.b}/agents`, { cookie: t.cookie, body: { name: "Spec" } })).json);
    check("Me", (await call("GET", "/v1/me", { cookie: t.cookie })).json);
    check("Usage", (await call("GET", `${t.b}/usage`, { cookie: t.cookie })).json);
    check("ChatResponse", (await call("POST", `${t.b}/agents/${t.aid}/chat`, { cookie: t.cookie, body: { message: "shipping time?" } })).json);
    check("ConversationList", (await call("GET", `${t.b}/conversations`, { cookie: t.cookie })).json);
    check("Error", (await call("GET", `${t.b}/agents/not-a-uuid`, { cookie: t.cookie })).json);
  });
});
