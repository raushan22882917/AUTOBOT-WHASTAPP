# Limitations and what was not verified

Honest list. "Built" = code + automated tests against a real Postgres/Redis; "Not live-tested" = implemented against the provider's documented API but never run against the real service.

## Not live-tested (no credentials/accounts in the build environment)
- LLM providers (Anthropic, OpenAI-compatible, Gemini via OpenAI-compat): stream/tool parsing is tested against recorded-style fixtures only. OpenAI-compatible embeddings likewise.
- Razorpay (subscriptions, payment links, webhooks) and GST invoices: tested against a local mock only; no e-invoicing (IRN); invoice layout needs CA review; widget translations in Indian languages are machine-written.
- Slack, WhatsApp, Messenger/Instagram, Telegram, Resend email, Twilio, Stripe, Turnstile: request/response formats and signature schemes are tested against local mock servers.
- Docker image builds were verified only through Railway's builder; `docker compose up` was not run end-to-end locally.
- WordPress plugin and Shopify snippet: not installed in a live store.

## Not built
- Google OAuth, SAML/OIDC SSO, internal admin console with impersonation, feature flags.
- Real-time WebRTC voice and the Voice SDK (voice is Twilio `<Gather>` speech turns only), phone number provisioning.
- Notion / Google Drive connectors, OCR for scanned PDFs, file attachments in the widget.
- LLM-as-judge in the evaluation harness (deterministic keyword/citation checks only); semantic topic clustering (keyword frequency only); sentiment is a lexicon heuristic.
- Python SDK is hand-written (not generated); no packaged Zapier/Make apps.
- OpenTelemetry traces and Sentry integration (a `reportError` hook and Prometheus metrics exist); KMS integration (`MASTER_KEY` env); master-key rotation tooling; verified email-domain (SPF/DKIM) setup UI.
- Playwright E2E in CI (the journey was verified manually in a browser; see README).
- Helm chart.

## Known trade-offs
- Default embeddings are a deterministic hashing embedder (lexical, 384-d): good for keyword-like retrieval, weak for paraphrase. Use a real embedding model in production.
- Uploaded files live in Postgres (`bytea`, 10 MB cap), not object storage.
- Credits are per-message by model tier; token-accurate billing is not implemented.
- Signup returns 409 for existing emails (enumeration trade-off, rate limited).
- Fixed-window rate limits in Redis (not sliding window).
- `Idempotency-Key` is supported on POST `/v1/*` (non-streaming).
- Web CSP allows `'unsafe-inline'` scripts (Next bootstrap); the widget iframe CSP does not.
