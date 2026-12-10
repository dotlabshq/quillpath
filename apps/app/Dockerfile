# quillpath-app: Next.js standalone. Build context: the repository root.
#   docker build --platform linux/amd64 -f apps/app/Dockerfile -t ghcr.io/dotlabshq/quillpath-app:<tag> .
# NEXT_PUBLIC_DATA is compiled into the client, so the image is a live-data build. The api
# and auth addresses and AUTH_MODE are read at run time (lib/server/config.ts).

FROM node:24-slim AS build
RUN corepack enable
WORKDIR /repo
COPY pnpm-workspace.yaml pnpm-lock.yaml package.json ./
COPY apps/app/package.json ./apps/app/
COPY apps/api/package.json ./apps/api/
COPY packages/core/package.json ./packages/core/
COPY packages/db/package.json ./packages/db/
RUN pnpm install --frozen-lockfile --filter @quillpath/app...
COPY tsconfig.base.json ./
COPY packages/core ./packages/core
COPY packages/db ./packages/db
COPY apps/api ./apps/api
COPY apps/app ./apps/app
ENV NEXT_TELEMETRY_DISABLED=1 \
    NEXT_PUBLIC_DATA=live
RUN pnpm --filter @quillpath/app build

FROM node:24-slim
# The runtime needs only node: npm and corepack (and npm's bundled undici, with its
# advisories) are removed (security review M7).
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
    /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack
WORKDIR /app
# Standalone output keeps the workspace layout: the server is apps/app/server.js.
COPY --from=build --chown=node:node /repo/apps/app/.next/standalone ./
COPY --from=build --chown=node:node /repo/apps/app/.next/static ./apps/app/.next/static
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0
USER node
EXPOSE 3000
CMD ["node", "apps/app/server.js"]
