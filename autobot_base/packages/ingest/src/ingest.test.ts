import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { createDb, schema, withTenant } from "@agentbase/db";
import { appUrlFrom, resetDb } from "@agentbase/db/testing";
import { chunkSections, crawl, hashingEmbedder, isBlockedIp, parseCsv, parseDocument, parseRobots, parseSitemap, processSource, retrieve, safeFetch } from "./index.js";

describe("SSRF guard", () => {
  it.each(["127.0.0.1", "10.1.2.3", "172.16.5.5", "192.168.0.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "::1", "fe80::1", "fc00::1", "::ffff:127.0.0.1", "::ffff:7f00:1", "224.0.0.1"])("blocks %s", (ip) => expect(isBlockedIp(ip)).toBe(true));
  it.each(["93.184.216.34", "8.8.8.8", "2606:4700:4700::1111"])("allows public %s", (ip) => expect(isBlockedIp(ip)).toBe(false));

  it("rejects hosts that resolve to private addresses", async () => {
    await expect(safeFetch("http://evil.test/", { resolver: async () => [{ address: "10.0.0.5", family: 4 }] })).rejects.toThrow(/not allowed/);
  });
  it("rejects if ANY resolved address is private (mixed answers)", async () => {
    await expect(safeFetch("http://mixed.test/", { resolver: async () => [{ address: "93.184.216.34", family: 4 }, { address: "127.0.0.1", family: 4 }] })).rejects.toThrow(/not allowed/);
  });
  it("blocks cloud metadata and literal-IP URLs", async () => {
    await expect(safeFetch("http://169.254.169.254/latest/meta-data/")).rejects.toThrow(/not allowed/);
    await expect(safeFetch("http://[::1]:80/")).rejects.toThrow(/not allowed/);
    await expect(safeFetch("http://0x7f000001/")).rejects.toThrow();
  });
  it("rejects non-http schemes and credentials", async () => {
    await expect(safeFetch("file:///etc/passwd")).rejects.toThrow(/http/);
    await expect(safeFetch("ftp://x.test/")).rejects.toThrow();
    await expect(safeFetch("http://user:pw@x.test/", { resolver: async () => [{ address: "93.184.216.34", family: 4 }] })).rejects.toThrow(/Credentials/);
  });
  it("resolves exactly once per hop (DNS rebinding cannot swap the address)", async () => {
    let calls = 0;
    const resolver = async () => { calls++; return calls === 1 ? [{ address: "93.184.216.34", family: 4 as const }] : [{ address: "127.0.0.1", family: 4 as const }]; };
    // Connection to the public IP will fail/time out quickly in the sandbox; we only assert resolution behaviour.
    await safeFetch("http://rebind.test/", { resolver, timeoutMs: 300 }).catch(() => {});
    expect(calls).toBe(1);
  });
});

let server: Server; let base: string;
beforeAll(async () => {
  server = createServer((req, res) => {
    const u = req.url ?? "/";
    const send = (code: number, type: string, body: string, h: Record<string, string> = {}) => { res.writeHead(code, { "content-type": type, ...h }); res.end(body); };
    if (u === "/redirect-private") return send(302, "text/plain", "", { location: `http://127.0.0.1:${(server.address() as AddressInfo).port}/secret` });
    if (u === "/secret") return send(200, "text/plain", "TOP SECRET");
    if (u === "/robots.txt") return send(200, "text/plain", "User-agent: *\nDisallow: /private\nSitemap: " + base + "/sitemap.xml");
    if (u === "/sitemap.xml") return send(200, "application/xml", `<urlset><url><loc>${base}/hidden-gem</loc></url></urlset>`);
    if (u === "/hidden-gem") return send(200, "text/html", "<html><title>Gem</title><body><main><h1>Gem</h1><p>The warranty lasts 24 months from purchase for all hardware products sold by Acme.</p></main></body></html>");
    if (u === "/private") return send(200, "text/html", "<html><body><main><p>should never be crawled private content here</p></main></body></html>");
    if (u === "/big") return send(200, "text/plain", "x".repeat(2_000_000));
    if (u === "/") return send(200, "text/html", `<html><title>Home</title><body><nav>menu</nav><main><h1>Acme Support</h1><p>Refunds are available within 30 days of purchase if the item is unused.</p><a href="/shipping">Shipping</a> <a href="/private">Private</a> <a href="https://other.example/x">Ext</a></main><script>evil()</script></body></html>`);
    if (u === "/shipping") return send(200, "text/html", "<html><title>Shipping</title><body><main><h2>Shipping times</h2><p>Standard shipping takes 3 to 5 business days within the continental United States.</p></main></body></html>");
    send(404, "text/plain", "nope");
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://localhost:${(server.address() as AddressInfo).port}`;
});
afterAll(() => { server.close(); });
const OPEN = { allowPrivateHosts: ["localhost"], resolver: async () => [{ address: "127.0.0.1", family: 4 as const }] };

describe("fetching", () => {
  it("re-validates redirects (redirect-to-private is blocked)", async () => {
    await expect(safeFetch(`${base}/redirect-private`, OPEN)).rejects.toThrow(/not allowed/);
  });
  it("caps response size", async () => {
    await expect(safeFetch(`${base}/big`, { ...OPEN, maxBytes: 100_000 })).rejects.toThrow(/too large/);
  });
});

describe("parsing & chunking", () => {
  it("extracts main content from HTML and drops chrome", async () => {
    const r = await safeFetch(base + "/", OPEN);
    const p = await parseDocument({ bytes: r.body, mime: r.contentType, url: r.url });
    const text = p.sections.map((s) => s.text).join(" ");
    expect(text).toContain("Refunds are available");
    expect(text).not.toContain("menu");
    expect(text).not.toContain("evil()");
    expect(p.title).toBe("Home");
  });
  it("parses markdown by heading, csv by rows", async () => {
    const md = await parseDocument({ bytes: Buffer.from("# A\nalpha text here is long enough\n\n## B\nbeta text here is long enough"), filename: "x.md" });
    expect(md.sections.map((s) => s.metadata.heading)).toEqual(["A", "B"]);
    expect(parseCsv('name,price\n"Widget, large",9.99\nGadget,5\n')[0]!.text).toContain("name: Widget, large; price: 9.99");
  });
  it("chunks to size with overlap and dedupes by hash", () => {
    const para = (n: number) => `Paragraph ${n}. ` + "Lorem ipsum dolor sit amet. ".repeat(40);
    const chunks = chunkSections([{ text: [1, 2, 3, 4, 5, 6].map(para).join("\n\n"), metadata: { a: 1 } }, { text: para(1), metadata: {} }]);
    expect(chunks.length).toBeGreaterThan(2);
    expect(chunks.every((c) => c.content.length <= 3300)).toBe(true);
    expect(new Set(chunks.map((c) => c.hash)).size).toBe(chunks.length);
  });
  it("rejects unsupported types", async () => {
    await expect(parseDocument({ bytes: Buffer.from("x"), mime: "application/x-msdownload", filename: "a.exe" })).rejects.toThrow(/Unsupported/);
  });
  it("evaluates robots.txt with longest-match rules and sitemaps", () => {
    const r = parseRobots("User-agent: *\nDisallow: /a\nAllow: /a/ok\nSitemap: https://x.test/s.xml");
    expect(r.allowed("/b")).toBe(true); expect(r.allowed("/a/x")).toBe(false); expect(r.allowed("/a/ok/1")).toBe(true);
    expect(r.sitemaps).toEqual(["https://x.test/s.xml"]);
    expect(parseSitemap("<urlset><url><loc>https://x.test/1</loc></url></urlset>").urls).toEqual(["https://x.test/1"]);
  });
});

describe("crawler", () => {
  it("is same-origin, honours robots, follows sitemap, respects limits", async () => {
    const pages = await crawl(base + "/", { ...OPEN, maxPages: 10, maxDepth: 2 });
    const urls = pages.map((p) => new URL(p.url).pathname).sort();
    expect(urls).toEqual(["/", "/hidden-gem", "/shipping"]);
    expect((await crawl(base + "/", { ...OPEN, maxPages: 1, maxDepth: 2 })).length).toBe(1);
  });
});

describe("pipeline + retrieval (Postgres)", () => {
  const { db, close } = createDb(appUrlFrom(), { max: 4 });
  let ws: string; let agent: string;
  const deps = () => ({ db, embedder: hashingEmbedder, fetchOptions: OPEN });
  afterAll(() => close());

  async function mk(type: string, title: string, config: object, extra: Partial<typeof schema.sources.$inferInsert> = {}) {
    const [s] = await withTenant(db, { workspaceId: ws }, (tx) => tx.insert(schema.sources).values({ workspaceId: ws, agentId: agent, type, title, config, ...extra }).returning());
    return s!.id;
  }
  const status = async (id: string) => (await withTenant(db, { workspaceId: ws }, (tx) => tx.select().from(schema.sources).where(sql`id = ${id}`)))[0]!;

  beforeAll(async () => {
    await resetDb();
    const [u] = await db.insert(schema.users).values({ email: "i@example.com", passwordHash: "x" }).returning();
    ws = ((await db.execute(sql`SELECT create_workspace(${u!.id}::uuid, 'ing', 'ing-ws') AS id`))[0] as { id: string }).id;
    [agent] = (await withTenant(db, { workspaceId: ws }, (tx) => tx.insert(schema.agents).values({ workspaceId: ws, name: "A" }).returning({ id: schema.agents.id }))).map((a) => a.id) as [string];
  });

  it("ingests text/qa, reaches ready, and retrieves with citations metadata", async () => {
    const t = await mk("text", "Handbook", { text: "Our office is open Monday to Friday from nine to five. Support is available by email at all times.\n\nParking is free for visitors in the north lot behind the building." });
    const q = await mk("qa", "FAQ", { pairs: [{ q: "What is the refund window?", a: "Refunds are accepted within 30 days of purchase." }] });
    expect(await processSource(deps(), ws, t)).toMatchObject({ added: 1 });
    await processSource(deps(), ws, q);
    expect((await status(t)).status).toBe("ready");
    const r = await retrieve(db, hashingEmbedder, { workspaceId: ws, agentId: agent, query: "how many days to get a refund" });
    expect(r.noMatch).toBe(false);
    expect(r.chunks[0]!.sourceTitle).toBe("FAQ");
    const none = await retrieve(db, hashingEmbedder, { workspaceId: ws, agentId: agent, query: "quantum chromodynamics lagrangian" });
    expect(none.noMatch).toBe(true);
  });

  it("matches intent words to how businesses write them (cost -> pricing, support -> email)", async () => {
    const id = await mk("text", "Pricing page", { text: "Pricing: free plan, Pro $12 and Business $25 per user per month, billed yearly with a discount.\n\nContact: write to help@acme.test and our team replies within a day." });
    await processSource(deps(), ws, id);
    const price = await retrieve(db, hashingEmbedder, { workspaceId: ws, agentId: agent, query: "How much does it cost?" });
    expect(price.noMatch).toBe(false); expect(price.chunks[0]!.content).toContain("Pro $12");
    const who = await retrieve(db, hashingEmbedder, { workspaceId: ws, agentId: agent, query: "how can I reach support?" });
    expect(who.noMatch).toBe(false); expect(who.chunks[0]!.content).toContain("help@acme.test");
    expect((await retrieve(db, hashingEmbedder, { workspaceId: ws, agentId: agent, query: "explain quantum chromodynamics lagrangians" })).noMatch).toBe(true); // expansion must not make everything match
  });

  it("re-ingest skips unchanged chunks and removes stale ones", async () => {
    const id = await mk("text", "Evolving", { text: "First version of the policy document explains returns in detail for customers." });
    expect(await processSource(deps(), ws, id)).toMatchObject({ added: 1, removed: 0 });
    expect(await processSource(deps(), ws, id)).toMatchObject({ added: 0, removed: 0, unchanged: 1 });
    await withTenant(db, { workspaceId: ws }, (tx) => tx.update(schema.sources).set({ config: { text: "Second version of the policy document explains exchanges in detail for customers." } }).where(sql`id = ${id}`));
    expect(await processSource(deps(), ws, id)).toMatchObject({ added: 1, removed: 1 });
  });

  it("crawls a site end to end and answers from crawled pages", async () => {
    const id = await mk("crawl", "Site", { url: base + "/", maxPages: 10, maxDepth: 2 });
    const res = await processSource(deps(), ws, id);
    expect(res!.added).toBeGreaterThanOrEqual(3);
    const r = await retrieve(db, hashingEmbedder, { workspaceId: ws, agentId: agent, query: "how long does standard shipping take" });
    expect(r.chunks[0]!.content).toContain("3 to 5 business days");
    expect((r.chunks[0]!.metadata as { url?: string }).url).toContain("/shipping");
  });

  it("records failures with a safe message and never leaks internals", async () => {
    const id = await mk("url", "Bad", { url: "http://169.254.169.254/latest/meta-data/" });
    expect(await processSource({ db, embedder: hashingEmbedder }, ws, id)).toBeNull();
    const s = await status(id);
    expect(s.status).toBe("failed");
    expect(s.error).toMatch(/not allowed/);
  });

  it("enforces plan size quota", async () => {
    await db.execute(sql`UPDATE workspaces SET plan = 'free' WHERE id = ${ws}::uuid`);
    await withTenant(db, { workspaceId: ws }, (tx) => tx.update(schema.sources).set({ charCount: 499_990 }).where(sql`title = 'Handbook'`));
    const id = await mk("text", "TooBig", { text: "A reasonably long sentence that pushes this workspace over its plan limit for stored characters." });
    expect(await processSource(deps(), ws, id)).toBeNull();
    expect((await status(id)).error).toMatch(/Plan limit/);
  });

  it("isolates chunks between tenants", async () => {
    const [u2] = await db.insert(schema.users).values({ email: "o@example.com", passwordHash: "x" }).returning();
    const ws2 = ((await db.execute(sql`SELECT create_workspace(${u2!.id}::uuid, 'other', 'other-ws') AS id`))[0] as { id: string }).id;
    const r = await retrieve(db, hashingEmbedder, { workspaceId: ws2, agentId: agent, query: "refund" });
    expect(r.chunks).toHaveLength(0);
  });
});
