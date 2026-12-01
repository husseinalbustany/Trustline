# Investigations and root cause analysis: specification

Status: proposed and taken as decided (the owner's standing rule: do not
stop to ask). Read `CLAUDE.md`, `README.md`, `docs/business-requirements.md`,
`incident-reporting.md`, `incident-safeguards-and-deadlines.md`,
`actions.md` and `modules-and-subscriptions.md` first.

This is the `investigations` module. It needs the incidents module
(`requiresAnyOf: ['incidents']`, already in `modules.ts`). Everything here
switches on and off with it.

Say "staff", "unit" and "the people we serve"; not "patient" or
"hospital", except in examples.

## What was asked

- **Module table:** "Investigation & RCA: find the real cause, not a person
  to blame. Investigation team, timeline, interviews, evidence, 5 Whys,
  fishbone diagram, contributing factors, action-strength check, RCA report
  with approval."
- **AI (later):** suggesting causes from the timeline, flagging weak
  actions such as "retrain staff", drafting the report.
- **Grouped investigations:** "one RCA for a pattern (12 falls in one ward)
  instead of 12 small reviews".
- **Accreditation:** sentinel-event RCA is evidence that JCI and CBAHI look
  for. Roadmap: Phase 2 (Professional).

The owner asked for a pilot: an investigation opened from an incident and
required for sentinel events; a team with a lead; a timeline; notes
(interviews, evidence references); 5 Whys; a fishbone; contributing
factors and root causes; recommendations that become actions, with a
warning when only weak ones are chosen; a final report approved with a
signature and printed as a PDF; several incidents in one investigation;
deadlines as a setting; notifications, audit, export coverage; a pack
section later.

## What exists today

- `investigations` is in `MODULES` with `built: false` and
  `requiresAnyOf: ['incidents']`; the web menu has an item with `phase: 2`.
- **Incidents** have a harm level, a sentinel flag (`is_sentinel`, set at
  triage), an owning unit, a handler, and a second sign-off to close a
  sentinel event or a death (`awaiting_sign_off`). Who sees an incident in
  full is `seenInFull()` (`incidents/visibility.ts`); the reporter's name
  only with `incidents.see_reporter`.
- **The actions engine** (`actions/`) takes sources by registration
  (`ActionSourceRules`), each with a column of its own on `actions`
  (`risk_id`, `assessment_id`), and tells a source when every open action
  is weaker (`allWeaker`).
- **The approval engine** routes a subject through steps by role or
  person, excludes those who prepared it, and records each decision; the
  database limits its subjects (`approval_routes_subject`,
  `approval_runs_subject_type`, `signatures_subject_type`).
- **Signatures** with the password or signing PIN; **the PDF renderer**
  (`document-pdf.md`), used by documents, packs and training certificates.
- **No file storage** for client content: evidence is a written reference.

## Decided (the recommendations taken)

1. **An investigation belongs to a unit:** the owning unit of the incident
   it was opened from (null for the whole organization). Reach and routes
   go by it.
2. **Permissions:** `investigations.view` (read the investigations of the
   units a grant covers) and `investigations.manage` (open, run and cancel
   them there; for the whole organization, the settings and routes). No
   separate approve permission: the approval route names roles that hold
   `investigations.manage`, and the people who prepared the report (its
   lead and team) never decide a step of it.
3. **Built-in roles:** Quality officer and Administrator get both;
   Department manager gets both over their unit; External reviewer gets
   `investigations.view` (read only), never the notes (see 8). Existing
   clients by migration, audited once.
4. **The team:** a lead (required, an active member of staff) and members.
   Being on the team gives the right to read the investigation and, while
   it is open, to write its analysis. It gives no right on the incidents
   beyond their own visibility.
5. **Incidents linked:** one investigation covers one or more incidents
   (a pattern, decision of the business document). An incident is in at
   most one open investigation. Linking needs `investigations.manage` over
   the investigation's unit and seeing the incident in full. The
   investigation never copies an incident's description, and never names
   its reporter: the page shows each linked incident as the reader may see
   it (reference always; the rest only to who sees it in full).
6. **Required for sentinel events:** an incident flagged sentinel cannot be
   closed (409 `investigation_required`) until an investigation that
   covers it is approved. The deadline starts when it was flagged.
   (As built: the closing itself is refused, outright or by the second
   sign-off; asking for the sign-off stays open. Only where the client has
   the investigations module and is not suspended. An investigation covering a sentinel event
   is never cancelled, and the sentinel event is never taken off it:
   security review 27, M6.)
7. **Deadlines, as settings:** a sentinel event's RCA within 45 days of the
   flag; any other within 60 days of opening (`sentinelDays`,
   `otherDays`). Reminders 7 days before and when overdue; managers told
   weekly of what is overdue.
8. **Notes** are of four kinds: interview, evidence, observation, meeting;
   each a text in one language, with an optional evidence reference (where
   the evidence is kept, by whom: "Camera log 12, held by Security"). No
   file upload until file storage exists. Notes are for the team and the
   managers; the report quotes what it needs. Just culture: the form warns
   against naming people, and the report has no field for names.
9. **The timeline:** entries with a moment (day and time, or day only), a
   text, and where it came from (statement, record, observation). Sorted by
   moment.
10. **5 Whys:** one or more chains, each a problem statement and up to 7
    whys in order; the last answer of a chain is offered as a root cause.
11. **The fishbone:** categories with causes. The starting categories,
    worded in the three languages: people, tasks and processes, equipment
    and supplies, environment, organization and management, communication,
    the person served. A team may add its own category.
12. **Contributing factors and root causes** are the causes (from the
    fishbone or a chain) the team marks as `contributing` or `root`; at
    least one root cause is needed to submit the report.
13. **Recommendations:** each with a text, a strength (stronger,
    intermediate, weaker, as `actions.md`), an optional place in the
    hierarchy of controls, the root causes it answers, a proposed owner and
    due day. "Make an action" creates it through the shared actions engine
    with source `investigation`. The page says when every recommendation
    and action is weaker ("training alone rarely prevents a repeat").
14. **The report:** a summary, the findings and the conclusions, with the
    timeline, the root causes, the contributing factors and the
    recommendations as they stand; submitted, its content is fixed and
    hashed, and goes through the approval route `investigation` (starting
    route: one approval step by the Quality officer role); each decision is
    signed. Returned, it can be changed and submitted again. Approved, the
    investigation is closed. Printed as a PDF by the shared renderer, in
    one language or two side by side.
15. **Statuses:** `open` → `in_review` (submitted) → `approved`; `cancelled`
    with a reason, except the only investigation of a sentinel event.
16. **References:** `INV-2026-00012`.
17. **Later:** the committee pack's section, AI suggestions, M&M reviews,
    attachments.

## Quality review 6 (as built)

- **I1, decision Q2:** the sentinel clock starts the day the event was
  reported, 45 calendar days (`sentinelDays`). An incident flagged after
  its investigation opened brings the investigation's deadline in at once.
  The sentinel deadline (`sentinelDueOn`) is never moved: lateness is judged
  against the earlier of it and the due day, and both are shown. When a
  sentinel RCA goes overdue, its managers are told at once, as well as in
  the week's count. A sentinel event with no investigation is announced to
  the managers `untrackedAlertDays` (7) after it was reported, and listed
  (`GET /investigations/sentinel-events`).
- **I2, decision Q5:** submitting needs a recommendation for each root
  cause, or a stated reason for none. A sentinel event's RCA also needs at
  least one stronger or intermediate action made, or a stated reason. Both
  reasons are in the content the approver signs. When every recommendation
  is of the weaker kind, the submitter acknowledges it.
- **I3:** the PDF shows the deadline evidence (the sentinel event's
  reported day, the due day, the first due day, the sentinel deadline, the
  approval date), the 5 Whys and the fishbone as lists, and each
  recommendation with its causes, owner and due date.
- **Decision Q6:** a client without the module sees, on a sentinel
  incident, that no RCA is tracked (`investigationNotTracked`).

## Pilot checklist

- **Somebody left to approve (I4).** Everyone who prepared a report is
  excluded from deciding it, and the starting route names the Quality
  officer role. A small hospital whose only Quality officer leads or writes
  the RCA gets 409 `no_assignee` with `reason: 'prepared'`. Before the pilot:
  name a second approver (another holder of `investigations.manage`, for
  example the medical director) in the route, or give the role to a second
  person.

## Data outline (not a schema)

Every table: `tenant_id`, `tenantIsolation()`, composite keys, grants in a
migration, `TenantDb.withTenant()` only, export coverage.

- `investigation_settings`: `sentinel_days` (45), `other_days` (60),
  `revision`.
- `investigations`: `reference`, `title` (Localized), `org_unit_id`,
  `lead_id`, `status`, `sentinel` (any linked incident flagged), `due_on`,
  `opened_by`, `opened_at`, `cancelled_*`, report fields (`summary`,
  `findings`, `conclusions`, Localized), `submitted_at`, `content_hash`,
  `approved_at`, `revision`.
- `investigation_members`: `investigation_id`, `user_id`, `role` (lead,
  member), added and removed (kept).
- `investigation_incidents`: `investigation_id`, `incident_id`, linked and
  unlinked by, at (kept).
- `investigation_timeline`: `at`, `at_precision` (day, minute), `text`,
  `source`, `position`, written by.
- `investigation_notes`: `kind`, `text`, `evidence_reference`, written by,
  at; corrected with a reason (the text only).
- `investigation_whys`: chains and their steps (`chain`, `position`,
  `question`, `answer`).
- `investigation_categories` and `investigation_causes`: the fishbone;
  causes with `classification` (none, contributing, root).
- `investigation_recommendations`: text, strength, hierarchy, cause ids,
  proposed owner and due day, `action_id` once made.
- `actions.investigation_id` and the source `investigation` (an engine
  change: one column, one enum value, one check).
- Notifications: `investigation_id`.

## API outline (under `/api/v1/investigations`, `@ForModule('investigations')`)

Lists `{ items, total }`; details carry `revision` and `moves`; 404 for
anything out of reach or of another client; 409 `stale_investigation`;
every write audited in its transaction.

| Route | Who |
|---|---|
| `GET /` (`status`, `unitId`, `mine`, `overdue`, `incidentId`, page) | readers |
| `POST /` `{ incidentIds, title, leadId, memberIds? }` | `investigations.manage` over the first incident's unit, seeing each incident in full |
| `GET /:id` | readers, team |
| `PATCH /:id` (title, lead, due day with a reason) | managers |
| `PUT /:id/members`, `POST /:id/incidents`, `DELETE /:id/incidents/:incidentId` | managers |
| `POST /:id/cancel` `{ reason }` | managers (409 `sentinel_needs_investigation`) |
| timeline, notes, whys, categories, causes, recommendations (CRUD while open) | team and managers |
| `POST /:id/recommendations/:rid/action` | managers (the engine's `create`) |
| `PATCH /:id/report`, `POST /:id/report/submit`, `/approve`, `/return` | team; approvers with a signature |
| `GET /:id/report.pdf` | readers |
| `GET /settings`, `PATCH /settings` | managers for the whole organization |

## Audit, notifications, export

- **Audit:** `investigation_opened`, `…_updated`, `…_members_changed`,
  `…_incident_linked`, `…_incident_unlinked`, `…_cancelled`,
  `…_entry_added` / `…_entry_changed` (timeline, notes, whys, causes; never
  the text), `…_recommendation_added`, `…_action_made`,
  `…_report_submitted`, `…_step_decided` (signature), `…_approved`,
  `…_returned`, `investigation_settings_changed`, a new area and module.
- **Notifications:** `investigation_team_added`, `investigation_due_soon`,
  `investigation_overdue`, `investigation_step_assigned` (emailed at once,
  compulsory, as approval steps), `investigation_decided`; a weekly count
  of overdue ones to managers. References only.
- **Export:** every table under `investigations/`.

## Order of build

1. Tables, permissions and roles, settings, open from incidents, team,
   linked incidents, list and detail, `built: true`.
2. The analysis: timeline, notes, 5 Whys, fishbone, causes classified.
3. Recommendations and actions (engine source `investigation`), the
   weak-actions warning.
4. The report, its approval with signatures, and its PDF.
5. Sentinel events: required, deadlines, reminders and notifications.
6. Later: pack section, AI.

Reviews: `security-reviewer` (steps 1, 4, 5), `bilingual-reviewer`
(wording, PDF), `quality-reviewer` at the end.
