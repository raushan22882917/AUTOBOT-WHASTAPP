# syntax=docker/dockerfile:1
FROM node:22-alpine AS base
RUN corepack enable
WORKDIR /repo

FROM base AS build
COPY . .
RUN --mount=type=cache,target=/root/.local/share/pnpm/store pnpm install --frozen-lockfile
RUN pnpm build

FROM node:22-alpine AS runtime-base
ENV NODE_ENV=production
WORKDIR /app
USER node

# Native deps (@node-rs/argon2) are loaded from node_modules, so ship them rather than bundling.
FROM base AS prod-deps
COPY . .
RUN --mount=type=cache,target=/root/.local/share/pnpm/store pnpm install --frozen-lockfile --prod --filter @agentbase/api... --filter @agentbase/worker... --filter @agentbase/db...

FROM runtime-base AS migrate
COPY --from=build --chown=node /repo/packages/db/dist ./dist
COPY --from=build --chown=node /repo/packages/db/migrations ./migrations
COPY --from=prod-deps --chown=node /repo/node_modules ./node_modules
COPY --from=prod-deps --chown=node /repo/packages/db/node_modules ./packages-db-node_modules
CMD ["node", "dist/migrate-cli.js"]

FROM runtime-base AS api
COPY --from=build --chown=node /repo/apps/api/dist ./dist
COPY --from=prod-deps --chown=node /repo/node_modules ./node_modules
COPY --from=prod-deps --chown=node /repo/apps/api/node_modules ./apps-api-node_modules
EXPOSE 4000
HEALTHCHECK CMD wget -qO- http://localhost:4000/healthz || exit 1
CMD ["node", "dist/index.js"]

FROM runtime-base AS worker
COPY --from=build --chown=node /repo/apps/worker/dist ./dist
COPY --from=prod-deps --chown=node /repo/node_modules ./node_modules
CMD ["node", "dist/index.js"]

FROM runtime-base AS web
COPY --from=build --chown=node /repo/apps/web/.next/standalone ./
COPY --from=build --chown=node /repo/apps/web/.next/static ./apps/web/.next/static
EXPOSE 3000
ENV PORT=3000 HOSTNAME=0.0.0.0
CMD ["node", "apps/web/server.js"]
