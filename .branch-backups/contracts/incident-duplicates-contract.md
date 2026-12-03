# Duplicate incident reports (Ziad, 3 December 2026; docs/specs/incident-duplicates.md)

Branch `ziad/incident-duplicates`, off cb5c11f. Migration
`apps/api/drizzle/pending/incident_duplicates.sql` (hand-written, safe to
repeat). It must be numbered and registered before merging, because the
schema already has the new columns.

All routes are under `/api/v1` and need the incidents module. No new
permission: marking uses `incidents.triage`.

## The idea

A report of an event that was already reported gets the new status
**`duplicate`** and points to the **incident kept**. Nothing is copied,
folded in or deleted, and both records stay whole and readable. The duplicate
is no longer open: it has no deadlines, takes no new actions (409
`incident_closed`) and takes no follow-up-code comments, like a closed
incident.

New status: `duplicate`. New timeline event kinds: `marked_duplicate` and
`duplicate_undone`.

## Mark: `POST /incidents/:id/duplicate`

`:id` is the duplicate. Body (strict):
`{ "keptId": uuid, "reason": text 1-2000, "revision"?: n }`.

- **Who:** anyone who may triage the **kept** incident (its unit or handling
  department) and can see the duplicate.
- **Success:** 200 with the duplicate's detail, now `status: "duplicate"`.
- **Errors:**

| Answer | Code | When |
|---|---|---|
| 401 | | no session |
| 404 | | either incident is not visible to the caller (includes another hospital's), or the id is not a uuid |
| 403 | `missing_permission` (`permission: incidents.triage`) or `outside_scope` | no triage over the kept incident |
| 400 | | invalid body |
| 400 | `same_incident` | `keptId` is the incident itself |
| 409 | `stale_incident` | `revision` doesn't match the duplicate's current revision |
| 409 | `not_markable` | the duplicate isn't `new`, `triaged` or `in_progress` (awaiting sign-off, closed, rejected or already a duplicate) |
| 409 | `kept_not_usable` | the kept incident is itself a duplicate, or was not taken forward |
| 409 | `kept_closed` | the kept incident is closed |
| 409 | `has_duplicates` | the incident to mark is itself kept for other reports (no chains) |
| 409 | `duplicate_is_severe` | the duplicate is a sentinel event and the kept one isn't; or it is a death, or has been sentinel or needed sign-off, and the kept one is neither sentinel nor death. The severe one always wins: raise the kept one at triage first. |
| 409 | `has_open_actions` (`count`) | the duplicate has open actions |
| 409 | `has_investigation` | the duplicate has an investigation |

- **Audit:** `incident_marked_duplicate` with `{ from, keptId, keptReference, reason }`.
- **Timeline:** a `marked_duplicate` event on the duplicate, with details
  `{ note, keptId, keptReference }` for handlers. A reporter gets only
  `{ keptReference }`, never the reason, because the reason may name the
  other reporter.
- **Notification:** the duplicate's named reporter and its assignee get
  `status_changed` with `data: { change: "duplicate", keptReference }`. It is
  in-app only, the same channel as the other `status_changed` notifications.
  **Web wording needed** for `change: "duplicate"`, for example "Your report
  {reference} was joined to the report of the same event, {keptReference}."
  An anonymous reporter gets no notification and reads the result by their
  code (below).
- **Also refused now:** the `reject` move on an incident that others point
  to (409 `has_duplicates`). The status route never accepts `to: "duplicate"`
  (409 `invalid_transition`).

## Undo: `POST /incidents/:id/duplicate/undo`

Body (strict): `{ "reason": text 1-2000, "revision"?: n }`.

- **Who:** the same people (triage over the kept incident).
- **When:** only while the kept incident is not closed.
- **Success:** 200 with the incident back in the status it was marked from,
  and `duplicateOf: null`. Its deadlines are as they were; any it passed
  meanwhile show as overdue.
- **Errors:**
  - 401, 404, 400, 403 as for marking;
  - 409 `not_duplicate`: the incident isn't marked;
  - 409 `kept_closed`;
  - 409 `stale_incident`.
- **Audit:** `incident_duplicate_undone` with `{ to, keptId, keptReference, reason }`.
- **Timeline:** a `duplicate_undone` event. A reporter sees the event but no details.
- **Notification:** `status_changed` with `data: { change: "duplicate_undone" }`.
  **Web wording needed**, for example "Your report {reference} is being
  handled on its own again."

## Possible duplicates: `GET /incidents/:id/duplicates/candidates`

This matches Maya's mock.

- **Who:** anyone who may triage `:id`. Without triage: 403
  `missing_permission` or `outside_scope`. Not visible: 404. No session: 401.
- **Answer:** `{ items, withinHours: 48 }`. At most 20 items, nearest in time
  first.
- **What it finds:** reports the caller can see, in the **same unit** and
  **same category**, that **happened within 48 hours** of `:id`. It leaves
  out `:id` itself, duplicates and rejected reports.
- **Each item:**
  `{ id, reference, type, status, harmLevel, isSentinel, category: {id, name}, orgUnit: {id, name}, occurredAt, reportedAt, descriptionExcerpt, why, blocked }`.
  - `why` is always `["same_unit", "same_category", "within_48h"]`. **`"ai"`
    is not produced yet.** The AI duplicate hint is not wired into this list.
  - `blocked` is null when `:id` may be marked a duplicate of that item.
    Otherwise it is the code the marking would be refused with:
    `kept_closed`, `duplicate_is_severe`, `has_open_actions` or
    `has_investigation`.
  - Not covered by `blocked`: `not_markable`, `kept_not_usable` and
    `has_duplicates`. Use `canMarkDuplicate` on the detail for those.

## On the incident detail (`GET /incidents/:id`)

### `duplicateOf`

`null`, or for a duplicate:
`{ id, reference, status, closureSummary }`.

- Maya's `{id, reference}` is a subset of this.
- `status` is the kept incident's status. This is what a named reporter
  follows.
- `closureSummary` is the kept incident's closing words to reporters, filled
  only once it is closed.
- Nothing about who reported the kept incident is included.

### `duplicates`

An array; empty for readers without full access. It lists the reports
joined to this kept incident, only those this reader can see, oldest first.
Each item:
`{ id, reference, occurredAt, reportedAt, description, reporterShown, reporter, markedAt, markedBy: {id, name}, reason, canUndo }`.

- **Reporter:** `reporter` is given only to a reader who holds
  `incidents.see_reporter` over that report's units, or who reported it.
  `reporterShown: false` means nothing is said. `reporterShown: true` with
  `reporter: null` means the report was anonymous.
- **`reason`:** from the latest marking.
- **`canUndo`:** whether this reader may undo it now (triage over the kept
  incident, and the kept incident not closed).
- **Reporter readers:** someone who sees the kept incident only because they
  reported it gets `duplicates: []`, so no other reporter is revealed.

### Flags

- `canMarkDuplicate`: the reader may triage this incident, it is `new`,
  `triaged` or `in_progress`, and no report points to it. The kept incident
  is chosen afterwards and checked then.
- `canUndoDuplicate`: on a duplicate, whether this reader may undo the
  marking now.

### `status`

`status` can now be `"duplicate"`. **Web wording needed**:
"Duplicate" / «بلاغ مكرر» / « Doublon ». This is the wording used in the PDF
and the audit trail.

## Anonymous follow-up (`POST /public/follow-up/:slug`)

A duplicate's view has `status: "duplicate"` and `duplicateOf: { status, closureSummary }`.

- There is no id or number, as with the reader's own report.
- The kept incident's status is all the reporter follows.
- Nobody is named.

## Lists, CSV, PDF

- **Incident list:** each item has `duplicateOf`, the kept incident's
  reference or null. `status=duplicate` filters them.
- **Incident CSV:** gets a 15th column, "Duplicate of".
- **Incident PDF:** gets "Duplicate of" (reference and status) and "Also
  reported as" (references) in its header table.

## Figures: each event once

- **Measures:** duplicates are left out of all incident measures,
  including the sentinel-investigation measure.
  - `incidents.reported` and `incidents.time_to_report` gain
    `details.duplicates`, the number of the period's reports marked as
    duplicates, to show beside "Reports submitted".
  - The dashboard reads these through `GET /reports/measures`
    (`current.details.duplicates`).
- **Time to report:** this measure is the time from opening the form to
  sending it. It is taken from the event's **earliest report**: the kept
  incident, or one of its duplicates if that one was sent first.
- **`GET /reports/incidents` (breakdowns):** `total` and `rows` count each
  event once, and there is a new `duplicates` count. The breakdown CSV
  (`/reports/exports/incidents`) gains a final column, "Duplicate reports
  (not counted)".
- **Committee packs:** packs count events once and add
  `incidents.duplicates`. The pack PDF has the line "Reports joined to an
  earlier report of the same event (not counted above): {count}". In a
  unit's pack, a count from 1 to 4 is hidden like the other small counts
  (`duplicatesFewerThanFive`).
- **Incidents dashboard summary (`GET /incidents/summary`):** unchanged. I
  first added `reportedLast30Days` and `duplicatesLast30Days` there, then
  took them out again, because existing summary tests assert its exact
  shape. Say if you want them.

## Where this differs from the mock (kept as built)

- Mark and undo are `POST /incidents/:id/duplicate` and
  `POST /incidents/:id/duplicate/undo`. The mock only had an `onMark` hook.
- `duplicateOf` carries `status` and `closureSummary` as well as `id` and
  `reference`.
- The candidates answer also has `withinHours`.
- There is one extra 409 the mock didn't list (`kept_not_usable`). Two
  mock codes are not new: `has_duplicates` and `not_markable` are the
  marking's own refusals, not candidate `blocked` reasons.

## Changes after security review 33 (Ziad, 3 December; branch `ziad/security-33`)

**For Omar:** these are the code and shape changes. Nothing was renamed or
removed; one error code is new, one `blocked` value is new, and some fields
are now null in more cases.

### Who may mark and undo (H1)
- **Mark** now needs `incidents.triage` over **both** incidents. Without it:
  403 `outside_scope` (or `missing_permission`).
  - A triager who is only assigned an incident of another unit, or reported
    one, can no longer mark it.
- **Undo** needs triage over **either** incident. The duplicate's own
  triagers can always undo, until the kept incident is closed.
  - `canUndoDuplicate` on a duplicate, and `duplicates[].canUndo` on the
    kept incident, follow this rule.
- **Candidates:** `blocked` can now also be `outside_scope`, for a candidate
  the caller may not triage.

### Severity (H2, M1)
- **Rule:** marking is refused with `duplicate_is_severe` unless the kept
  incident is at least as severe as the duplicate on **all** of harm level,
  sentinel and the need for a second signature.
- **How the kept incident is weighed:** by what staff graded. A public
  report's harm counts as nothing until a triager has graded it. Having
  once been a sentinel event, or once needed sign-off, counts as being so.
- **How the duplicate is weighed:** by everything it says or has been.
- **Effect:** a severe report can no longer be joined to a mild one. Join
  the lesser to the severe instead.
- **Sign-off carried over:** when the duplicate needs a second signature,
  the kept incident is marked as needing one too, permanently.
- **New 409 `duplicates_more_severe` on `POST /incidents/:id/triage`:**
  triaging a kept incident below the most severe report joined to it is
  refused. **Web wording needed**, for example "Reports joined to this
  incident are more severe. Keep at least that harm level and the sentinel
  flag, or undo those joins first."

### What readers are told
- **Follow-up code (L1):** a reader with a follow-up code no longer gets the
  kept incident's number anywhere. The `marked_duplicate` timeline step has
  `details: null` for them.
  - A signed-in reporter still gets `{ keptReference }`.
- **Reason (L3):** `duplicates[].reason` is null unless `reporterShown` is
  true, because the reason may name the reporter.
  - Likewise, the `note` in a duplicate's `marked_duplicate` and
    `duplicate_undone` timeline details is null for a full reader who isn't
    told who reported.
- **Deadlines:** a duplicate has no deadlines. `triageDueAt`, `closeDueAt`
  and `overdue` are null on its detail and in the list (and so in the CSV).
  They come back if the marking is undone.

### Figures (L2)
Duplicates no longer appear in:
- the "sentinel event without an investigation" alerts and weekly email;
- the investigations list of sentinel events without an approved
  investigation;
- the packs' investigations section;
- the packs' overdue list.

### Database (decision 4)
`apps/api/drizzle/pending/incident_duplicates_insert_guard.sql`: the guard
against chains of duplicates now also runs on INSERT. It is safe to repeat
and needs numbering and registering.

## Changes after quality review 9 (Ziad, 3 December; branch `ziad/quality-9`)

**For Omar:** these are the shape and code changes.

### Joining to a closed incident (decision 3)
- Marking a report as a duplicate of a **closed** incident is now allowed.
- The duplicate's reporter sees the closing words at once, in
  `duplicateOf.closureSummary`.
- Undo is still refused once the kept incident is closed (409 `kept_closed`).
- `kept_closed` is **no longer** a candidate `blocked` value, and marking
  never returns it.

### The kept incident's own record (B1)
- **Timeline events.** These are new event kinds on the **kept** incident.
  Handlers only (never shown to the kept incident's reporter or to a
  follow-up code).
  - `duplicate_joined` with details
    `{ note, duplicateId, duplicateReference, signOffCarriedOver? }`;
  - `duplicate_separated` with details
    `{ note, duplicateId, duplicateReference }`.
  - `note` (the reason) is null unless the reader is told the joined
    report's reporter, as with `duplicates[].reason`.
  - **Web wording needed** for both kinds. For example "Report {reference}
    joined as a duplicate" and "Report {reference} separated again". The
    PDF uses these.
- **Audit on the kept incident:**
  - `incident_duplicate_joined` with `{ duplicateId, duplicateReference, reason }`;
  - `incident_duplicate_separated` with `{ duplicateId, duplicateReference, reason }`;
  - `incident_sign_off_carried_over` with `{ duplicateId, duplicateReference }`,
    when a join makes the kept incident need a second signature.
- **Revision:** the kept incident's `revision` goes up on each join and each
  separation. A page that is open on the kept incident gets
  `stale_incident` on its next change, as for any other change to the record.

### Figures (B2, decision 2)
- **Triage timeliness:** a duplicate now counts in "triaged within
  deadline". Marking is its triage decision: if it had no triage decision
  yet, the marking time becomes its first triage time.
  - A report already late when marked stays late.
  - An undo does not take that decision back, just as when a report that
    was not taken forward is reopened.
- **Time to report:** this measure uses each report's own form time,
  duplicates included.
- **Event counts are unchanged:** reported, by type, harm, category and
  channel all leave duplicates out, with the `duplicates` count beside them.

### Incident PDF (finding 8)
- A kept incident's PDF has a section "Also reported as", with a table of:
  reference, reported, reported by, joined by, joined on, and reason.
- The reason is printed only where the reader is told that report's
  reporter, and the reporter is shown as on screen.
- The timeline prints the join and separation steps with the joined
  report's number.

### Database
`apps/api/drizzle/pending/incident_duplicates_kept_trail.sql` adds the two
event kinds. It is safe to repeat and needs numbering and registering.
