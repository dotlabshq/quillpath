# packages/core

Domain types, rules and the service layer: the only place business logic lives
(invariant 6). Web (through the mock today, REST later), REST, MCP and workers
call the same functions.

## Services

```ts
import { createServices } from "@quillpath/core";

const services = createServices({
  open: (orgId) => forOrg(db, orgId), // an OrgStore per tenant
  directory, // teammates of an org, from the baseworks org service
});
await services.moveBall({ orgId, actor: { id: userId, type: "user" } }, { id, ball: "theirs" });
```

Every call takes a context `{ orgId, actor: { id, type: "user" | "api_key" | "mcp" | "system" } }`
and an input parsed against a zod schema from `src/schemas.ts`. REST and MCP
build their request validation from the same schemas. Errors are
`ServiceError` with `code` `not_found`, `invalid`, `conflict` or `forbidden`.

Reads: `getDesk`, `listDeals` (sort, stage and text filter, keyset cursors,
stage counts), `getDeal` (timeline, field meta, brief), `getCompany` and
`getPerson` (field meta, external ids), `lookupExternal`, `listInteractions`,
`search`, `listSuggestions`, `listTeammates`, `eventsSince` (the change feed).

Writes: `createDeal`, `updateDeal` (deal plus its company and contact),
`moveBall`, `assignOwner`, `addNote`, `logContact`, `raiseSuggestion` (an
agent proposes; it changes nothing), `actOnSuggestion`, `undo`,
and batch `upsertCompanies`, `upsertPeople`, `upsertDeals` by external id.
Each write is a command: one store transaction that writes the records and one
event per changed record under a shared `commandId`, locks the fields a person,
the API or MCP set, skips locked fields on `system` writes (returned as
`skipped`), records provenance for system writes, and with an
`idempotencyKey` returns the stored result on replay.

## Files

| Path | What |
|---|---|
| `src/types.ts`, `src/views.ts` | Domain and read shapes |
| `src/deal-rules.ts`, `src/record-rules.ts` | Pure rules: ball and stage consequences, locks, desk piles, record patches |
| `src/list.ts` | Sort tuples and cursors for the deal list (the SQL store mirrors them) |
| `src/text.ts` | `normalise()` for sort and search keys |
| `src/schemas.ts` | Input schemas and `parse()` |
| `src/store.ts` | The `OrgStore` port |
| `src/services.ts` | The services |
| `src/memory-store.ts` | In-memory `OrgStore`, used by the web mock and tests |
| `src/testing/store-suite.ts` | Behaviour suite every `OrgStore` must pass (`@quillpath/core/testing`) |
