# Architecture

## Shape

```
            +---------+   +----------+   +-----------+
            |   Web   |   | REST API |   | MCP server|
            +----+----+   +----+-----+   +-----+-----+
                 |             |               |
                 +-------------+---------------+
                               |
                      +--------v---------+
                      |  Service layer   |   packages/core
                      |  (domain rules)  |
                      +--------+---------+
                               |
        +----------------------+----------------------+
        |                      |                      |
  +-----v------+        +------v------+        +------v------+
  |  flect db  |        |  Job table  |        |  Event log  |
  | (org_id)   |        |  (same db)  |        |  (same db)  |
  +------------+        +------+------+        +-------------+
                               |
                      +--------v---------+
                      |      Worker      |
                      | sync > filter >  |
                      | classify >       |
                      | extract > resolve|
                      | > suggest        |
                      +--------+---------+
                               |
                 +-------------+-------------+
                 |                           |
          Gmail / Calendar              Model providers
```

## Rules of the structure

- **One service layer.** Every surface calls `packages/core`. It receives a tenant context (org, actor, actor type) and enforces invariants: field locks, provenance, event logging.
- **Actors.** Every write records who did it: `user`, `api_key`, `mcp`, `system` (AI pipeline). Field locks apply to writes from `system` only.
- **Events.** A mutation writes the new state and an event in one transaction. The event holds before and after values, so undo is the inverse event.
- **Tenancy.** Shared database, `org_id` on every table, reached only through the tenant-scoped helpers in `packages/db` (SQLite has no row-level security). An org is a baseworks org. A user can belong to several orgs; the active org travels with each request.

## Ingestion pipeline

Detailed in `INGESTION.md`. Summary:

1. **Sync** pulls new mail and calendar events per connected account.
2. **Filter** drops bulk, automated and internal mail with rules. No model.
3. **Classify** labels the remaining threads with a small model.
4. **Extract** pulls structured facts from relevant threads with a larger model, schema-validated.
5. **Resolve** matches to companies, people and deals. Uncertain matches become a question for the user.
6. **Apply** writes derived fields with provenance, skipping locked fields.
7. **Suggest** generates suggestions above the confidence threshold.

Message bodies are processed and discarded. Stored: extracted facts, a short summary, and a pointer to the source message.

## Security boundaries

- Mail and calendar content is untrusted input. It never reaches a prompt that can call tools or write records directly. Extraction returns data; the service layer decides what to do with it.
- OAuth tokens are encrypted with a key outside the database.
- API keys are hashed and scoped.
- MCP writes require confirmation in the client where the protocol allows it and are always logged with the `mcp` actor.

## Stack

Decided on 2026-11-10 (decisions 19 to 25); the build order is in `PLAN.md`. Verify current
versions and documentation before installing anything.

| Layer                | Choice                                                           |
| -------------------- | ---------------------------------------------------------------- |
| Language             | TypeScript everywhere                                            |
| Web                  | Next 15, React 19, `@baseworks/ui`                               |
| API                  | Hono; REST `/v1` and MCP `/v1/mcp` in one process                |
| Database             | flect db (libsql/SQLite) through `@dotlabshq/flect-sdk`, drizzle |
| Queue                | A job table in the same database                                 |
| Auth, orgs, API keys | baseworks auth-service, org-service, iam-service (own realm)     |
| Billing              | driptab                                                          |
| Hosting              | flect                                                            |
| AI                   | Provider-agnostic router                                         |
| MCP                  | Official SDK                                                     |

## Cost model

At 20 USD a month the AI cost per user must stay a small fraction of revenue.

- Rules remove most mail before any model sees it.
- Classification uses the smallest model that meets the eval bar.
- Extraction and drafting run only on threads classified as relevant.
- Queries arriving through the user's own assistant over MCP cost us nothing in inference.
- Usage is metered per user from the start.
