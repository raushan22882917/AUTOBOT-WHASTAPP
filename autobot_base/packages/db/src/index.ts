import { drizzle } from "drizzle-orm/postgres-js";
import { sql } from "drizzle-orm";
import postgres from "postgres";
import * as schema from "./schema.js";

export * as schema from "./schema.js";
export { migrate } from "./migrate.js";

export type Db = ReturnType<typeof createDb>["db"];
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

/** Connect as the restricted app role (RLS enforced), never as the owner. */
export function createDb(url: string, opts: { max?: number } = {}) {
  const client = postgres(url, { max: opts.max ?? 10, onnotice: () => {} });
  return { db: drizzle(client, { schema }), close: () => client.end() };
}

export interface TenantContext {
  workspaceId?: string;
  userId?: string;
}

/**
 * The only sanctioned way to touch tenant tables: runs fn in a transaction whose RLS context is
 * set transaction-locally (set_config(..., true)), so it can never leak across pooled connections.
 * With no workspaceId, tenant tables return no rows.
 */
export async function withTenant<T>(db: Db, ctx: TenantContext, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(
      sql`SELECT set_config('app.workspace_id', ${ctx.workspaceId ?? ""}, true), set_config('app.user_id', ${ctx.userId ?? ""}, true)`,
    );
    return fn(tx);
  });
}
