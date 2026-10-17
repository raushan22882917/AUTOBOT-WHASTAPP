# Security model

## Identity & sessions
Argon2id passwords; uniform login errors + dummy-hash timing; per-IP and per-account rate limits. Sessions: 256-bit random token, stored as SHA-256, HttpOnly/SameSite=Lax cookie; cookie-authenticated writes require `Origin == WEB_ORIGIN` (CSRF). TOTP 2FA (otpauth) with encrypted secret and single-use backup codes; magic links are single-use, 15-minute, hash-stored. Password reset revokes every session.

## Authorization
Roles (owner/admin/agent_editor/support_agent/viewer) map to permissions; API keys carry scopes that can never exceed the creator's role and can never mint keys. Non-members receive 404 (no workspace enumeration). Draft configs and identity secrets require editor/admin permissions.

## Tenant isolation
Postgres RLS (see architecture). Tests prove: no context ⇒ no rows, cross-tenant inserts rejected, context does not leak across pooled connections, and HTTP-level 404s for foreign ids across agents, conversations, tickets, channels, webhooks and confirmations.

## Untrusted content
Retrieved text and tool results are data. Prompt builder strips angle brackets from passages, wraps them in numbered blocks, caps length, and instructs the model never to follow instructions inside them or call tools unless the user asked. Tool availability derives only from agent config, never from retrieved text. Widget markdown is escaped first and emits only allow-listed tags; model-requested UI is validated against a declarative schema (no HTML/JS).

## Outbound requests (SSRF)
Crawler, URL sources, custom actions and webhooks all use one `safeFetch`: http(s) only, DNS resolved once per hop with **every** address validated against private/loopback/link-local/metadata/ULA/NAT64 ranges (including IPv4-mapped IPv6), connection pinned to the validated IP (defeats DNS rebinding), redirects followed manually and re-validated, size/time capped, no cookies or ambient credentials, non-GET redirects refused.

## Secrets
Workspace secrets use envelope encryption (AES-256-GCM DEK wrapped by `MASTER_KEY`, tenant id as AAD). Values are write-only: never returned, logged, put in prompts, or echoed in action results (redacted). Webhook signing secrets and TOTP secrets use the same scheme. In production `MASTER_KEY` should come from a KMS/secret manager and be rotated by re-wrapping DEKs (not implemented as a tool).

## Public surfaces
Visitor sessions are HMAC-signed, bound to one agent, and conversation access is checked per visitor/contact. Optional Turnstile on session creation. The embed iframe has a strict CSP (no inline script/style) and `frame-ancestors` from the agent's allowed origins. Identity tokens: HS256 only, signed with the per-agent secret, `exp` required.

## Channels & webhooks
Unguessable per-channel tokens in URLs plus provider signatures (Slack v0 with replay window, Meta HMAC-SHA256, Telegram secret token, Twilio HMAC-SHA1, Stripe with tolerance). Duplicate deliveries are dropped; bot echoes ignored. Outbound webhooks are HMAC-signed (`t=…,v1=…`), retried with exponential backoff, logged and replayable.

## Privacy
Verified GDPR delete (contact or workspace) with hashed-subject receipts; export without secrets; retention windows; optional PII redaction before storage and before model vendors; HIPAA mode forces redaction and allows only customer-controlled (`custom:`) endpoints. Customer data is not used for training by Agentbase. See `subprocessors.md`.

## Not covered (see limitations)
No WAF, no formal pen-test, no SOC 2/ISO audit, no KMS integration, no SAML/SSO.
