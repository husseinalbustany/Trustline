# Compliance calendar: recurring control checks with an independent review

Status: built in the API, stage 1, 4 December 2026 (Hadi), for the PCI gap
"Compliance calendar" (docs/deployments/pci-company.md, item 4). Research:
docs/specs/pci-dss-profile-research.md (12.4.2, 12.4.2.1, 12.5.2.1,
12.10.2, 12.3.1). Checks recorded later and on-time performance
(decisions 12 and 13): built in the API, 6 December 2026.

## Why

PCI DSS asks for activities that recur on a fixed cycle and must be shown to
have happened, with the evidence:
- 12.4.2 and 12.4.2.1: every 3 months, reviews that staff perform their
  tasks per policy. They are done by someone other than the person
  responsible for the task, and signed off.
- 12.5.2.1: scope confirmed every 6 months (service providers).
- 12.10.2: the incident-response plan tested every 12 months.
- 12.3.1: each targeted risk analysis reviewed every 12 months.

Today this can only be shown by hand, through committee minutes, and
independence is not enforced. The research lists it as a gap: "no recurring
control check object with a schedule and a rule that the reviewer is not the
performer".

## Decisions

1. **A control check** is a recurring activity. It has:
   - a reference (`CHK-2026-00001`);
   - a title and a description, per language;
   - the PCI DSS requirements it evidences, as references such as `12.4.2`;
   - a frequency in months (1 to 60);
   - a **performer** and a **reviewer**, both active staff;
   - the day the next occurrence is due.
2. **Independence is enforced:**
   - The reviewer is never the performer: refused when a check is made or
     changed (400 `reviewer_is_performer`), and refused by the database.
   - The reviewer is responsible for PCI DSS compliance (12.4.2.1): they
     hold `compliance.manage` for the whole organization, checked when the
     reviewer is named or changed (400 `reviewer_not_compliance_manager`;
     quality review 10), and again when they sign (403
     `reviewer_not_compliance_manager`; security review 38, item 5). A
     review waiting for a reviewer who no longer holds it goes to those who
     do, who may name another. The picker for them is `GET
     /people?for=compliance_reviewer`.
   - Whoever recorded an occurrence's result never signs its review (403
     `same_person`), even if they are also named reviewer after a change of
     people.
3. **An occurrence** is one due cycle: due on a day, then:
   - **performed:** the result (`done`, `done_with_issues`, `not_done`), a
     note, and a reference to where the evidence is kept. Attachments are
     a separate gap (item 1).
   - **reviewed and signed** by the check's reviewer, who re-types their
     password, as for documents. An optional review note is kept. The
     signature covers the evidence files kept on the occurrence (id and
     SHA-256): the reviewer sends the ids they saw (`attachmentIds`), and
     409 `occurrence_changed` answers a list that differs; a file added or
     removed during a signing waits for it (security review 38, item 1).

   Until it is signed, the performer may record the result again.
4. **Signed is final:**
   - A signed occurrence is never changed or deleted; a database trigger
     refuses it.
   - The signature's hash covers what was signed: the result, note and
     evidence reference, who performed it and when, and the due day.
5. **The next occurrence** is created when one is signed. It is due a
   frequency's months after the signed one's due day, not after the day it
   was signed, so a late review does not shift the calendar.
6. **Reminders,** in Trustline and by email at once (quality review 10,
   item 7):
   - `control_check_due`: to the performer, 14 days before the due day;
   - `control_check_overdue`: to the performer and those who manage
     compliance, the day after the due day, if not yet performed;
   - `control_check_review_due`: to the reviewer, once the occurrence has
     been performed;
   - `control_check_review_overdue`: to the reviewer and those who manage
     compliance, once a performed occurrence has waited 7 days
     (`REVIEW_OVERDUE_DAYS`) for its signature. A quarter of 12.4.2 left
     unsigned is a finding; a week leaves time to sign within the quarter.

   Each is sent once per occurrence and kind.
7. **Ending a check** (`active` false, with a reason) stops new
   occurrences. An open occurrence stays and can still be completed. A
   check is never deleted.
8. **Module and permissions:**
   - A new module, `compliance`. It is not part of the infosec profile:
     any client can use it, a hospital included (Joint Commission and CBAHI
     tracers recur too). The plan `everything` gets it.
   - `compliance.view` reads the calendar; `compliance.manage` keeps it.
     Both are for the whole organization.
   - The performer and reviewer of a check read it, and act on its
     occurrences, without these permissions.
   - Built-in roles: Administrator and Quality officer (Information
     security officer) get view and manage; External reviewer gets view.
9. **Starter checks** (`GET /compliance/starters`): the research's
   recurring activities, offered to an infosec client to bring in with
   people of its choice. They are never created at provisioning, because
   a check needs a performer and a reviewer. A healthcare client gets an
   empty list.
10. **Text:** every text uses the shared schemas, so the card-number guard
    applies for an infosec client (industry profiles, decision 10;
    security review 34).
11. **Audited** in the change's transaction:
    - `control_check_created`, `control_check_updated`,
      `control_check_ended`;
    - `control_check_performed`, `control_check_signed`.

12. **Checks recorded later** (built 6 December 2026). A client comes to
    the calendar with checks already done, recorded on paper or in another
    tool. They are brought in with their true day and shown honestly as
    recorded later, as documents approved before Trustline are imported
    (docs/specs/policies-and-procedures.md, "Imports are for migration
    only"), never as a way to make a late check look on time.
    - **Input.** `POST /compliance/occurrences/:id/perform` takes an
      optional `performedOn` (a day on the client's calendar). With it, a
      reason (`lateReason`, per language, 1 to 1,000 characters) and the
      evidence reference (where the original record is kept) are required:
      400 `recorded_later_incomplete` with `missing` (`reason`,
      `evidenceReference`). A reason without `performedOn` is 400. Without
      `performedOn`, nothing changes.
    - **Stored.** `performed_on` (the day given), `recorded_late` (true)
      and `recorded_late_reason`, beside `performed_at`, which is always
      when the result was recorded in Trustline and is never set to the
      day given. The database keeps the three together, and only with an
      evidence reference; a trigger also refuses one recorded later that
      is open, or whose day is not before the day it was recorded on the
      client's calendar (its time zone, read by the trigger, as the
      application reads it: UTC would refuse a check recorded just after
      midnight east of Greenwich). An occurrence recorded as it happens has
      `performed_on` null: it was performed the day it was recorded.
    - **Who.** Whoever holds `compliance.manage` for the whole organization
      (403 `missing_permission`), whether or not they are the check's
      performer: the past is brought in by whoever keeps the calendar. Never
      the check's reviewer, who signs it (403 `reviewer_cannot_record`).
      Whoever records it is its `performedBy`; who did it on the day is in
      the original record, and may be written in the note.
    - **When. Chosen: both a cut-off and a window.** Only for an occurrence
      **due before the calendar's first day** (the day the compliance
      module was first switched on for the client, `module_starts`, as the
      policies import uses), **performed before that day** too, and only
      **within the 90 days from that day**, counting the first
      (`RECORD_LATER_DAYS`). So an occurrence due once the calendar was in
      use keeps the moment it is recorded as the moment it was performed,
      however late, and the window stops a check being made long after
      onboarding with an invented past. Refusals: 400 `performed_on_future`
      (`today`) for a day after today; 403 `record_later_closed`
      (`closedOn`, `startedOn`) once the window has closed, or with no
      first day recorded (fails closed); 400 `due_after_start` (`dueOn`,
      `startedOn`); 400 `performed_after_start` (`startedOn`,
      `latestPerformedOn`); 400 `performed_before_cycle`
      (`earliestPerformedOn`) for a day not after the previous cycle's due
      day (a frequency before this one's), which would be that cycle's
      performance. No setting moves the window yet (Later).
      **By the day scheduled, not the due day now** (security review of
      decision 12, H1 and L2): each occurrence keeps the day it was first
      due (`scheduled_on`) and the check's frequency then
      (`scheduled_frequency_months`), set when it is created and never
      changed (a trigger refuses it). Being due before the first day, and
      the cycle rule, are judged by these, so neither moving the due day
      nor changing the frequency first can open recording later.
      **Chosen: a due day moves only to today or later** (`PATCH
      /compliance/checks/:id` `nextDueOn`, 400 `next_due_in_past` with
      `today`): moving it is rescheduling what is still to come; moving it
      onto a day already past rewrites the schedule's past, which nothing
      needs (a past occurrence is performed, late, or recorded later).
      `startedOn` would not be enough: a day between go-live and today
      would still be a past day re-planned after the fact.
      Until it is signed, it may be recorded again, later or as it is; the
      performer recording it again records it as performed now.
    - **Signing.** The reviewer signs it as any other, with the meaning
      `control_check_reviewed_recorded_later`, whose statement names both
      days: "I confirm, as its independent reviewer, that this check was
      performed on {performedOn} and recorded in Trustline on
      {recordedOn}, as the original record kept at {evidenceReference}
      shows." What
      is signed adds `statement: { meaning, performedOn, recordedOn }` and
      `recordedLater: { performedOn, recordedOn, reason }` to the usual
      content. An occurrence recorded as it happens is signed as before.
    - **Shown everywhere** with `performedOn`, `recordedAt` (the moment
      recorded), `recordedOn` (its day) and `recordedLate`: the check's
      occurrences (with `lateReason` and `onTime`), the list's current
      occurrence, the PCI DSS evidence view and its CSV and PDF
      (`lastPerformed`, pci-evidence-view.md), and the full data export
      (columns `performed_on`, `performed_at`, `recorded_late`,
      `recorded_late_reason`).
    - **Reminders.** Once recorded, an occurrence is no longer due or
      overdue, as any performed one. Its review is due, and late, counted
      from when it was recorded, not from the day performed: a check
      recorded later is not overdue for its signature the moment it is
      brought in. A check is shown overdue only while its current
      occurrence is not performed (the list's filter already said so).
    - **The next occurrence** is due a frequency after the due day, as for
      any other (decision 5): never after the day performed.
    - **Audited:** `control_check_performed` adds `performedOn` (the day
      performed; today for one recorded as it happens), `recordedLate`,
      and `reasonGiven` (never the reason); `control_check_signed` adds
      `performedOn` and `recordedLate`.
13. **On-time performance** (`GET /compliance/measures?from=&to=`, built
    with decision 12; no measure counted it before). For whoever holds
    `compliance.view` or `.manage` for the whole organization (403
    `missing_permission`); by default the last twelve months, at most five
    years (400 `invalid_period`). Of the occurrences **scheduled** between
    the two days (both counted), of every check, ended ones too:
    - **Chosen: measured against the day scheduled** (`scheduled_on`), not
      the due day as moved (security review, M1), so that moving a due day
      forward never turns a late check into an on-time one; those whose
      due day was moved are also counted apart (`moved`);
    - **on time:** done (with issues or not) on or before the day
      scheduled, **by the day performed**; **late:** after it; **not
      done:** the result "not done", its own bucket, never on time (M2);
      **not performed:** past the day scheduled with no result; not yet due
      and no result: not counted;
    - `onTimePercent`: on time of those with a result or past their day,
      a whole percentage;
    - **Chosen: checks recorded later are counted, and flagged.** They
      count by the day they were performed, as any other, and are also
      counted apart (`recordedLate: { total, onTime, late, notDone }`), so that a
      share made partly of records brought in is never read as one recorded
      as it happened.

## API (decisions 12 and 13)

- `POST /compliance/occurrences/:id/perform`: `{ result, note?,
  evidenceReference?, performedOn?, lateReason? }`, answers the check.
- `GET /compliance/checks/:id`: adds `recordLater: { startedOn, closesOn,
  latestPerformedOn, open }`; each occurrence adds `performedOn`,
  `recordedAt`, `recordedOn`, `recordedLate`, `lateReason`, `scheduledOn`,
  `moved` (its due day is not the day scheduled), `onTime` (against the
  day scheduled; null until performed and for "not done"),
  `mayRecordLater`, and `signature.meaning`.
  `performedAt` stays (the moment recorded; the signing route takes it).
- `GET /compliance/checks`: `current` is `{ id, checkId, status, dueOn,
  result, scheduledOn, moved, performedOn, recordedAt, recordedOn,
  recordedLate, onTime }`.
- `GET /compliance/measures`: `{ from, to, today, due, measured,
  performed, onTime, late, notDone, notPerformed, notYetDue, signed, moved,
  recordedLate: { total, onTime, late, notDone }, onTimePercent }`.
- `PATCH /compliance/checks/:id`: `nextDueOn` before today is 400
  `next_due_in_past` (`today`).
- Migration 0152: the two schedule columns (existing occurrences: their
  due day and their check's frequency), and the trigger
  `control_check_occurrence_schedule`.

## Starter checks (infosec)

| Code | Title | Requirements | Every |
|---|---|---|---|
| `operational_review` | Quarterly review that security tasks are performed per policy (logs, network controls, configuration standards, alerts, change management) | 12.4.2, 12.4.2.1 | 3 months |
| `scope_confirmation` | PCI DSS scope confirmation (data flows, locations of account data, CDE and connected systems, segmentation) | 12.5.2, 12.5.2.1 | 6 months |
| `ir_plan_test` | Incident-response plan test (tabletop exercise covering every element of 12.10.1) | 12.10.2 | 12 months |
| `ir_plan_review` | Incident-response plan review and update | 12.10.2 | 12 months |
| `tra_review` | Targeted risk analyses reviewed | 12.3.1 | 12 months |
| `crypto_review` | Cryptographic cipher suites and protocols inventory reviewed | 12.3.3 | 12 months |
| `technology_review` | Hardware and software technologies reviewed (end of life) | 12.3.4 | 12 months |
| `policy_review` | Information security policy reviewed | 12.1.2 | 12 months |
| `vulnerability_scans` | Internal and external vulnerability scans confirmed (ASV passing scan) | 11.3.1, 11.3.2 | 3 months |
| `access_review` | User accounts and access privileges reviewed | 7.2.4 | 6 months |
| `segmentation_test` | Segmentation controls tested | 11.4.5, 11.4.6 | 6 months |
| `penetration_tests` | Internal and external penetration tests | 11.4.1 to 11.4.4 | 12 months |
| `awareness_review` | Security awareness programme reviewed | 12.6.2 | 12 months |
| `charter_review` | PCI DSS compliance charter reviewed | 12.4.1 | 12 months |
| `ir_team_training` | Incident response team trained | 12.10.4, 12.10.4.1 | 12 months (set it to the targeted risk analysis) |

The last five come from quality review 10 (gap 13). A frequency under one
month (11.6.1 weekly, payment-page checks) cannot be expressed: the
calendar counts in months.

## Later

- Email for the three reminders.
- Attachments (gap 1).
- Linking a check to the policy or risk it rests on.
- A per-requirement evidence view (gap 6).
- A setting, for Trustline's staff, that moves the window for checks
  recorded later, as the import window of documents has.
- On-time performance as a month-end measure of the Reports module, with
  its snapshots (decision 13 is a live figure of the calendar only).
