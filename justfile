# quillpath from source against a running realm (auth, org, iam, customers behind a gateway on
# :4871), such as the self-host stack (selfhost/). The realm's secrets are in .env.local
# (git-ignored), loaded into every recipe. Plain `pnpm dev` /
# `pnpm dev:live` need none of this: they run with the dev identity.
set dotenv-load := true
set dotenv-filename := ".env.local"

# The gateway's origin (WEB_PORT) is what the browser opens, the realm's token issuer and the
# base of the OIDC callback. Zitadel has http://localhost:4871 registered; other ports work
# with the dev form only. The app listens on 4873 and the website on 4874 behind it.
web_port := env_var_or_default("WEB_PORT", "4871")
api_port := env_var_or_default("API_PORT", "4872")
origin := "http://localhost:" + web_port

default:
    @just --list

# the api in realm mode on :4872 (API_PORT), behind the gateway at /v1 as on Flect, with MCP
# sign-in through the realm's OAuth at {{origin}}/v1/mcp (decision 85)
api-realm:
    PORT={{api_port}} \
    AUTH_MODE=realm \
    EXPOSED_AT=/v1 \
    APP_PUBLIC_URL={{origin}} \
    AUTH_JWKS_URI=http://127.0.0.1:3203/api/.well-known/jwks.json \
    AUTH_ISSUER={{origin}} \
    AUTH_AUDIENCE=quillpath \
    ORG_SERVICE_URL=http://127.0.0.1:3206 \
    IAM_SERVICE_URL=http://127.0.0.1:3207 \
    AUTH_URL=http://127.0.0.1:3203/api \
    CUSTOMERS_SERVICE_URL=http://127.0.0.1:3208 \
    MCP_PUBLIC_URL={{origin}}/v1/mcp \
    pnpm --filter @quillpath/api dev

# the app (apps/app) in realm mode on :4873, behind the gateway at {{origin}}/app
app-realm:
    PORT=4873 \
    NEXT_PUBLIC_DATA=live \
    AUTH_MODE=realm \
    API_URL=http://127.0.0.1:{{api_port}} \
    PUBLIC_API_URL={{origin}} \
    AUTH_SERVICE_URL=http://127.0.0.1:3203 \
    ORG_SERVICE_URL=http://127.0.0.1:3206 \
    CUSTOMERS_SERVICE_URL=http://127.0.0.1:3208 \
    pnpm --filter @quillpath/app dev

# the website (apps/web) on :4874, behind the gateway at {{origin}}/
web-dev:
    PORT=4874 pnpm --filter @quillpath/web dev

# ── Images ──
# The public images self-hosting uses (the Images workflow builds them on a v* tag). Publishing
# needs a maintainer's yes. The hosted service's deployment is kept privately.

registry := "ghcr.io/dotlabshq"

# build the api image (linux/amd64)
api-image tag="0.2.0":
    docker build --platform linux/amd64 -f apps/api/Dockerfile -t {{registry}}/quillpath-api:{{tag}} .

# build the app image (linux/amd64, live data)
app-image tag="0.2.0":
    docker build --platform linux/amd64 -f apps/app/Dockerfile -t {{registry}}/quillpath-app:{{tag}} .

# build the website image (linux/amd64)
web-image tag="0.2.0":
    docker build --platform linux/amd64 -f apps/web/Dockerfile -t {{registry}}/quillpath-web:{{tag}} .

# build and PUSH the three images to ghcr (public packages)
images-release tag="0.2.0": (api-image tag) (app-image tag) (web-image tag)
    docker push {{registry}}/quillpath-api:{{tag}}
    docker push {{registry}}/quillpath-app:{{tag}}
    docker push {{registry}}/quillpath-web:{{tag}}
