# quillpath-web: the public website, Next.js standalone. Build context: the repository root.
#   docker build --platform linux/amd64 -f apps/web/Dockerfile -t ghcr.io/dotlabshq/quillpath-web:<tag> .
# No data and no secrets: every page is rendered at build time.

FROM node:24-slim AS build
RUN corepack enable
WORKDIR /repo
COPY pnpm-workspace.yaml pnpm-lock.yaml package.json ./
COPY apps/web/package.json ./apps/web/
RUN pnpm install --frozen-lockfile --filter @quillpath/web...
COPY tsconfig.base.json ./
COPY apps/web ./apps/web
ENV NEXT_TELEMETRY_DISABLED=1
RUN pnpm --filter @quillpath/web build

FROM node:24-slim
# The runtime needs only node: npm and corepack (and npm's bundled undici, with its
# advisories) are removed (security review M7).
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
    /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack
WORKDIR /app
# Standalone output keeps the workspace layout: the server is apps/web/server.js.
COPY --from=build --chown=node:node /repo/apps/web/.next/standalone ./
COPY --from=build --chown=node:node /repo/apps/web/.next/static ./apps/web/.next/static
# Files served as is (/.well-known/security.txt); standalone output does not copy public/.
COPY --from=build --chown=node:node /repo/apps/web/public ./apps/web/public
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0
USER node
EXPOSE 3000
CMD ["node", "apps/web/server.js"]
