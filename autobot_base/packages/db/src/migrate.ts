import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import postgres from "postgres";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "migrations");

export interface MigrateOptions {
  ownerUrl: string;
  /** Password for the restricted runtime role; set from a secret in production. */
  appRolePassword?: string;
}

export async function migrate({ ownerUrl, appRolePassword = "agentbase_app" }: MigrateOptions): Promise<string[]> {
  const sql = postgres(ownerUrl, { max: 1, onnotice: () => {} });
  const applied: string[] = [];
  try {
    await sql`SELECT pg_advisory_lock(727274)`;
    const exists = await sql`SELECT 1 FROM pg_roles WHERE rolname = 'agentbase_app'`;
    if (exists.length === 0) {
      // Role DDL cannot be parameterised; the password is escaped as a literal.
      await sql.unsafe(`CREATE ROLE agentbase_app LOGIN PASSWORD '${appRolePassword.replace(/'/g, "''")}' NOSUPERUSER NOBYPASSRLS`);
    }
    await sql`CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`;
    const done = new Set((await sql`SELECT name FROM schema_migrations`).map((r) => r.name as string));
    for (const file of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
      if (done.has(file)) continue;
      await sql.begin(async (tx) => {
        await tx.unsafe(readFileSync(join(dir, file), "utf8"));
        await tx`INSERT INTO schema_migrations(name) VALUES (${file})`;
      });
      applied.push(file);
    }
  } finally {
    await sql`SELECT pg_advisory_unlock(727274)`.catch(() => {});
    await sql.end();
  }
  return applied;
}
