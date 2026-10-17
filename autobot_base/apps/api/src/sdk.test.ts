import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { Redis } from "ioredis";
import { createDb } from "@agentbase/db";
import { appUrlFrom, resetDb } from "@agentbase/db/testing";
import { hashingEmbedder, processSource } from "@agentbase/ingest";
import { registryFromEnv, signWebhook } from "@agentbase/ai";
import { Agentbase, AgentbaseError, verifyWebhook } from "@agentbase/sdk";
import { createApp } from "./app.js";

const { db, close } = createDb(appUrlFrom(), { max: 5 });
const redis = new Redis(process.env.REDIS_URL ?? "redis://localhost:6379");
const pending: Promise<unknown>[] = [];
const app = createApp({
  db, redis, mailer: { async send() {} }, embedder: hashingEmbedder, providers: registryFromEnv({}),
  jobs: { async enqueue(_n, d) { pending.push(processSource({ db, embedder: hashingEmbedder }, d.workspaceId, d.sourceId)); } },
  config: { webOrigin: "http://web.test", secureCookies: false, apiKeyRatePerMin: 600, signingKey: "test-signing-key-test-signing-key-123", masterKey: Buffer.alloc(32, 1), publicUrl: "http://api.test" },
});
// The SDK talks to the real app in-process through an injected fetch.
const appFetch = ((input: string | URL, init?: RequestInit) => app.request(String(input).replace("http://api.test", ""), init)) as typeof fetch;
let sdk: Agentbase; let wid: string;

beforeAll(async () => {
  await resetDb();
  const su = await app.request("/v1/auth/signup", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: "sdk@example.com", password: "correct-horse-battery" }) });
  const cookie = su.headers.get("set-cookie")!.split(";")[0]!;
  const h = { "content-type": "application/json", cookie, origin: "http://web.test" };
  wid = ((await (await app.request("/v1/workspaces", { method: "POST", headers: h, body: JSON.stringify({ name: "S", slug: "sdk-ws" }) })).json()) as { workspace: { id: string } }).workspace.id;
  const key = ((await (await app.request(`/v1/workspaces/${wid}/api-keys`, { method: "POST", headers: h, body: JSON.stringify({ name: "sdk", scopes: ["agents:read", "agents:write", "chat:write", "conversations:read", "conversations:write", "workspace:read"] }) })).json()) as { apiKey: { key: string } }).apiKey.key;
  sdk = new Agentbase({ apiKey: key, workspaceId: wid, baseUrl: "http://api.test", fetch: appFetch, maxRetries: 0 });
});
beforeEach(async () => { await redis.flushdb(); });
afterAll(async () => { await close(); redis.disconnect(); });

describe("TypeScript SDK against the real API", () => {
  it("covers agents, sources, chat (JSON + streaming), conversations, feedback, contacts, usage", async () => {
    const agent = await sdk.agents.create({ name: "SDK bot" }, { idempotencyKey: "sdk-create-1" });
    expect((await sdk.agents.create({ name: "SDK bot" }, { idempotencyKey: "sdk-create-1" })).id).toBe(agent.id); // idempotent
    const src = await sdk.sources.createText(agent.id, "Facts", "The SDK sample company offers free shipping on orders above fifty dollars.");
    await Promise.all(pending.splice(0));
    expect((await sdk.sources.waitUntilReady(agent.id, src.id, { intervalMs: 10 })).status).toBe("ready");
    const r = await sdk.chat(agent.id, { message: "Is shipping free?" });
    expect(r.message.content).toMatch(/free shipping/); expect(r.citations[0]!.title).toBe("Facts");
    const events: string[] = []; let text = "";
    for await (const e of sdk.chatStream(agent.id, { message: "free shipping minimum?", conversationId: r.conversation_id })) { events.push(e.type); if (e.type === "text-delta") text += e.text; }
    expect(events[0]).toBe("conversation"); expect(events.at(-1)).toBe("finish"); expect(text).toMatch(/fifty dollars/);
    expect((await sdk.conversations.messages(r.conversation_id)).map((m) => m.role)).toEqual(["user", "assistant", "user", "assistant"]);
    await sdk.feedback(r.message.id!, 1);
    expect((await sdk.conversations.list({ q: "shipping" })).data[0]!.id).toBe(r.conversation_id);
    expect((await sdk.contacts.bulkCreate([{ external_id: "x1", name: "X" }])).ids).toHaveLength(1);
    expect((await sdk.usage()).month.turns).toBeGreaterThanOrEqual(2);
    const updated = await sdk.agents.update(agent.id, { config: { tone: "concise" } }); expect(updated.version).toBe(2);
    const all: string[] = []; for await (const a of sdk.agents.iterate.call(sdk.agents)) all.push(a.id); expect(all).toContain(agent.id);
  });
  it("throws typed errors with request ids", async () => {
    const err = await sdk.agents.get("00000000-0000-4000-8000-000000000000").catch((e) => e);
    expect(err).toBeInstanceOf(AgentbaseError); expect(err).toMatchObject({ status: 404, code: "not_found" }); expect(err.requestId).toBeTruthy();
    const bad = new Agentbase({ apiKey: "ab_live_nope", workspaceId: wid, baseUrl: "http://api.test", fetch: appFetch });
    expect(await bad.usage().catch((e) => e.status)).toBe(401);
  });
  it("verifies webhook signatures (and rejects tampering / stale timestamps)", async () => {
    const body = JSON.stringify({ type: "lead.submitted" }); const sig = signWebhook("whsec_x", body);
    expect(await verifyWebhook("whsec_x", body, sig)).toBe(true);
    expect(await verifyWebhook("whsec_x", body + " ", sig)).toBe(false);
    expect(await verifyWebhook("whsec_other", body, sig)).toBe(false);
    expect(await verifyWebhook("whsec_x", body, signWebhook("whsec_x", body, 1000))).toBe(false);
  });
});
