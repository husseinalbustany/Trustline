# Calendar contract (5 December 2026)

One page that shows every upcoming and overdue date a person is allowed to
see, across modules. It is read-only: it links to the records and changes
nothing.

## API: `GET /calendar`

Query:
- `from`, `to`: ISO dates (YYYY-MM-DD) in the client's time zone. `to - from`
  is at most 62 days, else 400 `range_too_long`. `from <= to`, else 400.
- `scope`: `mine` (default) | `all`. `all` shows everything the caller can
  already read in each module. `mine` shows only items where the caller is
  the owner, performer, reviewer, assignee, attendee or person asked.
- `types`: optional comma list of the kinds below; unknown kind gives 400.
- `locale`: en | ar | fr, for titles.

Answer: `{ from, to, today, items: CalendarItem[], truncated: boolean }`.
Cap at 1000 items, ordered by date, then kind, then title; `truncated` if cut.

```ts
type CalendarItem = {
  kind: CalendarKind;
  id: string;          // the record's id (or occurrence id)
  date: string;        // YYYY-MM-DD, client time zone
  time?: string;       // HH:mm, client time zone: training sessions, and
                       // committee meetings that were given a time; else absent
  title: string;       // already picked for `locale` (pick())
  reference?: string;  // e.g. CHK-2026-0004, POL-12, ACT-…
  state: 'due' | 'overdue' | 'done' | 'scheduled';
  mine: boolean;       // the caller has a role in it
  path: string;        // web path without the /{lang} prefix, e.g. /compliance/checks/<id>
};
```

Kinds, only for modules the client subscribes to (as the evidence view
decides) and only through each module's own read rule (the same helpers the
PCI evidence view and the actions tracker use; never a weaker rule):
- `control_check`: occurrence due dates and review-due dates
- `policy_review`: the document's next review date
- `policy_acknowledgement`: the due date of the caller's own acknowledgement
  (mine), or a round's due date (all)
- `action`: action due dates
- `provider_review`: supplier review date; `provider_aoc`: AOC expiry
- `inventory_expiry`: key and certificate expiry
- `committee_meeting`: meeting date, and `time` when the meeting was given a
  time of day (`committee_meetings.starts_at_time`, migration 0153: a `time`
  with no zone, read on the client's clock like a training session's; null
  for a meeting with none, and then `time` is left out). This is the later
  schema change of security review 44, decision 2. The time is optional on
  `POST /committees/:id/meetings` and `PATCH /committees/meetings/:id` as
  `startsAtTime` (`HH:mm`, 24 hours, or null to clear), audited with the day,
  answered beside `meetingOn`, and part of what the chair signs when given.
- `training_session`: session date and time; `training_due`: the caller's
  own assignment due date
- `investigation_deadline`: investigation due dates
- `risk_review`: risk review dates

Rules:
- Tenant isolation: everything inside `TenantDb.withTenant()`.
- Permission: any signed-in staff member. External reviewers get 403.
  Each kind filters through its module's rule. A module the caller cannot
  read adds nothing; no error.
- No patient data in titles: incident and investigation titles use the
  reference and a safe title only, as their list screens do for that reader.
- Not audited (a read), like the dashboard.
- Tests: e2e with two hospitals, showing
  - isolation;
  - a reader without a module's permission sees none of its items;
  - `mine` vs `all`;
  - the range limits;
  - overdue marking;
  - the subscription filter.

## Web: `/[lang]/calendar`

- Shown in the sidebar for every staff member, under the dashboard. Wording
  is in the dictionaries only.
- The page header has today, previous/next, and a month/week/list switch.
  It defaults to month on wide screens and list on phones (under 640 px).
- Filters: Mine / Everything I can see (shown only when meaningful), plus
  checkboxes per kind, kept in the URL.
- A chosen day's items (a click, Enter or "+N more") open in a panel on the
  inline-end side. From 1536 px it sits beside the grid; below that it opens
  over the page as a drawer. Until a day is chosen the grid has the whole
  width, so chips stay readable at 1280 px.
- Month grid built with logical properties, so Arabic mirrors: Saturday or
  Sunday first, following the locale's week, via Intl. Each day shows up to 3
  chips with a "+N more" popover. The chip colour is per kind, with an icon,
  not colour alone. Overdue items get a red ring and the word "Overdue". Today
  is highlighted.
- The list view groups by day, with sticky day headings: "Overdue" first,
  then today, then the following days.
- Each item links to `path`. References and times sit in `<bdi>`.
- Empty and loading states, and errors, follow the existing UI components.
- The dashboard gets a small "Next 14 days" card linking to the calendar,
  showing the counts per kind from the same endpoint with `scope=mine`.
