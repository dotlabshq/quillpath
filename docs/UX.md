# UX specification

The reference is `prototype/index.html`. This document names what the prototype shows and what the real product must add.

## Layout

Top bar: brand, workspace switcher, search (opens the command palette), New deal, theme toggle, user menu.

Main column, two tabs:

- **Desk**: piles, day strip, teammates, Today strip
- **List**: table of all deals

Right column: the detail drawer for the selected deal. On narrow screens it becomes a sheet over the page.

A scope switch (Mine, Team) appears when the workspace has more than one member. It applies to both tabs.

## Desk

Three piles: **Mine** (in Team scope: **Ours**), **Theirs**, **Done**.

A sheet shows a colour stripe fixed per company, the name, days waiting, and in Team scope the owner's initial.

- Longest-waiting sheet is on top.
- Sheets yellow as they wait. Past 10 days the day count turns red.
- A pile shows 7 sheets; the rest collapse into a block whose height reflects the count. Click to expand.
- Sheets sit at a slight, stable angle and offset, so the pile looks like paper and each company keeps its place in memory.
- A sheet that just arrived drops in with a short animation.
- Empty Mine pile: "Your desk is clear." That is the reward. No confetti.

Done empties every Monday.

## Gestures

| Drag a sheet onto | Result |
|---|---|
| Another pile | Changes whose turn it is |
| A day in the day strip | Schedules a meeting, sets the next step, moves the sheet to Theirs |
| A teammate | Assigns the deal |

Every gesture has a non-drag equivalent in the drawer and in the command palette. Touch devices need swipe gestures; HTML drag and drop does not work there.

Not yet in the prototype: when scheduling, propose a free slot from the calendar instead of a fixed time.

## Today strip

One row per suggestion: coloured dot, company, one sentence, primary action, Later. Follow-ups can expand to show and edit the draft.

- At most 5. Fewer is better.
- Each can show its evidence.
- Accepting a follow-up moves the sheet to Theirs.
- When empty: "Done for today."

## List

Columns: company and contact (with owner avatar), stage, value, next step, last contact with a freshness dot. Click a header to sort. Stage tabs filter. A text filter narrows. 8 rows per page in the prototype; make it configurable.

Stage is changed from the pill menu in the row.

## Drawer

Company name and contact, editable in place. Stage as segmented buttons. Whose turn. Owner. A line explaining why the system chose this stage, or "Edited by hand" once a person changes it. Next step and value, editable. Company and contact details in a collapsed section, including the record's API ID. Quick actions: schedule a meeting, I spoke to them today, won, lost. Meeting brief when one exists. Notes input and timeline.

## Command palette

Ctrl or Cmd with K, or `/`. Finds deals and people. Runs commands on the selected deal: change stage, assign, schedule. Creates a deal from the typed text.

## Feedback rules

- No confirmation dialogs. Act, then show an Undo toast for 8 to 10 seconds.
- Colour is used for state only: stage pills, freshness, aging.
- Light and dark themes, both designed.
- Keyboard focus is always visible. Motion respects reduced-motion settings.

## Widget (later, mobile)

Shows the number of sheets in Mine, the age of the oldest, and the pile as thin bars in company colours. A menu-bar variant shows a stack icon that thickens as the pile grows. The design is in the prototype's right column.

## Deliberately absent

Settings pages, custom fields, pipeline configuration, dashboards, points and badges, a time-travel slider.
