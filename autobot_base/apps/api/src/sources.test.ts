import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { Redis } from "ioredis";
import { createDb } from "@agentbase/db";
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
async function call(method: string, path: string, opts: { body?: unknown; cookie?: string; form?: FormData } = {}) {
  const headers: Record<string, string> = { origin: ORIGIN };
  if (!opts.form) headers["content-type"] = "application/json";
  if (opts.cookie) headers.cookie = opts.cookie;
  const res = await app.request(path, { method, headers, body: opts.form ?? (opts.body === undefined ? undefined : JSON.stringify(opts.body)) });
  const text = await res.text();
  return { status: res.status, json: (text ? JSON.parse(text) : {}) as Json, cookie: res.headers.get("set-cookie")?.split(";")[0] };
}
let n = 0;
async function setup() {
  const email = `s${++n}@example.com`;
  const su = await call("POST", "/v1/auth/signup", { body: { email, password: "correct-horse-battery" } });
  const cookie = su.cookie!;
  const w = await call("POST", "/v1/workspaces", { cookie, body: { name: "W", slug: `src-ws-${n}` } });
  const wid = w.json.workspace.id as string;
  const a = await call("POST", `/v1/workspaces/${wid}/agents`, { cookie, body: { name: "Bot" } });
  return { cookie, wid, aid: a.json.agent.id as string };
}
const flush = async () => { await Promise.all(pending.splice(0)); };

beforeAll(async () => { await resetDb(); });
beforeEach(async () => { await redis.flushdb(); });
afterAll(async () => { await close(); redis.disconnect(); });

describe("sources API", () => {
  it("creates text + qa sources, ingests, and searches with citations", async () => {
    const { cookie, wid, aid } = await setup();
    const base = `/v1/workspaces/${wid}/agents/${aid}`;
    const t = await call("POST", `${base}/sources`, { cookie, body: { type: "text", title: "Handbook", text: "Our returns window is thirty days for unopened items bought directly from the store." } });
    expect(t.status).toBe(201); expect(t.json.source.status).toBe("queued");
    await call("POST", `${base}/sources`, { cookie, body: { type: "qa", title: "FAQ", pairs: [{ q: "Do you ship internationally?", a: "Yes, we ship to over forty countries worldwide." }] } });
    await flush();
    const list = await call("GET", `${base}/sources`, { cookie });
    expect(list.json.data.map((s: Json) => s.status)).toEqual(["ready", "ready"]);
    const s = await call("POST", `${base}/search`, { cookie, body: { query: "international shipping countries" } });
    expect(s.json.no_match).toBe(false);
    expect(s.json.chunks[0].source_title).toBe("FAQ");
    expect((await call("POST", `${base}/search`, { cookie, body: { query: "zzz qqq xylophone" } })).json.no_match).toBe(true);
  });

  it("uploads markdown files and rejects bad types / oversize", async () => {
    const { cookie, wid, aid } = await setup();
    const base = `/v1/workspaces/${wid}/agents/${aid}`;
    const fd = new FormData(); fd.set("file", new File(["# Warranty\n\nAll devices include a two year limited warranty covering defects in materials."], "warranty.md", { type: "text/markdown" }));
    const up = await call("POST", `${base}/sources/file`, { cookie, form: fd });
    expect(up.status).toBe(201); await flush();
    expect((await call("GET", `${base}/sources/${up.json.source.id}`, { cookie })).json.source.status).toBe("ready");
    const bad = new FormData(); bad.set("file", new File(["MZ"], "evil.exe"));
    expect((await call("POST", `${base}/sources/file`, { cookie, form: bad })).status).toBe(400);
    const big = new FormData(); big.set("file", new File([new Uint8Array(11 * 1024 * 1024)], "big.txt"));
    expect((await call("POST", `${base}/sources/file`, { cookie, form: big })).status).toBe(400);
  });

  it("surfaces ingestion failures (SSRF) on the source and allows retry", async () => {
    const { cookie, wid, aid } = await setup();
    const base = `/v1/workspaces/${wid}/agents/${aid}`;
    const r = await call("POST", `${base}/sources`, { cookie, body: { type: "url", url: "http://169.254.169.254/latest/meta-data/" } });
    await flush();
    const s = (await call("GET", `${base}/sources/${r.json.source.id}`, { cookie })).json.source;
    expect(s.status).toBe("failed"); expect(s.error).toMatch(/not allowed/);
    expect((await call("POST", `${base}/sources/${s.id}/retry`, { cookie })).status).toBe(202); await flush();
  });

  it("validates input, enforces source quota, and isolates tenants", async () => {
    const a = await setup(), b = await setup();
    const base = `/v1/workspaces/${a.wid}/agents/${a.aid}`;
    expect((await call("POST", `${base}/sources`, { cookie: a.cookie, body: { type: "url", url: "ftp://x.test/f" } })).status).toBe(400);
    expect((await call("POST", `${base}/sources`, { cookie: a.cookie, body: { type: "text", title: "x", text: "short" } })).status).toBe(400);
    expect((await call("GET", `${base}/sources`, { cookie: b.cookie })).status).toBe(404);
    expect((await call("POST", `/v1/workspaces/${b.wid}/agents/${a.aid}/search`, { cookie: b.cookie, body: { query: "x" } })).status).toBe(404);
    for (let i = 0; i < 10; i++) expect((await call("POST", `${base}/sources`, { cookie: a.cookie, body: { type: "text", title: `t${i}`, text: `Some reasonably long text number ${i} for quota testing purposes.` } })).status).toBe(201);
    expect((await call("POST", `${base}/sources`, { cookie: a.cookie, body: { type: "text", title: "over", text: "Another reasonably long text that exceeds the free plan source quota." } })).status).toBe(403);
    await flush();
  });
});
