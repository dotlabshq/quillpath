# apps/api

HTTP surface: REST `/v1`, MCP at `/v1/mcp` and outgoing webhooks, over
`packages/core` and `packages/db`. Reference: `docs/API.md`; for agents,
`plugins/quillpath/skills/quillpath/SKILL.md` (shipped in the Claude plugin, decision 85).
OAuth callbacks come later (B8).

```
pnpm --filter @quillpath/api dev   # :4872, AUTH_MODE=dev, migrates <repo>/.data/quillpath.db
just api-realm                      # :4872, AUTH_MODE=realm against a realm on :4871
```

Webhooks: `WEBHOOKS_DELIVER=1` (default outside production) runs delivery in
this process; `WEBHOOKS_ALLOW_LOCAL=1` lets realm mode deliver to http and
local addresses (a receiver on this machine; refused in production; always
allowed in dev mode).

Realm mode (`AUTH_MODE=realm`) needs `AUTH_JWKS_URI`, `AUTH_ISSUER`,
`AUTH_AUDIENCE` and `ORG_SERVICE_URL`; `IAM_SERVICE_URL`, `AUTH_URL` and
`QUILLPATH_API_AUTH_SECRET` add the api's service identity, without which
`bwt_` keys are refused with 503. With auth-service 2.0, `AUTH_URL` and
`AUTH_JWKS_URI` name its API mount: `<auth>/api` and
`<auth>/api/.well-known/jwks.json` (or the gateway's `/v1/auth/...`).
`ORG_SERVICE_URL` and `IAM_SERVICE_URL` are the services' roots: the api
names the mounts itself, `<org>/api`, `<iam>/api` for tokens and users, and
`<iam>/_` for `/tokens/verify` (iam 0.5.0, decision 71).
`just api-realm` sets them for the local
realm. Verified there on 2026-11-11: person
JWTs through the web, org-owned keys over REST and MCP, scopes, revocation
after the 30 s cache, and keys assigning owners and raising suggestions
through the per-user membership check (decision 59).

| Path | What |
|---|---|
| `src/main.ts` | Starts the server: environment, database, migrations in dev, request log |
| `src/app.ts` | The Hono app: `/healthz`, `authenticate()`, per-request core services, routes |
| `src/principal.ts` | The principal (with org's permission set), the `authenticate()` middleware and `authorize()` |
| `src/manifest.ts` | quillpath's actions, registered with org-service at boot (decision 70) |
| `src/auth/dev.ts` | Dev mode: fixed dev team from `X-Dev-User`, any `X-Org-Id` |
| `src/auth/realm.ts` | Realm mode: JWTs and `bwt_` keys, with injectable verifiers and the 30 s caches |
| `src/auth/realm-env.ts` | The real verifiers from `@baseworks/{auth,org,iam}` and the environment |
| `src/webhooks/address.ts` | The webhook URL policy: https and private addresses (SSRF) |
| `src/webhooks/sender.ts` | The HTTP sender: guarded DNS lookup, no redirects, timeout |
| `src/webhooks/runner.ts` | Delivery in the api process every 5 s (`WEBHOOKS_DELIVER`), until the worker (B8) |
| `src/operations.ts` | Every operation once: core schema, policy action, core function |
| `src/rest.ts` | REST routes onto operations |
| `src/mcp.ts` | MCP tools onto operations, streamable HTTP, stateless |
| `src/errors.ts` | The error envelope and status mapping |
| `src/testing.ts` | `testApi()`: the app over a temporary database, JSON requests |

Route handlers and tools hold no business logic (invariant 6): they build an
input from the request and call `runOperation`, which checks the policy and
calls core.
