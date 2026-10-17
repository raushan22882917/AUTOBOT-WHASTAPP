import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { Hono, MiddlewareHandler } from "hono";
import { bodyLimit } from "hono/body-limit";
import { and, eq, sql } from "drizzle-orm";
import * as OTPAuth from "otpauth";
import { z } from "zod";
import { AppError, decryptSecret, encryptSecret, randomToken, sha256, type Envelope } from "@agentbase/core";
import { schema, withTenant } from "@agentbase/db";
import type { Deps } from "./deps.js";
import { audit, authRateLimit, authorize, createSession, requireUser, setSessionCookie, verifyPassword, workspaceScope } from "./auth.js";
import { clientIp, parseBody, parseWith, type Env } from "./http.js";

const uuid = z.string().uuid();
const totpFor = (secretB32: string, label: string) => new OTPAuth.TOTP({ issuer: "Agentbase", label, algorithm: "SHA1", digits: 6, period: 30, secret: OTPAuth.Secret.fromBase32(secretB32) });

/** Short-lived signed token proving the password step succeeded (so the TOTP step needs no session yet). */
const mfaToken = (key: string, userId: string) => { const p = Buffer.from(JSON.stringify({ u: userId, e: Math.floor(Date.now() / 1000) + 300, n: randomBytes(6).toString("hex") })).toString("base64url"); return `${p}.${createHmac("sha256", key).update(`mfa:${p}`).digest("base64url")}`; };
const readMfaToken = (key: string, t: string): string | null => {
  const [p, sig] = t.split("."); if (!p || !sig) return null;
  const want = createHmac("sha256", key).update(`mfa:${p}`).digest(); const got = Buffer.from(sig, "base64url");
  if (got.length !== want.length || !timingSafeEqual(got, want)) return null;
  try { const o = JSON.parse(Buffer.from(p, "base64url").toString()) as { u: string; e: number }; return o.e > Date.now() / 1000 ? o.u : null; } catch { return null; }
};
export { mfaToken };

export function securityMiddleware(deps: Deps): MiddlewareHandler<Env>[] {
  return [
    async (c, next) => {
      await next();
      c.header("X-Content-Type-Options", "nosniff"); c.header("Referrer-Policy", "no-referrer");
      if (deps.config.secureCookies) c.header("Strict-Transport-Security", "max-age=63072000; includeSubDomains");
      if (!c.req.path.startsWith("/embed/")) c.header("X-Frame-Options", "DENY"); // the iframe document sets its own frame-ancestors CSP
      if (c.req.path.startsWith("/v1/") && !c.res.headers.has("cache-control")) c.header("Cache-Control", "no-store");
    },
    bodyLimit({ maxSize: 12 * 1024 * 1024, onError: (c) => c.json({ error: { code: "validation_error", message: "Request body too large", request_id: c.get("requestId") } }, 413) }),
  ];
}

// ---- Prometheus-style metrics (in-memory, per process)
const counters = new Map<string, number>(); const BUCKETS = [0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10];
const hist = new Map<string, { counts: number[]; sum: number; n: number }>();
export const metricsMiddleware: MiddlewareHandler<Env> = async (c, next) => {
  const t0 = performance.now(); await next();
  const route = c.req.routePath?.replace(/:(\w+)/g, ":$1") ?? "unmatched"; const dt = (performance.now() - t0) / 1000;
  const k = `${c.req.method}|${route}|${Math.floor(c.res.status / 100)}xx`; counters.set(k, (counters.get(k) ?? 0) + 1);
  const hk = `${c.req.method}|${route}`; const h = hist.get(hk) ?? { counts: BUCKETS.map(() => 0), sum: 0, n: 0 };
  BUCKETS.forEach((b, i) => { if (dt <= b) h.counts[i]!++; }); h.sum += dt; h.n++; hist.set(hk, h);
};
export function renderMetrics(): string {
  const lines = ["# TYPE agentbase_http_requests_total counter"];
  for (const [k, v] of counters) { const [m, r, s] = k.split("|"); lines.push(`agentbase_http_requests_total{method="${m}",route="${r}",status="${s}"} ${v}`); }
  lines.push("# TYPE agentbase_http_request_duration_seconds histogram");
  for (const [k, h] of hist) { const [m, r] = k.split("|"); BUCKETS.forEach((b, i) => lines.push(`agentbase_http_request_duration_seconds_bucket{method="${m}",route="${r}",le="${b}"} ${h.counts[i]}`)); lines.push(`agentbase_http_request_duration_seconds_bucket{method="${m}",route="${r}",le="+Inf"} ${h.n}`, `agentbase_http_request_duration_seconds_sum{method="${m}",route="${r}"} ${h.sum.toFixed(4)}`, `agentbase_http_request_duration_seconds_count{method="${m}",route="${r}"} ${h.n}`); }
  return lines.join("\n") + "\n";
}

export function registerSecurityRoutes(app: Hono<Env>, deps: Deps) {
  const ws = workspaceScope(deps); const W = "/v1/workspaces/:wid";
  const complete = async (c: Parameters<typeof setSessionCookie>[0], userId: string, email: string) => {
    const s = await createSession(deps, userId, clientIp(c as never), c.req.header("user-agent"));
    setSessionCookie(c, deps, s.token, s.expiresAt);
    return { user: { id: userId, email } };
  };

  app.get("/metrics", (c) => {
    const tok = deps.config.metricsToken;
    if (!tok || c.req.header("authorization") !== `Bearer ${tok}`) throw new AppError("not_found", "Not found");
    return c.text(renderMetrics(), 200, { "content-type": "text/plain; version=0.0.4" });
  });

  // ---- TOTP 2FA
  app.post("/v1/auth/mfa/setup", async (c) => {
    const p = requireUser(c);
    const [u] = await deps.db.select().from(schema.users).where(eq(schema.users.id, p.userId));
    if (u!.totpEnabled) throw new AppError("conflict", "2FA is already enabled");
    const secret = new OTPAuth.Secret({ size: 20 }).base32;
    await deps.db.update(schema.users).set({ totpEnvelope: encryptSecret(deps.config.masterKey, secret, p.userId) }).where(eq(schema.users.id, p.userId));
    return c.json({ secret, otpauth_url: totpFor(secret, u!.email).toString() });
  });
  app.post("/v1/auth/mfa/enable", async (c) => {
    const p = requireUser(c); await authRateLimit(deps, c, "mfa-enable", 10, 300);
    const { code } = await parseBody(c, z.object({ code: z.string().regex(/^\d{6}$/) }));
    const [u] = await deps.db.select().from(schema.users).where(eq(schema.users.id, p.userId));
    if (!u!.totpEnvelope) throw new AppError("conflict", "Start setup first");
    const secret = decryptSecret(deps.config.masterKey, u!.totpEnvelope as Envelope, p.userId);
    if (totpFor(secret, u!.email).validate({ token: code, window: 1 }) === null) throw new AppError("validation_error", "Invalid code");
    const codes = Array.from({ length: 8 }, () => randomToken(6).toLowerCase().replace(/[^a-z0-9]/g, "x").slice(0, 10));
    await deps.db.transaction(async (tx) => {
      await tx.update(schema.users).set({ totpEnabled: true }).where(eq(schema.users.id, p.userId));
      await tx.delete(schema.mfaBackupCodes).where(eq(schema.mfaBackupCodes.userId, p.userId));
      await tx.insert(schema.mfaBackupCodes).values(codes.map((cd) => ({ userId: p.userId, codeHash: sha256(cd) })));
    });
    return c.json({ enabled: true, backup_codes: codes }); // shown once
  });
  app.post("/v1/auth/mfa/disable", async (c) => {
    const p = requireUser(c); await authRateLimit(deps, c, "mfa-disable", 10, 300);
    const b = await parseBody(c, z.object({ password: z.string().max(200), code: z.string().max(20) }));
    const [u] = await deps.db.select().from(schema.users).where(eq(schema.users.id, p.userId));
    if (!(await verifyPassword(u!.passwordHash, b.password)) || !u!.totpEnabled || !(await checkSecondFactor(u!.id, b.code))) throw new AppError("unauthenticated", "Invalid credentials or code");
    await deps.db.transaction(async (tx) => { await tx.update(schema.users).set({ totpEnabled: false, totpEnvelope: null }).where(eq(schema.users.id, p.userId)); await tx.delete(schema.mfaBackupCodes).where(eq(schema.mfaBackupCodes.userId, p.userId)); });
    return c.body(null, 204);
  });

  async function checkSecondFactor(userId: string, code: string): Promise<boolean> {
    const [u] = await deps.db.select().from(schema.users).where(eq(schema.users.id, userId));
    if (!u?.totpEnvelope) return false;
    if (/^\d{6}$/.test(code)) return totpFor(decryptSecret(deps.config.masterKey, u.totpEnvelope as Envelope, userId), u.email).validate({ token: code, window: 1 }) !== null;
    const used = await deps.db.update(schema.mfaBackupCodes).set({ usedAt: new Date() }).where(and(eq(schema.mfaBackupCodes.userId, userId), eq(schema.mfaBackupCodes.codeHash, sha256(code.toLowerCase())), sql`used_at IS NULL`)).returning({ id: schema.mfaBackupCodes.id });
    return used.length > 0; // backup codes are single-use
  }

  app.post("/v1/auth/login/mfa", async (c) => {
    await authRateLimit(deps, c, "mfa-login", 10, 300);
    const b = await parseBody(c, z.object({ mfa_token: z.string().max(500), code: z.string().min(6).max(20) }));
    const userId = readMfaToken(deps.config.signingKey, b.mfa_token);
    if (!userId) throw new AppError("unauthenticated", "MFA session expired. Log in again.");
    await authRateLimit(deps, c, "mfa-user", 8, 300, `:${userId}`);
    if (!(await checkSecondFactor(userId, b.code))) throw new AppError("unauthenticated", "Invalid code");
    const [u] = await deps.db.select({ email: schema.users.email }).from(schema.users).where(eq(schema.users.id, userId));
    return c.json(await complete(c, userId, u!.email));
  });

  // ---- magic link
  app.post("/v1/auth/magic-link", async (c) => {
    await authRateLimit(deps, c, "magic", 5, 3600);
    const { email } = await parseBody(c, z.object({ email: z.string().trim().toLowerCase().email().max(254) }));
    const [u] = await deps.db.select().from(schema.users).where(eq(schema.users.email, email));
    if (u) {
      const token = randomToken();
      await deps.db.insert(schema.authTokens).values({ userId: u.id, purpose: "magic_link", tokenHash: sha256(token), expiresAt: new Date(Date.now() + 15 * 60_000) });
      await deps.mailer.send({ to: u.email, subject: "Your sign-in link", text: `Magic link token: ${token}\n${deps.config.webOrigin}/login/magic?token=${token}` });
    }
    return c.body(null, 202);
  });
  app.post("/v1/auth/magic-link/verify", async (c) => {
    await authRateLimit(deps, c, "magic-verify", 20, 3600);
    const { token } = await parseBody(c, z.object({ token: z.string().min(10).max(100) }));
    const rows = await deps.db.update(schema.authTokens).set({ usedAt: new Date() }).where(and(eq(schema.authTokens.tokenHash, sha256(token)), eq(schema.authTokens.purpose, "magic_link"), sql`used_at IS NULL`, sql`expires_at > now()`)).returning({ userId: schema.authTokens.userId });
    if (!rows[0]) throw new AppError("unauthenticated", "Invalid or expired link");
    const [u] = await deps.db.select().from(schema.users).where(eq(schema.users.id, rows[0].userId));
    await deps.db.update(schema.users).set({ emailVerifiedAt: u!.emailVerifiedAt ?? new Date() }).where(eq(schema.users.id, u!.id)); // proves control of the mailbox
    if (u!.totpEnabled) return c.json({ mfa_required: true, mfa_token: mfaToken(deps.config.signingKey, u!.id) });
    return c.json(await complete(c, u!.id, u!.email));
  });

  // ---- privacy settings, GDPR export / delete
  app.get(`${W}/privacy`, ws, async (c) => {
    authorize(c, "apikeys:manage");
    const [w] = await withTenant(deps.db, { workspaceId: c.get("ws")!.id }, (tx) => tx.select({ retention_days: schema.workspaces.retentionDays, redact_storage: schema.workspaces.redactStorage, redact_model: schema.workspaces.redactModel, hipaa_mode: schema.workspaces.hipaaMode }).from(schema.workspaces).where(eq(schema.workspaces.id, c.get("ws")!.id)));
    return c.json(w);
  });
  app.patch(`${W}/privacy`, ws, async (c) => {
    authorize(c, "apikeys:manage"); const p = requireUser(c); const wid = c.get("ws")!.id;
    const b = await parseBody(c, z.object({ retention_days: z.number().int().min(1).max(3650).nullable().optional(), redact_storage: z.boolean().optional(), redact_model: z.boolean().optional(), hipaa_mode: z.boolean().optional() }));
    await withTenant(deps.db, { workspaceId: wid }, (tx) => tx.update(schema.workspaces).set({ ...(b.retention_days !== undefined ? { retentionDays: b.retention_days } : {}), ...(b.redact_storage !== undefined ? { redactStorage: b.redact_storage } : {}), ...(b.redact_model !== undefined ? { redactModel: b.redact_model } : {}), ...(b.hipaa_mode !== undefined ? { hipaaMode: b.hipaa_mode, ...(b.hipaa_mode ? { redactStorage: true, redactModel: true } : {}) } : {}) }).where(eq(schema.workspaces.id, wid)));
    await audit(deps, wid, p, "privacy.updated", wid, b, clientIp(c));
    return c.json({ ok: true });
  });

  const receipt = (kind: string, subject: string, counts: object, verified: boolean) => deps.db.insert(schema.deletionReceipts).values({ kind, subjectHash: sha256(subject), counts, verified }).returning({ id: schema.deletionReceipts.id });

  app.get(`${W}/contacts/:id/export`, ws, async (c) => {
    authorize(c, "conversations:read"); authorize(c, "apikeys:manage"); const id = parseWith(uuid, c.req.param("id"));
    const out = await withTenant(deps.db, { workspaceId: c.get("ws")!.id }, async (tx) => {
      const [contact] = await tx.select().from(schema.contacts).where(eq(schema.contacts.id, id));
      if (!contact) return null;
      const convs = await tx.select().from(schema.conversations).where(eq(schema.conversations.contactId, id));
      const msgs = convs.length ? await tx.select({ conversationId: schema.messages.conversationId, role: schema.messages.role, content: schema.messages.content, createdAt: schema.messages.createdAt }).from(schema.messages).where(sql`conversation_id = ANY(${sql`ARRAY[${sql.join(convs.map((x) => sql`${x.id}::uuid`), sql`, `)}]`})`).orderBy(schema.messages.createdAt) : [];
      const leads = await tx.select().from(schema.leads).where(eq(schema.leads.contactId, id));
      return { contact, conversations: convs, messages: msgs, leads };
    });
    if (!out) throw new AppError("not_found", "Contact not found");
    return new Response(JSON.stringify(out, null, 2), { headers: { "content-type": "application/json", "content-disposition": `attachment; filename="contact-${id}.json"` } });
  });

  app.delete(`${W}/contacts/:id`, ws, async (c) => {
    authorize(c, "apikeys:manage"); const p = requireUser(c); const wid = c.get("ws")!.id; const id = parseWith(uuid, c.req.param("id"));
    const result = await withTenant(deps.db, { workspaceId: wid }, async (tx) => {
      const [contact] = await tx.select({ id: schema.contacts.id }).from(schema.contacts).where(eq(schema.contacts.id, id));
      if (!contact) return null;
      const convIds = (await tx.select({ id: schema.conversations.id }).from(schema.conversations).where(eq(schema.conversations.contactId, id))).map((r) => r.id);
      const counts: Record<string, number> = { conversations: convIds.length };
      if (convIds.length) {
        const arr = sql`ARRAY[${sql.join(convIds.map((x) => sql`${x}::uuid`), sql`, `)}]`;
        counts.messages = ((await tx.execute(sql`SELECT count(*)::int AS n FROM messages WHERE conversation_id = ANY(${arr})`)) as unknown as { n: number }[])[0]!.n;
        await tx.execute(sql`DELETE FROM action_calls WHERE conversation_id = ANY(${arr})`);
        await tx.execute(sql`DELETE FROM usage_events WHERE conversation_id = ANY(${arr})`);
        await tx.execute(sql`DELETE FROM leads WHERE conversation_id = ANY(${arr})`);
        await tx.execute(sql`DELETE FROM conversations WHERE id = ANY(${arr})`); // cascades messages, feedback, tickets, notes, threads, procedure runs, confirmations
      }
      const leads = await tx.delete(schema.leads).where(eq(schema.leads.contactId, id)).returning({ id: schema.leads.id }); counts.leads = leads.length;
      await tx.delete(schema.contacts).where(eq(schema.contacts.id, id));
      const left = ((await tx.execute(sql`SELECT (SELECT count(*) FROM contacts WHERE id = ${id}::uuid) + (SELECT count(*) FROM conversations WHERE contact_id = ${id}::uuid) + (SELECT count(*) FROM leads WHERE contact_id = ${id}::uuid) AS n`)) as unknown as { n: number }[])[0]!.n;
      return { counts, verified: Number(left) === 0 };
    });
    if (!result) throw new AppError("not_found", "Contact not found");
    const [r] = await receipt("contact", id, result.counts, result.verified);
    await audit(deps, wid, p, "privacy.contact_deleted", null as unknown as string, { receipt: r!.id, counts: result.counts }, clientIp(c));
    return c.json({ deleted: true, verified: result.verified, counts: result.counts, receipt_id: r!.id });
  });

  app.post(`${W}/export`, ws, async (c) => {
    authorize(c, "apikeys:manage"); const p = requireUser(c); const wid = c.get("ws")!.id;
    const data = await withTenant(deps.db, { workspaceId: wid }, async (tx) => ({
      exported_at: new Date().toISOString(),
      workspace: (await tx.select({ id: schema.workspaces.id, name: schema.workspaces.name, slug: schema.workspaces.slug, plan: schema.workspaces.plan }).from(schema.workspaces).where(eq(schema.workspaces.id, wid)))[0],
      agents: await tx.select({ id: schema.agents.id, name: schema.agents.name, config: schema.agents.config, version: schema.agents.version }).from(schema.agents),
      sources: await tx.select({ id: schema.sources.id, type: schema.sources.type, title: schema.sources.title, config: schema.sources.config, status: schema.sources.status }).from(schema.sources),
      contacts: await tx.select().from(schema.contacts).limit(50000),
      leads: await tx.select().from(schema.leads).limit(50000),
      conversations: await tx.select().from(schema.conversations).limit(50000),
      messages: await tx.select({ id: schema.messages.id, conversationId: schema.messages.conversationId, role: schema.messages.role, content: schema.messages.content, createdAt: schema.messages.createdAt }).from(schema.messages).limit(200000),
      tickets: await tx.select().from(schema.tickets).limit(50000),
    })); // secrets, API keys and password hashes are never included
    await audit(deps, wid, p, "privacy.workspace_exported", wid, {}, clientIp(c));
    return new Response(JSON.stringify(data), { headers: { "content-type": "application/json", "content-disposition": 'attachment; filename="workspace-export.json"' } });
  });

  app.delete(`${W}`, ws, async (c) => {
    const p = requireUser(c); const { id: wid, role } = c.get("ws")!;
    if (role !== "owner") throw new AppError("forbidden", "Only an owner can delete a workspace");
    const b = await parseBody(c, z.object({ confirm_slug: z.string() }));
    const [w] = await withTenant(deps.db, { workspaceId: wid }, (tx) => tx.select({ slug: schema.workspaces.slug }).from(schema.workspaces).where(eq(schema.workspaces.id, wid)));
    if (!w || w.slug !== b.confirm_slug) throw new AppError("validation_error", "confirm_slug does not match the workspace slug");
    const r = ((await deps.db.execute(sql`SELECT delete_workspace(${wid}::uuid) AS r`)) as unknown as { r: Record<string, number> }[])[0]!.r;
    const verified = r.remaining === 0;
    const [rc] = await receipt("workspace", wid, r, verified);
    console.log(JSON.stringify({ level: "info", msg: "workspace deleted", receipt: rc!.id, verified, by: p.userId }));
    return c.json({ deleted: true, verified, counts: r, receipt_id: rc!.id });
  });
}

void createHash;
