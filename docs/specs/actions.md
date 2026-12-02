# Actions: specification

Status: the shared engine is built with the risks module (risk management,
step 4; see "Built" at the end). The actions module's own tracker is
proposed. Read `CLAUDE.md`, `README.md`, `docs/business-requirements.md`,
`modules-and-subscriptions.md` and `risk-management.md` ("Treatment and
actions", decisions 1 and 2) first.

Trustline's clients are any organization. Say "staff", "unit" and "the
people we serve"; not "patient" or "hospital", except in examples.

## What was asked

- **Business document:** "one tracker for every corrective and preventive
  action", with an "action-strength check", and the success measure
  "Overdue corrective actions: under 10% of open actions".
- **Risk management, decision 1 (decided):** actions are one shared
  capability, built once and used by every module. The risks module uses it
  from its first day; the actions module adds the tracker across every
  source. `actions.overdue` counts every action in the shared table, and is
  shown when the client has the actions module or the risks module.
- **Risk management, decision 2 (decided):** this spec is written before
  step 4 of that spec, and covers incidents' actions and effectiveness
  checks.

## Words used here

- **Action:** one task, with an owner and a due day, that corrects or
  prevents something. It always has a **source**: the record that called for
  it (a risk now; an incident, an investigation, a document or an assessment
  later), except an action of the tracker that is tied to no record.
- **Strength:** how much the action changes things, after the hierarchy of
  actions used in patient safety and in health and safety:
  - **stronger:** changes the system or the equipment (a barrier, a forcing
    function, a redesign);
  - **intermediate:** a checklist, a standard way of working, more staff;
  - **weaker:** a reminder, a warning, training alone, a new policy alone.
- **Effectiveness check:** a later look at whether a completed action did
  what it was for. Made by someone other than the action's owner.

## How it works

### One engine, no routes of its own

- **`apps/api/src/actions/`** holds the `actions` and `action_events`
  tables, the rules below, the reminders (`ActionCheck`) and the measure.
  Like the approval engine, it serves no routes: each module calls
  `ActionsService` in its own transaction, under its own module and
  permissions, and tells it:
  - the action's **source** (`risk` today);
  - who may **manage** actions of that source record (for a risk: whoever
    manages the risk, and its owner);
  - who **owns** the source record (for a risk: its owner), who is told when
    an action is overdue or completed and may check its effectiveness.
- **A source registers its rules** with the engine (`ActionSourceRules`):
  its module, its managers, its owner, its reference. The engine imports no
  module: modules import it.
- **Each source has a column of its own** on `actions` (`risk_id` today,
  `incident_id` later), each a composite key with the tenant, and a check
  that exactly the column of its `source_type` is set. So the database
  refuses an action pointing at another client's record, as every other
  link does. An action of the tracker with no source has none set.
- **Module rule:** an action belongs to the module of its source. A client
  with risks and without the actions module has everything it needs for its
  risks' actions; the actions of a source whose module is off are kept and
  shown again when it is back (`modules-and-subscriptions.md`).

### Each action

- a reference, `ACT-2026-00031` (`nextReference()`, prefix `ACT`), never
  reused;
- its source;
- a title (required, in the client's default language) and a description
  (any of the client's languages), per language;
- an owner (an active member of staff) and the unit responsible (null: the
  whole organization); by default the unit of its source;
- a due day on the client's calendar, and the first due day it was given
  (`original_due_on`), which never changes;
- a strength (required) and, optionally, its place in the hierarchy of
  controls (elimination, substitution, engineering, administrative,
  protective equipment);
- a status:
  - `open`;
  - `in_progress`;
  - `completed`, with a note of what was done (required: it is the
    evidence), who and when;
  - `verified`, after the effectiveness check, with its outcome
    (`effective` or `not_effective`), an optional note, who and when;
  - `cancelled`, with a reason.

### Rules

- **Moving a due day needs a reason.** The timeline keeps the old and new
  day; the reason is kept on the action as a note (`action_notes`), named
  in the timeline and the trail by its id (`noteId`), never copied there
  (security review 17, L5); `original_due_on` is kept, so the overdue
  figure cannot be improved quietly by moving dates.
- **Who does what** (the source says who manages; the engine applies it):

  | Who | May |
  |---|---|
  | A manager of the source (for a risk: `risks.manage` over its unit) | add actions; change everything; complete, verify, cancel and reopen |
  | The source's owner (a risk's owner) | the same |
  | The action's owner | mark it in progress; move its due day with a reason, once, and never once overdue; complete it with a note and an evidence reference |

- **Due days (decision Q1).** An action's owner moves its due day once, with
  a reason, and not once it is overdue (403 `due_moved_once`,
  `due_move_overdue`); after that a manager of the source moves it. The
  timeline marks an owner's move (`byOwner`). The measure is also shown
  against first due days (below).
- **Completing (decision Q4)** takes what was done (required) and an
  evidence reference (optional: a file number, a document reference; up to
  300 characters); file attachments come with file storage.
- **The effectiveness check** (quality review 6, A1; decision Q3) is made
  by the source's owner or a manager, never by the action's owner nor by
  whoever completed it (403 `same_person`: security review 17, L2), on a
  completed action:
  - it is due the client's check days (90 by default, Settings) after
    completion (`check_due_on`), reminded and escalated (Reminders);
  - whoever checks it is told when it is completed: the source's owner,
    or, where the source has no owner or its owner manages none of its
    actions (an improvement idea, an incident assigned to nobody, an
    investigation), its managers;
  - it is required (`checkRequired`) of the actions of a sentinel
    incident, a sentinel event's investigation and a High or Extreme risk,
    while the setting is on;
  - **not effective** needs a note (400 `note_required`), and may in the
    same call reopen the action (`next: 'reopen'`, the note its reason) or
    make a follow-up action of the same source (`next: 'follow_up'` with
    `followUp`), in the checked action's unit unless another is asked; the
    timeline links the two (`followUpId`, `followUpOf`). For a risk it also
    asks the source to look again (a prompt to re-rate it);
  - **nothing next** (`next: 'nothing'`, or left out) is refused when the
    check was required (400 `next_required`: it is reopened or followed
    up); otherwise the source's managers are told (`action_not_effective`,
    emailed at once), so that a failed action never ends unseen (quality
    review 7, decision 1).
- **Completing or verifying changes nothing else by itself.** A risk is
  re-rated by a person.
- **Reopening** (with a reason, kept as a note like a due day's) is from
  completed, verified or cancelled, back to `open`. What the cycle had (what
  was done, the evidence, the check and its note, the cancellation's reason,
  who and when) moves to the action's earlier cycles (`earlier`), shown as
  earlier; the next completion or check never overwrites it (A4).
- **Corrections:** a manager of the source corrects, at any status, what
  was written on an action: what was done, the evidence reference, the
  effectiveness note, the reason it was cancelled, its title and
  description, and a reason kept as a note (security reviews 15 and 17, L4
  and L5). Audited as `action_text_corrected` with the field's name (and
  the note's id), never the text. The text it replaced is kept, never
  destroyed (decision Q8), in `action_text_versions`: insert-only, in the
  full data export, and served by no route.
- **The timeline** gives each reason with its entry (a due day's, a
  reopening's, as it now reads, and whether it was corrected), and the from
  and to of an owner, unit or strength changed, with the names of the
  people and units it names (A2).
- **An action's owner reads it** (and its risk's summary) while it is open,
  in progress or completed, as the risk's visibility says (security review
  17, L6); not once verified or cancelled.
- **Stale saves:** every change sends the action's `revision` (409
  `stale_action`).
- **The strength check:** the source's screen says when every open action of
  it is weaker (`allWeaker`).
- **Nothing is deleted.** The application role cannot delete an action or an
  event; the database keeps `original_due_on`, the reference, the source and
  the author as they were made.

### Reminders (`ActionCheck`)

Every 15 minutes, beside the other checks, built as `PolicyCheck`: one
client at a time, short transactions, each reminder claimed once in
`action_reminders` (by kind, action and due day, so a new due day gives new
reminders), safe with any number of API processes, skipping clients without
the source's module, suspended by Trustline or cancelled. The reminders are
the engine's, not the actions module's: a client without the actions module
still has its committees' actions (core) and its incidents' actions reminded,
and its managers get the weekly count (tested in
`actions-reach-and-reminders.e2e-spec.ts`). Only standalone actions, which
are the module's own, wait for the module.

| Kind | When | To |
|---|---|---|
| `action_due_soon` | the client's reminder days (7 by default) before the due day | the action's owner |
| `action_overdue` | the day after the due day | the action's owner and the source's owner |
| `action_escalated` | the client's escalation days (14 by default) overdue | the managers of the source |
| `action_check_due_soon` | the client's reminder days before the check day | whoever checks it: the source's owner, else its managers; never the action's owner nor who completed it |
| `action_check_overdue` | the day after the check day | the same |
| `action_check_escalated` | the client's escalation days after the check day | the source's managers |
| `actions_overdue_digest` | once a week (ISO week), when any are past the escalation days | each holder of `actions.manage` over their units: how many, `{count, days}`; claimed in `action_digests`; in the app, and emailed as the weekly digest (as the risks' and training's counts) under the person's digest switch; held while suspended |

And, written by the engine in the change's transaction:

| Kind | When | To |
|---|---|---|
| `action_assigned` | someone is made an action's owner | that person |
| `action_completed` | completed, with its check day | whoever checks it (the source's owner, else its managers), and the source's owner |

Each carries the action's reference and the source's reference, and
`serious` as the source says (for a risk: its band High or Extreme); never a
title or a name. None is emailed at once: they reach the person through the
morning digest ("Actions due"). Nobody is told of their own action.

### "My actions" (built)

Every action a person owns that is open or in progress, due and overdue
first, with the reference, title and current band of the source, nothing
more. For every source, with or without the actions module (A3):
`GET /actions?view=mine` lists them and `GET /actions/mine/counts` says how
many are open, overdue and due within 7 days, for the dashboard's "My
tasks". The risks module's `GET /risks/mine` lists risk actions with the
risk's band.

### The measure

`actions.overdue` (defined in `apps/api/src/reports/measures.ts`, counted
live by `apps/api/src/actions/measures.ts`): open actions (open
or in progress) past their due day, as a share of open actions; target under
10%. Beside it, how many due days were moved, and the same share against
first due days (`againstFirstDue`, decision Q1), live and in every month's
snapshot from now on. Counted over the actions the
reader may see; the dashboard's `overdueActions` tile shows it, for a client
with the actions or the risks module. Without the actions module (quality
review 7), an incident's, investigation's and committee's actions count too,
where the reader's own reach over that source goes: incidents viewed or
triaged, investigations read, every committee read. The month-end snapshots come with
`reports-and-measures.md`.

## The actions module (built)

- **Every source at once** (migration `0103_action_sources`): `risk`,
  `assessment`, `incident`, `investigation`, `committee`, `standalone`, each
  with its column on `actions` (`committee_item_id` beside a committee's
  `committee_meeting_id`, as an assessment's row beside it); exactly that
  column set, none for `standalone`. The keys of the investigation's and
  the committee's columns come with their tables
  (migration `0106_action_source_foreign_keys`).
- **`ActionAccess`** (`actions/access.service.ts`): an action served by any
  module's route, whatever its source. Its caller is worked out from the
  source's registered rules (managers, owner); who reads it is the serving
  module's.
- **Working an action without the module.** An action's owner, and its
  source's managers and readers, open and work it whatever the client's
  modules: `GET /actions?view=mine`, `GET /actions/:id` and its changes
  (`PATCH`, `complete`, `verify`, `cancel`, `reopen`), and the settings, are
  core routes. The actions module gates the full tracker only: the views
  `unit` and `all` (404 without it), the counts, the CSV and standalone
  actions; and `actions.manage` over a unit reaches that unit's actions only
  with the module.
- **The tracker** (`/api/v1/actions`, `@ForModule('actions')` for the full
  tracker, `tracker/`):
  - **reads** an action: its owner while in hand (open, in progress,
    completed); `actions.manage` over its unit (an action of the whole
    organization: a grant for the whole organization), with the module; and
    whoever reads its source in its own module (a risk's readers, an
    incident's in full, a committee's, an investigation's). Only the sources
    whose module the client has (committees are core);
  - **filters:** view (`mine`, `unit`: the caller's unit and beneath, `all`),
    source, status, state (`overdue`, `due_soon` within 7 days,
    `awaiting_check`, `check_required`: completed with its check required),
    reference, owner, unit (and beneath), strength, moved due days,
    search; overdue first;
  - **tab counts**, a **CSV** (audited as `actions_exported`, never the
    search text), an action's page (its source with the strength check, its
    timeline) and its changes, as the source's module allows.
- **Security review 28.** A source's owner manages its actions on every
  route unless its rules say `ownerManages: false` (an investigation's lead
  is told, and manages only by `investigations.manage`); the signing chair
  of committee minutes does manage them, as on the committee's route. An
  action is made in, and moved to, only a unit the caller holds
  `actions.manage` over, or, for a sourced action, its source's unit; a
  committee's in any unit, its managers being the whole organization's
  (`anyUnit`). Otherwise 403 `unit_out_of_reach`, from the engine, so every
  route that makes or changes an action applies it. While the subscription is suspended, an action is
  only completed: edits, checks, cancelling, reopening and corrections give
  403 `subscription_suspended`.
- **Standalone actions** (source `standalone`): an improvement idea tied to
  no record, made with `actions.manage` over its unit, managed by its
  holders there.
- **The strength check:** a record whose open actions are all `weaker`
  says so (`allWeaker`) on its actions and on each action's page.
- **Decided, recommended:** no new permission: `actions.manage` (which the
  Quality officer and the Department manager hold) is the tracker's
  manager's right.

## Settings (built)

One row per client in `action_settings` (none: the defaults), at
`GET`/`PUT /actions/settings`, core routes. Anyone signed in reads them
(`mayChange` says whether they may change them); changing them needs
`actions.manage` for the whole organization (403 otherwise), the revision
read (409 `stale_settings`), and is audited as `action_settings_changed`
with each field's from and to.

| Setting | Default | Range |
|---|---|---|
| `reminderDays`: the due-soon reminder, days before the due day | 7 | 1 to 60 |
| `escalateAfterDays`: the escalation to the source's managers, and the weekly count to the unit's managers, days overdue | 14 | 1 to 90 |
| `checkRequiredWhenSerious`: an effectiveness check required of the actions of a sentinel incident or a sentinel event's investigation, and of a risk whose current band is High or Extreme | on | |
| `checkDueDays`: the effectiveness check is due this many days after completion (decision Q3) | 90 | 1 to 365 |

The check is required when the action is made (`actions.check_required`),
as its source then stood. It also becomes required of a record's open actions
(open or in progress) when the record becomes serious later (quality review
7), while the setting is on, each change audited (`action_check_required`):
an incident flagged a sentinel event, or linked to a sentinel event's
investigation (when it is linked, or when the investigation is opened); an
investigation that comes to cover a sentinel event. A later change of
setting, or a risk's band, does not change it. A completed action whose check is required is in the tracker's state
`check_required` and counted in the pack's "checks to do"; it is still
verified as any other. Every completed action has its check day; one past
it is in the state `check_overdue` (`checkOverdue` on each action, counted
in `states.check_overdue`).

## Incidents (built)

- **Source `incident`** (`incidents/incident-actions.service.ts`): column
  `incident_id`, a composite key; managers are whoever may triage it (over
  where it happened or the department handling it) and whoever it is
  assigned to, its "owner"; its unit is the department handling it, else
  where it happened. Its actions work under the incidents module, without
  the actions module: `GET`/`POST /incidents/:id/actions` (with `allWeaker`
  and `mayAdd`), and an action's page and changes under
  `/incidents/actions/:id`, for whoever sees the incident in full and the
  action's owner while it is in hand.
- **Closing an incident** whose actions are open is allowed: actions often
  outlive the incident. The closing entry of its timeline says how many were
  open (`openActions`), which its reporter is not shown; its actions answer
  lists them. A closed or rejected incident takes no new action (409
  `incident_closed`).
- **Who reported an incident** is never shown on an action or its
  notifications, as everywhere else.
- **The measure** (`actions.overdue`) counts every source's actions: those of
  a risk or an assessment under its unit, the others under their own; live,
  the others count where the reader manages actions. It is shown with the
  actions module too, to whoever manages actions over the unit. It is the
  `actions` measure (no longer the risks module's), shown to whoever reads
  the risk register (with risks) or manages actions over the unit, and its
  month-end snapshot is taken for every client, since every client has an
  action source (committees are core): from the client's `actions` module
  start, else its creation. Months already taken with the risks module are
  kept as they are.
- **The committee pack's Actions section** (`reports/packs/actions-section.ts`),
  for a preparer who manages actions or reads the risk register over the
  pack's scope: by source, the actions open at the month's end, overdue,
  open and weaker, completed in the month, checked effective and not
  effective; the total with the overdue share; the due days moved in the
  month; the completed actions whose required check is still to do; and the
  overdue ones (the 20 oldest, then how many more), by reference, source and
  due day only: never a title, a note or a name.

## Data outline

- `actions`: `reference`, `source_type`, `risk_id`, `title`, `description`,
  `owner_id`, `org_unit_id`, `due_on`, `original_due_on`, `strength`,
  `hierarchy`, `status`, `completed_at`, `completed_by`, `completion_note`,
  `effectiveness`, `verified_by`, `verified_at`, `verification_note`,
  `cancel_reason`, `created_by`, `created_at`, `updated_at`, `revision`.
- `action_events` (insert-only): `action_id`, `kind`, `actor_id`,
  `occurred_at`, `details` (from and to, and the id of the note holding the
  reason for a new due day or a reopening).
- `action_notes`: `action_id`, `kind` (`due_change_reason`,
  `reopen_reason`), `text`, `written_by`, `written_at`, `corrected_by`,
  `corrected_at`; inserted, and only its text corrected.
- `action_reminders` (insert-only claims): `kind`, `action_id`, `period`.
- `actions.check_required`: set when the action is made, and on its open
  actions when its record becomes serious later (quality review 7).
- `actions.check_due_on` (set on completion, cleared on reopening) and
  `actions.evidence_reference`; `action_settings.check_due_days`;
  `action_text_versions` (insert-only: what a correction replaced, and a
  reopened action's earlier cycles); new reminder kinds `check_due_soon`,
  `check_overdue`, `check_escalated` (migration `0115_action_follow_through`).
- `action_settings`: one row per client (migration `0111_action_settings`).
- `action_digests` (insert-only claims): `user_id`, `week`, once per person
  and week.

Each has `tenant_id`, `tenant_isolation`, composite keys and grants for
`trustline_app`.

## Audit

`action_created` (and, for a follow-up, the action it follows up),
`action_updated`, `action_due_changed` (from, to, the note's id, whether
its owner moved it), `action_completed` (its check day), `action_verified`
(outcome, what next, the follow-up's id),
`action_cancelled` (that a reason was given), `action_reopened` (the note's
id), `action_check_required` (the source and why: `incident_sentinel`,
`linked_to_sentinel_investigation`, `investigation_sentinel`), `action_text_corrected` (which field), `action_settings_changed` (each
field's from and to), `actions_exported`, in a new audit area of their
own, entity type `action`, worded in every language. Never the text people
wrote.

## Decisions taken

The recommendations of `risk-management.md` (decisions 1 and 2) are decided.
Taken here, and open to the business before the pilot:

1. **An action's owner moves its own due day once** with a reason, and
   never once it is overdue; after that a manager does (decision Q1 of
   quality review 6). Every move is audited, kept on the timeline and
   counted in "due days moved"; the measure is also shown against first
   due days.
2. **The effectiveness check is required** of the actions of a sentinel
   incident, a sentinel event's investigation and a High or Extreme risk,
   unless the client turns it off (Settings); offered for the others, and
   due for every completed action after the client's check days (decision
   Q3).
3. **Action notifications belong to the module of their source:** today all
   are the risks module's.
