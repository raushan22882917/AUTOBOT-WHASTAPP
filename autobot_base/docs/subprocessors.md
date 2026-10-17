# Sub-processors (template)

Agentbase itself is self-hostable; the vendors below only receive data if **you** configure them. Customer data is never used by Agentbase to train models. Fill in your actual vendors and DPAs.

| Vendor | Purpose | Data sent | When |
|---|---|---|---|
| Your cloud/Postgres host (e.g. Railway) | Hosting, database, Redis | everything stored | always |
| LLM provider(s) (Anthropic/OpenAI/Google/custom) | Generating answers | conversation text + retrieved passages (PII-redacted if enabled) | when an agent uses that model |
| Embeddings provider | Semantic embeddings | source text chunks | when `EMBEDDINGS_API_KEY` is set |
| Stripe | Billing | workspace name, billing contact | when billing is configured |
| Slack / Meta / Telegram / Twilio / Resend | Channels | messages exchanged on that channel | when a channel is connected |
| Cloudflare Turnstile | Bot protection | visitor IP + token | when `TURNSTILE_SECRET` is set |

HIPAA mode restricts model traffic to your own `custom:` endpoint. A BAA with every vendor in the data path remains your responsibility.
