import { createHash } from "node:crypto";

export const EMBED_DIM = 384;

export interface Embedder {
  readonly name: string;
  embed(texts: string[]): Promise<number[][]>;
}

const STOP = new Set("a an and are as at be by for from has have in is it its of on or that the this to was were will with you your we our i what whats how do does did can could would should my me when where which who whom why there their they them these those am been being if so than then too very just about into over also not no yes".split(" "));

/** Light suffix stripping so "refunds"/"refund", "shipping"/"ship" share a token. */
export function stem(t: string): string {
  if (t.length <= 3 || !/^[a-z]+$/.test(t)) return t;
  let r = t.replace(/ies$/, "y").replace(/(ing|ed|ly|es|s)$/, "");
  if (r.length >= 3 && r.at(-1) === r.at(-2) && !/[ls]$/.test(r)) r = r.slice(0, -1);
  return r.length >= 2 ? r : t;
}

export function tokenize(text: string): string[] {
  return text.toLowerCase().normalize("NFKD").replace(/[^\p{L}\p{N}\s]/gu, " ").split(/\s+/).filter((t) => t && !STOP.has(t)).map(stem);
}

function bucket(feature: string): { idx: number; sign: 1 | -1 } {
  const h = createHash("md5").update(feature).digest();
  return { idx: h.readUInt32LE(0) % EMBED_DIM, sign: (h[4]! & 1) === 0 ? 1 : -1 };
}

/**
 * Deterministic, dependency-free embedder (signed feature hashing over unigrams + bigrams, L2-normalised).
 * It captures lexical overlap, NOT deep semantics: it is the zero-config default and the test embedder.
 * Configure an OpenAI-compatible embedder for semantic retrieval in production.
 */
export const hashingEmbedder: Embedder = {
  name: "hashing-v1",
  async embed(texts) {
    return texts.map((t) => {
      const v = new Float64Array(EMBED_DIM);
      const toks = tokenize(t);
      const add = (f: string, w: number) => { const { idx, sign } = bucket(f); v[idx]! += sign * w; };
      toks.forEach((tok, i) => { add(tok, 1); if (i > 0) add(`${toks[i - 1]} ${tok}`, 0.6); });
      const norm = Math.sqrt(v.reduce((s, x) => s + x * x, 0)) || 1;
      return Array.from(v, (x) => x / norm);
    });
  },
};

/** OpenAI-compatible /v1/embeddings client. Not exercised against a live provider in this repo's tests. */
export function openAiEmbedder(opts: { apiKey: string; baseUrl?: string; model?: string; fetch?: typeof fetch }): Embedder {
  const model = opts.model ?? "text-embedding-3-small";
  return {
    name: `openai:${model}`,
    async embed(texts) {
      const out: number[][] = [];
      for (let i = 0; i < texts.length; i += 64) {
        const res = await (opts.fetch ?? fetch)(`${opts.baseUrl ?? "https://api.openai.com/v1"}/embeddings`, {
          method: "POST",
          headers: { authorization: `Bearer ${opts.apiKey}`, "content-type": "application/json" },
          body: JSON.stringify({ model, input: texts.slice(i, i + 64), dimensions: EMBED_DIM }),
          signal: AbortSignal.timeout(30_000),
        });
        if (!res.ok) throw new Error(`Embedding request failed: ${res.status}`);
        const j = (await res.json()) as { data: { embedding: number[] }[] };
        out.push(...j.data.map((d) => d.embedding));
      }
      return out;
    },
  };
}

export function embedderFromEnv(env: NodeJS.ProcessEnv = process.env): Embedder {
  return env.EMBEDDINGS_API_KEY
    ? openAiEmbedder({ apiKey: env.EMBEDDINGS_API_KEY, baseUrl: env.EMBEDDINGS_BASE_URL, model: env.EMBEDDINGS_MODEL })
    : hashingEmbedder;
}

export const toVectorLiteral = (v: number[]): string => `[${v.map((x) => Number(x.toFixed(6))).join(",")}]`;

/** Lightweight synonym groups so intent words match how businesses actually write ("how much does it cost?" -> "Pricing: $12 per user"). */
const GROUPS = [
  "price pricing cost fee charge plan subscription pay payment much free rupee inr usd billing",
  "contact support email phone call reach help whatsapp",
  "refund return cancel cancellation money",
  "ship shipping deliver delivery courier dispatch",
  "hour open close timing schedule",
  "integrate integration connect sync",
  "secure security privacy safe gdpr encrypt",
  "language hindi english hinglish translate",
].map((g) => new Set(g.split(" ").map(stem)));

/** Returns the group (including the term itself) for a stemmed term, or just the term. */
export const synonymsOf = (term: string): Set<string> => GROUPS.find((g) => g.has(term)) ?? new Set([term]);
