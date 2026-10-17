import type { Hono } from "hono";
import { and, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { AppError, PLAN_LIMITS, type Plan } from "@agentbase/core";
import { schema, withTenant } from "@agentbase/db";
import { retrieve } from "@agentbase/ingest";
import type { Deps } from "./deps.js";
import { audit, authorize, workspaceScope } from "./auth.js";
import { clientIp, parseBody, parseWith, type Env } from "./http.js";

const url = z.string().url().max(2000).refine((u) => /^https?:\/\//i.test(u), "Only http(s) URLs");
const Create = z.discriminatedUnion("type", [
  z.object({ type: z.literal("text"), title: z.string().trim().min(1).max(200), text: z.string().min(20).max(2_000_000) }),
  z.object({ type: z.literal("qa"), title: z.string().trim().min(1).max(200), pairs: z.array(z.object({ q: z.string().min(1).max(1000), a: z.string().min(1).max(10000) })).min(1).max(500) }),
  z.object({ type: z.literal("url"), title: z.string().trim().max(200).optional(), url, recrawl: z.enum(["daily", "weekly"]).optional() }),
  z.object({ type: z.literal("crawl"), title: z.string().trim().max(200).optional(), url, maxPages: z.number().int().min(1).max(1000).default(25), maxDepth: z.number().int().min(0).max(5).default(2), sitemap: z.boolean().default(true), recrawl: z.enum(["daily", "weekly"]).optional() }),
]);

const COLS = {
  id: schema.sources.id, agentId: schema.sources.agentId, type: schema.sources.type, title: schema.sources.title, status: schema.sources.status,
  progress: schema.sources.progress, error: schema.sources.error, charCount: schema.sources.charCount, chunkCount: schema.sources.chunkCount,
  recrawlInterval: schema.sources.recrawlInterval, lastIngestedAt: schema.sources.lastIngestedAt, createdAt: schema.sources.createdAt,
};
const MAX_UPLOAD = 10 * 1024 * 1024;

export function registerSourceRoutes(app: Hono<Env>, deps: Deps) {
  const ws = workspaceScope(deps);
  const A = "/v1/workspaces/:wid/agents/:aid";

  async function agentGuard(wid: string, aid: string) {
    if (!z.string().uuid().safeParse(aid).success) throw new AppError("not_found", "Agent not found");
    const [a] = await withTenant(deps.db, { workspaceId: wid }, (tx) => tx.select({ id: schema.agents.id }).from(schema.agents).where(eq(schema.agents.id, aid)));
    if (!a) throw new AppError("not_found", "Agent not found");
  }
  async function planOf(wid: string): Promise<Plan> {
    const [w] = await withTenant(deps.db, { workspaceId: wid }, (tx) => tx.select({ plan: schema.workspaces.plan }).from(schema.workspaces).where(eq(schema.workspaces.id, wid)));
    return (w?.plan ?? "free") as Plan;
  }
  async function assertSourceQuota(wid: string) {
    const limit = PLAN_LIMITS[await planOf(wid)].sources;
    const [n] = await withTenant(deps.db, { workspaceId: wid }, (tx) => tx.select({ n: sql<number>`count(*)::int` }).from(schema.sources));
    if ((n?.n ?? 0) >= limit) throw new AppError("forbidden", `Plan limit reached: ${limit} sources`);
  }
  const hostTitle = (u: string) => new URL(u).host;

  app.get(`${A}/sources`, ws, async (c) => {
    authorize(c, "agents:read");
    const { id: wid } = c.get("ws")!; const aid = c.req.param("aid"); await agentGuard(wid, aid);
    const rows = await withTenant(deps.db, { workspaceId: wid }, (tx) => tx.select(COLS).from(schema.sources).where(eq(schema.sources.agentId, aid)).orderBy(desc(schema.sources.createdAt)));
    return c.json({ data: rows });
  });

  app.post(`${A}/sources`, ws, async (c) => {
    authorize(c, "agents:write");
    const { id: wid } = c.get("ws")!; const aid = c.req.param("aid"); await agentGuard(wid, aid);
    const b = await parseBody(c, Create);
    await assertSourceQuota(wid);
    const config = b.type === "text" ? { text: b.text } : b.type === "qa" ? { pairs: b.pairs } : b.type === "url" ? { url: b.url } : { url: b.url, maxPages: b.maxPages, maxDepth: b.maxDepth, sitemap: b.sitemap };
    const title = b.title || (b.type === "url" || b.type === "crawl" ? hostTitle(b.url) : "Untitled");
    const recrawl = (b.type === "url" || b.type === "crawl") ? b.recrawl ?? null : null;
    const [row] = await withTenant(deps.db, { workspaceId: wid }, (tx) =>
      tx.insert(schema.sources).values({ workspaceId: wid, agentId: aid, type: b.type, title, config, recrawlInterval: recrawl }).returning(COLS));
    await deps.jobs.enqueue("ingest", { workspaceId: wid, sourceId: row!.id });
    await audit(deps, wid, c.get("principal"), "source.created", row!.id, { type: b.type }, clientIp(c));
    return c.json({ source: row }, 201);
  });

  app.post(`${A}/sources/file`, ws, async (c) => {
    authorize(c, "agents:write");
    const { id: wid } = c.get("ws")!; const aid = c.req.param("aid"); await agentGuard(wid, aid);
    const len = Number(c.req.header("content-length") ?? 0);
    if (len > MAX_UPLOAD + 4096) throw new AppError("validation_error", "File too large (10 MB max)");
    const form = await c.req.parseBody().catch(() => { throw new AppError("validation_error", "Expected multipart/form-data"); });
    const f = form.file;
    if (!(f instanceof File)) throw new AppError("validation_error", "Missing file field");
    if (f.size > MAX_UPLOAD) throw new AppError("validation_error", "File too large (10 MB max)");
    const ext = f.name.toLowerCase().split(".").pop() ?? "";
    if (!["pdf", "docx", "txt", "md", "markdown", "csv", "html", "htm"].includes(ext)) throw new AppError("validation_error", "Unsupported file type");
    await assertSourceQuota(wid);
    const bytes = Buffer.from(await f.arrayBuffer());
    const row = await withTenant(deps.db, { workspaceId: wid }, async (tx) => {
      const [r] = await tx.insert(schema.sources).values({ workspaceId: wid, agentId: aid, type: "file", title: f.name.slice(0, 200), config: { filename: f.name } }).returning(COLS);
      await tx.insert(schema.sourceFiles).values({ sourceId: r!.id, workspaceId: wid, filename: f.name, mime: f.type || "application/octet-stream", bytes });
      return r!;
    });
    await deps.jobs.enqueue("ingest", { workspaceId: wid, sourceId: row.id });
    await audit(deps, wid, c.get("principal"), "source.created", row.id, { type: "file" }, clientIp(c));
    return c.json({ source: row }, 201);
  });

  app.get(`${A}/sources/:id`, ws, async (c) => {
    authorize(c, "agents:read");
    const { id: wid } = c.get("ws")!; const id = parseWith(z.string().uuid(), c.req.param("id"));
    const [row] = await withTenant(deps.db, { workspaceId: wid }, (tx) => tx.select(COLS).from(schema.sources).where(and(eq(schema.sources.id, id), eq(schema.sources.agentId, c.req.param("aid")))));
    if (!row) throw new AppError("not_found", "Source not found");
    return c.json({ source: row });
  });

  app.patch(`${A}/sources/:id`, ws, async (c) => {
    authorize(c, "agents:write");
    const { id: wid } = c.get("ws")!; const id = parseWith(z.string().uuid(), c.req.param("id"));
    const b = await parseBody(c, z.object({ title: z.string().trim().min(1).max(200).optional(), recrawl: z.enum(["daily", "weekly"]).nullable().optional() }));
    const next = b.recrawl === undefined ? undefined : b.recrawl ? new Date(Date.now() + (b.recrawl === "daily" ? 86400_000 : 7 * 86400_000)) : null;
    const [row] = await withTenant(deps.db, { workspaceId: wid }, (tx) =>
      tx.update(schema.sources).set({ ...(b.title ? { title: b.title } : {}), ...(b.recrawl !== undefined ? { recrawlInterval: b.recrawl, nextCrawlAt: next } : {}), updatedAt: new Date() }).where(eq(schema.sources.id, id)).returning(COLS));
    if (!row) throw new AppError("not_found", "Source not found");
    return c.json({ source: row });
  });

  app.post(`${A}/sources/:id/retry`, ws, async (c) => {
    authorize(c, "agents:write");
    const { id: wid } = c.get("ws")!; const id = parseWith(z.string().uuid(), c.req.param("id"));
    const [row] = await withTenant(deps.db, { workspaceId: wid }, (tx) =>
      tx.update(schema.sources).set({ status: "queued", progress: 0, error: null, updatedAt: new Date() }).where(eq(schema.sources.id, id)).returning(COLS));
    if (!row) throw new AppError("not_found", "Source not found");
    await deps.jobs.enqueue("ingest", { workspaceId: wid, sourceId: id });
    return c.json({ source: row }, 202);
  });

  app.delete(`${A}/sources/:id`, ws, async (c) => {
    authorize(c, "agents:write");
    const { id: wid } = c.get("ws")!; const id = parseWith(z.string().uuid(), c.req.param("id"));
    const rows = await withTenant(deps.db, { workspaceId: wid }, (tx) => tx.delete(schema.sources).where(eq(schema.sources.id, id)).returning({ id: schema.sources.id }));
    if (!rows[0]) throw new AppError("not_found", "Source not found");
    await audit(deps, wid, c.get("principal"), "source.deleted", id, {}, clientIp(c));
    return c.body(null, 204);
  });

  app.post(`${A}/search`, ws, async (c) => {
    authorize(c, "agents:read");
    const { id: wid } = c.get("ws")!; const aid = c.req.param("aid"); await agentGuard(wid, aid);
    const b = await parseBody(c, z.object({ query: z.string().trim().min(1).max(1000), k: z.number().int().min(1).max(20).default(6) }));
    const r = await retrieve(deps.db, deps.embedder, { workspaceId: wid, agentId: aid, query: b.query, k: b.k });
    return c.json({ no_match: r.noMatch, chunks: r.chunks.map((x) => ({ id: x.id, source_id: x.sourceId, source_title: x.sourceTitle, content: x.content, metadata: x.metadata, score: x.score, similarity: x.similarity })) });
  });

  void workspaceScope;
}
