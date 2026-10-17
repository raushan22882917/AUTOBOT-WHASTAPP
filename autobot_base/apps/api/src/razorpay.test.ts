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
import { verifyRazorpaySignature } from "./razorpay.js";

const ORIGIN = "http://web.test"; const SECRET = "rzp_webhook_secret";
const { db, close } = createDb(appUrlFrom(), { max: 6 });
const redis = new Redis(process.env.REDIS_URL ?? "redis://localhost:6379");
const pending: Promise<unknown>[] = [];
const rzCalls: { path: string; auth?: string; body: any }[] = [];
let subSeq = 0; let srv: Server; let app: ReturnType<typeof createApp>;
async function call(method: string, path: string, o: { body?: unknown; cookie?: string; raw?: string; headers?: Record<string, string> } = {}) {
  const headers: Record<string, string> = { "content-type": "application/json", "x-forwarded-for": "2.2.2.2", ...(o.headers ?? {}) };
  if (o.cookie) { headers.cookie = o.cookie; headers.origin = ORIGIN; }
  const res = await app.request(path, { method, headers, body: o.raw ?? (o.body === undefined ? undefined : JSON.stringify(o.body)) });
  const text = await res.text(); let json: any = {}; try { json = text ? JSON.parse(text) : {}; } catch { /* html */ }
  return { status: res.status, json, text, res, cookie: res.headers.get("set-cookie")?.split(";")[0] };
}
let n = 0;
async function setup(details = true) {
  const cookie = (await call("POST", "/v1/auth/signup", { body: { email: `rz${++n}@example.com`, password: "correct-horse-battery" } })).cookie!;
  const wid = (await call("POST", "/v1/workspaces", { cookie, body: { name: "W", slug: `rzp-ws-${n}` } })).json.workspace.id as string; const b = `/v1/workspaces/${wid}`;
  const aid = (await call("POST", `${b}/agents`, { cookie, body: { name: "R" } })).json.agent.id as string;
  await call("POST", `${b}/agents/${aid}/sources`, { cookie, body: { type: "text", title: "KB", text: "Shipping across India takes three to five business days via courier partners." } });
  await Promise.all(pending.splice(0));
  if (details) expect((await call("PATCH", `${b}/billing/details`, { cookie, body: { legal_name: "Acme Pvt Ltd", gstin: "27AAPFU0939F1ZV", address: "1 MG Road, Mumbai 400001" } })).status).toBe(200);
  return { cookie, wid, aid, b };
}
const hook = (event: string, payload: object, id = `evt_${Math.random().toString(36).slice(2)}`, secret = SECRET) => { const raw = JSON.stringify({ event, payload }); return call("POST", "/billing/razorpay-webhook", { raw, headers: { "x-razorpay-signature": createHmac("sha256", secret).update(raw).digest("hex"), "x-razorpay-event-id": id } }); };
const state = async (wid: string) => (await withTenant(db, { workspaceId: wid }, (tx) => tx.execute(sql`SELECT plan, plan_status, razorpay_subscription_id FROM workspaces WHERE id = ${wid}::uuid`)) as unknown as any[])[0];

beforeAll(async () => {
  await resetDb();
  srv = createServer((req, res) => { let b = ""; req.on("data", (c) => (b += c)); req.on("end", () => { const body = JSON.parse(b || "{}"); rzCalls.push({ path: req.url!, auth: req.headers.authorization, body }); res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify(req.url!.endsWith("subscriptions") ? { id: `sub_T${++subSeq}`, short_url: "https://rzp.io/i/sub1", status: "created" } : { id: "plink_TEST1", short_url: "https://rzp.io/i/link1" })); }); });
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
  app = createApp({
    db, redis, mailer: { async send() {} }, embedder: hashingEmbedder, providers: registryFromEnv({}),
    jobs: { async enqueue(_n, d) { pending.push(processSource({ db, embedder: hashingEmbedder }, d.workspaceId, d.sourceId)); } },
    config: { webOrigin: ORIGIN, secureCookies: false, apiKeyRatePerMin: 600, signingKey: "test-signing-key-test-signing-key-123", masterKey: Buffer.alloc(32, 6), publicUrl: "http://api.test",
      razorpay: { keyId: "rzp_test_key", keySecret: "rzp_test_secret", webhookSecret: SECRET, plans: { standard: "plan_STD", pro: "plan_PRO" }, base: `http://localhost:${(srv.address() as AddressInfo).port}`, callbackUrl: "http://web.test/dashboard", seller: { name: "Agentbase Technologies Pvt Ltd", gstin: "29AABCU9603R1ZX", stateCode: "29", address: "Bengaluru 560001" } } },
  });
});
beforeEach(async () => { await redis.flushdb(); rzCalls.length = 0; });
afterAll(async () => { srv.close(); await close(); redis.disconnect(); });

describe("billing details & GSTIN", () => {
  it("validates GSTIN checksum and requires a state when no GSTIN", async () => {
    const t = await setup(false);
    const put = (body: object) => call("PATCH", `${t.b}/billing/details`, { cookie: t.cookie, body });
    expect((await put({ legal_name: "Acme", gstin: "27AAPFU0939F1ZX", address: "Somewhere 400001" })).status).toBe(400);
    expect((await put({ legal_name: "Acme", address: "Somewhere 400001" })).status).toBe(400);
    expect((await put({ legal_name: "Acme", address: "Somewhere 400001", state_code: "99" })).status).toBe(400);
    expect((await put({ legal_name: "Acme", address: "Somewhere 400001", state_code: "29" })).json.state_code).toBe("29");
    expect((await put({ legal_name: "Acme", gstin: "27aapfu0939f1zv", address: "Somewhere 400001" })).json.state_code).toBe("27"); // derived from GSTIN, case-insensitive
    expect((await call("GET", `${t.b}/billing/details`, { cookie: t.cookie })).json).toMatchObject({ gstin: "27AAPFU0939F1ZV", state_code: "27" });
  });
});

describe("Razorpay subscription flow", () => {
  it("requires billing details, then creates a subscription with notes and Basic auth", async () => {
    const bare = await setup(false);
    expect((await call("POST", `${bare.b}/billing/razorpay/subscribe`, { cookie: bare.cookie, body: { plan: "pro" } })).status).toBe(409);
    const t = await setup();
    const r = await call("POST", `${t.b}/billing/razorpay/subscribe`, { cookie: t.cookie, body: { plan: "pro" } });
    expect(r.json).toMatchObject({ url: "https://rzp.io/i/sub1", subscription_id: expect.stringMatching(/^sub_T\d+$/), amount_inr_incl_gst: 14158.82 });
    expect(rzCalls[0]).toMatchObject({ path: "/v1/subscriptions", auth: `Basic ${Buffer.from("rzp_test_key:rzp_test_secret").toString("base64")}`, body: { plan_id: "plan_PRO", notes: { workspace_id: t.wid, plan: "pro" } } });
    expect((await call("GET", `${t.b}/billing`, { cookie: t.cookie })).json).toMatchObject({ providers: { razorpay: true }, prices_inr: { standard: 399900, gst_rate: 0.18 } });
  });

  it("verifies the webhook signature, upgrades on charge, issues a GST invoice (IGST inter-state), ignores replays", async () => {
    const t = await setup();
    const sid = (await call("POST", `${t.b}/billing/razorpay/subscribe`, { cookie: t.cookie, body: { plan: "standard" } })).json.subscription_id as string;
    expect(verifyRazorpaySignature("{}", createHmac("sha256", SECRET).update("{}").digest("hex"), SECRET)).toBe(true);
    expect((await hook("subscription.charged", {}, "e0", "wrong-secret")).status).toBe(401);
    const charged = { subscription: { entity: { id: sid, notes: { workspace_id: t.wid, plan: "standard" } } }, payment: { entity: { id: "pay_A1", amount: 471_882 } } };
    expect((await hook("subscription.charged", charged, "evt-1")).status).toBe(200);
    expect(await state(t.wid)).toMatchObject({ plan: "standard", plan_status: "active" });
    const inv = (await call("GET", `${t.b}/billing/invoices`, { cookie: t.cookie })).json.data;
    expect(inv).toHaveLength(1); expect(inv[0]).toMatchObject({ total_paise: 471_882, total: "₹4,718.82" }); expect(inv[0].number).toMatch(/^AB\/\d{4}-\d{2}\/\d{6}$/);
    const html = await call("GET", `${t.b}/billing/invoices/${inv[0].id}/html`, { cookie: t.cookie });
    expect(html.text).toContain("IGST 18%"); expect(html.text).not.toContain("CGST"); expect(html.text).toContain("₹3,999"); expect(html.text).toContain("27AAPFU0939F1ZV");
    expect(html.res.headers.get("content-security-policy")).toContain("default-src 'none'");
    expect((await hook("subscription.charged", charged, "evt-1")).json.duplicate).toBe(true); // same event id
    await hook("subscription.charged", charged, "evt-2"); // same payment, new event id: invoice is idempotent per payment
    expect((await call("GET", `${t.b}/billing/invoices`, { cookie: t.cookie })).json.data).toHaveLength(1);
    await hook("subscription.halted", { subscription: { entity: { id: sid } } });
    expect(await state(t.wid)).toMatchObject({ plan_status: "past_due" });
    await hook("subscription.cancelled", { subscription: { entity: { id: sid } } });
    expect(await state(t.wid)).toMatchObject({ plan: "free", plan_status: "canceled" });
  });

  it("splits CGST/SGST when buyer and seller are in the same state, and escapes invoice HTML", async () => {
    const t = await setup(false);
    await call("PATCH", `${t.b}/billing/details`, { cookie: t.cookie, body: { legal_name: "<script>alert(1)</script> Traders", address: "MG Road <b>Bengaluru</b>", state_code: "29" } });
    const sid = (await call("POST", `${t.b}/billing/razorpay/subscribe`, { cookie: t.cookie, body: { plan: "standard" } })).json.subscription_id as string;
    await hook("subscription.charged", { subscription: { entity: { id: sid, notes: { workspace_id: t.wid, plan: "standard" } } }, payment: { entity: { id: "pay_B1", amount: 100_000 } } });
    const id = (await call("GET", `${t.b}/billing/invoices`, { cookie: t.cookie })).json.data[0].id;
    const html = (await call("GET", `${t.b}/billing/invoices/${id}/html`, { cookie: t.cookie })).text;
    expect(html).toContain("CGST 9%"); expect(html).toContain("SGST 9%"); expect(html).not.toContain("IGST"); expect(html).not.toContain("<script>alert"); expect(html).toContain("&lt;script&gt;");
  });
});

describe("credit top-ups", () => {
  it("creates a payment link (GST-inclusive), grants credits once on payment, and ignores tampered notes", async () => {
    const t = await setup();
    const r = await call("POST", `${t.b}/billing/razorpay/topup`, { cookie: t.cookie, body: { pack: "pack_1000" } });
    expect(r.json).toMatchObject({ url: "https://rzp.io/i/link1", amount_inr_incl_gst: 2360 });
    expect(rzCalls[0]!.body).toMatchObject({ amount: 236_000, currency: "INR", notes: { workspace_id: t.wid, credits: "1000" } });
    expect((await call("POST", `${t.b}/billing/razorpay/topup`, { cookie: t.cookie, body: { pack: "pack_9999999" } })).status).toBe(400);
    const paid = (credits: string) => ({ payment_link: { entity: { id: "plink_TEST1", amount: 236_000, amount_paid: 236_000, notes: { workspace_id: t.wid, credits } } }, payment: { entity: { id: "pay_T1" } } });
    await hook("payment_link.paid", paid("1000000")); // not a real pack: ignored
    expect((await call("GET", `${t.b}/billing`, { cookie: t.cookie })).json.credits_purchased).toBe(0);
    await hook("payment_link.paid", paid("1000")); await hook("payment_link.paid", paid("1000"), "other-event");
    const b = (await call("GET", `${t.b}/billing`, { cookie: t.cookie })).json;
    expect(b.credits_purchased).toBe(1000); expect(b.credits.limit).toBe(1100); // 100 free + 1000 purchased, granted once
  });

  it("spends purchased credits only after the monthly allowance is exhausted, then enforces the new limit", async () => {
    const t = await setup();
    await hook("payment_link.paid", { payment_link: { entity: { id: "plink_G", amount: 236_000, amount_paid: 236_000, notes: { workspace_id: t.wid, credits: "1000" } } }, payment: { entity: { id: "pay_G" } } });
    await withTenant(db, { workspaceId: t.wid }, (tx) => tx.execute(sql`INSERT INTO usage_events (workspace_id, kind, credits) VALUES (${t.wid}::uuid, 'chat', 99)`));
    const chat = () => call("POST", `${t.b}/agents/${t.aid}/chat`, { cookie: t.cookie, body: { message: "How long does shipping across India take?" } });
    expect((await chat()).status).toBe(200); // 99 -> 100: still within plan allowance, grants untouched
    expect((await call("GET", `${t.b}/billing`, { cookie: t.cookie })).json.credits_purchased).toBe(1000);
    expect((await chat()).status).toBe(200); // 100 -> 101: allowance exceeded, 1 credit drawn from the top-up
    expect((await call("GET", `${t.b}/billing`, { cookie: t.cookie })).json.credits_purchased).toBe(999);
    const free = await setup(); // without a top-up the same situation is a hard stop
    await withTenant(db, { workspaceId: free.wid }, (tx) => tx.execute(sql`INSERT INTO usage_events (workspace_id, kind, credits) VALUES (${free.wid}::uuid, 'chat', 100)`));
    expect((await call("POST", `${free.b}/agents/${free.aid}/chat`, { cookie: free.cookie, body: { message: "shipping?" } })).status).toBe(403);
  });
});

describe("tenancy", () => {
  it("never shows another workspace's invoices", async () => {
    const a = await setup(), b = await setup();
    const sid = (await call("POST", `${a.b}/billing/razorpay/subscribe`, { cookie: a.cookie, body: { plan: "standard" } })).json.subscription_id as string;
    await hook("subscription.charged", { subscription: { entity: { id: sid, notes: { workspace_id: a.wid, plan: "standard" } } }, payment: { entity: { id: "pay_X" , amount: 118_000 } } });
    const id = (await call("GET", `${a.b}/billing/invoices`, { cookie: a.cookie })).json.data[0].id;
    expect((await call("GET", `${b.b}/billing/invoices/${id}/html`, { cookie: b.cookie })).status).toBe(404);
    expect((await call("GET", `${b.b}/billing/invoices`, { cookie: b.cookie })).json.data).toHaveLength(0);
  });
});
