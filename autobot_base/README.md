# Agentbase

Multi-tenant platform for AI support/sales agents. **Status: Phase 1 (Foundation) complete; Phases 2-9 not started.**

## Layout
- `apps/api` Hono API (auth, workspaces, members/invitations, API keys, agents CRUD, audit log)
- `apps/web` Next.js shell (signup/login/workspace list only)
- `apps/worker` BullMQ worker skeleton (heartbeat job, graceful shutdown)
- `packages/core` roles/permissions, typed errors, token + API-key helpers
- `packages/db` Postgres schema (SQL migrations are the source of truth), Drizzle mirror, `withTenant()`
- `packages/sdk`, `packages/widget` placeholders

## Run locally
```bash
cp .env.example .env
docker compose up -d postgres redis
pnpm install
pnpm db:migrate        # as owner; creates the restricted agentbase_app role
pnpm --filter @agentbase/api dev
pnpm --filter @agentbase/web dev
```
Or everything: `docker compose up --build`.

## Tests
`DATABASE_URL_OWNER` and `REDIS_URL` must point at a **disposable** Postgres (the suite drops the `public` schema) and Redis (`FLUSHDB`).
```bash
pnpm typecheck && pnpm lint && pnpm test && pnpm build
```

## Security model (Phase 1)
- **Tenant isolation:** every tenant table has `workspace_id` + Postgres RLS keyed on transaction-local `app.workspace_id`/`app.user_id`. The app connects as `agentbase_app` (no superuser, no BYPASSRLS); with no context it sees zero rows. Cross-tenant operations (workspace creation, invitation accept, API-key lookup) are narrow `SECURITY DEFINER` functions. Non-members receive 404, not 403.
- **Passwords:** Argon2id. Login is rate limited per IP+email, with uniform error and dummy-hash timing for unknown emails.
- **Sessions:** random 256-bit token, stored as SHA-256, HttpOnly + SameSite=Lax cookie; cookie-authenticated writes must carry `Origin == WEB_ORIGIN` (CSRF). Password reset revokes all sessions.
- **API keys:** `ab_live_<prefix>_<secret>`, hashed at rest, shown once, scoped (cannot exceed creator's role, cannot mint keys), revocable, `last_used_at`, per-key rate limit with `X-RateLimit-*`.
- **Audit log:** append-only for the app role (no UPDATE/DELETE grants).

## Known limitations / not done in Phase 1
- Not implemented: magic link, Google OAuth, TOTP 2FA, SSO, email-verification gating, session listing UI, OpenAPI spec, idempotency keys, Playwright E2E, Helm/Railway config, OpenTelemetry/Sentry, KMS/vault.
- Signup returns 409 for an existing email (account enumeration trade-off; mitigated by rate limit).
- Web CSP allows `'unsafe-inline'` scripts (Next bootstrap); nonce CSP planned.
- Mail transport is console-only; a real SMTP/Resend transport is required before production (API refuses `MAIL_TRANSPORT=console` in production).
- `packages/db/src/schema.ts` mirrors the SQL by hand; `db.test.ts` checks columns exist but not types.
