import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { Redis } from "ioredis";
import * as OTPAuth from "otpauth";
import { sql } from "drizzle-orm";
import { createDb, withTenant } from "@agentbase/db";
import { appUrlFrom, resetDb } from "@agentbase/db/testing";
import { hashingEmbedder, processSource } from "@agentbase/ingest";
import { createToolRuntime, registryFromEnv } from "@agentbase/ai";
import { sha256 } from "@agentbase/core";
import { createApp } from "./app.js";
import { renderMetrics } from "./security.js";

const ORIGIN = "http://web.test";
const { db, close } = createDb(appUrlFrom(), { max: 6 });
const redis = new Redis(process.env.REDIS_URL ?? "redis://localhost:6379");
const pending: Promise<unknown>[] = [];
const mails: { to: string; text: string }[] = [];
const tools = createToolRuntime({ db, masterKey: Buffer.alloc(32, 2), rateLimit: async () => true });
const app = createApp({
  db, redis, mailer: { async send(m) { mails.push(m); } }, embedder: hashingEmbedder, providers: registryFromEnv({}), tools,
  jobs: { async enqueue(_n, d) { pending.push(processSource({ db, embedder: hashingEmbedder }, d.workspaceId, d.sourceId)); } },
  config: { webOrigin: ORIGIN, secureCookies: true, apiKeyRatePerMin: 600, signingKey: "test-signing-key-test-signing-key-123", masterKey: Buffer.alloc(32, 2), publicUrl: "http://api.test", metricsToken: "metrics-secret" },
});
type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
async function call(method: string, path: string, o: { body?: unknown; cookie?: string; headers?: Record<string, string> } = {}) {
  const headers: Record<string, string> = { "content-type": "application/json", "x-forwarded-for": "3.3.3.3", ...(o.headers ?? {}) };
  if (o.cookie) { headers.cookie = o.cookie; headers.origin = ORIGIN; }
  const res = await app.request(path, { method, headers, body: o.body === undefined ? undefined : JSON.stringify(o.body) });
  const text = await res.text(); let json: Json = {}; try { json = text ? JSON.parse(text) : {}; } catch { /* non-json */ }
  return { status: res.status, json, text, res, cookie: res.headers.get("set-cookie")?.split(";")[0] };
}
let n = 0; const PW = "correct-horse-battery";
async function signup(label = "pv") { const email = `${label}${++n}@example.com`; const r = await call("POST", "/v1/auth/signup", { body: { email, password: PW } }); return { email, cookie: r.cookie!, id: r.json.user.id as string }; }
async function setup() {
  const u = await signup(); const wid = (await call("POST", "/v1/workspaces", { cookie: u.cookie, body: { name: "W", slug: `priv-ws-${n}` } })).json.workspace.id as string; const b = `/v1/workspaces/${wid}`;
  const aid = (await call("POST", `${b}/agents`, { cookie: u.cookie, body: { name: "Priv" } })).json.agent.id as string;
  await call("POST", `${b}/agents/${aid}/sources`, { cookie: u.cookie, body: { type: "text", title: "KB", text: "Our clinic opens at nine and offers appointment reminders by email and phone." } });
  await Promise.all(pending.splice(0));
  return { ...u, wid, b, aid, slug: `priv-ws-${n}` };
}

beforeAll(async () => { await resetDb(); });
beforeEach(async () => { await redis.flushdb(); mails.length = 0; });
afterAll(async () => { await close(); redis.disconnect(); });

describe("TOTP two-factor authentication", () => {
  it("enrols, gates login, accepts TOTP and single-use backup codes, and can be disabled", async () => {
    const u = await signup();
    const setupRes = await call("POST", "/v1/auth/mfa/setup", { cookie: u.cookie });
    const totp = new OTPAuth.TOTP({ secret: OTPAuth.Secret.fromBase32(setupRes.json.secret), digits: 6, period: 30 });
    expect(setupRes.json.otpauth_url).toMatch(/^otpauth:\/\/totp\//);
    expect((await call("POST", "/v1/auth/mfa/enable", { cookie: u.cookie, body: { code: "000000" } })).status).toBe(400);
    const en = await call("POST", "/v1/auth/mfa/enable", { cookie: u.cookie, body: { code: totp.generate() } });
    expect(en.json.backup_codes).toHaveLength(8);
    const login = await call("POST", "/v1/auth/login", { body: { email: u.email, password: PW } });
    expect(login.json.mfa_required).toBe(true); expect(login.cookie).toBeUndefined(); // no session before the second factor
    expect((await call("POST", "/v1/auth/login/mfa", { body: { mfa_token: login.json.mfa_token, code: "123456" } })).status).toBe(401);
    expect((await call("POST", "/v1/auth/login/mfa", { body: { mfa_token: "forged.token", code: totp.generate() } })).status).toBe(401);
    const ok = await call("POST", "/v1/auth/login/mfa", { body: { mfa_token: login.json.mfa_token, code: totp.generate() } });
    expect(ok.status).toBe(200); expect((await call("GET", "/v1/me", { cookie: ok.cookie })).json.user.email).toBe(u.email);
    const l2 = await call("POST", "/v1/auth/login", { body: { email: u.email, password: PW } });
    const backup = en.json.backup_codes[0] as string;
    expect((await call("POST", "/v1/auth/login/mfa", { body: { mfa_token: l2.json.mfa_token, code: backup } })).status).toBe(200);
    const l3 = await call("POST", "/v1/auth/login", { body: { email: u.email, password: PW } });
    expect((await call("POST", "/v1/auth/login/mfa", { body: { mfa_token: l3.json.mfa_token, code: backup } })).status).toBe(401); // already used
    const raw = await db.execute(sql`SELECT totp_envelope::text AS e FROM users WHERE id = ${u.id}::uuid`) as unknown as { e: string }[];
    expect(raw[0]!.e).not.toContain(setupRes.json.secret); // encrypted at rest
    expect((await call("POST", "/v1/auth/mfa/disable", { cookie: ok.cookie, body: { password: "wrong-password-1", code: totp.generate() } })).status).toBe(401);
    expect((await call("POST", "/v1/auth/mfa/disable", { cookie: ok.cookie, body: { password: PW, code: totp.generate() } })).status).toBe(204);
    expect((await call("POST", "/v1/auth/login", { body: { email: u.email, password: PW } })).cookie).toBeTruthy();
  });
});

describe("magic link", () => {
  it("signs in once, verifies the email, expires, and reveals nothing about unknown emails", async () => {
    const u = await signup(); mails.length = 0;
    expect((await call("POST", "/v1/auth/magic-link", { body: { email: u.email } })).status).toBe(202);
    expect((await call("POST", "/v1/auth/magic-link", { body: { email: "ghost@example.com" } })).status).toBe(202);
    expect(mails).toHaveLength(1);
    const token = /token: (\S+)/.exec(mails[0]!.text)![1]!;
    const ok = await call("POST", "/v1/auth/magic-link/verify", { body: { token } });
    expect(ok.status).toBe(200); expect((await call("GET", "/v1/me", { cookie: ok.cookie })).json.user.emailVerified).toBeTruthy();
    expect((await call("POST", "/v1/auth/magic-link/verify", { body: { token } })).status).toBe(401); // single use
    await call("POST", "/v1/auth/magic-link", { body: { email: u.email } });
    const t2 = /token: (\S+)/.exec(mails.at(-1)!.text)![1]!;
    await db.execute(sql`UPDATE auth_tokens SET expires_at = now() - interval '1 minute' WHERE token_hash = ${sha256(t2)}`);
    expect((await call("POST", "/v1/auth/magic-link/verify", { body: { token: t2 } })).status).toBe(401);
  });
});

describe("GDPR export and verified deletion", () => {
  it("exports a contact's data and deletes it everywhere with a receipt", async () => {
    const t = await setup();
    const ids = (await call("POST", `${t.b}/contacts`, { cookie: t.cookie, body: { contacts: [{ external_id: "gdpr-1", email: "subject@example.com", name: "Subject" }, { external_id: "keep-1", name: "Keeper" }] } })).json.ids as string[];
    const chat = (contact_id: string, message: string) => call("POST", `${t.b}/agents/${t.aid}/chat`, { cookie: t.cookie, body: { message, contact_id } });
    const c1 = await chat(ids[0]!, "when does the clinic open for appointments?"); await chat(ids[1]!, "email reminders for appointments?");
    const pr = await call("POST", `${t.b}/agents/${t.aid}/actions/from-preset`, { cookie: t.cookie, body: { preset: "collect_lead" } });; void pr;
    const lead = await chat(ids[0]!, "Please contact me at subject@example.com about appointments"); void lead;
    const exp = await call("GET", `${t.b}/contacts/${ids[0]}/export`, { cookie: t.cookie });
    expect(exp.res.headers.get("content-disposition")).toContain("contact-"); expect(exp.json.messages.length).toBeGreaterThanOrEqual(4); expect(exp.json.leads).toHaveLength(1);
    const del = await call("DELETE", `${t.b}/contacts/${ids[0]}`, { cookie: t.cookie });
    expect(del.json).toMatchObject({ deleted: true, verified: true }); expect(del.json.counts.conversations).toBeGreaterThanOrEqual(1);
    const left = await withTenant(db, { workspaceId: t.wid }, (tx) => tx.execute(sql`SELECT (SELECT count(*) FROM conversations WHERE contact_id = ${ids[0]}::uuid)::int AS c, (SELECT count(*) FROM messages WHERE conversation_id = ${c1.json.conversation_id}::uuid)::int AS m, (SELECT count(*) FROM leads)::int AS l, (SELECT count(*) FROM action_calls WHERE conversation_id = ${c1.json.conversation_id}::uuid)::int AS a`)) as unknown as { c: number; m: number; l: number; a: number }[];
    expect(left[0]).toEqual({ c: 0, m: 0, l: 0, a: 0 });
    expect((await call("GET", `${t.b}/conversations`, { cookie: t.cookie })).json.data).toHaveLength(1); // the other contact's conversation survives
    const rcpt = await db.execute(sql`SELECT kind, verified, subject_hash FROM deletion_receipts WHERE id = ${del.json.receipt_id}::uuid`) as unknown as { kind: string; verified: boolean; subject_hash: string }[];
    expect(rcpt[0]).toMatchObject({ kind: "contact", verified: true }); expect(rcpt[0]!.subject_hash).not.toContain(ids[0]!); // hashed, no raw id
    expect((await call("DELETE", `${t.b}/contacts/${ids[0]}`, { cookie: t.cookie })).status).toBe(404);
  });

  it("deletes a whole workspace (DB, vectors, files) only for owners with slug confirmation", async () => {
    const t = await setup(); const other = await setup();
    const fd = new FormData(); fd.set("file", new File(["# Policy\n\nVisitors must check in at the front desk upon arrival every day."], "p.md", { type: "text/markdown" }));
    await app.request(`${t.b}/agents/${t.aid}/sources/file`, { method: "POST", headers: { cookie: t.cookie, origin: ORIGIN }, body: fd });
    await Promise.all(pending.splice(0));
    await call("POST", `${t.b}/agents/${t.aid}/chat`, { cookie: t.cookie, body: { message: "when does the clinic open?" } });
    const exp = await call("POST", `${t.b}/export`, { cookie: t.cookie });
    expect(exp.json.agents).toHaveLength(1); expect(exp.json.messages.length).toBeGreaterThan(0); expect(exp.text).not.toMatch(/envelope|password|key_hash/);
    expect((await call("DELETE", t.b, { cookie: t.cookie, body: { confirm_slug: "wrong" } })).status).toBe(400);
    const before = await db.execute(sql`SELECT (SELECT count(*) FROM chunks)::int AS ch, (SELECT count(*) FROM source_files)::int AS f`) as unknown as { ch: number; f: number }[]; void before; // RLS hides rows for the app role
    const del = await call("DELETE", t.b, { cookie: t.cookie, body: { confirm_slug: t.slug } });
    expect(del.json).toMatchObject({ deleted: true, verified: true }); expect(del.json.counts.chunks).toBeGreaterThan(0); expect(del.json.counts.source_files).toBe(1);
    expect((await call("GET", `${t.b}/agents`, { cookie: t.cookie })).status).toBe(404);
    expect((await call("GET", `${other.b}/agents`, { cookie: other.cookie })).status).toBe(200); // other tenant untouched
  });
});

describe("retention, PII redaction and HIPAA mode", () => {
  it("purges conversations past the retention window", async () => {
    const t = await setup();
    await call("PATCH", `${t.b}/privacy`, { cookie: t.cookie, body: { retention_days: 30 } });
    const old = await call("POST", `${t.b}/agents/${t.aid}/chat`, { cookie: t.cookie, body: { message: "when does the clinic open?" } });
    await call("POST", `${t.b}/agents/${t.aid}/chat`, { cookie: t.cookie, body: { message: "appointment reminders?" } });
    await withTenant(db, { workspaceId: t.wid }, (tx) => tx.execute(sql`UPDATE conversations SET updated_at = now() - interval '40 days' WHERE id = ${old.json.conversation_id}::uuid`));
    const r = await db.execute(sql`SELECT ws_id, removed FROM purge_retention()`) as unknown as { ws_id: string; removed: number }[];
    expect(r.find((x) => x.ws_id === t.wid)?.removed).toBe(1);
    expect((await call("GET", `${t.b}/conversations`, { cookie: t.cookie })).json.data).toHaveLength(1);
  });
  it("redacts PII before storage and before it reaches the model", async () => {
    const t = await setup();
    await call("PATCH", `${t.b}/privacy`, { cookie: t.cookie, body: { redact_storage: true } });
    const r = await call("POST", `${t.b}/agents/${t.aid}/chat`, { cookie: t.cookie, body: { message: "My email is jane.doe@example.com and card 4242 4242 4242 4242, when does the clinic open?" } });
    const msgs = (await call("GET", `${t.b}/conversations/${r.json.conversation_id}/messages`, { cookie: t.cookie })).json.data;
    expect(msgs[0].content).toBe("My email is [EMAIL] and card [CARD], when does the clinic open?");
    expect(JSON.stringify(msgs)).not.toContain("jane.doe");
    // model-bound redaction: capture what a provider receives
    const seen: string[] = [];
    const spy = createApp({ ...({} as never), db, redis, mailer: { async send() {} }, embedder: hashingEmbedder, jobs: { async enqueue() {} },
      providers: registryFromEnv({}, { "spy-model": { name: "spy", async *stream(req) { seen.push(JSON.stringify(req.messages)); yield { type: "text-delta", text: "ok" }; yield { type: "finish", reason: "stop" }; } } }),
      config: { webOrigin: ORIGIN, secureCookies: false, apiKeyRatePerMin: 600, signingKey: "test-signing-key-test-signing-key-123", masterKey: Buffer.alloc(32, 2), publicUrl: "http://api.test" } });
    await call("PATCH", `${t.b}/agents/${t.aid}`, { cookie: t.cookie, body: { config: { model: "spy-model" } } });
    await call("PATCH", `${t.b}/privacy`, { cookie: t.cookie, body: { redact_storage: false, redact_model: true } });
    const res = await spy.request(`${t.b}/agents/${t.aid}/chat`, { method: "POST", headers: { "content-type": "application/json", cookie: t.cookie, origin: ORIGIN }, body: JSON.stringify({ message: "when does the clinic open for appointment reminders? phone +1 415-555-0132 email john@corp.com" }) });
    expect(res.status).toBe(200); expect(seen[0]).toContain("[PHONE]"); expect(seen[0]).toContain("[EMAIL]"); expect(seen[0]).not.toContain("john@corp.com");
  });
  it("HIPAA mode forces redaction and blocks third-party model vendors", async () => {
    const t = await setup();
    await call("PATCH", `${t.b}/agents/${t.aid}`, { cookie: t.cookie, body: { config: { model: "gpt-4o" } } });
    await call("PATCH", `${t.b}/privacy`, { cookie: t.cookie, body: { hipaa_mode: true } });
    expect((await call("GET", `${t.b}/privacy`, { cookie: t.cookie })).json).toMatchObject({ hipaa_mode: true, redact_storage: true, redact_model: true });
    const blocked = await call("POST", `${t.b}/agents/${t.aid}/chat`, { cookie: t.cookie, body: { message: "when does the clinic open?" } });
    expect(blocked.status).toBe(500); expect(JSON.stringify(blocked.json)).toMatch(/hipaa/i);
    await call("PATCH", `${t.b}/agents/${t.aid}`, { cookie: t.cookie, body: { config: { model: "demo-extractive" } } });
    expect((await call("POST", `${t.b}/agents/${t.aid}/chat`, { cookie: t.cookie, body: { message: "when does the clinic open?" } })).status).toBe(200);
  });
});

describe("transport hardening & metrics", () => {
  it("sets security headers, caps body size, and exposes metrics only with the token", async () => {
    const r = await call("GET", "/healthz");
    expect(r.res.headers.get("x-content-type-options")).toBe("nosniff"); expect(r.res.headers.get("strict-transport-security")).toContain("max-age"); expect(r.res.headers.get("x-frame-options")).toBe("DENY");
    expect((await call("GET", "/v1/models")).res.headers.get("cache-control")).toBe("no-store");
    const big = await app.request("/v1/auth/login", { method: "POST", headers: { "content-type": "application/json", "content-length": String(13 * 1024 * 1024) }, body: "x".repeat(13 * 1024 * 1024) });
    expect(big.status).toBe(413);
    expect((await call("GET", "/metrics")).status).toBe(404);
    const m = await call("GET", "/metrics", { headers: { authorization: "Bearer metrics-secret" } });
    expect(m.text).toContain("agentbase_http_requests_total"); expect(m.text).toContain("agentbase_http_request_duration_seconds_bucket"); expect(renderMetrics().length).toBeGreaterThan(10);
  });
});
