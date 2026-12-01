# Quality review 6: Actions, committee meetings, the UI refresh, the Investigations API

## Decisions (1 December 2026; recommended choices taken, the business asked not to be stopped)

- Q1: an owner may move their own due date once, and never once it is overdue; after that a manager moves it. The overdue measure is also shown against first due dates.
- Q2: the sentinel clock starts the day the event was reported (when the organization became aware), 45 calendar days, for both pilots; a setting.
- Q3: an effectiveness check is due 90 days after completion (a setting); with no owner, the source's managers are accountable.
- Q4: for the pilots, a text note plus an evidence reference field; file attachments come with file storage, later.
- Q5: a sentinel RCA needs at least one stronger or intermediate action before approval, or a stated reason signed by the approver.
- Q6: both pilots have investigations switched on; a client without it sees a notice on a sentinel incident that no RCA is tracked.
- Q7: the chair's signature is enough; confirmation at the next meeting can come later.
- Q8: corrected text is kept in a restricted history, never destroyed.
- A1-A6: Karim. I1-I4 and the RCA measure: Hadi. C1-C5: Ziad. U1-U9 and A3's screen side: Maya and Omar.

# Quality review 6: Actions, committee meetings, the UI refresh, the Investigations API

Branch `claude/wonderful-mendel-bb1urc`, HEAD 579e927. Read-only: I changed nothing and ran nothing (see section 5).

## 1. Verdict

- **Actions:** ready for a pilot once A1 to A3 are met.
- **Committee meetings and minutes:** ready for a pilot once C1 and C2 are met.
- **UI refresh:** ready for a pilot; U1 to U5 are worth fixing first because a pilot user meets them on day one.
- **Investigations API:** the design is sound (just culture, signed approval, preparers never approve, sentinel closure gate). Change three rules (I1 to I3) before the screens are built on them.

Earlier findings checked in code: **R1 fixed** (closure basis, within-tolerance check, committee member step, rating in signed content: `apps/api/src/risks/approvals.service.ts:468-530`). **P1 fixed** (pack cover names committee and meeting; "Presented to and reviewed by {committee} on {date}": `apps/api/src/reports/packs/wording.ts:96-97`). **S1 fixed** (closures, last committee review, training and actions sections, and a confirmation before signing a month with no figures: `packs.service.ts:461`).

## 2. Business check

**Delivered**
- **One tracker for every source** (risk, assessment, incident, investigation, committee, improvement idea), with owner, due date, strength, filters and CSV. `/actions`; `apps/api/test/actions-tracker.e2e-spec.ts`, `actions-sources.e2e-spec.ts`; `shots-actions/tracker-en-light-1280.png`.
- **Action-strength check.** "Only weak actions" banner on the incident and on the action (`action-open-en-light-1280.png`).
- **Effectiveness check by a second person** (403 `same_person`, `actions.service.ts:491`).
- **Escalation.** Due soon, overdue, escalated at 14 days, weekly count (`action-check.service.ts`).
- **Measure "overdue actions under 10%"** can be produced, with "due days moved" beside it and month-end snapshots.
- **Committee meetings.** Attendance, structured minutes, proposed actions, chair's signature with fingerprint, database freeze, actions created at signing, matters arising frozen into the signed record, PDF (`committees.e2e-spec.ts`; `meeting-signed-en-light-1280.png`; `scratchpad/work/omar/CMT-2026-00001-en.pdf`).
- **Investigations API.** Team, timeline, notes, 5 Whys, fishbone, causes, recommendations to actions, signed approval, bilingual PDF, grouped incidents, sentinel closure gate (six `investigations*.e2e-spec.ts` files; `omar/INV-2026-00001-en-ar.pdf`).

**Delivered differently**
- **"Evidence" on an action** is a required free-text note. There is no attachment and no evidence reference field. A client will notice.
- **"Escalation"** stops at the source's managers plus a weekly count. There is no second level.
- **Action settings** exist in the API only (`GET/PUT /actions/settings`). No screen uses them, so a client cannot change reminder days or the required check.
- **Sentinel deadline** runs from first triage, not from the event or the report (`incidents/linked-incidents.ts:128`).
- **Committees** sit under Reports in the menu; Actions sit under Incidents.

**Deferred on purpose**
- Investigation screens, the pack section for investigations, AI suggestions in RCA, attachments. All consistent with the roadmap.
- UI refresh step 5 (fonts, record search, sidebar counts, sparklines).

**Missing**
- **"My actions" on the dashboard** for anything but risk actions (A3).
- **The reasons people are made to type** are never shown back (A2).
- **Any deadline or reminder on the effectiveness check** (A1). The business line is "we know whether it worked".
- **No measure for RCA timeliness.** `reports/measures.ts` has nothing for investigations.

**Success measures**
- Overdue actions: produced. Without the actions module, incident, committee and investigation actions are left out of it (`actions/measures.ts:26`).
- Nothing records how long completed actions wait for their check, or the share checked.

## 3. Quality check, ranked

### Must fix before a pilot

**A1. The effectiveness check has no follow-through.**
- **What I saw:**
  - `ActionCheck` reminds only open actions. A completed action can wait for its check forever with no reminder, deadline or escalation.
  - The only prompt is `action_completed` to the source's owner. For an improvement idea, or an incident with nobody assigned, that owner is null and nobody is told (`actions.service.ts:474`, `sources.ts:17`).
  - The "check required" flag is invisible on screen: no marker, and the API's `check_required` state has no chip (`tracker.tsx`, `en.json actions.states`).
  - Actions from a sentinel-event RCA never get the required check: the `investigation` source registers no `checkRequired` (`recommendations.service.ts:60-68`), though incident and risk do.
  - "Not effective" is an end state. The note is optional, nothing asks for a follow-up, and the tracker cannot filter on it.
- **Why a surveyor objects:** "show me you checked the actions from your last sentinel event worked" has no reliable answer.
- **Fix:**
  - Give each completed action a check-due date (a setting, for example 90 days), with reminder, overdue and escalation.
  - Tell the source's managers when there is no owner.
  - Register `checkRequired` for sentinel investigations.
  - Show a "Check required" marker and chip.
  - Require a note for "not effective", and offer "reopen" or "add a follow-up action" in the same dialog.
  - Add a "Not effective" filter.

**A2. Reasons are collected and then hidden.**
- **What I saw:**
  - The timeline says "Due date moved … with a reason" and "Reopened with a reason", but the reason appears nowhere (`action-verified-en-light-1280.png`).
  - `ActionsService.notesOf` is never called (`ActionAccess.detailIn` does not return notes).
  - "Details changed" shows no from and to, although the event holds them.
- **Why it matters:** a manager deciding whether a third postponement is acceptable cannot read the first two reasons.
- **Fix:** return the notes to readers and show each under its timeline entry; show from and to for owner, unit and strength.

**A3. An action owner cannot find their actions unless they are risk actions.**
- **What I saw:**
  - The dashboard's "My tasks" counts `engine.mine(…, RISK_SOURCES)` only (`risks/work.service.ts:518`), and only with the risks module.
  - The Actions menu item is hidden without the `actions` module (`config/navigation.ts:141-144`), though the spec says owners work their actions without it.
- **Why it matters:** a nurse manager given a committee action sees "Nothing is waiting for you".
- **Fix:** feed "My tasks" from `GET /actions?view=mine` for every source; show a "My actions" entry to everyone.

**I1. A sentinel event with no investigation is tracked by nobody.**
- **What I saw:**
  - The 45 days exist only once an investigation is opened. `InvestigationCheck` reminds on investigations, never on sentinel incidents without one.
  - An incident flagged sentinel after its investigation was opened does not tighten the due day (only `open` and `link` compute it).
  - A manager can move the due day with a reason, and "overdue" is then judged on the moved day (`investigations.service.ts:192-201`, `426`).
  - Overdue reminders go to the team only; managers get a weekly count.
- **Fix:**
  - Notify managers when a sentinel event has no investigation after N days, and list them.
  - Recompute the due day when the flag is set.
  - Judge sentinel lateness against the original day and show both.
  - Tell managers at once when a sentinel RCA goes overdue.
  - Add a measure: sentinel RCAs approved within the deadline.

**I2. An RCA can be approved with no recommendation and no action.**
- **What I saw:** `submit` requires summary, findings, conclusions and one root cause (`report.service.ts:122-130`). Approval then releases the sentinel incident to close.
- **Fix:** require a recommendation for each root cause, or a stated reason for none. For a sentinel event require at least one made into an action, and make the submitter acknowledge "weak only".

**C1. Minutes can stall unnoticed.**
- **What I saw:**
  - The only reminder is "meeting tomorrow" (`committee-check.service.ts`).
  - A held meeting stays "Planned" or "Minutes being written" forever, and "Waiting for the chair's signature" has no reminder.
  - Sending back takes no reason and tells nobody (`meetings.service.ts:654-663`).
- **Fix:** remind the preparer N days after the meeting and the chair N days after sending; add a required comment on send-back and notify whoever sent the minutes.

**C2. Attendance cannot record a real meeting.**
- **What I saw:** only role-holders can be listed (400 `not_a_member`), with "present" or "apologies". There are no invited attendees, no absent-without-apology, no quorum and no minute-taker on the page or PDF.
- **Fix:** add "in attendance" (named staff, or free text for outsiders), an "absent" status, a quorum line, and "prepared by" on the PDF.

### Should fix before the first survey

**A4. Evidence can be overwritten.**
- `correct` replaces the completion note, check note or cancel reason and audits only which field, at any status, including after the check.
- Completing again after a reopen replaces the earlier note.
- A reopened action still shows "Why it was cancelled" as if current (`action-open-en-light-1280.png`).
- Fix: keep superseded text in a restricted history; label old completion and cancellation as "earlier".

**A5. An owner can move their own due date without limit,** including when already overdue. The action then leaves the overdue figure and its escalation restarts. See question 1.

**A6. The CSV and the screens cannot answer "show me this action".**
- The CSV has no completion note, who checked, check date or check-required column.
- No action can be printed.

**C3. The minutes PDF reads names live.**
- The signed content holds ids, so renaming a committee or a person changes old minutes.
- It says "Verified" where the screen says "Effectiveness checked".
- It omits actions added after signing without saying so.
- Fix: print names as signed, add a line "N actions added after signing", and align the wording.

**C4. No view of everything a committee decided.** The committee page lists open actions only. Add an "All actions" list, or a tracker filter by committee.

**C5. No meeting frequency.** Nothing shows that a quarterly committee has not met.

**I3. The RCA PDF lacks the deadline evidence.**
- It has no flag date, due day, original due day or approval date in the header.
- It has no 5 Whys or fishbone, no link from recommendation to cause, and no owner or due date.
- Headers break mid-word ("Categor y", "Stren gth").

**I4. Small hospitals may have nobody to approve.** Everyone who touched the analysis is excluded and the default route is the Quality officer role, so a quality officer who leads the RCA gets 409 `no_assignee`. Put this in the pilot checklist and name the reason on screen.

### UI refresh

- **U1.** The breadcrumb reads "Incidents › Incidents" on every incident (`s4w-incident-light-en-1280.png`).
- **U2.** On the incident page, Actions sits below Comments and an AI panel that only says "not offered" (`incident-detail.tsx:326-343`). Move Actions above Comments and hide the AI panel when AI is off.
- **U3.** On a phone, the tracker's pagination runs under the bottom bar (`tracker-mine-en-light-390.png`).
- **U4.** Tab counts count open actions only: "All (3)" sits above four rows (`tracker-en-light-1280.png`).
- **U5.** The dashboard says "Nothing is waiting for you" beside "Awaiting triage 1" for a triager. Alert tiles appear twice.
- **U6.** The incident list toolbar is still four rows, with an Order select as well as sortable headers.
- **U7.** The risk page still has four header pills and "Correct" links.
- **U8.** "Investigations · Phase 2" shows on a module whose API is built.
- **U9.** Committee pages show "Reports › Committees" with no committee in the trail.

### Documents out of step
- `docs/specs/committees.md` says `POST/PATCH /committees` is not built; the routes exist (`committees.controller.ts:51,179`).
- `docs/specs/actions.md` names migration 0103; the scratch file is `0105_action_sources.sql`.

## 4. Questions for the business

1. May an owner move their own due date freely, or only once, or never once overdue? Should the 10% measure also be shown against first due dates?
2. Does the sentinel clock start at the event, the report, or triage? Is it 45 calendar days for both pilots?
3. How long after completion is an effectiveness check due, and who is accountable when a record has no owner?
4. Is a text note enough as evidence for the pilots, or must file attachments come first?
5. Must a sentinel RCA carry at least one stronger or intermediate action before approval?
6. RCA is in the Professional plan. Will any client flag sentinel events without it? Both pilots need it switched on.
7. Should minutes be confirmed at the next meeting, as many committees' terms of reference say, or is the chair's signature enough?
8. May corrected text be kept for a privacy officer, or must it be destroyed?

## 5. What I checked and how

- **Read:** the business requirements; the four specs; all of `apps/api/src/actions`, `tracker` and `committees`; most of `investigations` (service, report, check, recommendation rules); `incidents/incident-actions.service.ts`; the navigation config; the dashboard; the actions screens' wording and logic.
- **Viewed:** about 20 screenshots (English, light, 1280 and 390) and both sample PDFs.
- **Not run:** the apps and the tests, because engineers are editing the test setup. Test files were counted, not executed.
- **Not checked:**
  - Arabic and French screens, and dark mode.
  - The investigation screens.
  - The merged incident page in a browser. `shots-actions/incident-panel-*` shows the older layout, while the code now uses the header bar and drawer.
  - Email content.
