# Agentbase

Multi-tenant platform for AI support and sales agents trained on your own content: knowledge ingestion, grounded answers with citations, actions, human handoff, embeddable widget, messaging/email/voice channels, analytics and a public API.

**Status:** all nine planned phases are implemented and tested. See [docs/limitations.md](docs/limitations.md) for exactly what was *not* live-tested or not built.

## Layout
| Path | |
|---|---|
| `apps/api` | Hono API: REST `/v1`, SSE chat, public widget API, channel webhooks, MCP, OpenAPI (`/openapi.json`) |
| `apps/worker` | BullMQ worker: ingestion, re-crawl scheduler, webhook delivery, retention |
| `apps/web` | Next.js marketing site + dashboard |
| `packages/{core,db,ingest,ai,widget,sdk}` | shared libraries (see [docs/architecture.md](docs/architecture.md)) |
| `sdks/python` | stdlib-only Python client |
| `integrations/` | WordPress plugin, Shopify snippet |
| `scripts/` | Dockerfile generator, backup/restore drill, load test |

## Run locally
```bash
cp .env.example .env     # fill SIGNING_KEY and MASTER_KEY
docker compose up -d postgres redis
pnpm install
pnpm db:migrate
pnpm --filter @agentbase/widget build
pnpm --filter @agentbase/api dev      # :4000
pnpm --filter @agentbase/worker dev
pnpm --filter @agentbase/web dev      # :3000
```
No LLM key is required: the built-in **demo** model answers extractively from your knowledge base. Add provider keys to use real models.

## Test
`DATABASE_URL_OWNER` and `REDIS_URL` must point at a **disposable** Postgres 16 + pgvector (the suite drops the `public` schema) and Redis (`FLUSHDB`).
```bash
pnpm typecheck && pnpm lint && pnpm test && pnpm build
(cd sdks/python && PYTHONPATH=. python3 -m unittest discover -s tests)
```
Suites: unit (parsing, chunking, fusion, schema validation, permissions, crypto, PII), integration against real Postgres/Redis (API, tenant isolation, ingestion, runtime, actions, helpdesk, channels, platform, privacy), contract (OpenAPI ⇄ registered routes + response schemas), security (SSRF incl. rebinding/redirects, prompt-injection, XSS corpus, authz, rate limits, idempotency, signatures), provider wire-format fixtures.

## Docs
[Architecture](docs/architecture.md) · [Security model](docs/security-model.md) · [Runbook](docs/runbook.md) · [Self-hosting](docs/self-hosting.md) · [SLOs](docs/slos.md) · [Sub-processors](docs/subprocessors.md) · [Limitations](docs/limitations.md) · [Zapier/Make](docs/zapier-make.md) · [India: Razorpay, GST, DPDP](docs/india-razorpay.md)

## Deployment
Railway: see [docs/self-hosting.md](docs/self-hosting.md). `scripts/gen-dockerfiles.sh` regenerates the per-service Dockerfiles.
