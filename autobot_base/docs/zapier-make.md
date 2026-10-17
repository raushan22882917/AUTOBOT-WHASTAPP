# Zapier / Make

No dedicated marketplace connectors are published. Both platforms work today through two generic primitives:

- **Trigger from Agentbase:** create a webhook (`POST /v1/workspaces/{wid}/webhooks`) pointing at a Zapier "Catch Hook" or Make "Custom webhook" URL and subscribe to `lead.submitted`, `handoff.requested`, `conversation.ended`, `call.summary`, `source.status_changed`. Deliveries are HMAC-signed and retried with backoff.
- **Act on Agentbase:** use the Webhooks/HTTP module with an API key (`Authorization: Bearer ab_live_…`) against the REST API (see `/openapi.json`), or call the `zapier_webhook` action preset from an agent to push data out.

A packaged Zapier app / Make app would be generated from the OpenAPI document; that has not been built.
