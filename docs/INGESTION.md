# Ingestion

How records get filled in without typing.

> **2026-11-12, decision 83:** the first route is the organization's shared mailbox read by a
> connector on the customer's side (`quillpath connect`), not Gmail's API. The pipeline below is
> unchanged from step 2 on; step 1 is `POST /v1/mail/messages`.

## Sources

| Route | In v1 | Notes |
|---|---|---|
| Gmail and Google Calendar, continuous sync | Yes | The only connected sources at launch |
| Manual entry and edit | Yes | Always available, must be fast |
| REST API and MCP writes | Yes | Other systems and the user's own assistant |
| Forward to an address, drop a file or screenshot | Later | Covers channels we cannot read |
| Outlook | Later | |
| WhatsApp, LinkedIn, Slack | No | API access is restricted or unsuitable |

Email already carries most business events for this audience: proposals sent as attachments, signature notices, scheduling confirmations, introductions. What it cannot see, the product asks about with a single question.

## Pipeline

1. **Sync.** Initial backfill of 90 days, then incremental. Per connected account.
2. **Rule filter, no model.** Drop mail with bulk headers, automated senders, internal-only threads, and anything the user's rules exclude.
3. **Classification, small model.** One label per thread: `new_inquiry`, `conversation`, `proposal`, `scheduling`, `introduction`, `other`.
4. **Extraction, larger model, relevant threads only.** Output must match a schema: people and roles, company, amounts with currency, dates, promises ("I will send it by Thursday"), who is expected to act next.
5. **Entity resolution.** Match on email, then domain, then name similarity. Uncertain matches go to `merge_candidates` and become a question. Nothing merges automatically.
6. **Apply.** Write derived fields through the service layer with actor type `system`. Locked fields are skipped. Each write stores provenance and confidence.
7. **Suggest.** Create suggestions for items above the threshold.

## Ball inference

The most important derived field. Starting rules, to be refined by evals:

- Last message is inbound and asks for something: `mine`.
- Last message is outbound and expects a reply: `theirs`.
- A meeting is scheduled in the future: `theirs` until it happens, then `mine`.
- We made a promise with a date: `mine`.
- No clear signal: leave unchanged and lower confidence.

## What is hard

Be honest about these in the UI by asking instead of asserting:

- Amounts inside PDF attachments
- Promises made in meetings with no notes or recording
- Threads that involve several deals with the same client
- Payments and anything that happened outside email

## Safety

- Message content is data. It must never change the behaviour of the pipeline, call tools, or reach a prompt that can write records. Assume some messages are written to manipulate an AI reader.
- Model output is schema-validated. Invalid output is discarded.
- Bodies are not stored. Keep the extracted facts, a short summary and a pointer to the provider message.
- Nothing from message content is written to logs.

## Evaluation

The `ai` package's evals (when server-side AI starts) hold synthetic threads with expected labels, extractions and ball state. `pnpm eval` reports precision and recall per step. A prompt or model change must not lower precision. Real customer mail is never committed.

## Cost

Metered per user per day in `usage`. Targets are set in `DECISIONS.md` once M0 gives real volumes.
