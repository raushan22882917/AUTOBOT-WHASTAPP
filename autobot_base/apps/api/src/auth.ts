import { hash, verify } from "@node-rs/argon2";
import { and, eq, gt, isNull, sql } from "drizzle-orm";
import type { MiddlewareHandler } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { AppError, can, parseApiKey, randomToken, safeEqualHex, scopesAllow, sha256, type Permission, type Role } from "@agentbase/core";
import { schema, withTenant } from "@agentbase/db";
import type { Deps } from "./deps.js";
import { clientIp, type Env } from "./http.js";
import { hit } from "./ratelimit.js";

export const SESSION_COOKIE = "ab_session";
const SESSION_DAYS = 30;
const ARGON = { memoryCost: 19456, timeCost: 2, parallelism: 1 };

export const hashPassword = (pw: string) => hash(pw, ARGON);
// Verified against when the account does not exist, to keep timing uniform.
let dummy: Promise<string> | undefined;
export async function verifyPassword(stored: string | undefined, pw: string): Promise<boolean> {
  dummy ??= hashPassword("not-a-real-password");
  try {
    return await verify(stored ?? (await dummy), pw);
  } catch {
    return false;
  }
}

export async function createSession(deps: Deps, userId: string, ip: string, ua: string | undefined) {
  const token = randomToken();
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 86400_000);
  await deps.db.insert(schema.sessions).values({ userId, tokenHash: sha256(token), ip, userAgent: ua?.slice(0, 300), expiresAt });
  return { token, expiresAt };
}

export function setSessionCookie(c: Parameters<MiddlewareHandler<Env>>[0], deps: Deps, token: string, expires: Date) {
  setCookie(c, SESSION_COOKIE, token, {
    httpOnly: true, sameSite: "Lax", secure: deps.config.secureCookies, path: "/", expires,
  });
}
export const clearSessionCookie = (c: Parameters<MiddlewareHandler<Env>>[0]) => deleteCookie(c, SESSION_COOKIE, { path: "/" });

const UNSAFE = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/** Resolves a Principal from a Bearer API key or a session cookie. Anonymous requests pass through. */
export const authenticate = (deps: Deps): MiddlewareHandler<Env> => async (c, next) => {
  const authz = c.req.header("authorization");
  if (authz) {
    const m = /^Bearer (.+)$/.exec(authz);
    const parsed = m ? parseApiKey(m[1]!) : null;
    if (!parsed) throw new AppError("unauthenticated", "Invalid API key");
    const rows = await deps.db.execute(sql`SELECT id, workspace_id, key_hash, scopes FROM auth_api_key(${parsed.prefix})`);
    const row = rows[0] as { id: string; workspace_id: string; key_hash: string; scopes: string[] } | undefined;
    if (!row || !safeEqualHex(row.key_hash, parsed.hash)) throw new AppError("unauthenticated", "Invalid API key");
    const rl = await hit(deps.redis, `key:${row.id}`, deps.config.apiKeyRatePerMin, 60);
    c.header("X-RateLimit-Limit", String(rl.limit));
    c.header("X-RateLimit-Remaining", String(rl.remaining));
    c.header("X-RateLimit-Reset", String(rl.resetSec));
    c.set("principal", { type: "apikey", keyId: row.id, workspaceId: row.workspace_id, scopes: row.scopes });
    void withTenant(deps.db, { workspaceId: row.workspace_id }, (tx) =>
      tx.update(schema.apiKeys).set({ lastUsedAt: new Date() }).where(eq(schema.apiKeys.id, row.id)),
    ).catch(() => {});
    return next();
  }
  const token = getCookie(c, SESSION_COOKIE);
  if (token) {
    const [s] = await deps.db
      .select({ id: schema.sessions.id, userId: schema.sessions.userId })
      .from(schema.sessions)
      .where(and(eq(schema.sessions.tokenHash, sha256(token)), gt(schema.sessions.expiresAt, new Date())));
    if (s) {
      // CSRF: cookie-authenticated state changes must come from our web origin.
      if (UNSAFE.has(c.req.method) && c.req.header("origin") !== deps.config.webOrigin) {
        throw new AppError("forbidden", "Cross-origin request blocked");
      }
      c.set("principal", { type: "user", userId: s.userId, sessionId: s.id });
    }
  }
  return next();
};

export function requirePrincipal(c: { get: (k: "principal") => Env["Variables"]["principal"] }) {
  const p = c.get("principal");
  if (!p) throw new AppError("unauthenticated", "Authentication required");
  return p;
}

export function requireUser(c: { get: (k: "principal") => Env["Variables"]["principal"] }) {
  const p = requirePrincipal(c);
  if (p.type !== "user") throw new AppError("forbidden", "This endpoint requires a user session");
  return p;
}

/** Resolves :wid membership/scope. Non-members get 404 so workspace ids are not enumerable. */
export const workspaceScope = (deps: Deps): MiddlewareHandler<Env> => async (c, next) => {
  const p = requirePrincipal(c);
  const wid = c.req.param("wid") ?? "";
  if (!/^[0-9a-f-]{36}$/i.test(wid)) throw new AppError("not_found", "Workspace not found");
  if (p.type === "apikey") {
    if (p.workspaceId !== wid) throw new AppError("not_found", "Workspace not found");
    c.set("ws", { id: wid });
  } else {
    const [m] = await withTenant(deps.db, { userId: p.userId }, (tx) =>
      tx.select({ role: schema.members.role }).from(schema.members)
        .where(and(eq(schema.members.workspaceId, wid), eq(schema.members.userId, p.userId))),
    );
    if (!m) throw new AppError("not_found", "Workspace not found");
    c.set("ws", { id: wid, role: m.role });
  }
  return next();
};

export function authorize(c: { get: (k: "principal" | "ws") => never | unknown }, permission: Permission): void {
  const p = c.get("principal") as Env["Variables"]["principal"];
  const ws = c.get("ws") as Env["Variables"]["ws"];
  const ok = p?.type === "apikey" ? scopesAllow(p.scopes, permission) : ws?.role ? can(ws.role as Role, permission) : false;
  if (!ok) throw new AppError("forbidden", `Missing permission: ${permission}`);
}

export async function audit(deps: Deps, wid: string, p: Env["Variables"]["principal"], action: string, target?: string, metadata: object = {}, ip?: string) {
  await withTenant(deps.db, { workspaceId: wid }, (tx) =>
    tx.insert(schema.auditLogs).values({
      workspaceId: wid,
      actorUserId: p?.type === "user" ? p.userId : null,
      actorApiKeyId: p?.type === "apikey" ? p.keyId : null,
      action, target, metadata, ip,
    }),
  );
}

export async function authRateLimit(deps: Deps, c: Parameters<typeof clientIp>[0], bucket: string, limit: number, windowSec: number, extra = "") {
  await hit(deps.redis, `${bucket}:${clientIp(c)}${extra}`, limit, windowSec);
}

export { isNull };
