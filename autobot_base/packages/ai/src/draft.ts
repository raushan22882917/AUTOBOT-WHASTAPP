import { retrieve, type Embedder } from "@agentbase/ingest";
import type { Db } from "@agentbase/db";

/** Top passages for a staff draft reply (same hybrid retrieval the agent uses). */
export async function retrieveForDraft(db: Db, embedder: Embedder, workspaceId: string, agentId: string, question: string): Promise<string[]> {
  if (!question) return [];
  const r = await retrieve(db, embedder, { workspaceId, agentId, query: question, k: 3 });
  return r.chunks.map((c) => c.content.slice(0, 1200));
}
