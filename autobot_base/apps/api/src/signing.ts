import { createHmac, timingSafeEqual } from "node:crypto";

const b64 = (b: Buffer | string) => Buffer.from(b).toString("base64url");
const mac = (key: string, data: string) => createHmac("sha256", key).update(data).digest();

export interface VisitorSession { a: string; w: string; v: string; c: string | null; e: number }

export function signSession(key: string, s: Omit<VisitorSession, "e">, ttlSec = 86400): string {
  const payload = b64(JSON.stringify({ ...s, e: Math.floor(Date.now() / 1000) + ttlSec }));
  return `${payload}.${b64(mac(key, payload))}`;
}

export function verifySession(key: string, token: string): VisitorSession | null {
  const [payload, sig] = token.split(".");
  if (!payload || !sig) return null;
  const want = mac(key, payload); const got = Buffer.from(sig, "base64url");
  if (got.length !== want.length || !timingSafeEqual(got, want)) return null;
  try {
    const s = JSON.parse(Buffer.from(payload, "base64url").toString()) as VisitorSession;
    return s.e > Date.now() / 1000 ? s : null;
  } catch { return null; }
}

export interface Identity { sub: string; email?: string; name?: string; attributes?: Record<string, string | number | boolean> }

/** Verifies an HS256 JWT minted by the customer's backend with the agent's identity secret. */
export function verifyIdentityToken(secret: string, jwt: string): Identity | null {
  const parts = jwt.split(".");
  if (parts.length !== 3) return null;
  try {
    const header = JSON.parse(Buffer.from(parts[0]!, "base64url").toString()) as { alg?: string };
    if (header.alg !== "HS256") return null; // never accept "none" or algorithm switching
    const want = mac(secret, `${parts[0]}.${parts[1]}`); const got = Buffer.from(parts[2]!, "base64url");
    if (got.length !== want.length || !timingSafeEqual(got, want)) return null;
    const p = JSON.parse(Buffer.from(parts[1]!, "base64url").toString()) as Identity & { exp?: number };
    if (typeof p.exp !== "number" || p.exp < Date.now() / 1000 || typeof p.sub !== "string" || !p.sub) return null;
    return { sub: p.sub.slice(0, 200), email: typeof p.email === "string" ? p.email : undefined, name: typeof p.name === "string" ? p.name.slice(0, 200) : undefined, attributes: p.attributes };
  } catch { return null; }
}
