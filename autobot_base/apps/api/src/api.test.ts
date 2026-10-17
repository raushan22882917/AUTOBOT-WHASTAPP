import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { Redis } from "ioredis";
import { createDb } from "@agentbase/db";
import { appUrlFrom, resetDb } from "@agentbase/db/testing";
import { registryFromEnv } from "@agentbase/ai";
import { createApp } from "./app.js";
import { hashingEmbedder } from "@agentbase/ingest";
import type { Mailer } from "./deps.js";

const ORIGIN = "http://web.test";
const outbox: { to: string; text: string }[] = [];
const mailer: Mailer = { async send(m) { outbox.push(m); } };
const { db, close } = createDb(appUrlFrom(), { max: 5 });
const redis = new Redis(process.env.REDIS_URL ?? "redis://localhost:6379");
const app = createApp({ db, redis, mailer, jobs: { async enqueue() {} }, embedder: hashingEmbedder, providers: registryFromEnv({}), config: { webOrigin: ORIGIN, secureCookies: false, apiKeyRatePerMin: 600, signingKey: "test-signing-key-test-signing-key-123", masterKey: Buffer.alloc(32, 7), publicUrl: "http://api.test" } });

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
async function call(method: string, path: string, opts: { body?: unknown; cookie?: string; key?: string; origin?: string | null } = {}) {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (opts.cookie) headers.cookie = opts.cookie;
  if (opts.key) headers.authorization = `Bearer ${opts.key}`;
  if (opts.origin !== null) headers.origin = opts.origin ?? ORIGIN;
  const res = await app.request(path, { method, headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body) });
  const text = await res.text();
  return { res, status: res.status, json: (text ? JSON.parse(text) : {}) as Json, cookie: res.headers.get("set-cookie")?.split(";")[0] };
}

let n = 0;
async function signup(label = "u") {
  const email = `${label}${++n}@example.com`;
  const r = await call("POST", "/v1/auth/signup", { body: { email, password: "correct-horse-battery" } });
  expect(r.status).toBe(201);
  return { email, cookie: r.cookie!, id: r.json.user.id as string };
}
async function mkWs(cookie: string, slug: string) {
  const r = await call("POST", "/v1/workspaces", { cookie, body: { name: slug, slug } });
  expect(r.status).toBe(201);
  return r.json.workspace.id as string;
}

beforeAll(async () => { await resetDb(); });
beforeEach(async () => { await redis.flushdb(); outbox.length = 0; });
afterAll(async () => { await close(); redis.disconnect(); });

describe("auth", () => {
  it("signs up, reads /me, logs out", async () => {
    const u = await signup();
    const me = await call("GET", "/v1/me", { cookie: u.cookie });
    expect(me.json.user.email).toBe(u.email);
    expect((await call("POST", "/v1/auth/logout", { cookie: u.cookie })).status).toBe(204);
    expect((await call("GET", "/v1/me", { cookie: u.cookie })).status).toBe(401);
  });
  it("rejects duplicate email, weak password, bad login uniformly", async () => {
    const u = await signup();
    expect((await call("POST", "/v1/auth/signup", { body: { email: u.email, password: "correct-horse-battery" } })).status).toBe(409);
    expect((await call("POST", "/v1/auth/signup", { body: { email: "x@example.com", password: "short" } })).status).toBe(400);
    const a = await call("POST", "/v1/auth/login", { body: { email: u.email, password: "wrong-password-1" } });
    const b = await call("POST", "/v1/auth/login", { body: { email: "nobody@example.com", password: "wrong-password-1" } });
    expect(a.status).toBe(401);
    expect(a.json.error.message).toBe(b.json.error.message);
    expect(a.json.error.request_id).toBeTruthy();
  });
  it("rate limits login attempts", async () => {
    const u = await signup();
    let last = 0;
    for (let i = 0; i < 12; i++) last = (await call("POST", "/v1/auth/login", { body: { email: u.email, password: "wrong-password-1" } })).status;
    expect(last).toBe(429);
  });
  it("blocks cookie-authenticated cross-origin writes (CSRF)", async () => {
    const u = await signup();
    expect((await call("POST", "/v1/workspaces", { cookie: u.cookie, origin: "https://evil.test", body: { name: "x", slug: "csrf-ws" } })).status).toBe(403);
    expect((await call("POST", "/v1/workspaces", { cookie: u.cookie, origin: null, body: { name: "x", slug: "csrf-ws" } })).status).toBe(403);
  });
  it("verifies email once and resets password revoking sessions", async () => {
    const u = await signup();
    const tok = /token: (\S+)/.exec(outbox.at(-1)!.text)![1]!;
    expect((await call("POST", "/v1/auth/verify-email", { body: { token: tok } })).status).toBe(204);
    expect((await call("POST", "/v1/auth/verify-email", { body: { token: tok } })).status).toBe(400);
    expect((await call("POST", "/v1/auth/forgot-password", { body: { email: u.email } })).status).toBe(202);
    expect((await call("POST", "/v1/auth/forgot-password", { body: { email: "ghost@example.com" } })).status).toBe(202);
    const reset = /token: (\S+)/.exec(outbox.at(-1)!.text)![1]!;
    expect((await call("POST", "/v1/auth/reset-password", { body: { token: reset, password: "brand-new-password" } })).status).toBe(204);
    expect((await call("GET", "/v1/me", { cookie: u.cookie })).status).toBe(401);
    expect((await call("POST", "/v1/auth/login", { body: { email: u.email, password: "brand-new-password" } })).status).toBe(200);
  });
});

describe("tenant isolation over HTTP", () => {
  it("other tenants' workspaces, agents and keys are invisible (404, not 403)", async () => {
    const a = await signup("a"), b = await signup("b");
    const wa = await mkWs(a.cookie, "iso-a"), wb = await mkWs(b.cookie, "iso-b");
    const ag = await call("POST", `/v1/workspaces/${wa}/agents`, { cookie: a.cookie, body: { name: "secret" } });
    const agentId = ag.json.agent.id;
    expect((await call("GET", `/v1/workspaces/${wa}/agents`, { cookie: b.cookie })).status).toBe(404);
    expect((await call("GET", `/v1/workspaces/${wb}/agents/${agentId}`, { cookie: b.cookie })).status).toBe(404);
    expect((await call("DELETE", `/v1/workspaces/${wb}/agents/${agentId}`, { cookie: b.cookie })).status).toBe(404);
    expect((await call("GET", "/v1/workspaces", { cookie: b.cookie })).json.data.map((w: Json) => w.id)).toEqual([wb]);
    // API key from B cannot reach A
    const k = await call("POST", `/v1/workspaces/${wb}/api-keys`, { cookie: b.cookie, body: { name: "k", scopes: ["agents:read", "agents:write"] } });
    expect((await call("GET", `/v1/workspaces/${wa}/agents`, { key: k.json.apiKey.key })).status).toBe(404);
    expect((await call("GET", `/v1/workspaces/${wb}/agents`, { key: k.json.apiKey.key })).json.data).toEqual([]);
  });
});

describe("api keys", () => {
  it("authenticates, enforces scopes, hides secrets, and can be revoked", async () => {
    const u = await signup();
    const w = await mkWs(u.cookie, "keys-ws");
    const k = await call("POST", `/v1/workspaces/${w}/api-keys`, { cookie: u.cookie, body: { name: "ro", scopes: ["agents:read"] } });
    expect(k.status).toBe(201);
    const key = k.json.apiKey.key as string;
    const r = await call("GET", `/v1/workspaces/${w}/agents`, { key, origin: null });
    expect(r.status).toBe(200);
    expect(r.res.headers.get("x-ratelimit-limit")).toBe("600");
    expect((await call("POST", `/v1/workspaces/${w}/agents`, { key, body: { name: "n" } })).status).toBe(403);
    expect((await call("POST", `/v1/workspaces/${w}/api-keys`, { key, body: { name: "n", scopes: ["agents:read"] } })).status).toBe(403);
    const list = await call("GET", `/v1/workspaces/${w}/api-keys`, { cookie: u.cookie });
    expect(JSON.stringify(list.json)).not.toContain(key);
    expect(list.json.data[0].lastUsedAt).toBeTruthy();
    expect((await call("DELETE", `/v1/workspaces/${w}/api-keys/${k.json.apiKey.id}`, { cookie: u.cookie })).status).toBe(204);
    expect((await call("GET", `/v1/workspaces/${w}/agents`, { key })).status).toBe(401);
    expect((await call("GET", `/v1/workspaces/${w}/agents`, { key: key.slice(0, -2) + "xx" })).status).toBe(401);
  });
  it("cannot grant scopes beyond the creator's role", async () => {
    const owner = await signup("o"), ed = await signup("e");
    const w = await mkWs(owner.cookie, "scope-ws");
    await call("POST", `/v1/workspaces/${w}/invitations`, { cookie: owner.cookie, body: { email: ed.email, role: "viewer" } });
    const tok = /token: (\S+)/.exec(outbox.at(-1)!.text)![1]!;
    expect((await call("POST", "/v1/invitations/accept", { cookie: ed.cookie, body: { token: tok } })).status).toBe(200);
    // viewer lacks apikeys:manage entirely
    expect((await call("POST", `/v1/workspaces/${w}/api-keys`, { cookie: ed.cookie, body: { name: "k", scopes: ["agents:read"] } })).status).toBe(403);
  });
});

describe("members & invitations", () => {
  it("enforces roles, single-use matching invitations and last-owner protection", async () => {
    const owner = await signup("o"), invitee = await signup("i"), other = await signup("x");
    const w = await mkWs(owner.cookie, "team-ws");
    const inv = await call("POST", `/v1/workspaces/${w}/invitations`, { cookie: owner.cookie, body: { email: invitee.email, role: "agent_editor" } });
    expect(inv.status).toBe(201);
    const tok = /token: (\S+)/.exec(outbox.at(-1)!.text)![1]!;
    expect((await call("POST", "/v1/invitations/accept", { cookie: other.cookie, body: { token: tok } })).status).toBe(400); // wrong email
    expect((await call("POST", "/v1/invitations/accept", { cookie: invitee.cookie, body: { token: tok } })).status).toBe(200);
    expect((await call("POST", "/v1/invitations/accept", { cookie: invitee.cookie, body: { token: tok } })).status).toBe(400); // single use
    // agent_editor: can write agents, cannot manage members or read audit
    expect((await call("POST", `/v1/workspaces/${w}/agents`, { cookie: invitee.cookie, body: { name: "a" } })).status).toBe(201);
    expect((await call("POST", `/v1/workspaces/${w}/invitations`, { cookie: invitee.cookie, body: { email: "z@example.com", role: "viewer" } })).status).toBe(403);
    expect((await call("GET", `/v1/workspaces/${w}/audit-logs`, { cookie: invitee.cookie })).status).toBe(403);
    // cannot promote self to owner
    expect((await call("PATCH", `/v1/workspaces/${w}/members/${invitee.id}`, { cookie: invitee.cookie, body: { role: "owner" } })).status).toBe(403);
    // last owner cannot be demoted or removed
    expect((await call("PATCH", `/v1/workspaces/${w}/members/${owner.id}`, { cookie: owner.cookie, body: { role: "admin" } })).status).toBe(409);
    expect((await call("DELETE", `/v1/workspaces/${w}/members/${owner.id}`, { cookie: owner.cookie })).status).toBe(409);
    expect((await call("DELETE", `/v1/workspaces/${w}/members/${invitee.id}`, { cookie: owner.cookie })).status).toBe(204);
    const audit = await call("GET", `/v1/workspaces/${w}/audit-logs`, { cookie: owner.cookie });
    expect(audit.json.data.map((a: Json) => a.action)).toEqual(expect.arrayContaining(["workspace.created", "invitation.accepted", "member.removed"]));
  });
});

describe("agents API", () => {
  it("paginates with opaque cursors and validates input", async () => {
    const u = await signup();
    const w = await mkWs(u.cookie, "page-ws");
    for (let i = 0; i < 5; i++) await call("POST", `/v1/workspaces/${w}/agents`, { cookie: u.cookie, body: { name: `a${i}` } });
    const p1 = await call("GET", `/v1/workspaces/${w}/agents?limit=2`, { cookie: u.cookie });
    const p2 = await call("GET", `/v1/workspaces/${w}/agents?limit=2&cursor=${p1.json.next_cursor}`, { cookie: u.cookie });
    const p3 = await call("GET", `/v1/workspaces/${w}/agents?limit=2&cursor=${p2.json.next_cursor}`, { cookie: u.cookie });
    const names = [...p1.json.data, ...p2.json.data, ...p3.json.data].map((a: Json) => a.name);
    expect(names).toEqual(["a4", "a3", "a2", "a1", "a0"]);
    expect(p3.json.next_cursor).toBeNull();
    expect((await call("GET", `/v1/workspaces/${w}/agents?cursor=garbage`, { cookie: u.cookie })).status).toBe(400);
    expect((await call("POST", `/v1/workspaces/${w}/agents`, { cookie: u.cookie, body: { name: "" } })).json.error.code).toBe("validation_error");
    expect((await call("GET", `/v1/workspaces/not-a-uuid/agents`, { cookie: u.cookie })).status).toBe(404);
  });
});

describe("health", () => {
  it("reports liveness and readiness", async () => {
    expect((await call("GET", "/healthz")).status).toBe(200);
    expect((await call("GET", "/readyz")).status).toBe(200);
  });
});
