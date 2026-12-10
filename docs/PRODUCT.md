# Product

## One sentence

quillpath shows a small service business whose turn it is on every piece of client work, keeps that picture current from email and calendar, and lets anyone move, schedule or hand off work with one gesture.

## Who it is for

- Agencies, consultancies and software studios of 1 to 10 people
- Solo professionals who will pay about 20 USD a month
- Global market, English first

Not for: enterprise sales teams, funded startups with dedicated sales staff, influencers (different channels and workflow; a possible later template).

## The problem

These businesses do not lose work because they lack a pipeline chart. They lose it because a reply was owed and forgotten, a proposal went quiet and nobody noticed, or nobody knew which teammate had it. Existing CRMs speak the language of sales teams and ask for data entry that never happens.

## What makes it different

Features such as automatic capture from mail, AI drafts and an MCP server are now standard in this category (our market notes are kept privately). quillpath does not compete on them. It competes on three things:

1. **The desk.** The home screen is a desk with three piles: Mine, Theirs, Done. Sheets age visibly. The state of the business is readable at a glance, without asking a chatbot. Chat recalls on demand; a visual shows you before you ask.
2. **Whose turn, not which stage.** The primary state of a deal is who must act next. Stage exists but is secondary.
3. **The language of service work.** Client, promise, next step, repeat work. No sales jargon.

## Core concepts

| Concept | Meaning |
|---|---|
| Deal | A piece of client work, from first contact to done |
| Ball | Who must act next: us (`mine`), the client (`theirs`), or nobody (`done`) |
| Owner | Which teammate is responsible |
| Stage | New, Talking, Proposal, Won, Lost |
| Sheet | A deal as it appears on the desk |
| Suggestion | A small proposed action with its evidence: send this follow-up, is this still alive, here is your meeting brief |
| Provenance | Where a derived fact came from and how confident we are |

## Principles

1. Zero required data entry. Mail and calendar fill the record.
2. Everything is editable in place. A human edit locks the field.
3. The system explains itself: every inference shows its evidence.
4. Undo instead of confirm.
5. Few suggestions, all of them good.
6. Gestures over menus: drag to a pile, a day, or a person.
7. Calm: the product should not need daily visits. A morning digest is enough for many users.
8. New capability arrives as a suggestion type or a drop target, not a new screen.

## Surfaces

- **Desk**: piles, day strip, teammates
- **List**: sortable, paged table of all deals
- **Drawer**: the selected deal, inline editing, timeline
- **Command palette**: search and actions from the keyboard
- **Today strip**: suggestions
- **Outside the app**: morning digest email, MCP in the user's own assistant, later a home-screen widget

## Game feel, not gamification

No points, badges or leaderboards. The interface itself should feel physical: sheets you pick up and drop, a pile that visibly shrinks, an empty desk as the reward.

## Non-goals for v1

Invoices and accounting, scoring and forecasting, configuration builders, non-email channels, time-travel view, fine-grained permissions. See the scope guard in `AGENTS.md`.

## Pricing hypothesis

- Solo: about 20 USD a month
- Workspace: flat price for a small team plus a usage allowance, not per seat
- A limited free tier (25 open deals, decided 2026-11-18)

Unvalidated. The closest competitor on price is well funded, so price is not the differentiator.

## Known risks

1. General assistants with mail access answer "who do I owe a reply" for free. The desk and the persistent state are the answer; they must be clearly better than asking.
2. Mail access is a large trust request. Start narrow.
3. Half of client communication is outside email. Manual capture must be very fast.
4. Extraction errors destroy trust quickly.
5. Solo users churn and resist paying for CRM.
6. Team use raises privacy questions about whose mail is visible.

Each is tracked in `OPEN_QUESTIONS.md`.
