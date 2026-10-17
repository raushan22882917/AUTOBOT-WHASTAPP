import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { Redis } from "ioredis";
import { sql } from "drizzle-orm";
import { createDb, withTenant } from "@agentbase/db";
import { appUrlFrom, resetDb } from "@agentbase/db/testing";
import { hashingEmbedder, processSource } from "@agentbase/ingest";
import { negativeSentiment, registryFromEnv } from "@agentbase/ai";
import { createApp } from "./app.js";

const ORIGIN = "http://web.test";
const { db, close } = createDb(appUrlFrom(), { max: 6 });
const redis = new Redis(process.env.REDIS_URL ?? "redis://localhost:6379");
const pending: Promise<unknown>[] = [];
const app = createApp({
  db, redis, mailer: { async send() {} }, embedder: hashingEmbedder, providers: registryFromEnv({}),
  jobs: { async enqueue(_n, d) { pending.push(processSource({ db, embedder: hashingEmbedder }, d.workspaceId, d.sourceId)); } },
  config: { webOrigin: ORIGIN, secureCookies: false, apiKeyRatePerMin: 600, signingKey: "test-signing-key-test-signing-key-123", masterKey: Buffer.alloc(32, 3), publicUrl: "http://api.test" },
});
type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
async function call(method: string, path: string, o: { body?: unknown; cookie?: string; bearer?: string } = {}) {
  const headers: Record<string, string> = { "content-type": "application/json", "x-forwarded-for": "7.7.7.7" };
  if (o.cookie) { headers.cookie = o.cookie; headers.origin = ORIGIN; }
  if (o.bearer) headers.authorization = `Bearer ${o.bearer}`;
  const res = await app.request(path, { method, headers, body: o.body === undefined ? undefined : JSON.stringify(o.body) });
  const text = await res.text(); let json: Json = {}; try { json = text ? JSON.parse(text) : {}; } catch { /* sse */ }
  return { status: res.status, json, text, cookie: res.headers.get("set-cookie")?.split(";")[0] };
}

async function goPublic(db_: typeof db, wid: string, aid: string, base: string, cookie: string) {
  await withTenant(db_, { workspaceId: wid }, (tx) => tx.execute(sql`UPDATE workspaces SET plan = 'standard' WHERE id = ${wid}::uuid`));
  const r = await app.request(`${base}/agents/${aid}/publish`, { method: "POST", headers: { cookie, origin: ORIGIN } });
  if (r.status !== 200) throw new Error("publish failed " + r.status);
}

let n = 0;
async function signup(label: string) { const email = `${label}${++n}@example.com`; const r = await call("POST", "/v1/auth/signup", { body: { email, password: "correct-horse-battery" } }); return { email, cookie: r.cookie!, id: r.json.user.id as string }; }
async function setup(handoff: object = {}) {
  const owner = await signup("own");
  const wid = (await call("POST", "/v1/workspaces", { cookie: owner.cookie, body: { name: "W", slug: `desk-ws-${n}` } })).json.workspace.id as string;
  const aid = (await call("POST", `/v1/workspaces/${wid}/agents`, { cookie: owner.cookie, body: { name: "Desk" } })).json.agent.id as string;
  const b = `/v1/workspaces/${wid}`;
  await call("PATCH", `${b}/agents/${aid}`, { cookie: owner.cookie, body: { config: { handoff } } });
  await call("POST", `${b}/agents/${aid}/sources`, { cookie: owner.cookie, body: { type: "text", title: "KB", text: "Our refund policy allows returns within thirty days of purchase for unused items." } });
  await Promise.all(pending.splice(0));
  await goPublic(db, wid, aid, b, owner.cookie);
  const agentKey = (await call("GET", `${b}/agents/${aid}`, { cookie: owner.cookie })).json.agent.publicKey as string;
  const chat = (message: string, conversation_id?: string) => call("POST", `${b}/agents/${aid}/chat`, { cookie: owner.cookie, body: { message, conversation_id } });
  return { owner, wid, aid, b, chat, agentKey };
}
async function addMember(t: Awaited<ReturnType<typeof setup>>, role: string) {
  const u = await signup(role);
  await call("POST", `${t.b}/invitations`, { cookie: t.owner.cookie, body: { email: u.email, role } });
  // invitation token is only mailed; mint one directly for the test
  const tok = "tok-" + Math.random().toString(36).slice(2) + "xxxxxxxx";
  const { sha256 } = await import("@agentbase/core");
  await withTenant(db, { workspaceId: t.wid }, (tx) => tx.execute(sql`UPDATE invitations SET token_hash = ${sha256(tok)} WHERE email = ${u.email}`));
  expect((await call("POST", "/v1/invitations/accept", { cookie: u.cookie, body: { token: tok } })).status).toBe(200);
  return u;
}

beforeAll(async () => { await resetDb(); });
beforeEach(async () => { await redis.flushdb(); });
afterAll(async () => { await close(); redis.disconnect(); });

describe("escalation rules", () => {
  it("escalates deterministically when the user asks for a human, with SLA ticket", async () => {
    const t = await setup({ slaFirstResponseMinutes: 30 });
    const r = await t.chat("I want to speak to a real person");
    expect(r.json.handoff).toBeTruthy(); expect(r.json.usage.credits).toBe(0); // no model call
    const tickets = (await call("GET", `${t.b}/tickets`, { cookie: t.owner.cookie })).json.data;
    expect(tickets).toHaveLength(1); expect(tickets[0]).toMatchObject({ status: "open", conversation_id: r.json.conversation_id, overdue: false });
    expect(new Date(tickets[0].sla_due_at).getTime() - Date.now()).toBeGreaterThan(29 * 60_000);
    const again = await t.chat("hello??", r.json.conversation_id);
    expect(again.json.finish_reason).toBe("handoff_pending");
    expect((await call("GET", `${t.b}/tickets`, { cookie: t.owner.cookie })).json.data).toHaveLength(1); // idempotent
  });
  it("escalates on configured keywords, negative sentiment, no-match and action failure", async () => {
    const kw = await setup({ keywords: ["chargeback"] });
    expect((await kw.chat("I will file a chargeback")).json.handoff).toContain("chargeback");
    const sent = await setup({ onNegativeSentiment: true });
    expect(negativeSentiment("This is a SCAM, absolutely terrible!!!")).toBeGreaterThanOrEqual(2);
    expect((await sent.chat("This is a SCAM, absolutely terrible!!!")).json.handoff).toMatch(/negative/i);
    expect((await sent.chat("thanks, the refund policy question is answered")).json.handoff).toBeNull();
    const nm = await setup({ onNoMatch: true });
    expect((await nm.chat("Explain quantum chromodynamics lagrangians")).json.handoff).toBe("no_match");
    expect((await call("GET", `${nm.b}/tickets`, { cookie: nm.owner.cookie })).json.data[0].reason).toMatch(/No good knowledge match/);
  });
  it("does not escalate when rules are off", async () => {
    const t = await setup({ onUserRequest: false });
    expect((await t.chat("let me talk to a human")).json.handoff).toBeNull();
  });
});

describe("inbox, takeover and handback", () => {
  it("lets a support agent claim, reply as a human, note internally, and hand back", async () => {
    const t = await setup(); const agent = await addMember(t, "support_agent");
    const r = await t.chat("I need a real person"); const cid = r.json.conversation_id;
    const tid = (await call("GET", `${t.b}/tickets?assignee=none`, { cookie: agent.cookie })).json.data[0].id;
    expect((await call("POST", `${t.b}/tickets/${tid}/claim`, { cookie: agent.cookie })).json.ticket.assigneeId).toBe(agent.id);
    expect((await call("GET", `${t.b}/tickets?assignee=me`, { cookie: agent.cookie })).json.data).toHaveLength(1);
    const reply = await call("POST", `${t.b}/conversations/${cid}/human-reply`, { cookie: agent.cookie, body: { text: "Hi, I'm Sam from support." } });
    expect(reply.status).toBe(201);
    const detail = (await call("GET", `${t.b}/tickets/${tid}`, { cookie: agent.cookie })).json;
    expect(detail.ticket.status).toBe("pending"); expect(detail.ticket.firstResponseAt).toBeTruthy();
    expect(detail.messages.map((m: Json) => m.role)).toContain("human");
    expect((await call("POST", `${t.b}/tickets/${tid}/notes`, { cookie: agent.cookie, body: { body: "Customer is VIP" } })).status).toBe(201);
    // while a human owns the thread, the agent stays silent even for visitor messages
    expect((await t.chat("are you there?", cid)).json.finish_reason).toBe("handoff_pending");
    expect((await call("POST", `${t.b}/conversations/${cid}/handback`, { cookie: agent.cookie })).status).toBe(204);
    const resumed = await t.chat("what is the refund policy?", cid);
    expect(resumed.json.message.content).toMatch(/thirty days/); // agent resumed
    expect((await call("POST", `${t.b}/conversations/${cid}/handback`, { cookie: agent.cookie })).status).toBe(409);
  });
  it("supports manual takeover of a live AI conversation and refuses human replies without takeover", async () => {
    const t = await setup();
    const r = await t.chat("what is the refund policy?"); const cid = r.json.conversation_id;
    expect((await call("POST", `${t.b}/conversations/${cid}/human-reply`, { cookie: t.owner.cookie, body: { text: "hi" } })).status).toBe(409);
    expect((await call("POST", `${t.b}/conversations/${cid}/takeover`, { cookie: t.owner.cookie, body: {} })).status).toBe(200);
    expect((await call("POST", `${t.b}/conversations/${cid}/human-reply`, { cookie: t.owner.cookie, body: { text: "hi" } })).status).toBe(201);
  });
  it("resolving a ticket closes the conversation; visitors can reopen it with the agent", async () => {
    const t = await setup(); const r = await t.chat("real person please"); const cid = r.json.conversation_id;
    const tid = (await call("GET", `${t.b}/tickets`, { cookie: t.owner.cookie })).json.data[0].id;
    await call("PATCH", `${t.b}/tickets/${tid}`, { cookie: t.owner.cookie, body: { status: "resolved", priority: "low" } });
    expect((await call("GET", `${t.b}/conversations/${cid}`, { cookie: t.owner.cookie })).json.conversation.status).toBe("closed");
    expect((await t.chat("what is the refund policy?", cid)).json.message.content).toMatch(/thirty days/);
  });
  it("flags overdue tickets by SLA", async () => {
    const t = await setup(); await t.chat("human please");
    await withTenant(db, { workspaceId: t.wid }, (tx) => tx.execute(sql`UPDATE tickets SET sla_due_at = now() - interval '5 minutes'`));
    expect((await call("GET", `${t.b}/tickets?overdue=true`, { cookie: t.owner.cookie })).json.data).toHaveLength(1);
  });
  it("enforces roles: viewers cannot work tickets, assignee must be a member, tenants are isolated", async () => {
    const t = await setup(); const viewer = await addMember(t, "viewer"); const other = await setup();
    const r = await t.chat("human please"); const cid = r.json.conversation_id;
    const tid = (await call("GET", `${t.b}/tickets`, { cookie: viewer.cookie })).json.data[0].id; // viewers can read
    expect((await call("POST", `${t.b}/tickets/${tid}/claim`, { cookie: viewer.cookie })).status).toBe(403);
    expect((await call("POST", `${t.b}/conversations/${cid}/human-reply`, { cookie: viewer.cookie, body: { text: "x" } })).status).toBe(403);
    expect((await call("POST", `${t.b}/tickets/${tid}/assign`, { cookie: t.owner.cookie, body: { user_id: other.owner.id } })).status).toBe(400);
    expect((await call("GET", `${t.b}/tickets/${tid}`, { cookie: other.owner.cookie })).status).toBe(404);
  });
  it("manages canned replies and presence", async () => {
    const t = await setup();
    const c = await call("POST", `${t.b}/canned-replies`, { cookie: t.owner.cookie, body: { title: "Greeting", body: "Hi! How can I help?" } });
    expect((await call("GET", `${t.b}/canned-replies`, { cookie: t.owner.cookie })).json.data).toHaveLength(1);
    expect((await call("DELETE", `${t.b}/canned-replies/${c.json.reply.id}`, { cookie: t.owner.cookie })).status).toBe(204);
    await call("POST", `${t.b}/presence`, { cookie: t.owner.cookie });
    expect((await call("GET", `${t.b}/presence`, { cookie: t.owner.cookie })).json.online[0].email).toBe(t.owner.email);
  });
});

describe("realtime", () => {
  async function readEvents(res: Response, want: number, ms = 3000): Promise<{ event: string; data: Json }[]> {
    const reader = res.body!.getReader(); const dec = new TextDecoder(); let buf = ""; const out: { event: string; data: Json }[] = [];
    const deadline = Date.now() + ms;
    while (out.length < want && Date.now() < deadline) {
      const r = await Promise.race([reader.read(), new Promise<{ done: true; value: undefined }>((rs) => setTimeout(() => rs({ done: true, value: undefined }), Math.max(deadline - Date.now(), 1)))]);
      if (r.done) break;
      buf += dec.decode(r.value, { stream: true });
      for (const blk of buf.split("\n\n").slice(0, -1)) { const e = /event: (\S+)/.exec(blk)?.[1]; const d = /data: (.*)/.exec(blk)?.[1]; if (e && d) out.push({ event: e, data: JSON.parse(d) }); }
      buf = buf.slice(buf.lastIndexOf("\n\n") + 2);
    }
    await reader.cancel().catch(() => {}); return out;
  }
  it("pushes new tickets to staff and human replies to the visitor", async () => {
    const t = await setup();
    const staff = await app.request(`${`/v1/workspaces/${t.wid}`}/events`, { headers: { cookie: t.owner.cookie } });
    expect(staff.headers.get("content-type")).toContain("text/event-stream");
    const staffEvents = readEvents(staff, 2);
    await new Promise((r) => setTimeout(r, 150));
    const r = await t.chat("I want a real person"); const cid = r.json.conversation_id;
    const got = await staffEvents;
    expect(got.map((e) => e.event)).toContain("ready");
    expect(got.some((e) => e.data.type === "ticket-created" && e.data.conversationId === cid)).toBe(true);

    // visitor side
    const sess = await call("POST", `/public/agents/${t.agentKey}/session`, { body: {} });
    const vchat = await app.request(`/public/agents/${t.agentKey}/chat`, { method: "POST", headers: { authorization: `Bearer ${sess.json.session}`, "content-type": "application/json", "x-forwarded-for": "6.6.6.6" }, body: JSON.stringify({ message: "talk to a human" }) });
    const vcid = [...(await vchat.text()).matchAll(/"conversationId":"([^"]+)"/g)][0]![1]!;
    const visitor = await app.request(`/public/agents/${t.agentKey}/conversation/stream?conversation_id=${vcid}`, { headers: { authorization: `Bearer ${sess.json.session}` } });
    const visitorEvents = readEvents(visitor, 2); await new Promise((r) => setTimeout(r, 150));
    await call("POST", `${t.b}/conversations/${vcid}/human-reply`, { cookie: t.owner.cookie, body: { text: "Hello from a human" } });
    const v = await visitorEvents;
    expect(v.some((e) => e.data.type === "human-message" && e.data.text === "Hello from a human")).toBe(true);
    // another visitor cannot subscribe to this conversation
    const other = await call("POST", `/public/agents/${t.agentKey}/session`, { body: {} });
    expect((await app.request(`/public/agents/${t.agentKey}/conversation/stream?conversation_id=${vcid}`, { headers: { authorization: `Bearer ${other.json.session}` } })).status).toBe(404);
  });
});

describe("Backstage assistant", () => {
  it("summarizes, drafts replies from the knowledge base, and looks up customers", async () => {
    const t = await setup();
    await call("POST", `${t.b}/contacts`, { cookie: t.owner.cookie, body: { contacts: [{ external_id: "u-1", name: "Ada Lovelace", email: "ada@example.com", attributes: { plan: "enterprise" } }] } });
    const r = await t.chat("what is the refund policy?"); const cid = r.json.conversation_id;
    const sum = await call("POST", `${t.b}/conversations/${cid}/summarize`, { cookie: t.owner.cookie });
    expect(sum.json.summary).toMatch(/refund policy/); expect(sum.json.method).toBe("extractive");
    const draft = await call("POST", `${t.b}/conversations/${cid}/draft-reply`, { cookie: t.owner.cookie });
    expect(draft.json.draft).toMatch(/thirty days/); expect(draft.json.sources).toBeGreaterThan(0);
    const cust = await call("GET", `${t.b}/backstage/customers?q=enterprise`, { cookie: t.owner.cookie });
    expect(cust.json.data[0]).toMatchObject({ name: "Ada Lovelace" });
    expect((await call("GET", `${t.b}/backstage/customers?q=%25`, { cookie: t.owner.cookie })).json.data).toHaveLength(0); // wildcard is escaped
  });
});
