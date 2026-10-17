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
  config: { webOrigin: ORIGIN, secureCookies: false, apiKeyRatePerMin: 600, signingKey: "test-signing-key-test-signing-key-123", masterKey: Buffer.alloc(32, 4), publicUrl: "http://api.test", complimentarySlugs: ["friends-ws"] },
});
type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
async function call(method: string, path: string, o: { body?: unknown; cookie?: string } = {}) {
  const headers: Record<string, string> = { "content-type": "application/json", "x-forwarded-for": "1.1.1.1" };
  if (o.cookie) { headers.cookie = o.cookie; headers.origin = ORIGIN; }
  const res = await app.request(path, { method, headers, body: o.body === undefined ? undefined : JSON.stringify(o.body) });
  const text = await res.text(); let json: Json = {}; try { json = text ? JSON.parse(text) : {}; } catch { /* html */ }
  return { status: res.status, json, text, cookie: res.headers.get("set-cookie")?.split(";")[0] };
}
let n = 0;
async function setup(slug?: string, withSource = true) {
  const cookie = (await call("POST", "/v1/auth/signup", { body: { email: `pb${++n}@example.com`, password: "correct-horse-battery" } })).cookie!;
  const wid = (await call("POST", "/v1/workspaces", { cookie, body: { name: "W", slug: slug ?? `pub-gate-${n}` } })).json.workspace.id as string; const b = `/v1/workspaces/${wid}`;
  const agent = (await call("POST", `${b}/agents`, { cookie, body: { name: "Gate" } })).json.agent;
  if (withSource) await call("POST", `${b}/agents/${agent.id}/sources`, { cookie, body: { type: "text", title: "KB", text: "Shipping takes three to five business days across the country." } });
  await Promise.all(pending.splice(0));
  return { cookie, wid, b, aid: agent.id as string, key: agent.publicKey as string };
}
const setPlan = (wid: string, plan: string, status = "active") => withTenant(db, { workspaceId: wid }, (tx) => tx.execute(sql`UPDATE workspaces SET plan = ${plan}, plan_status = ${status} WHERE id = ${wid}::uuid`));

beforeAll(async () => { await resetDb(); });
beforeEach(async () => { await redis.flushdb(); });
afterAll(async () => { await close(); redis.disconnect(); });

describe("publishing is gated by payment", () => {
  it("lets free workspaces test privately but blocks publishing and public access", async () => {
    const t = await setup();
    expect((await call("POST", `${t.b}/agents/${t.aid}/chat`, { cookie: t.cookie, body: { message: "How long is shipping?" } })).status).toBe(200); // dashboard testing is free
    const blocked = await call("POST", `${t.b}/agents/${t.aid}/publish`, { cookie: t.cookie });
    expect(blocked.status).toBe(403); expect(blocked.json.error.details.code).toBe("payment_required");
    expect((await call("GET", `${t.b}/billing`, { cookie: t.cookie })).json.can_publish).toBe(false);
    expect((await call("GET", `/public/agents/${t.key}/config`)).status).toBe(404);
    expect((await call("POST", `/public/agents/${t.key}/session`, { body: {} })).status).toBe(404);
    expect((await call("GET", `/embed/${t.key}`)).status).toBe(404);
  });

  it("publishes after upgrade, serves the widget, and requires a ready source", async () => {
    const empty = await setup(undefined, false); await setPlan(empty.wid, "standard");
    expect((await call("POST", `${empty.b}/agents/${empty.aid}/publish`, { cookie: empty.cookie })).status).toBe(409);
    const t = await setup(); await setPlan(t.wid, "standard");
    expect((await call("GET", `${t.b}/billing`, { cookie: t.cookie })).json.can_publish).toBe(true);
    const pub = await call("POST", `${t.b}/agents/${t.aid}/publish`, { cookie: t.cookie });
    expect(pub.json.agent).toMatchObject({ published: true }); expect(pub.json.agent.publishedAt).toBeTruthy();
    expect((await call("GET", `/public/agents/${t.key}/config`)).status).toBe(200);
    const s = await call("POST", `/public/agents/${t.key}/session`, { body: {} });
    const chat = await app.request(`/public/agents/${t.key}/chat`, { method: "POST", headers: { authorization: `Bearer ${s.json.session}`, "content-type": "application/json", "x-forwarded-for": "1.1.1.2" }, body: JSON.stringify({ message: "shipping time?", stream: false }) });
    expect(chat.status).toBe(200);
    expect((await call("GET", `/embed/${t.key}`)).status).toBe(200);
    expect((await call("POST", `${t.b}/agents/${t.aid}/unpublish`, { cookie: t.cookie })).json.agent.published).toBe(false);
    expect((await call("GET", `/public/agents/${t.key}/config`)).status).toBe(404);
  });

  it("stops serving publicly the moment a subscription is cancelled, even if still flagged published", async () => {
    const t = await setup(); await setPlan(t.wid, "pro");
    await call("POST", `${t.b}/agents/${t.aid}/publish`, { cookie: t.cookie });
    expect((await call("GET", `/public/agents/${t.key}/config`)).status).toBe(200);
    await setPlan(t.wid, "free", "canceled");
    expect((await call("GET", `/public/agents/${t.key}/config`)).status).toBe(404);
    await setPlan(t.wid, "pro", "past_due"); // grace: still served while payment is retried
    expect((await call("GET", `/public/agents/${t.key}/config`)).status).toBe(200);
  });

  it("honours complimentary workspaces and requires write permission to publish", async () => {
    const t = await setup("friends-ws");
    expect((await call("POST", `${t.b}/agents/${t.aid}/publish`, { cookie: t.cookie })).status).toBe(200);
    const other = await setup(); await setPlan(other.wid, "standard");
    const viewer = (await call("POST", "/v1/auth/signup", { body: { email: `v${++n}@example.com`, password: "correct-horse-battery" } })).cookie!;
    expect((await call("POST", `${other.b}/agents/${other.aid}/publish`, { cookie: viewer })).status).toBe(404); // not a member: no enumeration
  });
});
