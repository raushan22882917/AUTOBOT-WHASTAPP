import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

export const sha256 = (v: string): string => createHash("sha256").update(v).digest("hex");

/** URL-safe random token with >=256 bits of entropy; stored only as sha256 (safe for high-entropy values). */
export const randomToken = (bytes = 32): string => randomBytes(bytes).toString("base64url");

export function safeEqualHex(a: string, b: string): boolean {
  const ba = Buffer.from(a, "hex");
  const bb = Buffer.from(b, "hex");
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}

export interface GeneratedApiKey {
  /** Full key, shown to the user exactly once. */
  key: string;
  prefix: string;
  hash: string;
}

const KEY_RE = /^ab_(live)_([A-Za-z0-9_-]{8})_([A-Za-z0-9_-]{43})$/;

export function generateApiKey(): GeneratedApiKey {
  const prefix = randomBytes(6).toString("base64url").slice(0, 8);
  const secret = randomBytes(32).toString("base64url");
  const key = `ab_live_${prefix}_${secret}`;
  return { key, prefix, hash: sha256(key) };
}

export function parseApiKey(key: string): { prefix: string; hash: string } | null {
  const m = KEY_RE.exec(key);
  return m ? { prefix: m[2]!, hash: sha256(key) } : null;
}
