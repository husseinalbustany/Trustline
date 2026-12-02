# Where to resume (written 2 December 2026, evening, Beirut)

Everything is merged into `claude/wonderful-mendel-bb1urc`. Last full API run:
1658 of 1658, and the web build passes. Migrations run to 0121; tests use
`<db>_test`. No pending SQL.

## Done on 2 December
- Actions screens from quality review 6 and 7 (timeline reasons, follow-up
  when not effective, earlier cycles and their correction, effectiveness
  filter, my counts, one move of the due date, "not effective" red
  everywhere, Print as PDF).
- Security reviews 29, 30, 31; language reviews 18, 19; quality reviews 7
  and 8 (all modules); accessibility pass 2 (screen reader, keyboard, 400%
  zoom). All findings fixed; reviews in `reviews/` with decisions.
- Sidebar counts of what waits for you (`GET /me/waiting`).
- Staff import (API and screen), unique employee numbers, unit code ALL
  reserved.
- Incident PDF and list CSV; incident categories managed per client.
- Morning digest: actions from every source, full training section;
  sentinel notices to organization-wide incident viewers (staff only);
  every notification kind has a decided channel (`contracts/notification-kinds.md`).
- Pack draft reminder; pack notices worded in the app.
- Cedar Grove demonstration hospital (`pnpm db:seed`, resumable with
  `--reset-showcase`); screenshots and presentation refreshed.
- Pilot set-up guide (`docs/pilot-setup-guide.md`) with readiness
  checklist, and staff guide supplements (`docs/training-guides/supplements.md`).

## First jobs next session
1. Forms check (reviews/forms-check.md) is done and fixed. Left from it:
   French, keyboard picking in the person picker, the investigation lead
   picker, a form sent by Enter without a submit button, and sending a
   whole risk after the "any language" change.
2. A language review of the incident categories screen and today's last
   wording (pack notices, training digest, too_many_* messages).
3. Screenshots of the new screens (staff import, categories, sidebar
   counts, incident Print/CSV) for the gallery and presentation.
4. Quality review 8 should-fix items not yet done: committee minute items
   pointing to a record discussed (INC/INV/RSK); a regulator-reporting note.
5. Deferred, by decision: training policy→retraining decision step and
   awareness campaigns, FMEA, file attachments, AI extras, branding, SSO,
   mobile app, admin 2FA, forgot password, safety alerts and good catch
   (Phase 1, after the pilot starts).

## Saved for later (owner's request, 2 Dec, not started)
- **Choosing people in large hospitals.** With hundreds of staff, the
  inline type-ahead pickers are hard to use. Replace them with a pop-up
  picker: filter by department (unit) and role, search by name, paged
  results, multi-select where several people are chosen (e.g. an
  investigation team), selected people shown as removable chips. Server
  side: paged and filtered people search (`GET /people` grows `unitId`,
  `role`, `page`, `pageSize`), keeping today's reach rules.
  Screens that pick people today: investigation team and lead
  (investigations/investigation-page, open-dialog, list, recommendations,
  settings), action owner and reassign (actions/action-page, parts,
  tracker), committee meeting attendees and guests (committees/meeting-page),
  training assignments and sessions (training/people-picker, session-page,
  sessions, work), and the shared ui/person-select.tsx. Also check the
  admin user list and committee member pickers.
- **Link an incident to an existing investigation from the incident page.**
  Today an incident can open a new investigation from its page, but adding
  it to one already under way is only possible from the investigation
  (`POST /investigations/:id/incidents`). Add a "Link to an investigation"
  button on the incident page: a pop-up listing open investigations the
  person may manage (search by reference/title, filter by unit, sentinel
  first), with the same rules as linking from the investigation (sentinel
  deadline only moves earlier, audited). Also an "Unlink" where allowed.
- **Merge duplicate incidents** (recommendation in docs/specs/incident-duplicates.md, approved 2 Dec, build later). When several staff report the same event,
  a handler marks one report as a duplicate of another: the duplicate is
  closed as "merged into INC-…" (never deleted), its reporters, comments,
  timeline and attachments of record show on the kept incident, each
  reporter is told and keeps their follow-up access, anonymity is kept,
  and figures count the event once (measures, packs, CSV) while the audit
  keeps both reports. Needs a decision on who may merge (triage
  permission), whether it can be undone, and how it interacts with
  sentinel flags, investigations and actions already on the duplicate.

## Waiting on the owner
- Written acceptance from both pilots of what is not in the pilot (guide
  section 13): regulator reporting, patient identifiers, NCC MERP.
- Safety alerts and "good catch" after the pilot starts: confirm.
- CBAHI pilot: keep the 45-day sentinel default or use CBAHI's own.
- Approval for the portal's written-request screen (blocked by a safety check).
- Sidebar placement: Committees under Reports, Actions under Incidents.
- Mail service, AI keys, plan prices, the lawyer's review.
