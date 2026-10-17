# Self-hosting

## Local (Docker Compose)
```bash
cp .env.example .env            # set SIGNING_KEY and MASTER_KEY (see below)
docker compose up --build       # postgres+pgvector, redis, migrate, api, worker, web
```
Generate keys: `openssl rand -hex 32` (SIGNING_KEY), `openssl rand -base64 32` (MASTER_KEY).

## Railway
One project with: `pgvector/pgvector:pg16` + volume, Redis, and three services built from `Dockerfile.api`, `Dockerfile.worker`, `Dockerfile.web` (set `RAILWAY_DOCKERFILE_PATH`). Regenerate those files with `scripts/gen-dockerfiles.sh` after editing `Dockerfile`. The web service proxies `/api/*` to the API over the private network via `API_URL`.

## Embedding the widget
```html
<script src="https://YOUR-API/widget.js" data-agent="PUBLIC_KEY" async></script>
```
Set the agent's `allowedOrigins` so only your sites can frame it. For logged-in users, sign an HS256 JWT on your server with the agent's identity secret (`sub`, `email`, `name`, `exp`) and call `window.Convoro.identify(token)`. Register client actions with `window.Convoro.registerAction(name, fn)`.

## Models
Out of the box the **demo** model (extractive, no API key) answers from your knowledge base. Add `ANTHROPIC_API_KEY` / `OPENAI_API_KEY` / `GEMINI_API_KEY` to enable real LLMs and `EMBEDDINGS_API_KEY` for semantic embeddings (changing embedder requires re-ingesting sources: dimensions are fixed at 384).

## Publishing and payment
Agents are **drafts** until published. Testing in the dashboard is always free; the public widget, full-page chat link and messaging/email channels serve only *published* agents on a **paid** workspace (Standard or Pro, not cancelled). A cancelled subscription stops public serving immediately. For internal or demo workspaces set `COMPLIMENTARY_WORKSPACES=slug1,slug2` on the API.
