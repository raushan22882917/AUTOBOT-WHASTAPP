# Architecture

```
                 ┌────────────┐  /api/* proxy   ┌───────────────┐        ┌─────────────────────────┐
 Browser ───────▶│  web (Next)│────────────────▶│  api (Hono)   │───────▶│ Postgres 16 + pgvector  │
 Dashboard       └────────────┘                 │               │  RLS   │  tenants, chunks (HNSW) │
                                                │  /v1 REST     │        └─────────────────────────┘
 Host site ──▶ widget.js ──▶ iframe /embed/:key │  /public chat │───────▶ Redis (rate limits, SSE pub/sub,
 (any site)     (loader)       (strict CSP)     │  /channels    │         BullMQ queues, presence, idempotency)
                                                │  /mcp         │
 Slack / WhatsApp / Telegram / Messenger ─────▶ │  /billing     │◀─────── Stripe webhooks
 Email (inbound webhook) / Twilio voice ──────▶ └──────┬────────┘
                                                       │ enqueue
                                                ┌──────▼────────┐  ingest: fetch(SSRF-safe) → parse → chunk → embed
                                                │ worker        │  schedulers: re-crawl, webhook delivery, retention
                                                └───────────────┘
```

## Packages
| Package | Responsibility |
|---|---|
| `@agentbase/core` | roles/permissions, typed errors, token + API-key helpers, envelope encryption, agent config schema, PII redaction, UI-spec validation |
| `@agentbase/db` | SQL migrations (source of truth), Drizzle mirror, `withTenant()` RLS context |
| `@agentbase/ingest` | SSRF-safe fetch, robots/sitemap, crawler, parsers (HTML/MD/CSV/PDF/DOCX), chunker, embedders, ingestion state machine, hybrid retrieval |
| `@agentbase/ai` | provider layer (Anthropic, OpenAI-compatible, demo), prompt builder + injection defences, chat runtime, actions + secrets executor, procedures engine, handoff rules, webhook signing/delivery |
| `@agentbase/widget` | embeddable loader + iframe chat app + safe markdown + i18n |
| `@agentbase/sdk` | TypeScript client (Python client in `sdks/python`) |
| `apps/api` | HTTP surface: REST, SSE, public widget API, channel webhooks, MCP, OpenAPI |
| `apps/worker` | BullMQ ingestion worker + schedulers |
| `apps/web` | Marketing site and dashboard |

## One pipeline for every surface
REST, widget, Slack/WhatsApp/Telegram/Messenger/email/voice and MCP all call the same `runTurn()`:
conversation → deterministic escalation rules → procedures → credits check → hybrid retrieval (RRF) → no-match fallback → model with tool loop (validated args, confirmation pause, client-action pause) → citations → persistence + usage.

## Data isolation
Every tenant table has `workspace_id` and RLS keyed on a transaction-local setting. The API connects as `agentbase_app` (no BYPASSRLS). Cross-tenant operations are narrow `SECURITY DEFINER` functions (create workspace, accept invitation, API-key lookup, public agent lookup, channel-by-token, due-delivery claim, retention purge, workspace delete).

## Realtime
Redis pub/sub channels per workspace (staff inbox) and per conversation (visitor widget) fan out as SSE with keepalives.
