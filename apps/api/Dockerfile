# quillpath-api. Build context: the repository root.
#   docker build --platform linux/amd64 -f apps/api/Dockerfile -t ghcr.io/dotlabshq/quillpath-api:<tag> .
# The image holds the bundle (api, core, db), the SQL migrations and the production
# node_modules. No secret and no configuration: those come from the environment (selfhost/, or production's flect.toml and secrets).

FROM node:24-slim AS build
RUN corepack enable
WORKDIR /repo
COPY pnpm-workspace.yaml pnpm-lock.yaml package.json ./
COPY apps/api/package.json ./apps/api/
COPY packages/core/package.json ./packages/core/
COPY packages/db/package.json ./packages/db/
RUN pnpm install --frozen-lockfile --filter @quillpath/api...
COPY tsconfig.base.json ./
COPY packages/core ./packages/core
COPY packages/db ./packages/db
COPY apps/api ./apps/api
RUN pnpm --filter @quillpath/api build
# The npm packages the bundle imports, at the locked versions, without dev dependencies.
# Hoisted, because the bundle also imports what core and db depend on (the libsql client,
# drizzle) and resolves them from /app/node_modules.
RUN pnpm --filter @quillpath/api deploy --prod --legacy --config.shamefully-hoist=true /out

FROM node:24-slim
# The runtime needs only node: npm and corepack (and npm's bundled undici, with its
# advisories) are removed (security review M7).
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
    /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack
WORKDIR /app
COPY --from=build --chown=node:node /out/node_modules ./node_modules
COPY --from=build --chown=node:node /repo/apps/api/dist ./dist
# packages/db resolves its migrations beside the bundle's folder: /app/migrations.
COPY --from=build --chown=node:node /repo/packages/db/migrations ./migrations
RUN echo '{"type":"module","private":true}' > package.json
ENV NODE_ENV=production \
    PORT=3000 \
    HOST=0.0.0.0
USER node
EXPOSE 3000
CMD ["node", "--enable-source-maps", "dist/main.js"]
