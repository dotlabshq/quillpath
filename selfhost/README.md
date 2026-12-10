# Self-hosting quillpath

The whole stack from the published images, behind one gateway: quillpath's website, app and api,
and the realm they sign in through (auth, org, iam, customers, foldbase). The public guide
is the website's `/docs/self-hosting` (copy in `apps/web/lib/site/en.ts`); keep the two in
step.

```
./secrets.sh                  # .env from .env.example, with fresh secrets (once)
docker compose up -d --wait
open http://localhost:8080    # the website; the app is at /app
```

Sign in as `admin` with `AUTH_DEV_PASSWORD` from `.env`, create the organization, and the
desk opens.

## How it relates to production

Production runs the same images with the same paths and gateway priorities
(`traefik/routes.yml` here); its deployment files are kept privately. Change a
route here only together with production.

## Before you expose it

The defaults are for trying it on your own machine. On a public address:

- serve it over HTTPS with a TLS proxy in front of the gateway, and set
  `QUILLPATH_ORIGIN=https://…` and `REALM_NODE_ENV=production`;
- set `QUILLPATH_TRUSTED_PROXIES` to your proxy's address, so the gateway trusts its
  `X-Forwarded-*` headers;
- keep `QUILLPATH_BIND=127.0.0.1` when the proxy runs on the same machine: Docker publishes
  ports past ufw and similar firewalls;
- for a team, sign in through your OIDC provider (`AUTH_DEV_MODE=0` and the `OIDC_*` settings).

The api's log warns at start while a public address still runs any development default.

## Assumptions (not yet confirmed by the baseworks services' owners)

- **Sign-in:** `AUTH_DEV_MODE=1` (auth-service's own form) is the out-of-the-box sign-in. It
  signs in one account. A team needs an OIDC provider (`AUTH_DEV_MODE=0` and the `OIDC_*`
  settings); the hosted service signs in this way, but it has not been run from this compose
  file.
- **Versions:** keep `QUILLPATH_WEB_VERSION`, `QUILLPATH_APP_VERSION` and
  `QUILLPATH_API_VERSION` on the same release; upgrading is changing all three.
- **Data:** the api's SQLite file is `/home/node/quillpath.db` in the `api-data` volume,
  mounted on the image user's home, which `node` owns (a new subfolder such as
  `/home/node/data` would be root's, and the api could not open its database); foldbase
  keeps its own in `foldbase-data`.

## Tested

2026-11-13 on macOS (Apple silicon, OrbStack): a local build of the web from the `site`
branch, api 0.2.0 and the realm images above, on port 4890. `./secrets.sh`, `docker compose
up -d --wait`, sign-in with the form, create an organization, land on the desk, create a
deal and undo it; `/`, `/pricing`, `/docs/*` and `/healthz` answer through the gateway, and
`/.well-known/oauth-authorization-server` names this origin as the issuer. Not tested: OIDC
sign-in, HTTPS with `REALM_NODE_ENV=production`, upgrade and backup/restore commands, and
MCP OAuth (needs api 0.3.0 or newer).

## Reporting a security issue

See [SECURITY.md](../SECURITY.md): report privately to security@dotlabs.dev, never in a public issue.
