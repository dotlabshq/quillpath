# MCP end-to-end run, 2026-11-13: what was done and what is missing

An end-to-end run of every `quillpath_*` tool on the `quillpath-local` MCP server
(`http://localhost:4871`), signed in through the realm's OAuth (decision 85),
branch `mcp-oauth` at `496536e`. Every write used an `idempotencyKey`, and every
write was undone with `quillpath_undo` at the end.

Caller: workspace "Panel Check 1724" (`01a1caff-667b-77cb-8e20-b80aa06dfd27`),
user admin (`01a1c790-046e-79ef-8194-116344a6c151`), MCP actor
`01a1d4ad-9f55-7922-941d-d9fcd6a99477`, scopes `read write`. The workspace has
one member, so "assign to a teammate" could only assign the caller.

## Status

24 of 25 tools work. Not working or only partly working:

- `lookup_external` for company: 503 (the directory is not reachable)
- `upsert_deals`: its schema refuses the company and person ids that
  `get_deal` returns

The idempotency replay works. The undo of every write works for deal, interaction
and suggestion rows, but leaves directory rows behind (finding 1).

## Resolution (2026-11-13, branch `mcp-oauth`)

| # | Outcome |
|---|---|
| 1 | Fixed: directory creates and edits are logged in the command and undone (archive, restore, locks back). Clearing a field that was empty before waits for customers-service (asked of baseworks-ts). Decision 86 |
| 2 | Fixed in quillpath: only a person's edit locks a directory field; `domain` reads as locked with `website`. The directory locks `address` and `country` together. Refusing agents' locks server-side asked of baseworks-ts |
| 3 | Fixed: `upsert_deals` takes the ids `get_deal` shows, and links directory records by id or external id |
| 4 | Fixed: `lookup_external` for companies and people asks the directory by `external_id` = `<system>:<id>` (convention confirmation asked of baseworks-ts) |
| 5 | Fixed: an agent or key lists the open suggestions it raised (`suggestions.raised_by`, migration 0005) |
| 6 | By design, now in the tool description: a message older than the deal's last contact is only recorded |
| 7 | By design (the mailbox writes, so it never overrides or locks a person's fields), now in the tool description |
| 8 | Fixed: a duplicate returns `commandId: null` |
| 9 | The description now says what is kept: the subject and the first 160 characters, as the summary |
| 10 | Fixed: a multi-field edit is `deal.updated`; the specific name only for a one-field edit |
| 11 | Fixed: undo answers the deal of a note, meeting, mail or suggestion too |
| 12 | By design (won usually has work left), now in `update_deal` and `move_ball` |
| 13 | Labelled in `whoami` and `SessionView`: `principal.role` is the organization's role, `user.role` the quillpath role |

## Findings to fix

Ordered by severity. Locations are where to start looking; they are not verified.

1. **Company and person edits bypass the event log and undo.**
   `update_deal` with `company: {domain, country}` and
   `person: {email, role}` changed the directory rows but wrote no event to
   `changes_since`. After undoing every command, company "MCP Test Ltd"
   (`01a1d4bb-77dd-7e5d-8a69-e1117c4b5d5e`) and person "Deniz Test"
   (`01a1d4bb-7851-7133-9262-f6f03c709e12`) still exist with the edited
   fields and locks. Undoing `create_deal` does not remove the company and
   contact it created either. Expected: directory writes are part of the
   command (events, undo), or the gap is a stated decision.
   *Cleanup needed:* those two rows are orphans in the local directory. The MCP
   tools cannot delete them.

2. **Locks land on the wrong fields.** The same `update_deal` locked company
   `website`, `address` (null, never sent) and `country`. It did not lock
   `domain`, which was sent. On the person it locked `email` and not
   `role`. These locks have `source: "user"`, while the deal field locks from
   the same call have `source: "mcp"`. Expected: lock exactly the fields that
   were sent, with the caller's source.

3. **`upsert_deals` cannot link to an existing company or person.**
   `get_deal` and `list_deals` return `companyRef` and `personRef` as UUIDs
   (directory ids). The `upsert_deals` schema requires `cmp_…` and `per_…`:
   `-32602 Expected a company id (cmp_...) at items[0].company.id`. The
   external-ref form does not help, because the company lookup is 503 (finding 4).
   Today an upserted deal cannot be attached to any company. Fix the id schema in
   `packages/mcp`, or document which id the tool means and how to get it.

4. **`lookup_external` for company and person: 503.**
   `{"error":"unavailable","message":"Companies and people live in the contact
   directory here; this call does not reach it yet"}`. Deal lookup works (404
   before the upsert, the record after it). Known gap, but it also blocks
   finding 3.

5. **`list_suggestions` misses the caller's own suggestion.**
   `raise_suggestion` with no `userId` stored `userId: admin` (seq 20), yet
   `list_suggestions` from the same token returned `[]`. The filter probably
   uses the MCP actor id where it should use the user id behind the token.

6. **An inbound client mail did not move the ball.** `ingest_message` from the
   contact's address (`matched: "contact"`) left the ball on `theirs`. The tool
   says "whose turn it is follows who wrote". The mail's date (09:30 +03,
   06:30Z) was before the deal was created, which may be the reason. If that
   rule is intended, say so in the tool description.

7. **Ingest is recorded as `system`/`mail`, not as the MCP caller.** Event
   seq 19 has `actorId: "mail"`, `actorType: "system"`, although an MCP
   principal made the call. Its undo (seq 34) is recorded as the MCP actor.

8. **A duplicate ingest returns `commandId: ""`.** A second call with the same
   Message-ID and a new idempotency key correctly returned `duplicate: true`.
   The `commandId` should be null or the original command, not an empty string.

9. **The mail body is stored verbatim.** The tool says "the text is
   summarised, not stored", but the interaction `summary` is subject + the
   full body. Check against `docs/INGESTION.md` and the privacy rule in
   `AGENTS.md`.

10. **One event name for a multi-field update.** `update_deal` changing
    stage, nextStep and value emits a single `deal.stage_changed` (seq 3).
    Consumers of `changes_since` will misread it.

11. **Undo responses are inconsistent.** Undo of a deal command returns
    `dealId`. Undo of note, suggestion, ingest and cancel_meeting returns only
    `commandId`, although each of them belongs to a deal.

12. **Upsert to `won` leaves the ball on `mine`.** Check whether won and lost
    should set the ball to `done`, as they do in the UI (if they do).

13. **`whoami` gives two roles.** `user.role: "admin"` and
    `principal.role: "owner"` in the same response. If both are right, label
    them so a client can tell which one governs.

## What went right (keep it this way)

- `create_deal` replay with the same key and body returned the same `dealId`
  and `commandId`. The same key with a different body returned
  `409 conflict` ("used for a different request").
- `assign_owner` to a non-member: `400 invalid`, with a clear message.
- `schedule_meeting` set nextStep and moved the ball to theirs.
  `update_meeting` moved it. `list_meetings` showed the new time in UTC.
  `cancel_meeting` removed it and kept nextStep, as described.
- `ingest_message` deduplicates by Message-ID across different idempotency keys.
- Undo in reverse order restored each step exactly (seq 27–52). Undoing
  `cancel_meeting` brought the meeting back, and each original event got
  `undoneBy`.

## Operations log

Deal under test: `deal_bd0c4eca6103421cab62025f773252d2` "MCP test — uçtan uca".
Upsert deal: `deal_e8eeb526130c4d969fbd0090e7a87ac8` (external `mcptest:EXT-DEAL-1`).

| # | Tool | idempotencyKey | Result | commandId | Undone by |
|---|---|---|---|---|---|
| 1 | whoami, get_desk, changes_since {0,1}, list_teammates | – | ok, empty workspace (head 0) | – | – |
| 2 | create_deal (title, companyName, contactName) | mcp-e2e-create-1 | ok | cmd_d9830ba6… | cmd_a88d69da… |
| 3 | create_deal, same key and body | mcp-e2e-create-1 | same dealId and commandId | – | – |
| 4 | create_deal, same key, other body | mcp-e2e-create-1 | 409 conflict | – | – |
| 5 | update_deal (stage talking, nextStep, value 12,500.00 TRY, company, person) | mcp-e2e-update-1 | ok | cmd_01016aee… | cmd_4d79b79a… |
| 6 | move_ball theirs | mcp-e2e-ball-theirs | ok | cmd_56805ecb… | cmd_71bbccb9… |
| 7 | move_ball mine | mcp-e2e-ball-mine | ok | cmd_c7efa397… | cmd_2902f83f… |
| 8 | assign_owner (admin) | mcp-e2e-owner-1 | ok | cmd_8e5042f8… | cmd_1296ed28… |
| 9 | assign_owner (nil UUID) | mcp-e2e-owner-bad | 400 invalid | – | – |
| 10 | add_note | mcp-e2e-note-1 | ok | cmd_f1d2d3f6… | cmd_67737b26… |
| 11 | log_contact | mcp-e2e-contact-1 | ok | cmd_0b15f627… | cmd_74dac4e1… |
| 12 | schedule_meeting 2026-11-18 10:00 +03, 30 min | mcp-e2e-meet-1 | ok, `int_db5f6056…` | cmd_175c2db1… | cmd_6d57893c… |
| 13 | update_meeting → 2026-11-19 14:00 +03, 45 min | mcp-e2e-meet-upd-1 | ok | cmd_18fbc513… | cmd_19ac5618… |
| 14 | list_meetings 11-13 → 11-30 | – | ok, one meeting at 11:00Z | – | – |
| 15 | cancel_meeting | mcp-e2e-meet-cancel-1 | ok | cmd_603439a3… | cmd_12bdaf32… |
| 16 | ingest_message `<mcp-e2e-001@mcptest.example>` | mcp-e2e-ingest-1 | ok, matched contact | cmd_a709c212… | cmd_d798306c… |
| 17 | ingest_message, same Message-ID | mcp-e2e-ingest-2 | duplicate: true, commandId "" | – | – |
| 18 | get_deal, changes_since {0,50} | – | ok | – | – |
| 19 | lookup_external deal mcptest:EXT-DEAL-1 | – | 404 not_found (expected) | – | – |
| 20 | upsert_deals with company/person `{id: <uuid>}` | mcp-e2e-upsert-1 | -32602 (finding 3) | – | – |
| 21 | raise_suggestion question, conf 0.7 | mcp-e2e-suggest-1 | ok, `sug_12fb0529…` | cmd_910f6561… | cmd_6a2e564f… |
| 22 | get_company, get_person (UUID) | – | ok | – | – |
| 23 | search "MCP test", search "Deniz", list_deals, list_interactions | – | ok | – | – |
| 24 | list_suggestions | – | `[]` (finding 5) | – | – |
| 25 | upsert_deals, no company/person (stage proposal, 5,000.00 EUR) | mcp-e2e-upsert-2 | ok, created | cmd_b1025b45… | cmd_6cad2ed1… |
| 26 | upsert_deals, same external (stage won) | mcp-e2e-upsert-3 | ok, updated | cmd_527b1437… | cmd_6bda58bd… |
| 27 | lookup_external deal / company | – | deal ok / company 503 | – | – |
| 28 | undo ×14, reverse order | mcp-e2e-undo-* | ok | – | – |
| 29 | list_deals, lookup_external deal, search "Deniz", changes_since {19} | – | empty / 404 / empty / head 52 | – | – |

Final state: no deals, no meetings, no interactions, no suggestions. The event log
is at head 52. The company and person from finding 1 are left behind.

## Not tested

- Assigning to a second teammate (the workspace has one member).
- `move_ball done`, `stage lost`, and `update_deal` with `null` values.
- `list_deals` paging (`cursor`), `scope: mine`, and `sort`.
- `raise_suggestion` types other than `question`, and accepting a suggestion
  in the UI.
- Undo of an undo, and undo of a command another actor made.
