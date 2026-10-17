import { Hono } from "hono";
import { and, desc, eq, lt, or, sql } from "drizzle-orm";
import { z } from "zod";
import { AgentConfig, AppError, canPublishPublicly, PERMISSIONS, ROLES, can, canAssignRole, generateApiKey, randomToken, sha256, type Permission, type Role } from "@agentbase/core";
import { schema, withTenant } from "@agentbase/db";
import type { Deps } from "./deps.js";
import { registerSourceRoutes } from "./sources.js";
import { registerChatRoutes } from "./chat.js";
import { registerMoreRoutes } from "./more.js";
import { registerPublicRoutes } from "./public.js";
import { registerInsightRoutes } from "./insights.js";
import { registerActionRoutes } from "./actions.js";
import { registerHelpdeskRoutes } from "./helpdesk.js";
import { registerChannelRoutes } from "./channels/routes.js";
import { registerPlatformRoutes } from "./platform.js";
import { registerMcpRoutes } from "./mcp.js";
import { registerRazorpayRoutes } from "./razorpay.js";
import { mfaToken, metricsMiddleware, registerSecurityRoutes, securityMiddleware } from "./security.js";
import { registerOpenApiRoutes } from "./openapi.js";
import { idempotency } from "./idempotency.js";
import { emitEvent } from "@agentbase/ai";
import { clientIp, parseBody, parseWith, type Env } from "./http.js";
import {
  audit, authenticate, authorize, authRateLimit, clearSessionCookie, createSession, hashPassword,
  requirePrincipal, requireUser, setSessionCookie, verifyPassword, workspaceScope,
} from "./auth.js";

const email = z.string().trim().toLowerCase().email().max(254);
const password = z.string().min(10).max(200);
const slug = z.string().regex(/^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/);
const role = z.enum(ROLES);

function encodeCursor(o: { t: Date; id: string }) {
  return Buffer.from(JSON.stringify({ t: o.t.toISOString(), id: o.id })).toString("base64url");
}
function decodeCursor(s: string | undefined): { t: Date; id: string } | undefined {
  if (!s) return undefined;
  try {
    const o = z.object({ t: z.string().datetime(), id: z.string().uuid() }).parse(JSON.parse(Buffer.from(s, "base64url").toString()));
    return { t: new Date(o.t), id: o.id };
  } catch {
    throw new AppError("validation_error", "Invalid cursor");
  }
}

export function createApp(deps: Deps) {
  const app = new Hono<Env>();
  const ws = workspaceScope(deps);

  app.use("*", metricsMiddleware);
  for (const mw of securityMiddleware(deps)) app.use("*", mw);
  app.use("*", async (c, next) => {
    const id = c.req.header("x-request-id")?.slice(0, 64) || crypto.randomUUID();
    c.set("requestId", id);
    c.header("X-Request-Id", id);
    c.header("X-Content-Type-Options", "nosniff");
    const start = Date.now();
    await next();
    console.log(JSON.stringify({ level: "info", msg: "request", request_id: id, method: c.req.method, path: c.req.path, status: c.res.status, ms: Date.now() - start }));
  });

  app.onError((err, c) => {
    const requestId = c.get("requestId");
    if (err instanceof AppError) {
      return c.json({ error: { code: err.code, message: err.message, details: err.details, request_id: requestId } }, err.status as 400);
    }
    console.error(JSON.stringify({ level: "error", msg: "unhandled", request_id: requestId, err: String(err) }));
    deps.config.reportError?.(err, { requestId, path: c.req.path });
    return c.json({ error: { code: "internal_error", message: "Internal error", request_id: requestId } }, 500);
  });
  app.notFound((c) => c.json({ error: { code: "not_found", message: "Not found", request_id: c.get("requestId") } }, 404));

  app.get("/healthz", (c) => c.json({ ok: true }));
  app.get("/readyz", async (c) => {
    try {
      await deps.db.execute(sql`SELECT 1`);
      await deps.redis.ping();
      return c.json({ ok: true });
    } catch {
      return c.json({ ok: false }, 503);
    }
  });

  deps.emit ??= async (event, wid, payload) => { await emitEvent(deps.db, wid, event, payload); };
  app.use("/v1/*", authenticate(deps));
  app.use("/v1/*", idempotency(deps.redis));

  // ---- Auth ----
  app.post("/v1/auth/signup", async (c) => {
    await authRateLimit(deps, c, "signup", 10, 3600);
    const body = await parseBody(c, z.object({ email, password, name: z.string().trim().max(100).default("") }));
    const passwordHash = await hashPassword(body.password);
    const [u] = await deps.db.insert(schema.users).values({ email: body.email, name: body.name, passwordHash })
      .onConflictDoNothing().returning({ id: schema.users.id, email: schema.users.email });
    if (!u) throw new AppError("conflict", "An account with this email already exists");
    const token = randomToken();
    await deps.db.insert(schema.authTokens).values({ userId: u.id, purpose: "verify_email", tokenHash: sha256(token), expiresAt: new Date(Date.now() + 86400_000) });
    await deps.mailer.send({ to: u.email, subject: "Verify your email", text: `Verification token: ${token}` });
    const s = await createSession(deps, u.id, clientIp(c), c.req.header("user-agent"));
    setSessionCookie(c, deps, s.token, s.expiresAt);
    return c.json({ user: { id: u.id, email: u.email } }, 201);
  });

  app.post("/v1/auth/login", async (c) => {
    const body = await parseBody(c, z.object({ email, password: z.string().max(200) }));
    await authRateLimit(deps, c, "login", 10, 300, `:${body.email}`);
    const [u] = await deps.db.select().from(schema.users).where(eq(schema.users.email, body.email));
    const ok = await verifyPassword(u?.passwordHash, body.password);
    if (!u || !ok) throw new AppError("unauthenticated", "Invalid email or password");
    if (u.totpEnabled) return c.json({ mfa_required: true, mfa_token: mfaToken(deps.config.signingKey, u.id) });
    const s = await createSession(deps, u.id, clientIp(c), c.req.header("user-agent"));
    setSessionCookie(c, deps, s.token, s.expiresAt);
    return c.json({ user: { id: u.id, email: u.email } });
  });

  app.post("/v1/auth/logout", async (c) => {
    const p = requireUser(c);
    await deps.db.delete(schema.sessions).where(eq(schema.sessions.id, p.sessionId));
    clearSessionCookie(c);
    return c.body(null, 204);
  });

  app.post("/v1/auth/verify-email", async (c) => {
    const { token } = await parseBody(c, z.object({ token: z.string().min(10).max(100) }));
    const rows = await deps.db.update(schema.authTokens).set({ usedAt: new Date() })
      .where(and(eq(schema.authTokens.tokenHash, sha256(token)), eq(schema.authTokens.purpose, "verify_email"),
        sql`${schema.authTokens.usedAt} IS NULL`, sql`${schema.authTokens.expiresAt} > now()`)).returning({ userId: schema.authTokens.userId });
    if (!rows[0]) throw new AppError("validation_error", "Invalid or expired token");
    await deps.db.update(schema.users).set({ emailVerifiedAt: new Date() }).where(eq(schema.users.id, rows[0].userId));
    return c.body(null, 204);
  });

  app.post("/v1/auth/forgot-password", async (c) => {
    await authRateLimit(deps, c, "forgot", 5, 3600);
    const body = await parseBody(c, z.object({ email }));
    const [u] = await deps.db.select().from(schema.users).where(eq(schema.users.email, body.email));
    if (u) {
      const token = randomToken();
      await deps.db.insert(schema.authTokens).values({ userId: u.id, purpose: "reset_password", tokenHash: sha256(token), expiresAt: new Date(Date.now() + 3600_000) });
      await deps.mailer.send({ to: u.email, subject: "Reset your password", text: `Reset token: ${token}` });
    }
    return c.body(null, 202); // identical response whether or not the account exists
  });

  app.post("/v1/auth/reset-password", async (c) => {
    await authRateLimit(deps, c, "reset", 10, 3600);
    const body = await parseBody(c, z.object({ token: z.string().min(10).max(100), password }));
    const rows = await deps.db.update(schema.authTokens).set({ usedAt: new Date() })
      .where(and(eq(schema.authTokens.tokenHash, sha256(body.token)), eq(schema.authTokens.purpose, "reset_password"),
        sql`${schema.authTokens.usedAt} IS NULL`, sql`${schema.authTokens.expiresAt} > now()`)).returning({ userId: schema.authTokens.userId });
    if (!rows[0]) throw new AppError("validation_error", "Invalid or expired token");
    await deps.db.update(schema.users).set({ passwordHash: await hashPassword(body.password) }).where(eq(schema.users.id, rows[0].userId));
    await deps.db.delete(schema.sessions).where(eq(schema.sessions.userId, rows[0].userId)); // revoke all sessions
    return c.body(null, 204);
  });

  app.get("/v1/me", async (c) => {
    const p = requireUser(c);
    const [u] = await deps.db.select({ id: schema.users.id, email: schema.users.email, name: schema.users.name, emailVerified: schema.users.emailVerifiedAt })
      .from(schema.users).where(eq(schema.users.id, p.userId));
    return c.json({ user: u });
  });

  app.get("/v1/auth/sessions", async (c) => {
    const p = requireUser(c);
    const rows = await deps.db.select({ id: schema.sessions.id, ip: schema.sessions.ip, userAgent: schema.sessions.userAgent, createdAt: schema.sessions.createdAt })
      .from(schema.sessions).where(eq(schema.sessions.userId, p.userId));
    return c.json({ data: rows.map((r) => ({ ...r, current: r.id === p.sessionId })) });
  });
  app.delete("/v1/auth/sessions/:id", async (c) => {
    const p = requireUser(c);
    const rows = await deps.db.delete(schema.sessions)
      .where(and(eq(schema.sessions.id, c.req.param("id")), eq(schema.sessions.userId, p.userId))).returning({ id: schema.sessions.id });
    if (!rows[0]) throw new AppError("not_found", "Session not found");
    return c.body(null, 204);
  });

  // ---- Workspaces ----
  app.post("/v1/workspaces", async (c) => {
    const p = requireUser(c);
    const body = await parseBody(c, z.object({ name: z.string().trim().min(1).max(100), slug }));
    try {
      const r = await deps.db.execute(sql`SELECT create_workspace(${p.userId}::uuid, ${body.name}, ${body.slug}) AS id`);
      return c.json({ workspace: { id: (r[0] as { id: string }).id, name: body.name, slug: body.slug, role: "owner" } }, 201);
    } catch (e) {
      if (String((e as { code?: string }).code) === "23505") throw new AppError("conflict", "Slug already taken");
      throw e;
    }
  });
  app.get("/v1/workspaces", async (c) => {
    const p = requireUser(c);
    const rows = await withTenant(deps.db, { userId: p.userId }, (tx) =>
      tx.select({ id: schema.workspaces.id, name: schema.workspaces.name, slug: schema.workspaces.slug, role: schema.members.role })
        .from(schema.workspaces).innerJoin(schema.members, and(eq(schema.members.workspaceId, schema.workspaces.id), eq(schema.members.userId, p.userId))),
    );
    return c.json({ data: rows });
  });

  // ---- Members & invitations ----
  const W = "/v1/workspaces/:wid";
  app.get(`${W}/members`, ws, async (c) => {
    authorize(c, "members:read");
    const rows = await withTenant(deps.db, { workspaceId: c.get("ws")!.id }, (tx) =>
      tx.select({ userId: schema.members.userId, email: schema.users.email, role: schema.members.role })
        .from(schema.members).innerJoin(schema.users, eq(schema.users.id, schema.members.userId)),
    );
    return c.json({ data: rows });
  });

  async function assertNotLastOwner(tx: Parameters<Parameters<typeof withTenant>[2]>[0], wid: string, userId: string) {
    const owners = await tx.select({ userId: schema.members.userId }).from(schema.members)
      .where(and(eq(schema.members.workspaceId, wid), eq(schema.members.role, "owner"))).for("update");
    if (owners.length === 1 && owners[0]!.userId === userId) throw new AppError("conflict", "Workspace must keep at least one owner");
  }

  app.patch(`${W}/members/:uid`, ws, async (c) => {
    authorize(c, "members:manage");
    const p = requireUser(c);
    const { id: wid, role: actor } = c.get("ws")!;
    const body = await parseBody(c, z.object({ role }));
    const uid = c.req.param("uid");
    const out = await withTenant(deps.db, { workspaceId: wid, userId: p.userId }, async (tx) => {
      const [cur] = await tx.select().from(schema.members).where(and(eq(schema.members.workspaceId, wid), eq(schema.members.userId, uid)));
      if (!cur) throw new AppError("not_found", "Member not found");
      if (!canAssignRole(actor as Role, body.role) || !canAssignRole(actor as Role, cur.role)) throw new AppError("forbidden", "Cannot assign that role");
      if (cur.role === "owner" && body.role !== "owner") await assertNotLastOwner(tx, wid, uid);
      await tx.update(schema.members).set({ role: body.role }).where(and(eq(schema.members.workspaceId, wid), eq(schema.members.userId, uid)));
      return { userId: uid, role: body.role };
    });
    await audit(deps, wid, p, "member.role_changed", uid, { role: body.role }, clientIp(c));
    return c.json(out);
  });

  app.delete(`${W}/members/:uid`, ws, async (c) => {
    authorize(c, "members:manage");
    const p = requireUser(c);
    const { id: wid, role: actor } = c.get("ws")!;
    const uid = c.req.param("uid");
    await withTenant(deps.db, { workspaceId: wid, userId: p.userId }, async (tx) => {
      const [cur] = await tx.select().from(schema.members).where(and(eq(schema.members.workspaceId, wid), eq(schema.members.userId, uid)));
      if (!cur) throw new AppError("not_found", "Member not found");
      if (!canAssignRole(actor as Role, cur.role)) throw new AppError("forbidden", "Cannot remove that member");
      if (cur.role === "owner") await assertNotLastOwner(tx, wid, uid);
      await tx.delete(schema.members).where(and(eq(schema.members.workspaceId, wid), eq(schema.members.userId, uid)));
    });
    await audit(deps, wid, p, "member.removed", uid, {}, clientIp(c));
    return c.body(null, 204);
  });

  app.post(`${W}/invitations`, ws, async (c) => {
    authorize(c, "members:manage");
    const p = requireUser(c);
    const { id: wid, role: actor } = c.get("ws")!;
    const body = await parseBody(c, z.object({ email, role: role.exclude(["owner"]) }));
    if (!canAssignRole(actor as Role, body.role)) throw new AppError("forbidden", "Cannot assign that role");
    const token = randomToken();
    const [inv] = await withTenant(deps.db, { workspaceId: wid }, (tx) =>
      tx.insert(schema.invitations).values({ workspaceId: wid, email: body.email, role: body.role, tokenHash: sha256(token), invitedBy: p.userId, expiresAt: new Date(Date.now() + 7 * 86400_000) })
        .returning({ id: schema.invitations.id }),
    );
    await deps.mailer.send({ to: body.email, subject: "You're invited", text: `Invitation token: ${token}` });
    await audit(deps, wid, p, "invitation.created", inv!.id, { email: body.email, role: body.role }, clientIp(c));
    return c.json({ invitation: { id: inv!.id, email: body.email, role: body.role } }, 201);
  });

  app.post("/v1/invitations/accept", async (c) => {
    const p = requireUser(c);
    await authRateLimit(deps, c, "invaccept", 20, 3600);
    const { token } = await parseBody(c, z.object({ token: z.string().min(10).max(100) }));
    const [u] = await deps.db.select({ email: schema.users.email }).from(schema.users).where(eq(schema.users.id, p.userId));
    const r = await deps.db.execute(sql`SELECT * FROM accept_invitation(${sha256(token)}, ${p.userId}::uuid, ${u!.email})`);
    const row = r[0] as { out_workspace_id: string; out_role: string } | undefined;
    if (!row) throw new AppError("validation_error", "Invalid, expired or mismatched invitation");
    return c.json({ workspaceId: row.out_workspace_id, role: row.out_role });
  });

  // ---- API keys (user sessions only: a key cannot mint keys) ----
  const keyScopes = PERMISSIONS.filter((x) => x !== "apikeys:manage");
  app.post(`${W}/api-keys`, ws, async (c) => {
    authorize(c, "apikeys:manage");
    const p = requireUser(c);
    const { id: wid, role: actor } = c.get("ws")!;
    const body = await parseBody(c, z.object({ name: z.string().trim().min(1).max(100), scopes: z.array(z.enum(keyScopes as [Permission, ...Permission[]])).min(1) }));
    for (const s of body.scopes) if (!can(actor as Role, s)) throw new AppError("forbidden", `You cannot grant scope ${s}`);
    const k = generateApiKey();
    const [row] = await withTenant(deps.db, { workspaceId: wid }, (tx) =>
      tx.insert(schema.apiKeys).values({ workspaceId: wid, name: body.name, prefix: k.prefix, keyHash: k.hash, scopes: body.scopes, createdBy: p.userId })
        .returning({ id: schema.apiKeys.id }),
    );
    await audit(deps, wid, p, "apikey.created", row!.id, { scopes: body.scopes }, clientIp(c));
    return c.json({ apiKey: { id: row!.id, name: body.name, scopes: body.scopes, prefix: k.prefix, key: k.key } }, 201);
  });
  app.get(`${W}/api-keys`, ws, async (c) => {
    authorize(c, "apikeys:manage");
    requireUser(c);
    const rows = await withTenant(deps.db, { workspaceId: c.get("ws")!.id }, (tx) =>
      tx.select({ id: schema.apiKeys.id, name: schema.apiKeys.name, prefix: schema.apiKeys.prefix, scopes: schema.apiKeys.scopes, createdAt: schema.apiKeys.createdAt, lastUsedAt: schema.apiKeys.lastUsedAt, revokedAt: schema.apiKeys.revokedAt })
        .from(schema.apiKeys).orderBy(desc(schema.apiKeys.createdAt)),
    );
    return c.json({ data: rows });
  });
  app.delete(`${W}/api-keys/:id`, ws, async (c) => {
    authorize(c, "apikeys:manage");
    const p = requireUser(c);
    const wid = c.get("ws")!.id;
    const rows = await withTenant(deps.db, { workspaceId: wid }, (tx) =>
      tx.update(schema.apiKeys).set({ revokedAt: new Date() }).where(and(eq(schema.apiKeys.id, c.req.param("id")), sql`revoked_at IS NULL`)).returning({ id: schema.apiKeys.id }),
    );
    if (!rows[0]) throw new AppError("not_found", "API key not found");
    await audit(deps, wid, p, "apikey.revoked", rows[0].id, {}, clientIp(c));
    return c.body(null, 204);
  });

  // ---- Agents (minimal; exercises scoping, pagination, authz) ----
  const agentCols = { id: schema.agents.id, name: schema.agents.name, instructions: schema.agents.instructions, config: schema.agents.config, version: schema.agents.version, published: schema.agents.published, publishedAt: schema.agents.publishedAt, publicKey: schema.agents.publicKey, createdAt: schema.agents.createdAt, updatedAt: schema.agents.updatedAt };
  app.get(`${W}/agents`, ws, async (c) => {
    authorize(c, "agents:read");
    const limit = Math.min(Math.max(Number(c.req.query("limit") ?? 20) || 20, 1), 100);
    const cur = decodeCursor(c.req.query("cursor"));
    const rows = await withTenant(deps.db, { workspaceId: c.get("ws")!.id }, (tx) =>
      tx.select(agentCols).from(schema.agents)
        .where(cur ? or(lt(schema.agents.createdAt, cur.t), and(eq(schema.agents.createdAt, cur.t), lt(schema.agents.id, cur.id))) : undefined)
        .orderBy(desc(schema.agents.createdAt), desc(schema.agents.id)).limit(limit + 1),
    );
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    return c.json({ data: page, next_cursor: rows.length > limit && last ? encodeCursor({ t: last.createdAt, id: last.id }) : null });
  });
  app.post(`${W}/agents`, ws, async (c) => {
    authorize(c, "agents:write");
    const wid = c.get("ws")!.id;
    const body = await parseBody(c, z.object({ name: z.string().trim().min(1).max(100), instructions: z.string().max(20000).default("") }));
    const [row] = await withTenant(deps.db, { workspaceId: wid }, async (tx) => {
      const cfg = AgentConfig.parse({ instructions: body.instructions });
      const [r] = await tx.insert(schema.agents).values({ workspaceId: wid, name: body.name, instructions: body.instructions, config: cfg }).returning(agentCols);
      await tx.insert(schema.agentVersions).values({ workspaceId: wid, agentId: r!.id, version: 1, name: body.name, config: cfg, note: "Created", createdBy: c.get("principal")?.type === "user" ? (c.get("principal") as { userId: string }).userId : null });
      return [r];
    });
    await audit(deps, wid, c.get("principal"), "agent.created", row!.id, {}, clientIp(c));
    return c.json({ agent: row }, 201);
  });
  const uuid = z.string().uuid();
  app.get(`${W}/agents/:id`, ws, async (c) => {
    authorize(c, "agents:read");
    const id = parseWith(uuid, c.req.param("id"));
    const [row] = await withTenant(deps.db, { workspaceId: c.get("ws")!.id }, (tx) => tx.select(agentCols).from(schema.agents).where(eq(schema.agents.id, id)));
    if (!row) throw new AppError("not_found", "Agent not found");
    return c.json({ agent: row });
  });
  app.patch(`${W}/agents/:id`, ws, async (c) => {
    authorize(c, "agents:write");
    const wid = c.get("ws")!.id;
    const id = parseWith(uuid, c.req.param("id"));
    const body = await parseBody(c, z.object({ name: z.string().trim().min(1).max(100).optional(), instructions: z.string().max(20000).optional(), config: z.record(z.unknown()).optional(), note: z.string().max(200).optional() }));
    const p = c.get("principal");
    const row = await withTenant(deps.db, { workspaceId: wid }, async (tx) => {
      const [cur] = await tx.select().from(schema.agents).where(eq(schema.agents.id, id)).for("update");
      if (!cur) return null;
      const merged = AgentConfig.safeParse({ instructions: cur.instructions, ...(cur.config as object), ...(body.config ?? {}), ...(body.instructions !== undefined ? { instructions: body.instructions } : {}) });
      if (!merged.success) throw new AppError("validation_error", "Invalid agent config", merged.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })));
      const name = body.name ?? cur.name; const version = cur.version + 1;
      const [r] = await tx.update(schema.agents).set({ name, instructions: merged.data.instructions, config: merged.data, version, updatedAt: new Date() }).where(eq(schema.agents.id, id)).returning(agentCols);
      await tx.insert(schema.agentVersions).values({ workspaceId: wid, agentId: id, version, name, config: merged.data, note: body.note ?? null, createdBy: p?.type === "user" ? p.userId : null });
      return r!;
    });
    if (!row) throw new AppError("not_found", "Agent not found");
    await audit(deps, wid, c.get("principal"), "agent.updated", id, { version: row.version }, clientIp(c));
    return c.json({ agent: row });
  });
  // ---- publishing: public surfaces (widget, full-page chat, channels) need a paid plan
  async function workspaceBilling(wid: string) {
    const [w] = await withTenant(deps.db, { workspaceId: wid }, (tx) => tx.select({ plan: schema.workspaces.plan, planStatus: schema.workspaces.planStatus, slug: schema.workspaces.slug }).from(schema.workspaces).where(eq(schema.workspaces.id, wid)));
    return w!;
  }
  app.post(`${W}/agents/:id/publish`, ws, async (c) => {
    authorize(c, "agents:write"); const wid = c.get("ws")!.id; const id = parseWith(uuid, c.req.param("id"));
    const w = await workspaceBilling(wid);
    if (!canPublishPublicly(w, deps.config.complimentarySlugs)) throw new AppError("forbidden", "Publishing requires a paid plan. Upgrade to make this agent public.", { code: "payment_required", plan: w.plan });
    const [row] = await withTenant(deps.db, { workspaceId: wid }, async (tx) => {
      const [src] = await tx.select({ n: sql<number>`count(*) filter (where status = 'ready')::int` }).from(schema.sources).where(eq(schema.sources.agentId, id));
      if (!src || src.n === 0) return [];
      return tx.update(schema.agents).set({ published: true, publishedAt: new Date() }).where(eq(schema.agents.id, id)).returning(agentCols);
    });
    if (!row) throw new AppError("conflict", "Add at least one ready knowledge source before publishing.");
    await audit(deps, wid, c.get("principal"), "agent.published", id, {}, clientIp(c));
    return c.json({ agent: row });
  });
  app.post(`${W}/agents/:id/unpublish`, ws, async (c) => {
    authorize(c, "agents:write"); const wid = c.get("ws")!.id; const id = parseWith(uuid, c.req.param("id"));
    const [row] = await withTenant(deps.db, { workspaceId: wid }, (tx) => tx.update(schema.agents).set({ published: false }).where(eq(schema.agents.id, id)).returning(agentCols));
    if (!row) throw new AppError("not_found", "Agent not found");
    await audit(deps, wid, c.get("principal"), "agent.unpublished", id, {}, clientIp(c));
    return c.json({ agent: row });
  });
  app.get(`${W}/agents/:id/versions`, ws, async (c) => {
    authorize(c, "agents:read");
    const id = parseWith(uuid, c.req.param("id"));
    const rows = await withTenant(deps.db, { workspaceId: c.get("ws")!.id }, (tx) =>
      tx.select({ version: schema.agentVersions.version, name: schema.agentVersions.name, note: schema.agentVersions.note, createdAt: schema.agentVersions.createdAt, config: schema.agentVersions.config })
        .from(schema.agentVersions).where(eq(schema.agentVersions.agentId, id)).orderBy(desc(schema.agentVersions.version)).limit(100));
    return c.json({ data: rows });
  });
  app.post(`${W}/agents/:id/versions/:v/rollback`, ws, async (c) => {
    authorize(c, "agents:write");
    const wid = c.get("ws")!.id; const id = parseWith(uuid, c.req.param("id")); const v = Number(c.req.param("v"));
    if (!Number.isInteger(v) || v < 1) throw new AppError("validation_error", "Invalid version");
    const p = c.get("principal");
    const row = await withTenant(deps.db, { workspaceId: wid }, async (tx) => {
      const [snap] = await tx.select().from(schema.agentVersions).where(and(eq(schema.agentVersions.agentId, id), eq(schema.agentVersions.version, v)));
      const [cur] = await tx.select().from(schema.agents).where(eq(schema.agents.id, id)).for("update");
      if (!snap || !cur) return null;
      const version = cur.version + 1; const cfg = AgentConfig.parse(snap.config);
      const [r] = await tx.update(schema.agents).set({ name: snap.name, instructions: cfg.instructions, config: cfg, version, updatedAt: new Date() }).where(eq(schema.agents.id, id)).returning(agentCols);
      await tx.insert(schema.agentVersions).values({ workspaceId: wid, agentId: id, version, name: snap.name, config: cfg, note: `Rollback to v${v}`, createdBy: p?.type === "user" ? p.userId : null });
      return r!;
    });
    if (!row) throw new AppError("not_found", "Version not found");
    await audit(deps, wid, p, "agent.rolled_back", id, { to: v, version: row.version }, clientIp(c));
    return c.json({ agent: row });
  });
  app.delete(`${W}/agents/:id`, ws, async (c) => {
    authorize(c, "agents:write");
    const wid = c.get("ws")!.id;
    const id = parseWith(uuid, c.req.param("id"));
    const rows = await withTenant(deps.db, { workspaceId: wid }, (tx) => tx.delete(schema.agents).where(eq(schema.agents.id, id)).returning({ id: schema.agents.id }));
    if (!rows[0]) throw new AppError("not_found", "Agent not found");
    await audit(deps, wid, c.get("principal"), "agent.deleted", id, {}, clientIp(c));
    return c.body(null, 204);
  });

  app.get(`${W}/audit-logs`, ws, async (c) => {
    authorize(c, "audit:read");
    const rows = await withTenant(deps.db, { workspaceId: c.get("ws")!.id }, (tx) =>
      tx.select().from(schema.auditLogs).orderBy(desc(schema.auditLogs.createdAt)).limit(100));
    return c.json({ data: rows });
  });

  registerSourceRoutes(app, deps);
  registerChatRoutes(app, deps);
  registerMoreRoutes(app, deps);
  registerInsightRoutes(app, deps);
  registerActionRoutes(app, deps);
  registerHelpdeskRoutes(app, deps);
  registerChannelRoutes(app, deps);
  registerPlatformRoutes(app, deps);
  registerMcpRoutes(app, deps);
  registerRazorpayRoutes(app, deps);
  registerSecurityRoutes(app, deps);
  registerOpenApiRoutes(app, () => deps.config.publicUrl);
  registerPublicRoutes(app, deps);

  void requirePrincipal;
  return app;
}
