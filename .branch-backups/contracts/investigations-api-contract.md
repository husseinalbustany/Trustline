# Investigations API contract, for the web (draft from the spec; filled in step by step)

Spec: `docs/specs/investigations.md`. All under `/api/v1/investigations`, module `investigations` (needs `incidents`). Errors are `{ code }` where named. 404 for anything out of the caller's reach or of another client. Client text is `{ en?, ar?, fr? }`. Every change sends the investigation's `revision` (409 `stale_investigation`).

## Permissions and who sees what

- `investigations.view`: read the investigations of the units a grant covers.
- `investigations.manage`: open, run, link incidents, change the team, cancel, make actions; for the whole organization, the settings.
- The **team** (lead and members) read the investigation and, while it is `open`, write its analysis (timeline, notes, whys, fishbone, causes, recommendations, report draft).
- Linked incidents show as the reader may see them: `{ id, reference, canOpen }` always; nothing else of an incident here. Never a reporter.
- Permission labels `investigations.view`, `investigations.manage` are in the three dictionaries under `admin.permissions`; audit actions under `audit.actions` (`investigation_opened`, `_updated`, `_members_changed`, `_incident_linked`, `_incident_unlinked`, `_cancelled`, `investigation_settings_changed`), area `investigations`, entity `investigation`.

## Step 1: investigations, team, linked incidents, settings

| Route | Who | Body / query | Answer |
|---|---|---|---|
| `GET /` | readers, team | `status=open\|in_review\|approved\|cancelled`, `unitId`, `mine=true`, `overdue=true`, `incidentId`, `page`, `pageSize` | `{ today, items: summary[], total }` |
| `POST /` | `investigations.manage` over the first incident's unit, seeing each incident in full | `{ incidentIds: uuid[] (1..50), title: Localized, leadId, memberIds?: uuid[] }` | 201 detail; 400 `unknown_incident`, `unknown_person`; 409 `already_investigated` (an incident in another open investigation) |
| `GET /:id` | readers, team | | detail |
| `PATCH /:id` | managers | `{ title?, leadId?, dueOn?, dueReason? (with dueOn), revision }` | detail |
| `PUT /:id/members` | managers | `{ memberIds, revision }` | detail |
| `POST /:id/incidents` | managers, seeing the incident in full | `{ incidentId, revision }` | detail; 409 `already_investigated` |
| `DELETE /:id/incidents/:incidentId` | managers | `?revision=` | detail; 409 `last_incident` |
| `POST /:id/cancel` | managers | `{ reason, revision }` | detail; 409 `sentinel_needs_investigation` |
| `GET /settings` | anyone with the module | | `{ sentinelDays, otherDays, revision }` |
| `PATCH /settings` | `investigations.manage` for the whole organization | `{ sentinelDays?, otherDays?, revision }` | settings |

Summary: `{ id, reference ('INV-YYYY-NNNNN'), title, orgUnitId, status, sentinel, dueOn, overdue, leadId, incidentCount, openedAt, revision }`.

Detail: summary plus `{ lead: { id, name, role: 'lead' } | null, members: { id, name }[], incidents: { id, reference, canOpen }[], openedBy, originalDueOn, cancelledAt, cancelReason? (team and managers only), manages, onTeam, moves: ('edit' | 'members' | 'link' | 'cancel' | 'analyse')[] }` (step 4 adds `submit`, `decide`).

Notes (built, step 1):
- The unit of an investigation is the unit where its first incident happened (`orgUnitId`).
- Due day: 60 days from opening (`otherDays`), or, when any covered incident is a sentinel event, 45 days (`sentinelDays`) from that incident's first triage (the flag). Linking a sentinel event can bring the due day earlier; it never moves later by itself.
- `PATCH /:id` with `leadId`: the old lead stays on the team as a member; the new lead leaves the members if they were one.
- An incident in a cancelled or approved investigation is free to be investigated again.
- `cancelReason` is plain text written by a manager, shown only to the team and managers.

## Step 2: the analysis (built)

Written by the **team and the managers** while the investigation is `open`; read by whoever reads the investigation. Each entry has its **own** `revision` (409 `stale_entry`), so team members writing different entries do not collide; the investigation's `revision` is not used here. Errors common to every write: 404 (investigation or entry out of reach, or another client's), 403 `not_on_team` (a reader who is neither on the team nor a manager), 409 `not_open` (submitted, approved or cancelled), 400 `unsupported_language`.

| Route | Body | Answer |
|---|---|---|
| `GET /:id/analysis` | | analysis (below) |
| `POST /:id/timeline` | `{ moment, text: Localized (multi-line, ≤2000), source: 'statement' \| 'record' \| 'observation' }` | 201 `{ id, revision: 1 }`; 400 `in_future` |
| `PATCH /:id/timeline/:entryId` | `{ moment?, text?, source?, revision }` | `{ id, revision }` |
| `POST /:id/notes` | `{ kind: 'interview' \| 'evidence' \| 'observation' \| 'meeting', text: Localized with exactly ONE language (≤10000, multi-line), evidenceReference?: string (one line, ≤500) \| null }` | 201 `{ id, revision }` |
| `PATCH /:id/notes/:entryId` (a correction) | `{ text?, evidenceReference?, reason (1..2000, required), revision }` | `{ id, revision }` |
| `POST /:id/whys` | `{ problem: Localized, whys: Localized[] (1..7, in order) }` | 201 `{ id, revision }` |
| `PATCH /:id/whys/:entryId` | `{ problem?, whys?, revision }` (whys replaced as a whole) | `{ id, revision }` |
| `POST /:id/categories` | `{ name: Localized (one line, ≤200) }` | 201 `{ id, revision }` |
| `PATCH /:id/categories/:entryId` | `{ name, revision }` | `{ id, revision }`; 409 `starting_category` (a starting one cannot be renamed) |
| `POST /:id/causes` | `{ text: Localized, categoryId?: uuid \| null, chainId?: uuid \| null, classification?: 'none' \| 'contributing' \| 'root' (default none) }` | 201 `{ id, revision }`; 400 `unknown_category`, `unknown_chain` |
| `PATCH /:id/causes/:entryId` | `{ text?, categoryId? (null to take out), chainId? (null), classification?, revision }` | `{ id, revision }` |
| `DELETE /:id/{timeline\|notes\|whys\|categories\|causes}/:entryId?revision=` | | `{ removed: true }`; 409 `in_use` (a category or chain with a cause under it; from step 3, a cause a recommendation answers) |

`moment` is `{ precision: 'day', on: 'YYYY-MM-DD' }` (the client's calendar day) or `{ precision: 'minute', at: ISO date-time with offset }`. Not in the future (400 `in_future`).

Analysis:
```
{
  revision,             // the investigation's
  canWrite,             // team or manager, and open
  timeline: { id, at, on, precision: 'day'|'minute', text, source, writtenBy: { id, name } | null, writtenAt, revision }[],   // sorted by moment
  notes: null | { id, kind, text, evidenceReference, writtenBy, writtenAt, correctedAt, correctedBy: { id, name } | null, correctionReason, revision }[],  // null for readers off the team who do not manage it
  chains: { id, problem, whys: Localized[], position, writtenBy, writtenAt, revision }[],
  categories: { id, code: 'people'|'tasks'|'equipment'|'environment'|'organization'|'communication'|'person_served' | null, name: Localized | null, position, revision }[],
  causes: { id, text, categoryId, chainId, classification, writtenBy, writtenAt, revision }[],
  rootCauses: number, contributingFactors: number
}
```

Notes for the web:
- **Starting categories** are created with every investigation (and given to those opened before this step). They have a `code` and `name: null`: word them from the dictionary (suggested keys `investigations.categories.<code>`: People; Tasks and processes; Equipment and supplies; Environment; Organization and management; Communication; The person served). The team's own have `name` and `code: null`.
- A **note** is in one language, any of the client's languages (not necessarily the default): send `{ ar: '...' }` alone. The form should warn against naming people (just culture, decision 8).
- "Offer the last why as a root cause" (decision 10) is the web's: post a cause with `chainId` and the last why's text, `classification: 'root'`.
- Text of entries is never written to the audit trail: only the kind of entry and its id. New audit actions: `investigation_entry_added`, `investigation_entry_changed`, `investigation_entry_removed` (and those of steps 3 to 5, all already in the dictionaries).
- The `analyse` move on the detail says the caller may write the analysis.

## Step 3: recommendations and actions (built)

Recommendations are written by the **team and managers** while `open` (same errors as the analysis: 403 `not_on_team`, 409 `not_open`, 409 `stale_entry` on the recommendation's own `revision`). An action is made by a **manager** (`investigations.manage` over the unit) while the investigation is not cancelled (open, in review or approved).

| Route | Body | Answer |
|---|---|---|
| `GET /:id/recommendations` | | `{ revision, items: recommendation[], actions: action[], summary: { open, overdue, allWeaker }, weakOnly, canWrite, canMakeActions }` |
| `POST /:id/recommendations` | `{ text: Localized (multi-line, ≤2000), strength: 'stronger'\|'intermediate'\|'weaker', hierarchy?: 'elimination'\|'substitution'\|'engineering'\|'administrative'\|'protective_equipment' \| null, causeIds: uuid[] (1..50), proposedOwnerId?: uuid \| null, proposedDueOn?: 'YYYY-MM-DD' \| null }` | 201 `{ id, revision: 1, weakOnly }`; 400 `unknown_cause` (not a standing cause of this investigation classified `root` or `contributing`), `unknown_person`, `due_in_past` |
| `PATCH /:id/recommendations/:rid` | any of the above, `revision` | `{ id, revision, weakOnly }`; 409 `action_made` |
| `DELETE /:id/recommendations/:rid?revision=` | | `{ removed: true, weakOnly }`; 409 `action_made` |
| `POST /:id/recommendations/:rid/action` | `{ title: Localized (one line, ≤300), description?: Localized \| null, ownerId?, dueOn?, orgUnitId?: uuid \| null, strength?, hierarchy?, revision (the recommendation's) }` | 201 `{ recommendation: { id, revision, actionId }, action, weakOnly }`; 403 for non-managers; 400 `owner_required`, `due_required` (when neither given nor proposed), and the engine's (`unknown_owner`, `language_mismatch`, due in past...); 409 `action_made`, `not_open` (cancelled) |

Recommendation: `{ id, text, strength, hierarchy, proposedOwnerId, proposedOwner: { id, name } | null, proposedDueOn, actionId, position, revision, causeIds: uuid[] }`.

`weakOnly` is THE warning of decision 13: true when there is at least one recommendation standing or open action, and every one of them is `weaker`. Show "training alone rarely prevents a repeat" (wording is the web's). `summary.allWeaker` is the engine's own (open actions only), as on a risk.

The action made takes, unless given: owner = proposed owner, due day = proposed due day, strength and hierarchy = the recommendation's, unit = the investigation's. Its source is `investigation` (`sourceType: 'investigation'`, `investigationId`), reference `ACT-YYYY-NNNNN`; the owner is told by the engine (`action_assigned`).

### Working an investigation's actions (as a risk's actions)

Seen by the action's **owner** and by whoever reads the investigation (404 otherwise). The engine's `moves` say what the caller may do; managers of the investigation's unit manage its actions; the lead gets no extra right by being lead.

| Route | Body |
|---|---|
| `GET /actions/:actionId` | → action view + `{ investigation: { id, reference, title? (only if the caller reads the investigation) }, events, people: { [userId]: name } }` |
| `PATCH /actions/:actionId` | the engine's `updateActionSchema` (owner: status, dueOn with reason; managers: anything) |
| `POST /actions/:actionId/complete` | `{ revision, note }` (open while suspended) |
| `POST /actions/:actionId/verify` | `{ revision, outcome: 'effective'\|'not_effective', note? }` (never the owner nor who completed it) |
| `POST /actions/:actionId/cancel`, `/reopen` | `{ revision, reason }` |
| `POST /actions/:actionId/corrections` | as on a risk's action |

All under `/api/v1/investigations/actions/...`.

## Step 4: the report, its approval, the PDF (built)

Statuses: `open` → (submit) `in_review` → (last step approved) `approved`; a return puts it back to `open`. Detail `moves` now also has `submit` (team or manager, while open; the report page says whether it can be submitted now: `canSubmit`, `missing`).

| Route | Who | Body / query | Answer |
|---|---|---|---|
| `GET /:id/report` | readers, team | | report view (below) |
| `PATCH /:id/report` | team, managers, while open | `{ summary?, findings?, conclusions?: Localized (multi-line, ≤20000) \| null, revision (the investigation's) }` | `{ revision, changed: string[] }`; 409 `stale_investigation`, `not_open`; 403 `not_on_team` |
| `POST /:id/report/submit` | team, managers, while open | `{ revision }` | detail (status `in_review`); 409 `report_incomplete` with `missing: ('summary'\|'findings'\|'conclusions'\|'root_cause')[]`, `no_route`, `no_assignee` (`position`) |
| `POST /:id/report/approve` | `investigations.manage`; an assignee of the current step who did not prepare it | `{ revision, password, comment? }` | detail; 403 `not_assignee`, `same_person`; 409 `not_current_step`, `not_in_review`, `stale_investigation`; the password errors of other signatures |
| `POST /:id/report/return` | same | `{ revision, password, comment (required) }` | detail (status `open`) |
| `GET /:id/report/pdf` | readers, team | `?locale=en&second=ar` (both optional; client's languages; not the same twice) | `application/pdf`, header `X-Content-SHA256`; 409 `not_submitted`; 400 `language_mismatch` (`field`) |
| `GET /settings/route` | `investigations.manage` | | `{ id, name, active, revision, steps: { position, kind: 'review'\|'approve', roleId, roleName, userId, userName, dueInDays }[] } \| null` |
| `PUT /settings/route` | `investigations.manage` for the whole organization | `{ name?, steps: { kind, roleId? \| userId?, dueInDays (1..365) }[] (1..10), revision? (the route's) }` | the route; 400 `last_step_must_approve`, `role_cannot_approve`, `user_cannot_approve`, `unknown_role`, `same_person_in_two_steps`; 409 `stale_route` |

Report view:
```
{
  revision, status, approvedAt,
  draft: { summary, findings, conclusions },
  canEdit, canSubmit, missing: string[],
  canDecide: boolean, decisionBlocked: 'not_assignee' | 'not_current_step' | 'same_person' | null,
  current: { id, number, status: 'in_review'|'approved', contentHash, content } | null,   // the latest submission not returned
  submissions: { id, number, status: 'in_review'|'approved'|'returned', contentHash, submittedAt, submittedBy: {id,name}|null, decidedAt,
                 steps: { position, kind, status: 'waiting'|'pending'|'approved'|'returned'|'skipped', assigneeRoleId, assigneeUserId, dueAt, decidedBy: {id,name}|null, decidedAt, comment, signatureId }[] }[]   // newest first
}
```
`content` (fixed at submission, hashed): `{ reference, title, orgUnitId, sentinel, openedOn, incidents: {id, reference}[], team: { lead: {id,name}, members: {id,name}[] }, summary, findings, conclusions, timeline: {id, at, on, precision, text, source}[], rootCauses / contributingFactors: { id, text, category: { code, name } | null }[], recommendations: { id, text, strength, hierarchy, causeIds, action: {id, reference} | null }[], weakOnly }`. Never a note, an incident's text or a reporter.

Who decides: the starting route is one `approve` step by the Quality officer role (every client, by migration and at provisioning). Nobody who prepared the report decides a step: its lead and members as submitted, and whoever submitted it; each step by a different person. Every decision is signed (password or signing PIN, as other signatures): approve = `investigation_report_approved` (`reviewed` on a review step), return = `investigation_report_returned`, over the content as submitted (`contentHash`). The PDF is the latest report in review (marked "Not approved" across it) or approved, with its decisions and fingerprint, A4 portrait, or landscape with two languages side by side section by section. Its words are the API's (`report-pdf.ts`), including the starting categories' names.

## Step 5: sentinel events, deadlines, notifications (built)

- **Sentinel requirement:** where the client has the investigations module (and is not suspended: then incident work goes on to its sign-off, and reports cannot be decided), an incident flagged sentinel is not **closed** (outright or by the second sign-off: `POST /incidents/:id/status` to `closed`) until an investigation covering it is approved: 409 `investigation_required`. Asking for the sign-off (`awaiting_sign_off`) stays open. The incident page should say why (wording is the web's). Without the module, nothing changes.
- **Security review 27, M6:** an investigation covering a sentinel event is never cancelled (judged from its incidents now, so one flagged after opening counts; `moves` omits `cancel`), and a sentinel event is never taken off it (`DELETE /:id/incidents/:incidentId` → 409 `sentinel_needs_investigation`). Detail `sentinel` is true when any covered incident is flagged now.
- **Security review 27, L1:** the reason for moving a due day is kept (`investigation_due_changes`); the audit entry `investigation_updated` names it (`noteId`). No new route.
- **Reminders** (a check every 15 minutes): the team (lead and members) gets `investigation_due_soon` once when the due day is 7 days away or less, and `investigation_overdue` once when it has passed (again if the due day is moved). Each holder of `investigations.manage` gets, once a week, `investigations_overdue_digest` with `data.overdue` (count in their reach), also emailed as a weekly email.
- **Notifications** (`GET /notifications` items now have `investigation: { id } | null`; the reference is `data.reference`, `data.serious` = sentinel):
  - `investigation_team_added` (opened, members added, made lead),
  - `investigation_due_soon`, `investigation_overdue` (`data.dueOn`),
  - `investigation_step_assigned` (`data.position`, `data.step`: emailed at once, cannot be switched off by an assignee, like other approval steps),
  - `investigation_decided` (`data.outcome: 'approved' | 'returned'`, to the team and the submitter),
  - `investigations_overdue_digest` (no investigation; `data.overdue`; link to `/investigations?overdue=true`).
  The three dictionaries have sentences for these under `notifications.kinds` (`investigation_decided` by `outcome`, with `other`; `{date}` should be `data.dueOn`). `web/src/lib/notifications.ts` needs `investigation_decided: "outcome"` in `detailOf`, and the link for `investigation` items: `/investigations/:id` (Maya's).
- **For other modules:** `InvestigationsService.readsInvestigation(tx, auth, id)` says whether the caller reads an investigation (team, or `investigations.view`/`manage` over its unit), for the actions tracker.

## Security review 28 (built)

- **The sentinel flag is remembered (M1).** An incident once flagged sentinel counts as one for the investigation rule (closing, cancel, taking it off an investigation) even after triage takes the flag off. Only a **release** lifts it:
  - `POST /incidents/:id/sentinel-release` `{ reason (1..2000), revision (the incident's) }`, with `incidents.sign_off` over the incident, by someone other than whoever took the flag off. It answers the incident detail. Errors: 409 `still_flagged` (still flagged: take the flag off at triage first), 409 `not_flagged` (nothing to release), 403 `same_person`, 403 `missing_permission`, 409 stale revision as other incident moves.
  - Audited as `incident_sentinel_released` (in the three dictionaries).
  - The incident page should offer "Release the sentinel requirement" when the flag is off but the requirement still holds. Step 3 of the next task puts `required` on the incident view (below); until then a 409 `investigation_required` on closing an incident that is no longer flagged means a release is needed.
- **Who prepared a report decides no step of it (M2).** Excluded now: everyone ever on the team (removed members too), anyone who wrote, changed or took off an analysis entry or a recommendation, or saved the draft, and the submitter. The list is kept on the report as submitted. `decisionBlocked: 'same_person'` covers them.
- **L5:** `GET /:id/report` returns `draft: null` to readers who are neither on the team nor managers; they read `current` (the submitted content).
- **L3:** a corrected note's earlier text is kept (not shown in the API yet).
- **L6:** an action's owner reads `GET /investigations/actions/:id` only while it is open, in progress or completed; after that, only if they read the investigation.

## Quality review 6 (built): what changes for the screens

**Sentinel deadlines (I1, decision Q2)**
- The clock starts the day the sentinel event was **reported**, not triaged: `sentinelDays` (45) from that day.
- Detail and list items have **`sentinelDueOn`** (day or null): the sentinel deadline, which never moves.
  - Show it beside `dueOn` and `originalDueOn`.
  - `overdue` is now true when either `dueOn` or `sentinelDueOn` has passed. A manager moving `dueOn` later does not clear a passed sentinel deadline.
  - `?overdue=true` filters the same way.
- When an incident is flagged sentinel after its investigation opened, the investigation becomes `sentinel: true` at once. `sentinelDueOn` is set and `dueOn` is brought in to it if later.
- **`GET /investigations/sentinel-events`** lists the sentinel events in the caller's investigations reach that have no approved investigation:
  ```
  { today, items: { incident: { id, reference, canOpen }, reportedOn, deadline, pastDeadline, investigation: { id, reference, status } | null }[], total }
  ```
  The earliest deadline comes first. A caller with no investigations rights gets an empty list.
- **Settings:** `GET`/`PATCH /investigations/settings` also carry `untrackedAlertDays` (1..90, default 7).
- **New notification `sentinel_without_investigation`**, about the incident (`incident: { id, reference, canOpen }`, `data: { reference, days }`).
  - It goes to those who manage investigations over the incident's unit, once, `untrackedAlertDays` after a sentinel event was reported with no investigation.
  - Its sentence is still to add to `notifications.kinds` (Omar). Suggestion: "Sentinel event {reference} has no investigation after {days} days." / «الحدث الجسيم {reference}: لا تحقيق بعد {days} من الأيام.» / « Événement sentinelle {reference} : aucune enquête après {days} jours. ».
- `investigation_overdue` of a sentinel RCA now also goes to its managers at once, with `data.sentinelDueOn`.

**What submitting needs (I2, decision Q5)**
- `PATCH /:id/report` also takes `noRecommendationReason` and `noStrongActionReason` (Localized, multi-line, ≤2000, or null). The draft returns them.
- `missing` may now hold:
  - `recommendation_for_root_cause`: a root cause has no recommendation answering it, and no `noRecommendationReason` is given;
  - `strong_action`: a sentinel event's RCA has no stronger or intermediate action made from it, and no `noStrongActionReason` is given.
- The report view has `weakOnly` (true, false, or null for readers). When it is true, submitting needs `{ revision, acknowledgeWeakOnly: true }`; otherwise the answer is 409 `weak_only_unacknowledged`. Show the acknowledgement as a checkbox.
- Both reasons and the acknowledgement are part of the content the approver signs, and they print in the PDF.

**PDF (I3, language reviews 16 and 17):**
- The header now carries the sentinel event's reported day, the due date, the first due date, the sentinel deadline and the approval date.
- The 5 Whys and the fishbone print as lists.
- Each recommendation prints with the causes it answers, its owner and its due date (the action's once made, else the proposed ones).
- Fixes: words no longer break mid-letter, free text has its own direction, terms match the screens, and the fingerprint is printed in each language.

**No approver left (I4):** 409 `no_assignee` now also carries:
- `reason`: `'prepared'` (the step's only eligible people prepared the report), `'none_eligible'` (nobody holds what the step names) or `'not_enough_people'` (each step needs its own person, and there are too few);
- `eligible`: a count.

Show the reason, and for `prepared` suggest naming a second approver in the route settings.

**No module (decision Q6):** the incident view has **`investigationNotTracked`**: true on a sentinel event, for readers of the whole incident, where the client has no investigations module. Show "No RCA is tracked for this sentinel event". `sentinelReleasable` is now false without the module.

## List filters, names, lookup by reference, route roles (built)

- `GET /investigations` also takes:
  - `sentinel=true|false`;
  - `leadId=<uuid>` (400 if not a uuid);
  - `reference=<text, ≤40>`: an exact match within what the caller reads. The answer is `{ items: [one], total: 1 }` or `{ items: [], total: 0 }`, never 404. Use this for the palette.
- Each list item also has `lead: { id, name }` and `unit: { id, name } | null` (null means the whole organization), so the names show without the people picker.
- `GET /investigations/settings/route/roles` (`investigations.manage`): `{ items: { id, name }[] }`, the roles that hold `investigations.manage`, which a step of the approval route may name.

## Fixed: the list's `incidentCount`

`GET /investigations` now counts the incidents each investigation covers, matching the detail. It was always 0 before.

## The incident page (built)

`GET /api/v1/incidents/:id` (and every answer that returns an incident's detail) now carries:

```
investigation: { id, reference, status: 'open'|'in_review'|'approved', canOpen: boolean } | null,
investigationRequired: boolean,
canOpenInvestigation: boolean,
sentinelReleasable: boolean
```

- Filled in only for readers who see the whole incident (`access: 'full'`), and only where the client has the investigations module. For everyone else, and for reporters and follow-up-code readers, the values are `null` / `false`.
- `investigation`: the latest investigation covering the incident that is not cancelled. The reference and status are shown even when `canOpen` is false; `canOpen` means the reader reads the investigation, so a link to `/investigations/:id` will work.
- `investigationRequired`: true while closing the incident would be refused with 409 `investigation_required`. That is a sentinel event, judged by the remembered flag (security review 28), with no approved investigation covering it. It is false while the client is suspended. Show "Investigation required".
- `canOpenInvestigation`: the reader manages investigations over the incident's unit and no investigation is open or in review on it. Show "Open an investigation": `POST /investigations` with `incidentIds: [id]`. The server still checks that the reader sees the incident in full.
- `sentinelReleasable`: the flag was taken off at triage but its memory still holds. Show "Release the sentinel requirement": `POST /incidents/:id/sentinel-release` `{ reason, revision }`, for someone with `incidents.sign_off` other than whoever took the flag off (see "Security review 28").

## Measures, the committee pack, the export (built)

**Measures** come through the Reports API like the others (`GET /reports/measures`, the CSV export, month-end snapshots, corrections). Module: `investigations`. Words for the web are in the dictionaries under `reports.measures.<code>` (`name`, `help`).

| Code | Value | Target | Counted under |
|---|---|---|---|
| `investigations.on_time` | percent: of the investigations approved in the month, and those due in it (due day passed) not approved by then, the share approved by their due day. Cancelled ones are left out. `details: { approved, late }` | 90, `at_least` | the investigation's unit (`unitBasis: 'investigation_unit'`) |
| `investigations.overdue` | count: at the month's end, open or in-review investigations past their due day. `denominator`: those open | 0, `at_most` | the investigation's unit |
| `investigations.sentinel_on_time` | percent: of the sentinel events (by the remembered flag) whose deadline (flag day + `sentinelDays`) fell in the month, the share covered by an investigation approved by then | 100, `at_least` | where the incident happened (`occurred_in`) |

Who sees them: `reports.view` over the scope, plus `investigations.view` or `.manage` over it; for `sentinel_on_time`, `incidents.view` or `.triage` too. Without the module, none.

**Committee pack:** a new section `investigations`, in `PACK_SECTIONS` after `actions`. A preparer gets it when they read investigations over the pack's scope. It has its own commentary key. Content `content.investigations`:
```
{
  opened:   { count, list: { reference, sentinel }[] },
  approved: { count, onTime, list: { reference, onTime }[] },
  overdue:  { count, list: { reference, dueOn, sentinel }[] },      // at the month's end
  sentinelWithoutApproved: { count, list: { reference (the incident's), deadline, pastDeadline, investigation: { reference } | null }[] }
}
```
Only counts and references, within the preparer's reach. The sentinel list also needs incidents reach. A reader of an issued pack without `investigations.view` over its scope gets the counts with `list: []` and `listHidden: true`. One who reads investigations but not incidents gets the sentinel part that way. The pack PDF prints the section in the three languages. The web dictionaries have `reports.packs.sections.investigations`; the web needs to render the section from the shape above.

**Full export:** every investigation table is in the archive as JSON Lines under `investigations/`, the note versions included. Readable CSVs are added for:
- `investigations/investigations`: reference, title, unit, lead, status, sentinel, due days, opened, cancelled and why, approved, the draft's summary, findings and conclusions;
- `investigations/causes`: investigation, cause, classification, written, taken off;
- `investigations/recommendations`: investigation, recommendation, strength, level of control, proposed owner and due day, the action by reference, written, taken off.

They are headed and worded in the three languages.

## Later (spec step 6)

- The committee pack's section, AI suggestions, M&M reviews, attachments: not built.
