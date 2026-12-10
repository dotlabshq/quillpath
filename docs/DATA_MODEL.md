# Data model

The schema is `packages/db/src/schema.ts` (drizzle, SQLite for flect db); the
SQL is generated into `packages/db/migrations`. The domain types are in
`packages/core/src/types.ts`. Keep them in step. The earlier Postgres draft
(`packages/db/schema.sql`) was removed in B3; it is in git history.

Conventions (architecture §3, decisions 20, 21, 30, 31):

- `org_id` on every table, first column of every primary key, unique key and
  index. Primary keys are `(org_id, id)`; foreign keys are composite, so a row
  cannot point at another org's row.
- Ids are prefixed text (see below). Timestamps are integer milliseconds UTC;
  the domain and the API use ISO strings. JSON is text; booleans are 0/1; no
  enums, `CHECK` constraints instead.
- `*_key` columns hold `normalise()`d text (lower case, no diacritics, Turkish
  ı folded) for sorting, filtering and search.
- Every query goes through `forOrg(db, orgId)` in `packages/db`.

## Not our tables

Identity lives in the baseworks realm (decision 19):

| Concept | Where |
|---|---|
| Orgs (workspaces) | baseworks org-service. Our `org_id` is its canonical org id |
| Users, memberships, roles | baseworks auth and org-service. `owner_id`, `user_id` and event actors are its user ids, stored as opaque strings |
| API keys | baseworks iam-service (`bwt_` tokens, hashed there) |

## Records

| Table | Key fields |
|---|---|
| `companies` | name, domain, website, tax_id (free text), country, address, archived_at |
| `people` | name, email, phone, role, company_id, archived_at |
| `deals` | title, company_id, primary_person_id, stage, ball, owner_id, next_step, value_minor + currency, source (how the deal arrived), waiting_since, last_contact_at, archived_at |
| `interactions` | deal_id, user_id, type (`email`, `meeting`, `note`, `system`), direction, occurred_at, summary, source_ref (unique per org: ingestion is idempotent by it), shared |
| `commitments` | deal_id, who (`us`, `them`), text, due_on (YYYY-MM-DD), status. Promises found in mail or notes |
| `meetings` | deal_id, starts_at, duration_min, calendar_event_ref (unique per org) |

All fields other than name or title are optional. Nothing derived is required.

## The two state fields

- `ball`: `mine`, `theirs`, `done`, or null for lost deals. Who must act next.
- `owner_id`: which teammate is responsible.

"My desk" is `owner_id = me`. The Mine pile is `ball = 'mine'`. They are independent.

`waiting_since` resets whenever `ball` changes. Sheet aging on the desk is computed from it. Marking a deal lost sets `ball` to null; reopening it puts it back in Mine. The Done pile shows deals whose ball became `done` since Monday 00:00 UTC. These rules are in `packages/core/src/deal-rules.ts`.

## Derived data

| Table | Purpose |
|---|---|
| `field_meta` | Per record and field: `source` (`user`, `api`, `mcp`, `system`), `confidence`, `source_ref`, `reason` (one sentence for "why does it say this?"), `locked`. A locked field blocks `system` writes. Key `(org_id, entity_id, field)` |
| `suggestions` | type, deal_id, user_id, payload (JSON), evidence (JSON), confidence, status (`open`, `accepted`, `snoozed`, `dismissed`), edited, acted_at |
| `merge_candidates` | Two records the resolver thinks are the same. Never applied automatically |

## Platform

| Table | Purpose |
|---|---|
| `events` | Append-only (triggers refuse delete and any update but setting `undone_by` once). `seq` (per org, gapless, the change feed's cursor), id, command_id, actor, actor_type, entity_type, entity_id, action, before, after (JSON snapshots), undone_by. Events written by one command share `command_id`; undo reverts the whole command by appending the `before` values as a new command (decision 28) |
| `external_ids` | `(org_id, system, entity_type, external_id)` → entity_id. Lets other systems map their ids to ours; batch upserts look records up by it |
| `id_redirects` | old_id to new_id after a merge, so stored ids keep working |
| `idempotency_keys` | `(org_id, key)`: the request hash and the result of a write, returned on replay |
| `jobs` | Background work: type, payload, status (`queued`, `running`, `done`, `failed`), run_at, attempts, lease (`locked_by`, `locked_until`), last_error. Claimed with one atomic `UPDATE ... RETURNING` |
| `search_fts` | FTS5 index over deal titles, company names and domains, people names and emails, kept by triggers. Created by `migrate()` only when FTS5 exists (docs/plans/flect-db-checks.md) |

Planned, not created yet: `connections` (a user's mail or calendar account,
encrypted tokens, sync cursor; M3), `webhooks` and `webhook_deliveries` (B6),
`usage` (per user and day: model calls and cost; M3).

## ID format

Prefixed, stable, opaque: `cmp_`, `per_`, `deal_`, `int_`, `sug_`, `evt_`, `cmd_` (a command), `cmt_` (commitment), `mtg_` (meeting), `mrg_` (merge candidate), `job_`. Org and user ids come from baseworks.

## Visibility

Default for teams, to be confirmed (see `OPEN_QUESTIONS.md`):

- Records (companies, people, deals) are visible to the whole org.
- An interaction derived from a user's mailbox is shared only if the other party's domain is a known client domain. Otherwise it stays private to that user.
