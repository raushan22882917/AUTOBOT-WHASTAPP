import { sql } from "drizzle-orm";
import { withTenant, type Db } from "@agentbase/db";
import { synonymsOf, toVectorLiteral, tokenize, type Embedder } from "./embed.js";

export interface Retrieved {
  id: string; sourceId: string; sourceTitle: string; content: string;
  metadata: Record<string, unknown>; /** Share of query terms found in the passage (0..1). */ overlap: number; /** Reciprocal-rank-fusion score. */ score: number; /** Cosine similarity (0..1) when the vector index returned it. */ similarity: number | null; fts: boolean;
}
export interface RetrieveResult { chunks: Retrieved[]; noMatch: boolean }
export interface RetrieveOptions { workspaceId: string; agentId: string; query: string; k?: number; minSimilarity?: number }

/**
 * Hybrid retrieval: pgvector cosine + Postgres full-text, merged with reciprocal rank fusion (k=60).
 * A chunk is "good" if it matched full-text or cleared the similarity floor; if none do, noMatch=true so
 * the runtime can fall back / hand off instead of answering from weak context.
 */
export async function retrieve(db: Db, embedder: Embedder, o: RetrieveOptions): Promise<RetrieveResult> {
  const k = o.k ?? 6; const minSim = o.minSimilarity ?? 0.2;
  const qTerms = [...new Set(tokenize(o.query))];
  const expanded = [...new Set(qTerms.flatMap((t) => [...synonymsOf(t)]))];
  const [qv] = await embedder.embed([`${o.query} ${expanded.filter((t) => !qTerms.includes(t)).join(" ")}`]);
  const vec = toVectorLiteral(qv!);
  // OR semantics: any shared stem is a candidate; the overlap gate below decides whether it is good enough.
  const orQuery = expanded.filter((t) => /^[\p{L}\p{N}]+$/u.test(t)).slice(0, 24).join(" | ");
  const rows = (await withTenant(db, { workspaceId: o.workspaceId }, (tx) => tx.execute(sql`
    WITH v AS (
      SELECT id, row_number() OVER (ORDER BY embedding <=> ${vec}::vector) AS rk, 1 - (embedding <=> ${vec}::vector) AS sim
        FROM chunks WHERE agent_id = ${o.agentId}::uuid ORDER BY embedding <=> ${vec}::vector LIMIT 40
    ), f AS (
      SELECT c.id, row_number() OVER (ORDER BY ts_rank_cd(c.tsv, q) DESC) AS rk
        FROM chunks c, to_tsquery('english', ${orQuery || "''"}) q
       WHERE c.agent_id = ${o.agentId}::uuid AND c.tsv @@ q ORDER BY ts_rank_cd(c.tsv, q) DESC LIMIT 40
    )
    SELECT c.id, c.source_id, s.title AS source_title, c.content, c.metadata,
           coalesce(1.0 / (60 + v.rk), 0) + coalesce(1.0 / (60 + f.rk), 0) AS score,
           v.sim, (f.id IS NOT NULL) AS fts
      FROM chunks c
      JOIN sources s ON s.id = c.source_id
      LEFT JOIN v ON v.id = c.id LEFT JOIN f ON f.id = c.id
     WHERE v.id IS NOT NULL OR f.id IS NOT NULL
     ORDER BY score DESC LIMIT ${k * 3}`))) as unknown as Record<string, unknown>[];
  const chunks: Retrieved[] = rows
    .map((r) => ({
      id: String(r.id), sourceId: String(r.source_id), sourceTitle: String(r.source_title), content: String(r.content),
      metadata: r.metadata as Record<string, unknown>, score: Number(r.score), similarity: r.sim == null ? null : Number(r.sim), fts: Boolean(r.fts), overlap: overlapOf(qTerms, String(r.content)),
    }))
    .filter((c) => (c.fts && c.overlap >= minOverlap(qTerms.length)) || (c.similarity ?? 0) >= minSim)
    .slice(0, k);
  return { chunks, noMatch: chunks.length === 0 };
}

function overlapOf(qTerms: string[], content: string): number {
  if (!qTerms.length) return 0;
  const have = new Set(tokenize(content));
  // a query term counts as found if the passage has it or one of its synonyms
  return qTerms.filter((t) => [...synonymsOf(t)].some((s) => have.has(s))).length / qTerms.length;
}
/** A single-term query needs that term; longer ones need roughly a third, so one generic word never counts as a match. */
const minOverlap = (n: number) => (n <= 1 ? 1 : 0.3);
