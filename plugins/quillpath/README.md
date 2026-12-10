# quillpath for Claude

A Claude plugin with two parts:

- quillpath's MCP server (`<host>/v1/mcp`, streamable HTTP);
- the `quillpath` skill, which teaches Claude how to work a desk.

The repository root is the plugin marketplace (`.claude-plugin/marketplace.json`,
named `dotlabs-quillpath`). See decision 85.

## Claude Code (and the Code tab of Claude Desktop)

```
/plugin marketplace add dotlabshq/quillpath
/plugin install quillpath@dotlabs-quillpath
```

Then open `/mcp` and choose quillpath › Authenticate. The browser opens on
quillpath. You sign in, choose the organization and the access (read, or read
and write), and Claude is connected. No key is copied.

The server is production's host by default. To point it at another host, set
`QUILLPATH_URL` before starting Claude. For example, use
`QUILLPATH_URL=http://localhost:4871` for the local realm.

Without the plugin:

```
claude mcp add --transport http quillpath https://<host>/v1/mcp
```

## Claude Desktop (chat)

- **Plugins:** Customize › Plugins can add the same marketplace by its
  repository. The MCP server then shows on the plugin's Connectors tab, for
  each person to connect.
- **Connector by URL:** Customize › Connectors › Add custom connector, with
  `<host>/v1/mcp`. Claude signs in the same way, through
  `https://claude.ai/api/mcp/auth_callback`. On Team and Enterprise plans an
  owner can add the connector once for the whole organization; each member
  then signs in for themselves.

## How sign-in works

All of the OAuth is the realm's:

- auth-service is the authorization server. It handles client registration
  (CIMD and DCR), PKCE, the consent page and refresh tokens.
- `@baseworks/mcp` handles the protected-resource side. quillpath only lists
  its tools (`apps/api/src/mcp-oauth.ts`).

For one request:

1. Without a token, `/v1/mcp` answers 401 with
   `WWW-Authenticate: Bearer resource_metadata="<host>/.well-known/oauth-protected-resource/v1/mcp"`.
2. The metadata names the realm's issuer (`<host>`). Its own metadata is at
   `<host>/.well-known/oauth-authorization-server`.
3. After consent, the client holds an access token for five minutes, plus a
   rotating refresh token. The access token's audience is `<host>/v1/mcp`, and
   it is `kind: agent`, `via: oauth`, for the chosen organization and access.
4. `@baseworks/mcp` checks the audience, refuses a write tool for a read grant
   (403 `insufficient_scope`), and exchanges the token at auth for a realm
   token. quillpath's tools run the same operations as REST with that token,
   so org decides the permissions. The writes are recorded with actor type
   `mcp`, with the agent as the actor.
5. The connection is an agent of the person (`agent:<client>@<handle>`), on the
   Agents tab under `/account`. Removing it there, or removing the account,
   ends it.

Keys (`bwt_…`) and a person's own realm token still work on the same endpoint
(`apps/api/src/mcp.ts`), for headless use such as scripts and the mail
connector. `wantsOAuth` picks the path for each request. Every tool is named
`quillpath_<operation>` on both paths.

## What a deployment needs

- **api:** `MCP_PUBLIC_URL=https://<host>/v1/mcp`, which turns the OAuth path
  on, plus the `AUTH_ISSUER`, `AUTH_URL` and `QUILLPATH_API_AUTH_SECRET` it
  already has.
- **auth-service 2.6.5 or newer:**
  - `AUTH_MCP_RESOURCES=https://<host>/v1/mcp`;
  - `AUTH_OAUTH_EXCHANGERS=quillpath-api`;
  - `ORG_SERVICE_URL`, so the consent page can list the person's
    organizations.
- **iam-service 0.10.1 or newer** (grants and refresh tokens), **customers-service 0.9.0
  or newer** (clearing a field, locks only for a person).
- **Routes on the web host:**
  - `/.well-known/oauth-authorization-server` → auth's
    `/api/.well-known/oauth-authorization-server`;
  - `/.well-known/oauth-protected-resource/v1/mcp` → the api, path unchanged
    (the api leaves `/.well-known/*` alone, `exposed.ts`).

  The self-host stack has the same routes (`selfhost/traefik/routes.yml`).

## Locally

```
just api-realm             # the api, with MCP_PUBLIC_URL=http://localhost:4871/v1/mcp
claude mcp add --scope user --transport http quillpath-local http://localhost:4871/v1/mcp
```

Sign in from the terminal (`claude`, then `/mcp`): Claude Desktop opens only an
https sign-in page, so it cannot sign in to `http://localhost`. The connection
is then shared with Desktop's Code tab.

## Checking it

```
claude plugin validate .
claude plugin validate plugins/quillpath
pnpm vitest run apps/api/src/mcp-oauth.test.ts
```

The repository is private. A customer can add the marketplace only after it is
public, or after it is published from a public repository.
