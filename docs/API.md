# API and MCP

What `apps/api` serves today (B4 to B6, 2026-11-11). Both surfaces are thin layers over
`packages/core`: one table of operations (`apps/api/src/operations.ts`) gives
every REST route and every MCP tool its input schema (core's zod schema from
`packages/core/src/schemas.ts`), its policy check and its core function.
For agents, the short guide is `plugins/quillpath/skills/quillpath/SKILL.md`; the
Claude plugin that ships it with the MCP server is `plugins/quillpath` (decision 85).

Run locally:

```
pnpm --filter @quillpath/api dev      # http://127.0.0.1:4872, AUTH_MODE=dev
```

The dev server migrates `<repo>/.data/quillpath.db` on start (`DATABASE_URL`
overrides it; `MIGRATE_ON_START=0` skips it).

## Authentication

Every `/v1` request gets one principal: `{ actor, actorType, orgId, role, scopes }`
(`apps/api/src/principal.ts`). Two modes, chosen by `AUTH_MODE`:

### Dev mode (`AUTH_MODE=dev`)

Only when `AUTH_MODE=dev` is set (`pnpm dev` sets it); the default is realm. The api
refuses dev mode with `NODE_ENV=production` or on a non-loopback `HOST`. No realm is needed.

| Header         | Default   | Meaning                                                                                            |
| -------------- | --------- | -------------------------------------------------------------------------------------------------- |
| `X-Dev-User`   | `usr_dev` | One of `usr_dev` (owner), `usr_dev_member` (member), `usr_dev_viewer` (viewer). Anyone else is 401 |
| `X-Org-Id`     | `org_dev` | Any id; each org is a separate tenant with the same dev team                                       |
| `X-Dev-Scopes` | `write`   | `read` acts like a read-only key                                                                   |

### Realm mode (`AUTH_MODE=realm`)

The default in production. `Authorization: Bearer` carries one of:

| Credential                                | Verified by                          | Org                                                           | Role                                             | Scopes                                               | Recorded as             |
| ----------------------------------------- | ------------------------------------ | ------------------------------------------------------------- | ------------------------------------------------ | ---------------------------------------------------- | ----------------------- |
| Realm JWT (a person)                      | `requireAuth` (@baseworks/auth/hono) | `X-Org-Id` (id, slug or short id) through `resolveOrgContext` | the person's org role                            | read, write                                          | `user`, the user id     |
| `bwt_` personal token (`user`, `cli`)     | iam `verifyToken`, cached 30 s       | `X-Org-Id`, else the token's org                              | the person's org role (org service, cached 30 s) | the token's; none means read, write                  | `api_key`, the user id  |
| `bwt_` org key (`agent`, bound to an org) | iam `verifyToken`, cached 30 s       | fixed by the key; `X-Org-Id` must name the same org           | member                                           | the token's (`write` implies `read`); neither is 403 | `api_key`, the token id |

Membership for keys (decision 59): an API key cannot list the org's members.
Owner and decider ids are checked one at a time (org-service role lookup
and iam `resolveUsers`, cached 30 s), so a key can assign any member whose
id it knows and gets `400 invalid` "… is not a member of this workspace"
for anyone else. `list_teammates` for a key returns only the members that
already own one of the org's deals.

Service tokens are refused (403). An org that does not exist and an org the
caller is not in are both 403, so the answer does not reveal which orgs exist.
A failing realm call is 502. Environment: `AUTH_JWKS_URI`, `AUTH_ISSUER`,
`AUTH_AUDIENCE`, `ORG_SERVICE_URL`, and for `bwt_` keys the api's service
identity `IAM_SERVICE_URL`, `AUTH_URL`, `QUILLPATH_API_AUTH_SECRET` (without
it keys are refused with 503 `unavailable`). Never `JWT_SECRET`: the api refuses to start with it.
Running the whole stack locally: `selfhost/`.

### Who may do what

quillpath holds no rules (decision 70). Its actions are a manifest
(`apps/api/src/manifest.ts`) the api registers with org-service at boot; org
decides, and the api asks org once per caller and org for the set of actions
the caller may do (kept 30 s). `GET /v1/session` and MCP `whoami` show it as
`principal.permissions`. A refusal is `403 forbidden` naming the action.

| Action                                      | Least role | Access | Requires                   |
| ------------------------------------------- | ---------- | ------ | -------------------------- |
| `records.read`: every GET                   | viewer     | read   |                            |
| `records.write`: every write below          | member     | write  |                            |
| `suggestion.decide`: accept, snooze, reject | member     | write  | a person: never an org key |
| `deal.delete` (no route yet)                | admin      | write  |                            |
| `webhook.manage`: every webhook route       | admin      | write  | a person                   |
| `billing.manage` (B10)                      | owner      | write  | a person                   |

A key limited to `read` gets no `write` action. An org key acts with the
member role. Roles are the org service's `owner > admin > member > viewer`.
Dev mode (no realm) applies the same manifest locally; it is refused in
production.

## Conventions

- **Shapes.** Inputs are core's zod schemas; outputs are core's views
  (`packages/core/src/views.ts`) returned as they are, without a wrapper.
  Field names are camelCase. IDs are prefixed strings.
- **Writes** return `{ commandId, dealId?, skipped? }` (core's
  `MutationResult`); batch upserts add `items`, raising a suggestion adds
  `suggestionId`. `POST /v1/commands/{commandId}/undo` reverts the command.
  Creating a deal or a suggestion is `201`, other writes `200`.
- **Idempotency.** `Idempotency-Key: <1..255 chars>` on any write. A replay
  with the same operation and input returns the first result and writes
  nothing; the same key with a different request is `409 conflict`. Keys are
  per org and kept forever for now (OPEN_QUESTIONS 17, 24).
- **Pagination.** `GET /v1/deals` pages by keyset: pass `nextCursor` (or
  `prevCursor`) back as `cursor` with the same `sort` and `dir`; `limit` is
  1..100, default 8; `offset` and `total` come with every page. The change
  feed pages by sequence: pass `next` back as `since`; `head` is the newest
  sequence, where a client that wants only new changes starts
  (`?since=0&limit=1`). Without `scope`, the desk and the deal list cover
  the team (decision 49).
- **Field locks.** Fields set through REST or MCP are locked against AI
  overwrite (invariant 2); `getDeal`, `getCompany` and `getPerson` return the
  locks and provenance as `fieldMeta`.
- **Errors.** Always `{ "error": { "code", "message", "issues"? } }`; `issues`
  is `[{ path, message }]` for invalid input.

| Code                 | Status | When                                                                                                         |
| -------------------- | ------ | ------------------------------------------------------------------------------------------------------------ |
| `invalid`            | 400    | input fails the schema, bad JSON, a reference to a record that is not there                                  |
| `org_required`       | 400    | realm mode without an org                                                                                    |
| `unauthenticated`    | 401    | no, bad or revoked credential                                                                                |
| `forbidden`          | 403    | role, scope or person check failed; no access to the org                                                     |
| `not_found`          | 404    | no such record in this org, or no such route                                                                 |
| `method_not_allowed` | 405    | GET or DELETE on `/v1/mcp`                                                                                   |
| `conflict`           | 409    | idempotency key reused, command already undone, suggestion already acted on, undo blocked by a later command |
| `upstream`           | 502    | the realm did not answer                                                                                     |
| `unavailable`        | 503    | `bwt_` keys or the key routes while the api has no service identity                                          |
| `internal`           | 500    | anything else; no details are returned                                                                       |

- **Logging.** The api logs method, path, status and time; never query
  strings or bodies.

## REST v1

| Method | Path                          | Operation           | Input                                                                                                          | Returns                                                                                                                    |
| ------ | ----------------------------- | ------------------- | -------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/healthz`                    | (no auth)           |                                                                                                                | `{ ok }`                                                                                                                   |
| GET    | `/v1/session`                 |                     |                                                                                                                | `{ user, workspace, workspaces, principal }`                                                                               |
| GET    | `/v1/teammates`               | `list_teammates`    |                                                                                                                | `Teammate[]`: every member for a person; for an API key only the members the org's deals name (decision 59)                |
| GET    | `/v1/desk`                    | `get_desk`          | `?scope=mine\|team` (default `team`)                                                                           | `Desk`                                                                                                                     |
| GET    | `/v1/deals`                   | `list_deals`        | `?scope=&stage=&q=&sort=&dir=&cursor=&limit=` (`scope` default `team`)                                         | `DealList`                                                                                                                 |
| POST   | `/v1/deals`                   | `create_deal`       | `{ title, companyName?, contactName?, ownerId? }`                                                              | `201` mutation                                                                                                             |
| GET    | `/v1/deals/{id}`              | `get_deal`          |                                                                                                                | `DealDetail` (timeline and field meta always included)                                                                     |
| PATCH  | `/v1/deals/{id}`              | `update_deal`       | deal fields, `company`, `person` (core `updateDealInput`, strict)                                              | mutation                                                                                                                   |
| POST   | `/v1/deals/{id}/ball`         | `move_ball`         | `{ ball }`                                                                                                     | mutation                                                                                                                   |
| POST   | `/v1/deals/{id}/owner`        | `assign_owner`      | `{ ownerId }`                                                                                                  | mutation                                                                                                                   |
| POST   | `/v1/deals/{id}/notes`        | `add_note`          | `{ text }`                                                                                                     | mutation                                                                                                                   |
| POST   | `/v1/deals/{id}/contacts`     | `log_contact`       |                                                                                                                | mutation                                                                                                                   |
| GET    | `/v1/deals/{id}/interactions` | `list_interactions` |                                                                                                                | `Interaction[]`, newest first                                                                                              |
| POST   | `/v1/deals/{id}/meetings`     | `schedule_meeting`  | `{ at, durationMin?, title?, nextStep? }` (`at` with an offset)                                                | `201` mutation with `meetingId`; the deal moves to Theirs                                                                  |
| GET    | `/v1/meetings`                | `list_meetings`     | `?from=&to=` (ISO with offsets, at most 62 days)                                                               | `MeetingView[]`, earliest first                                                                                            |
| POST   | `/v1/mail/messages`           | `ingest_message`    | `{ messageId, inReplyTo?, references?, from, to, cc, subject, date, text? }` (addresses as `{ email, name? }`) | `201` `{ interactionId, dealId?, matched: thread\|tag\|contact\|none\|duplicate, duplicate, suggestionId? }` (decision 83) |
| GET    | `/v1/companies/{id}`          | `get_company`       |                                                                                                                | `CompanyDetail` (with `fieldMeta`, `externalIds`)                                                                          |
| GET    | `/v1/people/{id}`             | `get_person`        |                                                                                                                | `PersonDetail`                                                                                                             |
| POST   | `/v1/companies/upsert`        | `upsert_companies`  | `{ items: [{ external: { system, id }, ...fields }], provenance? }`, up to 100                                 | mutation with `items[{ external, id, created, skipped }]`                                                                  |
| POST   | `/v1/people/upsert`           | `upsert_people`     | same, `company` by `{ id }` or `{ external }`                                                                  | same                                                                                                                       |
| POST   | `/v1/deals/upsert`            | `upsert_deals`      | same, `company` and `person` by reference                                                                      | same                                                                                                                       |
| GET    | `/v1/lookup`                  | `lookup_external`   | `?entityType=company\|person\|deal&system=&externalId=`                                                        | `{ entityType, id, record }`                                                                                               |
| GET    | `/v1/search`                  | `search`            | `?q=`                                                                                                          | `SearchHit[]`                                                                                                              |
| GET    | `/v1/events`                  | `changes_since`     | `?since=&limit=` (limit 1..500, default 100)                                                                   | `{ events, next, head }`                                                                                                   |
| GET    | `/v1/suggestions`             | `list_suggestions`  | `?status=open` (only open)                                                                                     | the caller's open suggestions, at most 5                                                                                   |
| POST   | `/v1/suggestions`             | `raise_suggestion`  | `{ type, dealId?, userId?, summary, draft?, brief?, evidence?, confidence }`                                   | `201` mutation with `suggestionId`                                                                                         |
| POST   | `/v1/suggestions/{id}/{verb}` | `act_on_suggestion` | verb `accept\|later\|reject`, body `{ draft? }`                                                                | mutation                                                                                                                   |
| POST   | `/v1/commands/{id}/undo`      | `undo`              |                                                                                                                | mutation                                                                                                                   |

With the contact directory configured (decision 76), companies and people are customers-service's records and quillpath keeps no copy: a deal carries `companyRef` and `personRef` (the directory's ids), `companyName`/`contactName` and the detail's `company`/`person` are read from the directory, and creating or changing them (deal create with `companyName`/`contactName`, `PATCH /v1/deals/{id}` with `company`, `person`, `companyDirectoryId`, `personDirectoryId`) writes there as the signed-in person. An API key reads deals without those names and gets `403 forbidden` for company and person writes; `upsert_companies`, `upsert_people`, deal upserts naming a company or person, and `lookup_external` for them answer `unavailable` until API-key callers reach customers-service. `GET /v1/companies/{id}` and `/v1/people/{id}` take the directory's id.

Administration: an admin, REST only (not MCP tools, no `Idempotency-Key`):

| Method | Path                           | Operation                 | Input                                       | Returns                                                                                                            |
| ------ | ------------------------------ | ------------------------- | ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| GET    | `/v1/webhooks`                 | `list_webhooks`           |                                             | `Webhook[]` (`id, url, events, description?, status, disabledReason?, failureCount, lastDeliveryAt?, lastStatus?`) |
| POST   | `/v1/webhooks`                 | `create_webhook`          | `{ url, events?, description? }`            | `201 { webhook, secret, commandId }`: the only time the secret is shown                                            |
| PATCH  | `/v1/webhooks/{id}`            | `update_webhook`          | `{ url?, events?, description?, enabled? }` | `{ webhook, commandId }`                                                                                           |
| DELETE | `/v1/webhooks/{id}`            | `delete_webhook`          |                                             | `{ commandId }`                                                                                                    |
| GET    | `/v1/webhooks/{id}/deliveries` | `list_webhook_deliveries` | `?limit=` (1..100, default 50)              | `WebhookDelivery[]`, newest first                                                                                  |
| POST   | `/v1/webhooks/{id}/ping`       | `ping_webhook`            |                                             | `202 { queued, jobId }`                                                                                            |

Example (dev mode):

```
curl -s -X POST localhost:4872/v1/deals -H 'content-type: application/json' \
  -H 'Idempotency-Key: demo-1' -d '{"title":"Website","companyName":"Acme"}'
# {"dealId":"deal_…","commandId":"cmd_…"}
curl -s 'localhost:4872/v1/deals?scope=team&limit=5'
curl -s -X POST localhost:4872/v1/commands/cmd_…/undo
curl -s 'localhost:4872/v1/events?since=0'
```

### The web adapter

`apps/web/lib/data/adapter.ts` documents the same paths; B5's live adapter is
a fetch per method plus `X-Org-Id`. Differences to know, none needing a change
to the web app: `assignOwner(id, userId)` sends `{ ownerId }`; `getDeal`'s
`?include=` is ignored because the timeline and field meta always come;
`/v1/session` adds a `principal` field and, in realm mode, lists only the
current workspace, named by its id until B5 reads the org's name.

### Orgs

quillpath has no org routes (decision 68). Orgs, members, roles and
invitations are org-service's, published on the same host at `/v1/org` with
the same token: `GET /v1/org/orgs` (the person's orgs, with their role),
`POST /v1/org/orgs` (`{ name, slug? }`, the person becomes owner),
`/v1/org/orgs/:ref/members`, `/v1/org/orgs/:ref/invitations`. Its contract is
org-service's `openapi.yaml`, also at `/v1/org/openapi.yaml`. A quillpath key
(`bwt_`) is not an org token: an agent works inside the one org its key names.

## MCP at `/v1/mcp`

Streamable HTTP (`@modelcontextprotocol/sdk` 1.32.2), stateless: every POST
is answered on its own with JSON; there are no sessions, and GET and DELETE
are 405. The principal is the same as REST (a realm JWT or a `bwt_` key in
production, the dev headers locally), and every write is recorded with actor
type `mcp`. Tool input schemas are generated from core's zod schemas; write
tools also take an optional `idempotencyKey`. A core error comes back as a
tool result with `isError: true` and the error envelope as its text.

Read tools (`readOnlyHint`):

| Tool                                          | Returns                                |
| --------------------------------------------- | -------------------------------------- |
| `whoami`                                      | workspace, role, scopes, actor         |
| `list_teammates`                              | members and roles                      |
| `get_desk`                                    | the three piles, longest waiting first |
| `list_deals`, `get_deal`, `list_interactions` | as the REST routes                     |
| `get_company`, `get_person`                   | with field meta and external ids       |
| `lookup_external`                             | the record another system's id names   |
| `search`                                      | deals and people                       |
| `changes_since`                               | the event log after a sequence         |
| `list_suggestions`                            | the caller's open suggestions          |

Write tools:

| Tool                                                                                 | Effect                                                                                                  |
| ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------- |
| `upsert_companies`, `upsert_people`, `upsert_deals`                                  | up to 100 records by external id (`idempotentHint`)                                                     |
| `create_deal`, `update_deal`, `move_ball`, `assign_owner`, `add_note`, `log_contact` | as the REST routes                                                                                      |
| `raise_suggestion`                                                                   | proposes a follow-up, stale proposal, meeting brief, question or deal to confirm for a person to decide |
| `undo`                                                                               | reverts a command (`destructiveHint`)                                                                   |

Invariant 4: no tool sends anything to a client. `act_on_suggestion` is not a
tool, and REST refuses it to org keys: an agent proposes with
`raise_suggestion`, a person decides in quillpath. API key and webhook
administration are not tools either: a key must not mint keys, and both are
an admin's job in the web app.

Connecting a client locally (dev mode):

```
claude mcp add --transport http quillpath http://127.0.0.1:4872/v1/mcp --header "X-Org-Id: org_dev"
```

In production the client sends `Authorization: Bearer bwt_…` (decision 23;
OAuth for MCP clients is later).

## API keys

API keys are iam's (decision 80): an organization's keys are made, listed and
revoked on `/account/keys` (or iam's `/v1/iam/orgs/{org}/keys`), a person's
own tokens on `/account/tokens`. quillpath issues none and stores no secret.
A `bwt_` key sent to quillpath is exchanged by auth-service for a realm token
(decision 79): an organization key acts with the role bound to it in its own
org, a person's token as that person within its access, an agent for its
person. Older logs hold `apikey.created` and `apikey.revoked` events from
before; undo refuses them.

## Webhooks

An admin registers HTTPS URLs per org (`/v1/webhooks`). Each webhook has an
event filter (`events`: exact actions such as `deal.created`, families such as
`deal.*`, or empty for everything) and a signing secret quillpath generates
and shows once. A webhook receives events from its creation on (or from being
turned on again); earlier events are not replayed. Creating, editing,
disabling and deleting are events (`webhook.*`) without the secret.

Delivery (`packages/core` `runWebhooks`, run by `apps/api/src/webhooks/runner.ts`
every 5 s while `WEBHOOKS_DELIVER=1`, the default outside production; the
worker takes it over in B8):

- Each run moves every active webhook's cursor through the change feed and
  queues one job per matching event in the jobs table, then sends due jobs.
- `POST <url>` with `Content-Type: application/json` and the body
  `{ "type": "event", "webhookId", "orgId", "event" }`, `event` exactly as
  `GET /v1/events` returns it; a ping is `{ "type": "ping", "webhookId",
"orgId", "sentAt" }`.
- Headers: `Quillpath-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256(secret, "<t>.<body>")>`,
  `Quillpath-Timestamp`, `Quillpath-Delivery` (the job id, the same on every
  retry), `Quillpath-Event` (the action or `ping`), `Quillpath-Event-Id`.
- A 2xx answer within 10 s is success. Anything else (another status, a
  redirect, a timeout, a refused address) is a failed attempt, retried after
  30 s, 2 min, 10 min, 30 min and 2 h (6 attempts). After 15 failed attempts
  in a row the webhook is disabled (`disabledReason: "failures"`, a
  `webhook.disabled` event by the system); turning it on resets the count.
- Every attempt is in the delivery log (status, HTTP status, a short error,
  never the response body), the newest 100 per webhook.
- Delivery is at least once and not ordered across retries: receivers dedupe
  by `Quillpath-Delivery` and order by `event.seq`.

Verifying a delivery (Node):

```js
const [, t, v1] = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(req.headers["quillpath-signature"]);
const ok =
  crypto.timingSafeEqual(
    Buffer.from(v1, "hex"),
    crypto.createHmac("sha256", secret).update(`${t}.${rawBody}`).digest(),
  ) && Math.abs(Date.now() / 1000 - Number(t)) < 300;
```

URL policy (SSRF): outside dev mode a URL must be `https`, carry no
credentials, and neither name nor resolve to a private, loopback, link-local,
shared (100.64/10), documentation, multicast or reserved address (IPv4 and
IPv6, IPv4-mapped included). The check runs when a webhook is saved (`400
invalid` on `url`) and again in the sender's DNS lookup on every connection,
so a name that later resolves inward is refused at delivery. Redirects are
not followed. Dev mode allows `http` and local addresses; in realm mode
`WEBHOOKS_ALLOW_LOCAL=1` does the same for a receiver on the same machine and
is refused with `NODE_ENV=production`.
