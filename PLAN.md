# PLAN.md

Build order for quillpath, as milestones (B1 to B10 in the notes). The stack is in `docs/ARCHITECTURE.md` and the reasons in `docs/DECISIONS.md`. One milestone at a time, one task at a time. Tick a box only when its acceptance check passes.

Legend: `[ ]` open, `[x]` done, `[~]` in progress, `[?]` blocked on a question in `docs/OPEN_QUESTIONS.md`.

## M0. Validation before code

Goal: learn whether people act on the output. See `docs/VALIDATION.md`. This does not gate code (decision 26); it runs alongside.

- [ ] Recruit 10 agencies or consultants (1 to 10 people)
- [ ] For 4 weeks, send each a weekly "whose turn is it" digest prepared semi-manually from their mail
- [ ] Measure: share of items acted on, week-4 open rate, stated willingness to pay
- [ ] Write findings in `docs/VALIDATION.md` and adjust this plan

Exit: at least 6 of 10 still open the digest in week 4 and at least 3 say they would pay.

## M1. Foundation

Goal: an empty but real product. Sign in, create a workspace, switch workspaces.

- [x] Monorepo toolchain: pnpm workspaces, TypeScript strict, lint, test runner, CI
- [x] SQLite schema for flect db ported from `packages/db/schema.sql`, migrations
  - B3 (2026-11-10): `packages/db/src/schema.ts`, `packages/db/migrations`, `pnpm db:migrate`. Checked on a real Flect database before each hosted release.
- [x] Tenant-scoped query helpers and a cross-tenant leak test
  - `forOrg(db, orgId)`; `packages/db/src/leak.test.ts` covers every table, every service read and writes aimed at another org.
- [~] Auth, organizations, memberships and roles from the baseworks realm (auth, org, iam); create an org at first sign-in
  - B5 (2026-11-11): api `GET/POST /v1/orgs`; web sign-in ("Continue with Google"), create-org on first run, org switcher, sign-out, gated on the server. Tested with fetch stubbed only; not run against a realm (OPEN_QUESTIONS 31).
- [x] Append-only event log and a generic undo built on it
  - `events` with per-org `seq`, triggers refusing delete and edits; undo per command in `packages/core/src/services.ts`.
- [x] API skeleton: `/v1`, auth middleware, error format, request validation
  - B4 (2026-11-11): `apps/api` (Hono, :4872). Dev-mode auth runs; realm mode (JWT, `bwt_` keys) is tested with stubbed verifiers, not against a running realm (`docs/plans/local-realm.md`).
- [~] Web shell on `@baseworks/ui`, first with mock data: sign in, workspace switcher, user menu, light and dark theme
  - mock (B2): `apps/web` runs on `@baseworks/ui` with a static workspace switcher, user menu and light/dark theme.
  - B5 (2026-11-11): live data through the api; in realm mode the switcher lists the person's orgs and the user menu signs out. Ticked when the realm path has run (OPEN_QUESTIONS 31).

Exit: two users in two workspaces cannot see each other's data, proven by a test.

## M2. Manual CRM and the desk

Goal: the product is useful with zero AI. Everything in the prototype works against real data.

Service layer (B3, 2026-11-10): every capability below exists in `packages/core` and runs on SQLite in tests; the web mock now runs the same services in memory. Boxes stay open until the screens use the API (B4, B5).

Live (B5, 2026-11-11): every screen runs on the REST api (`NEXT_PUBLIC_DATA=live`, dev identity), checked in a browser with the api on :4872 and the web on :4871: create, inline edit with locks, stage, ball by drag and by the drawer, hand-off, note, list sort, stage filter and paging, palette search, a suggestion accepted and one snoozed, undo, live refresh from the change feed, and the records still there after a reload. Boxes ticked below are those; companies and people CRUD waits on OPEN_QUESTIONS 23.

Mock (B2, 2026-11-10): `apps/web` has the desk, drag between piles with a tap fallback in the drawer, delegate, Mine/Team scope, list, drawer, command palette, undo toast and field locking, all against the in-memory mock adapter (`apps/web/lib/data/mock`). Nothing below is ticked until it runs on real data (B3 to B5). The day strip is not built yet (M4).

- [ ] Companies, people, deals: create, read, update, archive
- [x] Deal fields: stage, ball (mine, theirs, done), owner, next step, optional value
- [x] Desk view: three piles, sheet aging, pile overflow, empty states
- [x] Drag between piles; tap fallback for touch
- [x] Delegate: drop on a teammate, owner field, Mine and Team scope
- [x] List view: sort, filter by stage, paginate
- [x] Detail drawer: inline edit, notes, timeline from the event log
- [x] Command palette: search and commands (open, change stage, assign, new deal)
- [x] Undo toast on every mutation
- [x] Field locking when a human edits

Exit: a team can run its client work in quillpath by hand for a week.

## M3. Ingestion

Goal: records appear and stay current without typing. See `docs/INGESTION.md`.

- [ ] Google OAuth with the narrowest workable scopes; confirm current verification requirements first
- [ ] Mail and calendar sync: initial 90-day backfill, then incremental
- [ ] Stage 1 rule filter (bulk mail, automated senders, internal threads)
- [ ] Stage 2 classification (small model)
- [ ] Stage 3 extraction with schema validation
- [ ] Entity resolution for companies and people; never auto-merge, ask
- [ ] Provenance and confidence on every derived field
- [ ] Ball inference: who sent the last message that expects a reply
- [ ] Eval set of synthetic threads; precision and recall reported by `pnpm eval`
- [ ] Per-user cost metering

Exit: connect a mailbox and see a correct desk within 5 minutes; extraction precision at or above the threshold set in `docs/DECISIONS.md`.

## M4. Suggestions

Goal: the "Today" strip. Few, correct, one tap.

- [ ] Suggestion model, lifecycle (open, accepted, snoozed, dismissed) and acceptance metrics per type
- [ ] Types: follow-up draft, stale proposal, meeting brief, single question, confirm new deal
- [ ] Draft editing; sending moves the sheet to Theirs
- [x] Schedule by dropping a sheet on a day (decision 77: 10:00 for 30 minutes, .ics and Google Calendar links)
- [ ] Propose a free slot from the calendar (needs calendar read, B8)
- [ ] Morning digest email with reply-to-act
- [ ] Automatic disable of a suggestion type whose acceptance rate falls below threshold

Exit: median user clears the strip in under 2 minutes; acceptance rate above the threshold.

## M5. API, webhooks, MCP

Goal: quillpath as a data provider. See `docs/API.md`.

- [ ] REST v1 for companies, people, deals, interactions
  - B4 (2026-11-11): deals in full, companies and people by id and by external-id batch upsert, interactions per deal, lookup, events, suggestions, undo (`docs/API.md`). Company and people lists, plain create and archive are open (OPEN_QUESTIONS 23).
- [x] API keys: scoped, hashed, revocable
  - B6 (2026-11-11): org-owned `bwt_` keys from iam (iam keeps the hash), `read`/`write`, created and revoked by an admin in Settings or `/v1/api-keys`, logged without the secret (decisions 60, 61).
- [ ] `external_ids` on every record
- [x] Webhooks: signed, retried, with a delivery log
  - B6 (2026-11-11): HMAC-SHA256, backoff and auto-disable, delivery log, SSRF policy; delivery runs in the api until the worker (B8) (decisions 62, 63).
- [ ] MCP server over the same service layer; bearer API keys (OAuth later); confirmation on writes
  - B4 (2026-11-11): `/v1/mcp` in `apps/api`, tools from the same operations as REST, same principal, actor type `mcp`; verified with the SDK client in dev mode. Keys need B6; write confirmation is OPEN_QUESTIONS 26.
  - B6 (2026-11-11): keys from the settings screen work over MCP, owner assignment included (decision 59); `SKILL.md` at the repository root guides agents.
- [ ] Public API reference generated from the schemas

Exit: an outside script and an AI assistant can both read the desk and move a deal, and both changes appear in the event log with the right actor.

## M6. Team, onboarding, billing

- [ ] Visibility rules: threads with known client domains are shared, the rest stay private
- [ ] Delegated deals keep receiving mail from the previous owner's inbox
- [ ] Five-minute onboarding: connect, backfill, first desk
- [ ] Plans and billing: Starter, Pro, Team through driptab; usage limits
- [ ] Data export and account deletion

## Later, not scheduled

Each needs a decision entry before work starts.

- Mobile app and home-screen widget (design exists in the prototype)
- Autonomy levels: let the agent send a type of message unprompted after N unedited approvals
- Outlook and Microsoft 365
- Forward-to-address and share-sheet capture for channels we cannot read
- Voice notes
- Pricing and capacity intelligence from delivery history
- Client-facing shared space
- Anonymous benchmarks
