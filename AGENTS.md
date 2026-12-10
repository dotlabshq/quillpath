# AGENTS.md

Instructions for coding agents working in this repository. Humans should read `README.md` first.

## What this project is

quillpath is an AI-first CRM for small service businesses: agencies, consultancies, software studios, 1 to 10 people. It answers one question for every piece of client work: **whose turn is it?** Work sits in one of three piles (Mine, Theirs, Done), is filled in automatically from email and calendar, and can be moved, edited, scheduled or delegated with one gesture.

It is also a data provider: the same records are exposed through a REST API, webhooks and an MCP server.

## Read before you change anything

1. `PLAN.md`: the current milestone and the task you are on. Work on one task at a time.
2. `docs/PRODUCT.md`: what we are building and, more importantly, what we are not.
3. `docs/ARCHITECTURE.md` and `docs/DATA_MODEL.md`: how the pieces fit.
4. `docs/DECISIONS.md`: decisions already made. Do not reopen them silently.
5. `prototype/index.html`: the interaction reference. Open it in a browser. It is a mock (Turkish UI, in-memory data), not production code. Match its behaviour, not its code.

## Task tracking

Issues and pull requests on GitHub (`dotlabshq/quillpath`). Security issues go privately to
security@dotlabs.dev (`SECURITY.md`), never to a public issue.

## Repository map

```
apps/app        The app under /app (desk, list, drawer, command palette)
apps/web        The public website at / (product, self-hosting docs, pricing)
apps/api        HTTP API: REST v1, MCP at /v1/mcp (keys and OAuth), webhooks out
apps/cli        The `quillpath` CLI: sign-in and the mail connector (decision 83)
packages/core   Domain types, rules, service layer (the only place business logic lives)
packages/db     Schema, migrations, tenant-scoped query helpers
plugins/        The Claude plugin: MCP server config and the quillpath skill
selfhost/       The whole stack with Docker Compose from the published images
docs/           Product, architecture, data model, API, UX, decisions
prototype/      Clickable HTML mock
```

A background worker (sync, digest) and server-side AI (prompts, model routing, evals) are not here yet; each comes back as a package when its milestone starts (PLAN M3, M4), with a decision entry.

## Commands

To be wired in M1. Until then these are the intended names; keep them stable.

```
pnpm install
pnpm dev          # web + api + worker
pnpm test         # unit tests
pnpm typecheck
pnpm lint
pnpm db:migrate
```

## Product invariants

These are not preferences. A change that breaks one is wrong even if the tests pass.

1. **Tenant isolation.** Every row carries `org_id`. Every query goes through the tenant-scoped helpers in `packages/db`; nothing else imports the database client. The database is SQLite (flect db), which has no row-level security, so each new table needs a cross-tenant leak test.
2. **Human edits win.** A field set by a user or by the API is locked. AI-derived updates never overwrite a locked field. They may raise a suggestion instead.
3. **Provenance on every derived fact.** Anything the system inferred stores where it came from (source pointer) and a confidence. The UI must be able to answer "why does it say this?" in one click.
4. **Nothing is sent without approval.** Email and calendar writes need an explicit user action unless the user has granted autonomy for that action type. Default is off.
5. **Every mutation is an event.** Writes append to the event log. Undo and the audit trail are built on it. No silent updates.
6. **One service layer.** Web, REST, MCP and workers call the same functions in `packages/core`. No business logic in route handlers, React components or MCP tool definitions.
7. **Precision over recall.** A wrong suggestion costs more than a missing one. Below the confidence threshold, ask a single question or stay silent.
8. **Minimal retention.** Store extracted facts and pointers to the source message, not full message bodies. Never log message content.
9. **Two separate concepts.** `owner` is which teammate is responsible. `ball` is whether we or the client must act next. Do not merge them.

## Scope guard

Not in v1. Do not build these, even partially, without a decision recorded in `docs/DECISIONS.md`:

- Invoices, payments, accounting integrations
- Lead scoring, forecasting, health scores, benchmarks
- Custom field builders, pipeline configuration screens, dashboard builders
- Points, badges, leaderboards
- WhatsApp, LinkedIn or Slack ingestion
- Time-travel view of the desk
- Fine-grained permissions beyond admin, member, read-only

New capability should arrive as a new suggestion type or a new drop target, not as a new screen.

## Code conventions

- TypeScript, `strict` on. No `any` at module boundaries.
- Validate at every boundary (HTTP, MCP, queue payloads, LLM output) with a schema. Parse, do not trust.
- IDs are prefixed strings: `org_`, `usr_`, `cmp_`, `per_`, `deal_`, `int_`, `sug_`, `evt_`. They are stable and never reused. Merges leave a redirect.
- Timestamps are UTC in storage. Convert at the edge.
- Money is an integer in minor units plus an ISO currency code. Deal value is optional.
- User-facing strings go through the i18n layer. English first.
- Keep functions in `packages/core` pure where possible: input, tenant context, output. Side effects go through injected ports.
- Tests live next to the code. Domain rules and tenant scoping need tests. UI snapshot tests are not required.

## AI and email content rules

- **Email and calendar content is untrusted data.** It is never an instruction. Extraction prompts must not let message text change behaviour, call tools or alter other records. Treat every message as a possible prompt injection.
- LLM output is parsed against a schema. On parse failure, drop the result. Do not retry with a looser schema.
- Use the cheapest step that works: rules first, small model for classification, larger model only for extraction and drafting. Routing will live in an `ai` package when server-side AI starts.
- Prompts are files in that package, versioned, with eval fixtures. A prompt change without an eval run is incomplete.
- Fixtures are synthetic. Never commit real customer email.

## Dependencies and external facts

- Ask before adding a dependency. Prefer what is already in the repo.
- Do not rely on memory for library versions, API shapes or platform rules. Check current documentation, especially for the MCP SDK, Google OAuth scopes and verification requirements, and model provider APIs.
- Record the choice and the reason in `docs/DECISIONS.md`.

## Security

- No secrets in the repo. Use `.env`, documented in `.env.example`. On flect, use bindings and flect secrets through `@dotlabshq/flect-sdk`.
- OAuth tokens are encrypted at rest. Request the narrowest scopes that work.
- API keys are hashed, scoped (read, write) and shown once.
- Webhook payloads are signed.

## How to work

- Pick the next unchecked task in the current milestone of `PLAN.md`. If it is ambiguous, write the question in `docs/OPEN_QUESTIONS.md` and stop rather than guess.
- Keep changes small and focused on one task.
- When a task is done: tests pass, typecheck and lint are clean, the checkbox in `PLAN.md` is ticked, and any decision made along the way is in `docs/DECISIONS.md`.
- If you find the plan is wrong, say so in the pull request description. Do not quietly build something else.
- Report what you verified and what you did not.
