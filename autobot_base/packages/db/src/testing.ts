import postgres from "postgres";
import { migrate } from "./migrate.js";

export const TEST_OWNER_URL = process.env.DATABASE_URL_OWNER ?? "postgres://agentbase:agentbase@localhost:5432/agentbase";

/** Wipes the public schema and re-applies all migrations. Test databases only. */
export async function resetDb(ownerUrl = TEST_OWNER_URL): Promise<void> {
  const sql = postgres(ownerUrl, { max: 1, onnotice: () => {} });
  try {
    await sql.unsafe("DROP SCHEMA public CASCADE; CREATE SCHEMA public; GRANT ALL ON SCHEMA public TO PUBLIC;");
  } finally {
    await sql.end();
  }
  await migrate({ ownerUrl });
}

/** Derive the restricted-role URL from the owner URL (same host/db, app role credentials). */
export function appUrlFrom(ownerUrl = TEST_OWNER_URL): string {
  const u = new URL(ownerUrl);
  u.username = "agentbase_app";
  u.password = "agentbase_app";
  return u.toString();
}
