import { createHash } from "node:crypto";
import type { MiddlewareHandler } from "hono";
import type { Redis } from "ioredis";
import { AppError } from "@agentbase/core";
import type { Env } from "./http.js";

const sha = (s: string) => createHash("sha256").update(s).digest("hex");

/**
 * Idempotency-Key support for POST /v1/*: the first response (status < 500, non-streaming) is stored for 24h and replayed for the
 * same key+payload; the same key with a different payload is rejected; concurrent duplicates get 409.
 */
export const idempotency = (redis: Redis): MiddlewareHandler<Env> => async (c, next) => {
  const key = c.req.header("idempotency-key");
  if (c.req.method !== "POST" || !key) return next();
  if (key.length > 80 || !/^[\w.:-]+$/.test(key)) throw new AppError("validation_error", "Invalid Idempotency-Key");
  const p = c.get("principal");
  const who = p ? (p.type === "user" ? `u:${p.userId}` : `k:${p.keyId}`) : `ip:${c.req.header("x-forwarded-for") ?? "?"}`;
  const body = await c.req.raw.clone().text();
  const rk = `idem:${sha(`${who}|${c.req.path}|${key}`)}`; const fp = sha(body);

  const existing = await redis.get(rk);
  if (existing) {
    const rec = JSON.parse(existing) as { fp: string; state: "inflight" | "done"; status?: number; type?: string; body?: string };
    if (rec.fp !== fp) throw new AppError("validation_error", "Idempotency-Key was already used with a different request body", { code: "idempotency_key_reused" });
    if (rec.state === "inflight") throw new AppError("conflict", "A request with this Idempotency-Key is still in progress");
    return new Response(rec.body ?? "", { status: rec.status, headers: { "content-type": rec.type ?? "application/json", "idempotent-replayed": "true", "x-request-id": c.get("requestId") } });
  }
  if (!(await redis.set(rk, JSON.stringify({ fp, state: "inflight" }), "EX", 120, "NX"))) throw new AppError("conflict", "A request with this Idempotency-Key is still in progress");
  try {
    await next();
    const res = c.res; const type = res.headers.get("content-type") ?? "";
    if (res.status < 500 && !type.includes("event-stream")) {
      const text = await res.clone().text();
      await redis.set(rk, JSON.stringify({ fp, state: "done", status: res.status, type, body: text }), "EX", 86400);
    } else await redis.del(rk);
  } catch (e) { await redis.del(rk); throw e; }
};
