import { AppError } from "@agentbase/core";
import type { Context } from "hono";
import type { ZodType, ZodTypeDef } from "zod";
import type { Role } from "@agentbase/core";

export type Principal =
  | { type: "user"; userId: string; sessionId: string }
  | { type: "apikey"; keyId: string; workspaceId: string; scopes: string[] };

export interface Env {
  Variables: {
    requestId: string;
    principal?: Principal;
    ws?: { id: string; role?: Role };
  };
}

export async function parseBody<T>(c: Context<Env>, schema: ZodType<T, ZodTypeDef, unknown>): Promise<T> {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    throw new AppError("validation_error", "Body must be valid JSON");
  }
  return parseWith(schema, raw);
}

export function parseWith<T>(schema: ZodType<T, ZodTypeDef, unknown>, raw: unknown): T {
  const r = schema.safeParse(raw);
  if (!r.success) {
    throw new AppError("validation_error", "Invalid request", r.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })));
  }
  return r.data;
}

export const clientIp = (c: Context<Env>): string =>
  c.req.header("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
