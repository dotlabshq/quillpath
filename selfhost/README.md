# Self-hosting quillpath

The whole stack from the published images, behind one gateway: quillpath's app and api,
and the realm they sign in through (auth, org, iam, customers, foldbase). `/` redirects to the
app. The same guide is at [quillpath.app/docs/self-hosting](https://quillpath.app/docs/self-hosting).

```
./secrets.sh                  # .env from .env.example, with fresh secrets (once)
docker compose up -d --wait
open http://localhost:8080    # opens the app at /app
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
- **Versions:** keep `QUILLPATH_APP_VERSION` and `QUILLPATH_API_VERSION` on the same release;
  upgrading is changing both.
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

2026-12-13, same machine: the upgrade from api 0.3.9 with foldbase 0.5.1, iam 0.10.1, auth
2.6.5, org 0.16.0 and customers 0.9.0, on existing data, to the images above and a local api
build. `./secrets.sh` again (it adds `ORG_AUTH_SECRET`), then the services one at a time in this
order: foldbase, iam, auth, org, customers, api. Data was kept; sign-in, the desk, a
company and a person in the contact directory, an organization key over REST, and MCP OAuth
(the consent page now asks which agent the connection works as) worked. Not tested: OIDC
sign-in and HTTPS.

2026-12-14, same machine: org, iam and customers without `FOLDBASE_TOKEN` (baseworks ADR 0013
step 4). Each asks auth for a five-minute foldbase token with its own client secret; auth's log
shows `service_token` with `audience foldbase` for `org-service`, `iam` and `customers`.
- Fresh install: `./secrets.sh`, `docker compose up -d --wait`, sign-in, a new organization,
  a deal, and a person in the contact directory.
- Upgrade from 0.3.12 on existing data: the new compose and `secrets.sh` (it adds nothing),
  then `docker compose up -d --wait`. The old people were still listed, a new one was written,
  and the session stayed signed in.
No `FOLDBASE_TOKEN is deprecated` lines.
An older `.env` still has `ORG_`, `IAM_` and `CUSTOMERS_FOLDBASE_TOKEN`: they are unused, so
delete them or leave them.

## Reporting a security issue

See [SECURITY.md](../SECURITY.md): report privately to security@dotlabs.dev, never in a public issue.
