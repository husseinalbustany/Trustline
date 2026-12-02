# Actions API contract, for the web

Spec: `docs/specs/actions.md` ("The actions module", "Incidents"). Engine:
`apps/api/src/actions/`. Errors are `{ code }` where named. 404 for anything
out of the caller's reach or of another client, never 403 for a record. Client
text is `{ en?, ar?, fr? }`. Every change sends the action's `revision`
(409 `stale_action`).

## Words

- **Source** (`sourceType`): `risk`, `assessment`, `incident`, `investigation`,
  `committee`, `standalone` (an improvement idea tied to no record).
- **Strength** (`strength`): `stronger` (changes the system or equipment),
  `intermediate` (a checklist, a standard way of working, more staff),
  `weaker` (a reminder, training alone, a policy alone). On screen: Strong,
  Intermediate, Weak.
- **Status** (`status`): `open`, `in_progress`, `completed`, `verified`,
  `cancelled`.
- **State** (filters and tabs): `overdue` (open or in progress, past its due
  day), `due_soon` (open or in progress, due within 7 days), `awaiting_check`
  (completed, effectiveness not checked yet), `check_required` (completed,
  and its effectiveness check is required: see Settings).
- **checkRequired** (on every action): its effectiveness check is required,
  set when it was made (a sentinel incident's, a High or Extreme risk's,
  while the setting is on). Show it beside `awaitingCheck`; verify as usual.
- **allWeaker:** every open action of a record is `weaker`: show "Training
  or reminders alone rarely stop this happening again" on the record's
  screen. Given by each record's actions answer and on an action's page
  (`source.allWeaker`).

## Who

- **Reads an action** in the tracker: its owner (while open, in progress or
  completed); whoever holds `actions.manage` over its unit (the whole
  organization's: a grant for the whole organization), with the actions
  module only; and whoever reads its source in its own module (a risk's
  readers, an incident's readers in full, a committee's, an investigation's).
- **Manages an action** (edit everything, cancel, reopen, check
  effectiveness): for a sourced action, its source's managers and owner as
  that module says (a risk: `risks.manage` over it and its owner; an
  incident: whoever may triage it and whoever it is assigned to); for a
  standalone action, `actions.manage` over its unit.
- **The action's owner** marks it in progress, moves its due day with a
  reason, and completes it with a note.
- **The effectiveness check** is never by the action's owner nor by whoever
  completed it (403 `same_person`).
- **An investigation's lead** is told of its actions but manages them only
  with `investigations.manage` (their `moves` say so).
- **While the subscription is suspended,** only `complete` goes through;
  every other change gives 403 `subscription_suspended` (and `moves` holds
  only `complete`).
- `moves` on every action says what the caller may do: `edit`, `complete`,
  `verify`, `cancel`, `reopen`. `editable`: `all` (a manager), `progress`
  (its owner: status and due day), or null.

## The tracker

All under `/api/v1/actions`. **Two parts:**

- **Core, whatever the client's modules:** `GET /actions?view=mine`,
  `GET /actions/:id`, `PATCH /actions/:id` and its moves (`complete`,
  `verify`, `cancel`, `reopen`), and `GET`/`PUT /actions/settings`. An
  action's owner and its source's managers and readers always open and work
  it: link a committee member's or an incident handler's action to
  `/actions/:id` even without the module, and show "My actions" from
  `view=mine`.
- **The actions module only** (404 without it): `GET /actions` with
  `view=unit`, `view=all` or no view, `GET /actions/counts`,
  `GET /actions/export`, `POST /actions` (standalone). Without the module,
  `actions.manage` over a unit does not reach that unit's actions: only
  ownership and the source's own rules do. Use `tenant.modules` from
  `/auth/me` to show the tracker's tabs, counts, export and "New action".

| Route | Who | Takes | Gives |
|---|---|---|---|
| `GET /actions` | signed in | query below | `{ items: ActionListItem[], total, page, pageSize, people, units }`; 404 without the module unless `view=mine` |
| `GET /actions/counts` | signed in | the same filters, `view` left out | `{ views: { mine, unit, all }, totals, states: { overdue, due_soon, awaiting_check, check_required, check_overdue }, effectiveness: { not_effective } }`: how many open (open or in progress) per tab, and per state over `all` with the filters |
| `GET /actions/mine/counts` (core: every client) | signed in | | `{ open, overdue, dueSoon }`: the caller's own open actions of every source, for the dashboard's "My tasks"; the list is `GET /actions?view=mine` |
| `GET /actions/export` | signed in | the same query, `locale?` | CSV (`text/csv`, attachment `actions-YYYY-MM-DD.csv`), at most 50,000 rows; audited as `actions_exported` |
| `POST /actions` | `actions.manage` over `orgUnitId` | `{ title, description?, ownerId, orgUnitId, dueOn, strength, hierarchy? }` | 201 `ActionDetail` (a standalone action); 400 `unknown_owner`, `unknown_unit`, `due_in_past`, `language_mismatch`; 403 `missing_permission` |
| `GET /actions/:id` | a reader of it | | `ActionDetail` |
| `PATCH /actions/:id` | its owner (progress, due day) or a manager | `{ revision, title?, description?, ownerId?, orgUnitId?, dueOn?, strength?, hierarchy?, status?: 'open'\|'in_progress', reason? }` (`reason` required with a new due day; `ownerId` reassigns) | `ActionDetail`; 400 `reason_required`, `due_in_past`; 403 `due_moved_once` (its owner has moved it once already: a manager moves it now), `due_move_overdue` (overdue: a manager moves it); 403 `unit_out_of_reach` (a new `orgUnitId` must be one the caller holds `actions.manage` over, or a sourced action's own source unit: offer only those in the unit picker); 409 `action_not_open`, `stale_action` |
| `POST /actions/:id/complete` | its owner or a manager | `{ revision, note, evidenceReference? }` (`evidenceReference`: 1–300 characters, where the evidence is kept) | `ActionDetail`, with `checkDueOn` (completion + the client's check days) |
| `POST /actions/:id/verify` | a manager, not its owner nor who completed it | `{ revision, outcome: 'effective'\|'not_effective', note?, next?: 'reopen'\|'follow_up'\|'nothing', followUp? }`; `followUp`: `{ title, description?, ownerId, orgUnitId?, dueOn, strength, hierarchy? }` | `ActionDetail` (reopened: status `open`, the check in `earlier`; followed up: the `verified` event's `details.followUpId` / `followUpReference`); 400 `note_required` (not effective needs a note), `next_not_allowed` (`next` with effective), `follow_up_required` (`next: 'follow_up'` and `followUp` go together), `next_required` (not effective, the action's `checkRequired` is true, and `next` is `'nothing'` or left out: offer only reopen or follow-up; quality review 7); with `'nothing'` (or none) on an action whose check was not required, the source's managers get `action_not_effective`; 403 `same_person`, `unit_out_of_reach` |
| `POST /actions/:id/cancel` | a manager | `{ revision, reason }` | `ActionDetail` |
| `POST /actions/:id/reopen` | a manager | `{ revision, reason }` | `ActionDetail` |
| `POST /actions/:id/corrections` (core) | a manager of the source (its `moves` include `reopen` or `cancel`; not the action's owner as such) | one of: `{ revision, field: 'completionNote'\|'verificationNote'\|'cancelReason', text }`; `{ revision, field: 'evidenceReference', text }` (1–300); `{ revision, field: 'title', text: Localized }`; `{ revision, field: 'description', text: Localized }`; `{ revision, field: 'note', noteId, text }` (a reason shown with a timeline entry: its `details.noteId`); **`{ revision, field: 'earlier', versionId, part: 'completionNote'\|'verificationNote'\|'cancelReason'\|'evidenceReference', text }`** (an earlier cycle, by its `versionId`) | `ActionDetail` (an earlier cycle corrected comes back with a new `versionId` and `corrected: true`); 400 for anything else; 403 `missing_permission`; 404 (a note or cycle of another action, or a cycle already replaced: reload); 409 `nothing_to_correct` (that part is empty), `stale_action` |

**Query of `GET /actions`** (all optional): `view=mine|unit|all` (default
`all`: everything the caller reads; `mine`: owned by the caller; `unit`: of
the caller's own unit and the units beneath it), `source=<sourceType>`,
`status=<status>`, `state=overdue|due_soon|awaiting_check|check_required|check_overdue`,
`effectiveness=effective|not_effective`, `ownerId`,
`orgUnitId` (with the units beneath it), `strength`, `dueMoved=true`,
`q` (reference or title), `reference` (one action by its exact reference,
`ACT-2026-00031`, in any case; 400 for anything not shaped so), `page` (1…),
`pageSize` (1–200, default 50). Order: overdue first, then by due day, then
reference.

**Command palette lookup:** `GET /actions?reference=act-2026-00031` gives
`{ items: [ActionListItem] }` with one item when the caller reads that
action, `items: []` otherwise (never a 404: the palette says "not found").
Open it at `/actions/:id`. `q=` also matches part of a reference or title.

**Committee and investigation actions** are worked through these routes
(`/actions/:id`, complete, verify and so on) under their source's own rules:
a committee's chair and `committees.manage` manage its actions; an
investigation's, as the investigations module registers them. They are read
by their owner, by the committee's members and readers (`committees.view`),
and by an investigation's team and readers.

**ActionListItem:** `{ id, reference, sourceType, source: { type, id,
reference } | null, title, ownerId, orgUnitId, dueOn, originalDueOn, dueMoved,
strength, hierarchy, status, effectiveness, overdue, awaitingCheck, checkRequired,
checkDueOn, checkOverdue, revision }`. `checkOverdue`: completed and past
its check day (show it as the check being late, red).
`people` and `units` map ids to names (`Localized`).

**ActionDetail:** the list item's fields and `description, completedAt,
completedBy, completionNote, evidenceReference, verifiedBy, verifiedAt,
verificationNote, cancelReason, createdBy, createdAt, editable, moves`, with:
- `source`: `{ type, id, reference, allWeaker } | null` (`null` for a
  standalone action; open the record at its own page: risk `/risks/:id`,
  incident `/incidents/:id`, assessment `/risks/assessments/:id`);
- `events`: `[{ id, kind, actorId, occurredAt, details, note }]`, oldest
  first. `kind`: `created` (`details.followUpOf`, `followUpOfReference` for a
  follow-up), `updated` (`details.<field>: { from, to }` for owner, unit,
  strength, hierarchy and status; `{ changed: true }` for title and
  description), `due_changed` (`details.from`, `to`, `byOwner`),
  `completed` (`details.checkDueOn`), `verified` (`details.outcome`, `next`,
  `followUpId`, `followUpReference`), `cancelled`, `reopened`,
  `text_corrected`. **`note`**: the reason typed with a due-day move or a
  reopening, `{ text, writtenBy, writtenAt, corrected }`, else null: show it
  under its entry (A2). Owners and units in `details` are named in
  `people` and `units`;
- **`earlier`**: a reopened action's earlier cycles, oldest first:
  `[{ status, completedAt, completedBy, completionNote, evidenceReference,
  checkDueOn, effectiveness, verifiedBy, verifiedAt, verificationNote,
  cancelReason, reopenedAt, reopenedBy, versionId, corrected }]`. `versionId` names the
  cycle for its correction ("Correct" on each part, security review 29, M1);
  `corrected`: a part of it was corrected since. After a reopening the action's
  own completion, check and cancellation fields are empty; show these
  under "Earlier", never as current (A4);
- `people`, `units`.

Text replaced by a correction is kept for the full data export only; no
route serves it.

Never the reporter of an incident, on an action or anywhere near it.

## Actions on incidents (module `incidents`)

Work without the actions module (an action belongs to its source's module).

| Route | Who | Takes | Gives |
|---|---|---|---|
| `GET /incidents/:id/actions` | whoever sees the incident in full | | `{ items: ActionView[], allWeaker, mayAdd, people, units }` |
| `POST /incidents/:id/actions` | whoever may triage the incident, or it is assigned to | `{ revision (the incident's), title, description?, ownerId, orgUnitId?, dueOn, strength, hierarchy? }` | 201 `ActionView` with `incidentRevision`; 403 `unit_out_of_reach`; 409 `stale_incident`; 409 `incident_closed` (a closed or rejected incident takes no new action) |
| `GET /incidents/actions/:actionId` | a reader of it | | `ActionDetail` |
| `PATCH /incidents/actions/:actionId`, `POST …/complete`, `…/verify`, `…/cancel`, `…/reopen` | as the tracker's | as the tracker's | `ActionDetail` |

`orgUnitId` left out: the department handling the incident, else where it
happened. **Closing an incident** whose actions are open is allowed (actions
often outlive it): the closure records how many were open
(`openActions` in its timeline entry), and the incident's actions answer lists
them.

## Settings (core)

| Route | Who | Takes | Gives |
|---|---|---|---|
| `GET /actions/settings` | signed in | | `{ reminderDays, escalateAfterDays, checkRequiredWhenSerious, checkDueDays, revision, mayChange }` (defaults 7, 14, true, 90; revision 0 until first saved) |
| `PUT /actions/settings` | `actions.manage` for the whole organization (else 403 `missing_permission`) | `{ revision, reminderDays?: 1–60, escalateAfterDays?: 1–90, checkRequiredWhenSerious?: boolean, checkDueDays?: 1–365 }`, at least one field | the settings as `GET`; 400 for anything else; 409 `stale_settings` (send the revision read) |

Disable the form unless `mayChange`. Audited as `action_settings_changed`
(`changes: { field: { from, to } }`, area `actions`; wording is in the
dictionaries).

- `reminderDays`: the due-soon reminder to the owner, this many days before
  the due day.
- `escalateAfterDays`: days overdue before the source's managers are told,
  and before an action counts in the weekly count below.
- `checkRequiredWhenSerious`: the effectiveness check is required of the
  actions of a sentinel incident, a sentinel event's investigation and a
  High or Extreme risk, from when it is on (actions already made keep their
  `checkRequired`). Name the bands as "the two highest bands" (language
  review 16, M9).
- `checkDueDays`: the effectiveness check is due this many days after
  completion; it is reminded, then escalated, as an action's due day is.

## Notifications

New kinds about an action (`actionId`, `data: { reference, sourceType,
sourceReference, serious, checkDueOn }`), of the action's source's module
as the other action kinds; wording in `notifications.kinds.*` (added):
- `action_check_due_soon`: the check is due within the reminder days, to
  whoever checks it (the source's owner, else its managers);
- `action_check_overdue`: the check is past its day, to the same;
- `action_check_escalated`: the check is past its day by the escalation
  days, to the source's managers.
- `action_not_effective`: a check found the action not effective and
  nothing more was chosen (only possible when its check was not required),
  to the source's managers; also emailed at once (immediate), and while
  suspended.

Open them at `/actions/:id`. `action_completed` now goes to whoever checks
the action (with `data.checkDueOn`), so it reaches managers when the source
has no owner.

`actions_overdue_digest`: once a week, to each holder of `actions.manage`
over units with actions more than `escalateAfterDays` overdue;
`data: { count, days }`; about no record (link it to
`/actions?state=overdue` when the client has the module, else no link). Also
emailed as the weekly digest, under the person's digest switch, as the
risks' and training's counts; held while suspended. Wording:
`notifications.kinds.actions_overdue_digest`. The email preferences screen's
"weekly" sentence (`notifications.preferences.weekly`) names only documents
today: it may want to mention overdue actions for managers.

The reminders (`action_due_soon`, `action_overdue`, `action_escalated`) and
this count reach clients without the actions module too, for committee and
incident actions.

## Where an action may be put (every route)

Making or moving an action, on any route (`POST /actions`, a risk's,
assessment's, incident's or investigation's actions, `PATCH` anywhere):
the unit must be one the caller holds `actions.manage` over, or the source's
own unit (left out: the source's unit). A committee's actions may go to any
unit (decided at signing). Otherwise 403 `unit_out_of_reach`. In a unit
picker, offer the source's unit and the units in the caller's
`actions.manage` reach.

## Measures

`actions.overdue` counts every action of every source (open or in progress
past its due day, over open ones), over what the reader may see. It is the
`actions` measure now (`module: 'actions'` in `/reports/measures`), shown to
whoever reads the risk register (with risks) or holds `actions.manage` over
the unit, for every client (committees are core, so every client has
actions). Its month-end snapshot is taken for every client.

**Against first due dates (decision Q1):** each month's and the current
figure's `details.againstFirstDue: { numerator, value }` is the same share
counted against the first due days, which nobody moves. Show it beside the
measure ("Against first due dates: 12.5%"). Months taken before this change
have none.

## The CSV (`GET /actions/export`)

Columns, in order: reference, title, source, source reference, owner, unit,
due date, first due date, strength, state, overdue, completed on, what was
done, where the evidence is kept, effectiveness check required, effectiveness check due date,
effectiveness, checked by, checked on. Headed in the language asked
("State" / «الحالة» / « État »).

## The committee pack's Actions section

A pack's `sections` may include `'actions'` (for a preparer who manages
actions or reads the risk register over the pack's scope). `content.actions`:

```
{
  bySource: [{ source, open, overdue, weaker, completed, verifiedEffective, verifiedNotEffective }],
  total: { open, overdue, weaker, completed, verifiedEffective, verifiedNotEffective, overduePercent: number | null },
  dueDaysMoved: number,
  checksToDo: number,                       // completed, check required, not yet verified
  overdue: [{ reference, source, dueOn }],  // the 20 oldest due
  overdueMore: number                       // how many more beyond those 20
}
```

`bySource` lists only sources with any figure; `source` is a `sourceType`.
`open` and `overdue` are as at the month's end; `completed` and the checks
are the month's. No titles, notes or names. The PDF renders it with its own
wording; its commentary key is `actions`, like the other sections.

## For the screens (Ziad, 1 December 2026)

- **`GET /actions/counts`** now also returns `totals: { mine, unit, all }`. Each counts every action of that tab, whatever its status, as the list shows them. `views` is unchanged and still counts open ones (open or in progress) only. Show `totals` on the tabs if they should match the list.
- **Action notifications** (`action_assigned`, `action_due_soon`, `action_overdue`, `action_escalated`, `action_completed`) now carry `data.sourceType`: `risk`, `assessment`, `incident`, `investigation`, `committee` or `standalone`. This sits beside `data.reference` and `data.sourceReference`. Link by it:
  - a committee action goes to `/committees/meetings/<meeting>` (or to the tracker);
  - a risk action goes to the risk.
- **People picker:** `GET /people?for=committee|action&search=&orgUnitId=` returns `{ items: [{ id, name, unit: { id, name } | null }], more }`.
  - It covers active staff only, sorted by name, at most 50 (`more: true` if there are more), and never includes an email.
  - **`for=action`:** the people of the units where the caller manages actions of any source (`actions.manage`, `risks.manage`, `incidents.triage` or `investigations.manage`, for the modules the client has). Everyone, for a grant to the whole organization.
  - **`for=committee`:** everyone, for holders of `committees.manage` and the chairs of an active committee.
  - **Errors:**
    - anyone else: 403 `missing_permission`;
    - a missing or unknown `for`: 400;
    - an unknown key: 400.
  - `search` matches the name in any language. `orgUnitId` narrows within that reach.
