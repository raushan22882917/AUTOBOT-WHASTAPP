# Runbook

## Services & health
- `api`: `/healthz` (liveness), `/readyz` (Postgres + Redis). `/metrics` with `Authorization: Bearer $METRICS_TOKEN`.
- `worker`: logs `worker started`; BullMQ queues `ingest`, `system`.
- Logs are JSON with `request_id` (also returned as `X-Request-Id`).

## Deploy
`pnpm build`; migrations run as the API's pre-deploy command (`node packages/db/dist/migrate-cli.js`, advisory-locked and idempotent). Migrations are additive; destructive changes need a two-step release.

## Required environment
`DATABASE_URL` (app role), `DATABASE_URL_OWNER` (migrations only), `REDIS_URL`, `SIGNING_KEY` (≥32 chars), `MASTER_KEY` (base64 32 bytes), `WEB_ORIGIN`, `PUBLIC_URL`. Optional: `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY`, `CUSTOM_LLM_BASE_URL`/`CUSTOM_LLM_API_KEY`, `EMBEDDINGS_API_KEY`, `STRIPE_*`, `TURNSTILE_SECRET`, `METRICS_TOKEN`, `EMAIL_INBOUND_DOMAIN`.

## Common incidents
| Symptom | Check | Fix |
|---|---|---|
| Sources stuck in `queued` | worker running? Redis reachable? | restart worker; `POST …/sources/:id/retry` |
| Chat returns `model_error` | provider key set? model configured for the agent? | set key or use `fallbackModel`; demo model needs no key |
| 429 on widget | per-visitor/IP limits (20/min visitor, 60/min IP) | expected; raise limits in code if legitimate |
| Webhook deliveries failing | delivery log (`/webhooks/:id/deliveries`) | fix receiver; replay |
| Users can't log in after rotating `SIGNING_KEY` | MFA tokens/visitor sessions are signed with it | expected; they re-authenticate |
| `Failed query … row-level security` | code path missing `withTenant` | add tenant context; never use owner credentials in the app |

## Backups
`pg_dump -Fc` nightly (managed Postgres snapshots recommended). Verify with the drill: `DATABASE_URL_OWNER=… ./scripts/backup-restore-drill.sh` (dumps, restores into a scratch DB, compares row counts, checks vectors). Run it at least monthly and after migrations that touch large tables. Backups retain deleted personal data until they expire (set to ≤35 days and state it in your DPA).

## Retention & GDPR
Worker runs `purge_retention()` every 6h. Deletion endpoints return a receipt id; receipts hold only hashed subjects.

## Rollback
Redeploy the previous image; migrations are additive so older code keeps working. Agent config rollbacks are one call (`/agents/:id/versions/:v/rollback`).
