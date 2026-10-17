import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, getTableName } from "drizzle-orm";
import { getTableColumns } from "drizzle-orm";
import { createDb, schema, withTenant } from "./index.js";
import { appUrlFrom, resetDb } from "./testing.js";

const { db, close } = createDb(appUrlFrom(), { max: 4 });
let userA: string, userB: string, wsA: string, wsB: string;

async function mkUser(email: string) {
  const [u] = await db.insert(schema.users).values({ email, passwordHash: "x" }).returning();
  return u!.id;
}
async function mkWs(user: string, slug: string) {
  const r = await db.execute(sql`SELECT create_workspace(${user}::uuid, ${slug}, ${slug}) AS id`);
  return (r[0] as { id: string }).id;
}

beforeAll(async () => {
  await resetDb();
  userA = await mkUser("a@example.com");
  userB = await mkUser("b@example.com");
  wsA = await mkWs(userA, "tenant-a");
  wsB = await mkWs(userB, "tenant-b");
  await withTenant(db, { workspaceId: wsA }, (tx) => tx.insert(schema.agents).values({ workspaceId: wsA, name: "A-agent" }));
  await withTenant(db, { workspaceId: wsB }, (tx) => tx.insert(schema.agents).values({ workspaceId: wsB, name: "B-agent" }));
});
afterAll(() => close());

describe("tenant isolation (RLS)", () => {
  it("returns only own rows", async () => {
    const rows = await withTenant(db, { workspaceId: wsA }, (tx) => tx.select().from(schema.agents));
    expect(rows.map((r) => r.name)).toEqual(["A-agent"]);
  });
  it("fails closed with no tenant context", async () => {
    expect(await db.select().from(schema.agents)).toHaveLength(0);
    expect(await db.select().from(schema.members)).toHaveLength(0);
    expect(await db.select().from(schema.workspaces)).toHaveLength(0);
  });
  it("blocks inserting a row into another tenant", async () => {
    await expect(
      withTenant(db, { workspaceId: wsA }, (tx) => tx.insert(schema.agents).values({ workspaceId: wsB, name: "evil" })),
    ).rejects.toThrow();
  });
  it("cannot update or delete another tenant's rows", async () => {
    const upd = await withTenant(db, { workspaceId: wsA }, (tx) =>
      tx.update(schema.agents).set({ name: "pwn" }).where(sql`workspace_id = ${wsB}`).returning(),
    );
    expect(upd).toHaveLength(0);
    const del = await withTenant(db, { workspaceId: wsA }, (tx) =>
      tx.delete(schema.agents).where(sql`workspace_id = ${wsB}`).returning(),
    );
    expect(del).toHaveLength(0);
    const b = await withTenant(db, { workspaceId: wsB }, (tx) => tx.select().from(schema.agents));
    expect(b.map((r) => r.name)).toEqual(["B-agent"]);
  });
  it("user context lists only own workspaces", async () => {
    const rows = await withTenant(db, { userId: userA }, (tx) => tx.select().from(schema.workspaces));
    expect(rows.map((r) => r.id)).toEqual([wsA]);
  });
  it("context does not leak across pooled connections", async () => {
    await Promise.all(
      Array.from({ length: 20 }, async () => {
        await withTenant(db, { workspaceId: wsA }, (tx) => tx.select().from(schema.agents));
        expect(await db.select().from(schema.agents)).toHaveLength(0);
      }),
    );
  });
  it("audit log is append-only for the app role", async () => {
    const rows = await withTenant(db, { workspaceId: wsA }, (tx) => tx.select().from(schema.auditLogs));
    expect(rows.length).toBeGreaterThan(0);
    await expect(withTenant(db, { workspaceId: wsA }, (tx) => tx.delete(schema.auditLogs))).rejects.toThrow();
    await expect(
      withTenant(db, { workspaceId: wsA }, (tx) => tx.update(schema.auditLogs).set({ action: "x" })),
    ).rejects.toThrow();
  });
  it("api key lookup function does not expose other tenants via context", async () => {
    await withTenant(db, { workspaceId: wsB }, (tx) =>
      tx.insert(schema.apiKeys).values({ workspaceId: wsB, name: "k", prefix: "abcd1234", keyHash: "h", scopes: ["agents:read"] }),
    );
    expect(await withTenant(db, { workspaceId: wsA }, (tx) => tx.select().from(schema.apiKeys))).toHaveLength(0);
    const r = await db.execute(sql`SELECT * FROM auth_api_key('abcd1234')`);
    expect(r).toHaveLength(1);
  });
});

describe("schema.ts matches the migrated database", () => {
  it("every drizzle column exists", async () => {
    for (const t of Object.values(schema)) {
      if (typeof t !== "object" || t === null || !("_" in t)) continue;
      let name: string;
      try { name = getTableName(t as never); } catch { continue; }
      const cols = Object.values(getTableColumns(t as never)).map((c) => (c as { name: string }).name);
      const rows = await db.execute(sql`SELECT column_name FROM information_schema.columns WHERE table_name = ${name}`);
      const have = new Set(rows.map((r) => (r as { column_name: string }).column_name));
      for (const c of cols) expect(have.has(c), `${name}.${c}`).toBe(true);
    }
  });
});
