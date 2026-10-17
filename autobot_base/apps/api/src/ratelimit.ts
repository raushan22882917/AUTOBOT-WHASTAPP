import type { Redis } from "ioredis";
import { AppError } from "@agentbase/core";

export interface LimitResult { limit: number; remaining: number; resetSec: number }

/** Fixed-window counter in Redis. Throws rate_limited when exceeded. */
export async function hit(redis: Redis, key: string, limit: number, windowSec: number): Promise<LimitResult> {
  const k = `rl:${key}`;
  const n = await redis.incr(k);
  if (n === 1) await redis.expire(k, windowSec);
  const ttl = Math.max(await redis.ttl(k), 0);
  const res = { limit, remaining: Math.max(limit - n, 0), resetSec: ttl };
  if (n > limit) throw new AppError("rate_limited", "Too many requests", { retry_after: ttl });
  return res;
}
