# Decisions: all recommendations taken (2 Dec)

## Quality review 7: Actions, Committees and Investigations (re-check after quality review 6)

Branch `claude/wonderful-mendel-bb1urc` at 9cbe6e0. I changed no files.

### Verdict
**Ready for a pilot once named conditions are met.** Almost every finding from review 6 is closed in the API, and most are closed on screen. Before go-live, four things are needed:
- finish the Actions screens already being built;
- fix B1 and B2 below;
- write the pilot set-up guide (who approves an RCA);
- drive the investigation screens in a browser once.

### Review 6 findings: what is closed

**Actions**

| | API | Screens |
|---|---|---|
| A1, check follow-through | **Closed.** The check gets its own due day (90 days by default, a setting). It has due-soon, overdue and escalated reminders, each sent once (`action-check.service.ts:234-303`). When a record has no owner, its managers are told. RCA actions on a sentinel event now require the check (`recommendations.service.ts:72`). "Not effective" needs a note and can reopen or create a follow-up (`actions.service.ts:619-661`). | Mostly closed. The "Check required" tag, the check day and the check-overdue pill are on the action page. The check-days setting is on the settings screen. The follow-up choice and the effectiveness filter are being built (known). |
| A2, reasons shown | **Closed.** The reasons are returned (`access.service.ts:100`). Owner, unit and strength changes carry their from and to. | Being built (known). |
| A3, "My actions" | **Closed.** `GET /actions?view=mine` and `/mine/counts` work for every source. | The dashboard's `action-tasks.tsx` covers every source. The Actions menu item is now core. The counts are being built (known). |
| A4, nothing overwritten | **Closed.** Replaced text goes to `action_text_versions`. A reopening keeps the earlier cycle and clears `cancelReason`. | Showing the earlier cycles is being built (known). |
| A5, owner moves the due date | **Closed.** An owner may move it once, never once overdue. The measure is also shown against first due days. | Hiding "Move the due date" after the one move is still on the to-do list in `RESUME.md`. |
| A6, CSV and print | **CSV closed** (`tracker.service.ts:328-372`). | **Print not done:** an action still cannot be printed. |

**Committees: C1 to C5 are closed in the API and on screen.**
- Reminders when minutes are not sent or not signed.
- A required comment when minutes are sent back, shown on the meeting page.
- Attendance: "absent", staff and outsiders in attendance, the quorum line, "Prepared by".
- Names printed as they were signed, and the count of actions added after signing.
- An "All actions" list on the committee page, and the tracker's filter by committee.
- How often a committee meets, and the "not met" notice and notification.

**Investigations: I1 to I3 and Q6 are closed in the API. I4 is closed in wording.**
- The sentinel clock starts the day the event was reported (`linked-incidents.ts:130`).
- Flagging an incident later brings the deadline in (`investigations.service.ts:591`; the hook is wired at `investigation-check.service.ts:88`).
- Lateness is judged against the earlier of the due day and the sentinel deadline. Managers are told at once when a sentinel RCA goes overdue.
- There is an alert and a list for sentinel events with no investigation, and the not-tracked notice for clients without the module.
- Submitting checks the I2 rules (`report.service.ts:167-178`) and asks the submitter to acknowledge "weak actions only".
- The PDF now shows the deadline evidence.
- The `no_assignee` reasons are explained on screen.
- The measures `investigations.on_time`, `.overdue` and `.sentinel_on_time` now exist.

**Being built now (known, not re-reported):** timeline reasons, the follow-up choice on "not effective", earlier cycles, the effectiveness filter, my counts. `RESUME.md` also lists hiding "Move the due date" after one use and the committee page's link into the tracker.

### Blocks a pilot

**B1. An action found "not effective" looks finished and successful everywhere except its own page.**
- **What I saw:**
  - `stateOf` (`apps/web/src/lib/actions.ts:135-140`) shows every checked action as "Effectiveness checked", in the green "good" tone, whatever the outcome.
  - That same pill is used in the tracker rows (`tracker.tsx:210`), on the investigation page (`investigations/recommendations.tsx:91`) and on the committee page (`committees/parts.tsx:49`).
  - Only the action page shows a red "Not effective" (`action-page.tsx:126-129,177`).
- **Second problem:** "not effective" with "nothing next" is allowed (`actions.service.ts:621`). The API notifies nobody when that happens, apart from the risk re-rate prompt the spec describes.
- **Why a surveyor objects:** to "show me that the actions from your sentinel event worked", the investigation page answers with a green pill on an action that failed. The business promise is "we know whether it worked".
- **What would satisfy them:**
  - Show "Not effective" in red on every list.
  - When the check was required (sentinel or High/Extreme risk), require reopen or a follow-up, or tell the source's managers.

**B2. The investigation page only shows actions made from a recommendation.**
- **What I saw:** the API returns every action of the investigation (`recommendations.service.ts:114`). The screen only draws the ones matched by `r.actionId` (`recommendations.tsx:47`).
- **Why it matters:** once the follow-up choice ships, a follow-up of a sentinel RCA action will not appear on the RCA's page.
- **What would satisfy them:** an "Other actions" list under the recommendations, as the committee page's `allActions` does.

### Should fix

1. **The audit trail opens every action on the old risk action page.**
   - `audit-viewer.tsx:58-59` links each action to `/risks/actions/:id`.
   - That page (`components/risks/action-page.tsx:162-188`) has no evidence reference and no check day. Its note for "not effective" is optional, so the API answers `note_required`. It has no follow-up choice.
   - For a committee or incident action it fails.
   - Fix: link to `/actions/:id`, and retire the old page.
2. **A sentinel event with no investigation gets one alert only, on day 7** (`investigation-check.service.ts:268-291`). Nothing happens when its 45-day deadline passes, and the weekly count covers investigations only. The list exists on the Investigations page (`list.tsx:273`), but nobody is pushed to it. Fix: a second alert at the deadline, or include these events in the weekly count.
3. **Reasons for moving an investigation's due day are kept and never shown.** They are stored in `investigation_due_changes` (`investigations.service.ts:214`), but no route or screen returns them. This is the same problem as A2. The investigation page shows the first due day and the sentinel deadline, not why the date moved.
4. **The "do not name people" warning appears on notes only** (`analysis.tsx:247,300`). It is missing from the timeline's "What happened", the 5 Whys and the fishbone causes. Those texts go into the signed report and the PDF.
5. **The incident page's investigation panel shows `dueOn` only** (`list.tsx:455`). The earlier sentinel deadline should be shown beside it, as on the investigation page.

### Nice to have

- Show the check-overdue state in the tracker rows. Today it appears only as a filter button and on the action page.
- Add the privacy warning to the "What was done" and check-note fields (`action-page.tsx:317`). Completion notes now go into the CSV.
- Fix the stale help text on the attendance dialog: "Only members of the committee can be recorded." (`en.json` `committees.attendees.intro`). Guests can now be recorded.
- Warn before sending minutes when the quorum is not met.
- Make the action printable (the rest of A6).
- `check_required` is fixed when the action is made. An incident flagged sentinel later, or linked to a sentinel RCA later, keeps actions without the required check.
- Two places in `actions.md` are out of date:
  - it names `drizzle/pending/action_follow_through.sql`, which is now `0115_action_follow_through.sql`;
  - the "My actions" text is written as built, while the screens are still in progress.
- Without the actions module, actions from incidents, committees and investigations are still left out of the live overdue figure (`actions/measures.ts:26`). This only affects clients without the module; Starter includes it.

### Pilot conditions (not code)

- Write the pilot set-up guide (job 7 in `RESUME.md`), including a second RCA approver for small hospitals (I4).
- Drive the investigation screens in a browser: the weak-only acknowledgement, the stated reasons, `no_assignee`, the sentinel panel, the not-tracked notice. `RESUME.md` says this has not been done.

### Decisions
1. After a "not effective" check, may a manager choose "nothing next"? Recommendation: not when the check was required (sentinel event, High or Extreme risk).
2. Should `sentinelDays` be adjustable from 1 to 365 days, as now? A long setting makes the "sentinel RCA on time" measure meaningless. Recommendation: allow only shorter than 45 days, or show the setting on the PDF and in the measure.
3. Can an inquorate meeting's decisions be signed? Today they can, and the minutes record "Quorum not met".
4. Menu placement (Committees under Reports, Actions under Incidents) and a separate minute-taker on meetings are still waiting on the owner.

### What I ran, read and could not check
- **Ran:** `vitest` on `actions-follow-through`, `committees-quality-6` and `investigations-quality-6`, all in `apps/api/test/`: 17 of 17 passed. They cover A1 to A6, C1 to C5, I1 to I4 and Q6.
- **Read:**
  - the business requirements and the three specs, plus the review 6 report and `RESUME.md`;
  - the API: the actions engine, the reminder checks, the tracker, the measures, the investigations service, report, check and notifier, and committee meeting validation;
  - the web: the actions, committees and investigations components, the dashboard tasks, the audit viewer, and the English dictionary.
- **Not checked:** the web apps were not run, so I drove no screen in a browser. I also did not check the Arabic and French screens, email content, or the PDFs themselves (only the code that renders them).
## Decisions taken (2 Dec)
1. No "nothing next" after "not effective" when the check was required; otherwise the source's managers are told.
2. `sentinelDays` limited to 1–45; the setting used is shown on the PDF.
3. Inquorate minutes can be signed (recorded "Quorum not met"); a warning before sending.
