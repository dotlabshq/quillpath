# apps/app

The app, served under `/app` by its own Next server (basePath; the hosted website at `/` is
kept privately, and self-hosting redirects `/` here): desk, list, drawer, command palette, Today strip, and in realm
mode sign-in and first run. Next 15 (App Router), React 19 and
`@baseworks/ui` for the frame, tokens and primitives. Reference: `docs/UX.md`
and `prototype/index.html`.

Status (B5): runs on **mock data** or on the **live REST api**. Every screen
reads and writes through one data adapter (`lib/data/adapter.ts`); the live
one uses only the public routes in `docs/API.md`.

## Modes

Two switches, one for data and one for identity:

| Data (`NEXT_PUBLIC_DATA`) | Identity (`AUTH_MODE`)             | What you get                                                                                       |
| ------------------------- | ---------------------------------- | -------------------------------------------------------------------------------------------------- |
| `mock` (default)          | ignored                            | Core's services in memory with the prototype's sample data. No api needed.                         |
| `live`                    | `dev` (default outside production) | The api, as the dev user. No sign-in. The proxy sends `X-Dev-User` and `X-Org-Id` from server env. |
| `live`                    | `realm` (default in production)    | The api, as the signed-in person. Sign-in, create-org on first run, org switcher, sign-out.        |

`NEXT_PUBLIC_DATA` is read at build time (Next inlines it); the rest is read by
the server at request time. B2's name `NEXT_PUBLIC_DATA_MODE` still works.

## Run

```
pnpm install
pnpm dev                    # from the repo root: mock data, http://localhost:4871
pnpm dev:live               # api on :4872 and web on :4871, live data, dev identity
just api-realm && just app-realm   # in realm mode, with a realm on :4871 (selfhost/ or the team's); the app is at :4871/app
pnpm --filter @quillpath/app build
```

`pnpm dev:live` runs `@quillpath/api` and `@quillpath/app` side by side (their
`dev:live` scripts). The api migrates `<repo>/.data/quillpath.db` on start, so
records survive restarts. Separately: `pnpm --filter @quillpath/api dev` and
`pnpm --filter @quillpath/app dev:live`. In the desktop app's preview,
`.claude/launch.json` has `api` and `web-live` (and `web` for mock).

## Environment

Browser-visible (build time):

| Variable                     | Default | Meaning                         |
| ---------------------------- | ------- | ------------------------------- |
| `NEXT_PUBLIC_DATA`           | `mock`  | `live` selects the REST adapter |
| `NEXT_PUBLIC_LIST_PAGE_SIZE` | `8`     | rows per page in the list       |

Server only (`lib/server/config.ts`), never sent to the browser:

| Variable                | Default                              | Meaning                                                                                                                                                                                                                                                                                     |
| ----------------------- | ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `AUTH_MODE`             | `realm`; `pnpm dev` sets `dev`       | as the api's; dev is refused when `NODE_ENV=production`                                                                                                                                                                                                                                     |
| `API_URL`               | `http://localhost:4872`              | where the proxy sends `/api/v1/*`                                                                                                                                                                                                                                                           |
| `PUBLIC_API_URL`        | `API_URL` with live data, else unset | the api's public origin, shown in Settings → API keys as the MCP endpoint (`<url>/v1/mcp`) and REST base (`<url>/v1`). Unset (mock), the page uses its own origin, since the public host routes `/v1/*` to the api. With mock data the settings page is static, so it is read at build time |
| `QUILLPATH_DEV_USER`    | `usr_dev`                            | dev: `X-Dev-User` (`usr_dev` owner, `usr_dev_member`, `usr_dev_viewer`)                                                                                                                                                                                                                     |
| `QUILLPATH_DEV_ORG`     | `org_dev`                            | dev: `X-Org-Id`; any id is a separate dev tenant                                                                                                                                                                                                                                            |
| `AUTH_SERVICE_URL`      |                                      | realm: auth-service itself, no gateway; the web calls `/api/session` and `/api/token`                                                                                                                                                                                                       |
| `CUSTOMERS_SERVICE_URL` |                                      | realm: customers-service itself, no gateway; the Customers screen reaches its `/api` through `/api/customers`                                                                                                                                                                               |
| `ORG_SERVICE_URL`       |                                      | realm: org-service itself, no gateway; the web lists the person's orgs at `/api/orgs`                                                                                                                                                                                                       |

## How the browser reaches the api

```
browser ──/api/v1/*──▶ web route handler (app/api/v1/[...path], lib/server/proxy.ts)
                          dev:   + X-Dev-User, X-Org-Id from env
                          realm: + Authorization: Bearer <auth /token from the oidc_session cookie>
                                 + the browser's X-Org-Id
                       ──▶ API_URL/v1/*
browser ──/auth/*, /v1/auth/*──▶ auth-service (the gateway: Traefik on Flect and locally)
```

Same origin, so no CORS, and the token stays on the server. The
proxy forwards only `Accept`, `Content-Type`, `Idempotency-Key` (and
`X-Org-Id` in realm mode); never cookies, a client `Authorization` or
`X-Dev-*`, and no `Set-Cookie` back. It lives at `/api/v1`, not `/v1`,
because on the public host `/v1/*` is the api itself (REST, MCP, keys) and
`/v1/auth/*` is auth-service (decision 50).

## Sign-in and first run (realm mode)

How it works:

- `lib/server/session.ts`: asks auth-service's `/api/session` and `/api/token`
  with the `oidc_session` cookie, server side only.
- `app/app/layout.tsx` gates the desk (`lib/server/gate.ts`): no session →
  `/auth/login`; signed in without an org → org's `/org/choose`; otherwise the
  org in the `qp_org` cookie if the person is still in it, else their first org.
- Sign-in is auth-service's page (decision 66); creating, choosing and joining
  orgs, members, invitations and org settings are org-service's pages at
  `/org/...` (decision 69). The web only links to them with `returnTo`, `lang`
  and `theme`; they come back to `/app/workspace?org=<id>`, which checks membership
  and sets `qp_org`. The cookie is a preference only: the api checks the org on
  every call.
- The switcher lists the person's orgs (org-service's `GET /api/orgs`).
- The person's own account is iam-service's pages at `/account` (decision 71):
  the account menu links Profile (`/account`) and Personal API tokens
  (`/account/tokens`) with `returnTo`, `lang` and `theme`.
- Customers (`/customers`, decision 74) is the realm's contact directory,
  customers-service: list, search, create, edit, lock, links, archive and
  restore, through the same-origin door `/api/customers/*`
  (`app/api/customers/[...path]`, `customersProxy` in `lib/server/proxy.ts`)
  with the person's token. Needs `CUSTOMERS_SERVICE_URL`; without it the page
  says the directory is not set up.
- Day strip (decision 77): the next seven days under the piles; dropping a
  sheet on a day, or "Schedule a meeting" in the drawer, makes a meeting at
  10:00 for 30 minutes, writes the next step and moves the sheet to Theirs.
  The drawer offers the next meeting as an .ics file or a Google Calendar
  link (`lib/calendar.ts`); nothing is written to a calendar.
- With the directory, the drawer's Company and Contact are pickers over
  Customers (decision 75): pick a record, add a new one, or take it off the
  deal; opening a deal refreshes them from the directory.
- Language is the realm's `bw_lang` cookie, read on load and written by the
  menu's language switch; iam's profile page saves the same cookie.
- Sign out: `/auth/logout?returnTo=/`.

In dev mode `/app/workspace` goes to the desk. With mock data
there is no gate. The realm path is tested with fetch stubbed
(`lib/server/gates.test.ts`) and was run against the local realm on
2026-11-11 (`just realm`, `just api-realm`, `just web-realm`; what was checked
was recorded in the team's local-realm notes): dev-form sign-in, create-org, deals,
a second org and the switcher, sign-out, and a second person who sees
nothing of the first. With Zitadel, "Continue with Google" reaches Google's
sign-in page; the Google sign-in itself is not yet verified.

## Live refresh

`lib/live-refresh.ts` follows `GET /v1/events` from its `head`, every 4 s
while the tab is visible. When an event comes from a command this tab did not
write (someone else, another tab, an agent over MCP), every query on screen
refetches. Own writes already refetch after `run()`.

## Layout

```
app/app/               the app at /app: desk, list, customers, settings; the layout is the server-side gate
app/api/v1/[...path]   the same-origin api proxy
app/app/workspace      sets the active org (switcher, and the way back from org's pages)
components/            screens: shell (Frame), desk, today, deal-list, deal-drawer, ...
lib/data/adapter.ts    the interface screens use, shaped as the REST API
lib/data/live.ts       REST implementation (fetch, idempotency keys, error mapping)
lib/data/mock/         in-memory implementation over core's services, and its seed
lib/server/            server only: config, session, gate, proxy, first-run handlers
lib/boot.ts            what the server hands the client app (org, mode, orgs, api url) and auth paths
lib/agent-connect.ts   MCP endpoint, REST base, MCP config and curl line for a key
lib/live-refresh.ts    change feed follower
lib/i18n/              en (source) and tr catalogues, typed t()
lib/app-state.tsx      workspace, scope, selection, toast; run() for every write; live refresh
lib/actions.ts         the writes with their toasts, shared by desk, list, drawer, palette
lib/present.ts         colours, ages, timeline wording (presentation only)
```

Business rules are not here (invariant 6). Ball, stage, owner and lock rules
are in `@quillpath/core`; the mock runs core's services, the live adapter
calls them through the api.

## The adapter

`DataAdapter` covers what the screens need: session and teammates, desk (three
piles for Mine or Team), list (sort, stage filter, text filter, cursor
pagination, stage counts), deal detail with timeline and field meta, search,
create, update (deal fields plus the deal's company and contact), move ball,
assign owner, add note, log a contact, suggestions and acting on one, undo,
the change feed, and API keys (list, create, revoke; admin only).

Every write returns `{ commandId }`, which feeds the undo toast;
`undo(commandId)` reverts that command. The live adapter sends a fresh
`Idempotency-Key` with every write. Errors become `AdapterError` with a code
the screens branch on: `not_found`, `invalid`, `conflict`, `forbidden`,
`unauthenticated` (realm: back to sign-in), `org_required`, and `unavailable`
for network failures and server errors.

Tests: `lib/data/live.test.ts` runs the live adapter against `createApp`
from `@quillpath/api` in process on a temporary database (dev mode, no
network), covering each method and the error mapping, plus one pass through
the proxy. `lib/data/mock/store.test.ts` covers the mock.

## Interaction notes

- Drag uses native HTML drag and drop (no library). Touch devices and keyboards
  use the drawer: tap or Enter on a sheet opens it, and whose turn, owner and
  stage are buttons there. The palette has the same moves.
- The frame's command palette opens with Ctrl/Cmd+K or `/`.
- Every write shows a toast with Undo for 9 seconds.
- Language: English or Turkish, in the account menu. Theme: the frame's toggle.

## Settings

`/settings` (`components/settings.tsx`): "Connect an agent" shows the MCP
endpoint, the REST base, an MCP client config and a curl line with
`<your-api-key>` where the key goes; the keys themselves are iam's, made on
`/account/keys` (decision 80; the account menu's "API keys ↗" opens it).
Below it, outgoing webhooks (`components/settings-webhooks.tsx`).

## Not in this step

- Connected accounts (Gmail, Calendar): the menu item says "Not in this
  preview". Members, org settings and the person's account are the realm's
  pages (decisions 69 and 71); without a realm (dev or mock) those items say
  "Not in this preview" too.
- Theme is the realm's `bw_theme` cookie (`@baseworks/ui` 0.2.1), so it
  carries between quillpath and `/auth`, `/org` and `/account` both ways.
- Sending mail: accepting a follow-up in live mode records the approval and
  moves the ball; nothing is sent until Gmail (M3, OPEN_QUESTIONS 27).
- The phone widget preview: a later mobile feature (decision 14).
- Sample records (names, next steps, suggestion text) are data and stay in
  English in both languages.
