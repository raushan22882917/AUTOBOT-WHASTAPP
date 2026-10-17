import { eq, ne, sql } from "drizzle-orm";
import { AppError, PLAN_LIMITS, type Plan } from "@agentbase/core";
import { schema, withTenant, type Db } from "@agentbase/db";
import { chunkSections, type Chunk, type Section } from "./chunk.js";
import { crawl } from "./crawl.js";
import { toVectorLiteral, type Embedder } from "./embed.js";
import { parseDocument } from "./parse.js";
import { safeFetch, type SafeFetchOptions } from "./ssrf.js";

export interface PipelineDeps { db: Db; embedder: Embedder; fetchOptions?: SafeFetchOptions; /** Called when a source reaches ready/failed (used to emit webhooks). */ onStatus?: (e: { workspaceId: string; sourceId: string; status: "ready" | "failed"; error?: string }) => Promise<void> | void }
export interface IngestResult { added: number; removed: number; unchanged: number; chars: number }

type Status = "fetching" | "parsing" | "chunking" | "embedding" | "ready" | "failed";

async function setStatus(db: Db, ws: string, id: string, status: Status, progress: number, extra: Partial<typeof schema.sources.$inferInsert> = {}) {
  await withTenant(db, { workspaceId: ws }, (tx) =>
    tx.update(schema.sources).set({ status, progress, updatedAt: new Date(), ...extra }).where(eq(schema.sources.id, id)));
}

/**
 * Runs the full ingestion state machine for one source:
 * fetching -> parsing -> chunking -> embedding -> ready | failed.
 * Unchanged chunks (same content hash) are kept and NOT re-embedded; chunks no longer present are removed.
 */
export async function processSource(deps: PipelineDeps, workspaceId: string, sourceId: string): Promise<IngestResult | null> {
  const { db } = deps;
  const [src] = await withTenant(db, { workspaceId }, (tx) => tx.select().from(schema.sources).where(eq(schema.sources.id, sourceId)));
  if (!src) return null;
  try {
    const [ws] = await withTenant(db, { workspaceId, userId: undefined }, (tx) => tx.select({ plan: schema.workspaces.plan }).from(schema.workspaces).where(eq(schema.workspaces.id, workspaceId)));
    const limits = PLAN_LIMITS[(ws?.plan ?? "free") as Plan];
    const cfg = src.config as Record<string, unknown>;
    await setStatus(db, workspaceId, sourceId, "fetching", 5, { error: null });

    const sections: Section[] = [];
    const add = (s: Section[], title: string) => sections.push(...s.map((x) => ({ ...x, metadata: { sourceTitle: title, ...x.metadata } })));

    if (src.type === "text") {
      add([{ text: String(cfg.text ?? ""), metadata: {} }], src.title);
    } else if (src.type === "qa") {
      const pairs = (cfg.pairs as { q: string; a: string }[]) ?? [];
      add(pairs.map((p) => ({ text: `Question: ${p.q}\n\nAnswer: ${p.a}`, metadata: { question: p.q } })), src.title);
    } else if (src.type === "url") {
      const r = await safeFetch(String(cfg.url), deps.fetchOptions);
      if (r.status !== 200) throw new AppError("validation_error", `URL returned HTTP ${r.status}`);
      await setStatus(db, workspaceId, sourceId, "parsing", 25);
      const p = await parseDocument({ bytes: r.body, mime: r.contentType, url: r.url });
      add(p.sections, p.title);
    } else if (src.type === "crawl") {
      const pages = await crawl(String(cfg.url), {
        ...deps.fetchOptions,
        maxPages: Math.min(Number(cfg.maxPages ?? 25), limits.crawlPages),
        maxDepth: Math.min(Number(cfg.maxDepth ?? 2), 5),
        useSitemap: cfg.sitemap !== false,
        onProgress: (d, t) => setStatus(db, workspaceId, sourceId, "fetching", 5 + Math.round((d / t) * 30)),
      });
      if (pages.length === 0) throw new AppError("validation_error", "No crawlable pages found (check robots.txt and the URL)");
      await setStatus(db, workspaceId, sourceId, "parsing", 40);
      for (const pg of pages) {
        try { const p = await parseDocument({ bytes: pg.body, mime: pg.contentType, url: pg.url }); add(p.sections, p.title); } catch { /* skip unparseable page */ }
      }
    } else {
      const [f] = await withTenant(db, { workspaceId }, (tx) => tx.select().from(schema.sourceFiles).where(eq(schema.sourceFiles.sourceId, sourceId)));
      if (!f) throw new AppError("not_found", "Uploaded file is missing");
      await setStatus(db, workspaceId, sourceId, "parsing", 25);
      const p = await parseDocument({ bytes: f.bytes, mime: f.mime, filename: f.filename });
      add(p.sections, p.title);
    }

    await setStatus(db, workspaceId, sourceId, "chunking", 55);
    const chunks = chunkSections(sections);
    if (chunks.length === 0) throw new AppError("validation_error", "No usable text found in this source");
    const chars = chunks.reduce((n, c) => n + c.content.length, 0);

    const [used] = await withTenant(db, { workspaceId }, (tx) =>
      tx.select({ n: sql<number>`coalesce(sum(${schema.sources.charCount}), 0)::int` }).from(schema.sources).where(ne(schema.sources.id, sourceId)));
    if ((used?.n ?? 0) + chars > limits.chars) throw new AppError("forbidden", "Plan limit reached: total source size exceeds your plan");

    const existing = await withTenant(db, { workspaceId }, (tx) =>
      tx.execute(sql`SELECT id, content_hash FROM chunks WHERE source_id = ${sourceId}`)) as unknown as { id: string; content_hash: string }[];
    const have = new Set(existing.map((e) => e.content_hash));
    const want = new Set(chunks.map((c) => c.hash));
    const fresh = chunks.filter((c) => !have.has(c.hash));
    const stale = existing.filter((e) => !want.has(e.content_hash)).map((e) => e.id);

    await setStatus(db, workspaceId, sourceId, "embedding", 70);
    const vectors = fresh.length ? await deps.embedder.embed(fresh.map((c) => c.content)) : [];

    await withTenant(db, { workspaceId }, async (tx) => {
      if (stale.length) await tx.execute(sql`DELETE FROM chunks WHERE source_id = ${sourceId} AND id IN (${sql.join(stale.map((i) => sql`${i}::uuid`), sql`, `)})`);
      for (let i = 0; i < fresh.length; i += 50) {
        const rows = fresh.slice(i, i + 50).map((c: Chunk, j) => {
          const ord = chunks.indexOf(c);
          return sql`(${workspaceId}::uuid, ${src.agentId}::uuid, ${sourceId}::uuid, ${ord}, ${c.content}, ${c.hash}, ${JSON.stringify(c.metadata)}::jsonb, ${toVectorLiteral(vectors[i + j]!)}::vector)`;
        });
        await tx.execute(sql`INSERT INTO chunks (workspace_id, agent_id, source_id, ordinal, content, content_hash, metadata, embedding) VALUES ${sql.join(rows, sql`, `)}`);
      }
      const next = src.recrawlInterval ? new Date(Date.now() + (src.recrawlInterval === "daily" ? 86400_000 : 7 * 86400_000)) : null;
      await tx.update(schema.sources).set({
        status: "ready", progress: 100, error: null, charCount: chars, chunkCount: chunks.length,
        lastIngestedAt: new Date(), nextCrawlAt: next, updatedAt: new Date(),
      }).where(eq(schema.sources.id, sourceId));
    });
    await deps.onStatus?.({ workspaceId, sourceId, status: "ready" });
    return { added: fresh.length, removed: stale.length, unchanged: chunks.length - fresh.length, chars };
  } catch (e) {
    const msg = e instanceof AppError ? e.message : `Ingestion failed: ${(e as Error).message}`.slice(0, 300);
    const retryAt = src.recrawlInterval ? new Date(Date.now() + 3600_000) : null;
    await setStatus(db, workspaceId, sourceId, "failed", 0, { error: msg, nextCrawlAt: retryAt });
    await deps.onStatus?.({ workspaceId, sourceId, status: "failed", error: msg });
    return null;
  }
}

