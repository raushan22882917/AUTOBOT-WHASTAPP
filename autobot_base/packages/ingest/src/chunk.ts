import { sha256 } from "@agentbase/core";

export interface Section { text: string; metadata: Record<string, unknown> }
export interface Chunk { content: string; hash: string; metadata: Record<string, unknown> }

export interface ChunkOptions { target?: number; max?: number; overlap?: number }

/**
 * Structure-aware chunking. Sections (already split on headings/pages by parsers) are split on paragraphs,
 * packed to ~target chars (~4 chars/token, so 2000 chars ≈ 500 tokens), with overlap between neighbours.
 * Chunks are de-duplicated by content hash.
 */
export function chunkSections(sections: Section[], { target = 2000, max = 3200, overlap = 200 }: ChunkOptions = {}): Chunk[] {
  const out: Chunk[] = [];
  const seen = new Set<string>();
  const push = (content: string, metadata: Record<string, unknown>) => {
    const c = content.trim();
    if (c.length < 20) return;
    const hash = sha256(c);
    if (seen.has(hash)) return;
    seen.add(hash);
    out.push({ content: c, hash, metadata });
  };
  for (const s of sections) {
    const paras = s.text.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean).flatMap((p) => splitLong(p, max));
    let buf = "";
    for (const p of paras) {
      if (buf && buf.length + p.length + 2 > target) {
        push(buf, s.metadata);
        buf = overlap > 0 ? tail(buf, overlap) + "\n\n" + p : p;
      } else buf = buf ? `${buf}\n\n${p}` : p;
    }
    if (buf) push(buf, s.metadata);
  }
  return out;
}

function tail(s: string, n: number): string {
  if (s.length <= n) return s;
  const cut = s.slice(-n);
  const i = cut.search(/[\s.]/); // start at a word boundary
  return i > 0 ? cut.slice(i + 1) : cut;
}

function splitLong(p: string, max: number): string[] {
  if (p.length <= max) return [p];
  const parts: string[] = [];
  let cur = "";
  for (const sentence of p.split(/(?<=[.!?])\s+/)) {
    if (sentence.length > max) { // pathological: hard split
      if (cur) { parts.push(cur); cur = ""; }
      for (let i = 0; i < sentence.length; i += max) parts.push(sentence.slice(i, i + max));
      continue;
    }
    if (cur && cur.length + sentence.length + 1 > max) { parts.push(cur); cur = sentence; } else cur = cur ? `${cur} ${sentence}` : sentence;
  }
  if (cur) parts.push(cur);
  return parts;
}
