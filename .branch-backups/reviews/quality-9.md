# Decisions: all recommendations taken (2 Dec)

## Quality review 9: duplicate reports, people picker, link to an investigation, records discussed in committee minutes (3 December)

**Verdict: ready for a pilot once two conditions are met.** First, the kept incident's own record must show every join, undo and carried-over sign-off requirement. Second, marking a report as a duplicate must not take an overdue report out of the "triaged within deadline" figure. The duplicate rule is safe for the severity figures and for reporter anonymity. The people picker scales technically, but its "role" filter is not the role a hospital means.

HEAD moved to `bbbf258` while I was reviewing (the merge that adds `ziad/duplicates-sentinel-release`). I reviewed that version.

---

### Business check

**Delivered**
- **Spec 1, link rather than fold.** The new status Duplicate points to the kept incident, and nothing is copied or deleted. The kept incident shows "Also reported as (n)" with each report's description, times and reporter, as far as each reader may see them. Code: `apps/api/src/incidents/incidents.service.ts` (`markDuplicate`, `alsoReportedAs`), `apps/web/src/components/incidents/duplicates.tsx`. Covered by e2e tests and I ran them (see the last section).
- **Spec 2, who may mark, and the severe report wins.** Marking needs triage rights over both reports. The kept incident must be at least as severe on harm level, sentinel and second signature (`atLeastAsSevere`). It also can no longer be triaged below its joined reports, or have its sentinel memory released while one of them is sentinel (`assertKeepsDuplicates`). Tested.
- **Spec 3, undo** with a reason, until the kept incident is closed. Audited on the duplicate. Tested.
- **Spec 4, reporters.** A named reporter is notified and follows the kept incident's status. A reporter using a follow-up code sees the status but no reference. Nobody is named to the other reporter. Tested.
- **Spec 5, existing work.** Marking is refused while the report has open actions or an investigation, and chains of duplicates are refused (also guarded in the database, migration 0124).
- **Spec 6, figures.** Measures, breakdowns, the CSV and committee packs count each event once and show duplicates beside "Reports submitted". In unit packs, counts of 1 to 4 are hidden. Tested.
- **Spec 7, finding duplicates.** "Possible duplicates" (same unit, same category, within 48 hours) appears in the triage drawer, and any incident can be found by its reference. There is no search on the report form, as the spec says.
- **Link to an investigation from the incident page.** Sentinel events are listed first, with search, a unit filter and paging. The deadline only moves earlier, and "Remove from this investigation" is on the same panel (`apps/web/src/components/investigations/link-dialog.tsx`, `list.tsx` `IncidentInvestigations`). Tested.
- **Records discussed in minutes and the "Discussed at" panel.** Incidents, investigations and risks can be named, up to ten per item. They are printed in the minutes PDF. The panel shows only signed minutes of committees the reader can read, on the incident, investigation and risk pages. Tested, and I ran the main suite.

**Delivered differently**
- **People picker "role" filter.** The owner asked to filter "by department and role". The filter offers system roles (Reporter, Quality officer…), not job roles (staff nurse, pharmacist). Job role is only shown as a column (`apps/api/src/identity/people.controller.ts` lines 170-174, `/people/filters`). For choosing an investigation team, the job role is what a manager filters by. **This matters to a client.**
- **Spec 4, "sees… feedback to reporters".** The duplicate's reporter sees the kept incident's status and, once it is closed, its closing words. They are not notified when it closes, and they do not get the "visible to reporter" comments written on the kept incident during handling. More under quality finding 4.
- **Spec 6, "time to report uses the earliest report".** It was built as the form-filling time of the event's earliest report. The business measure "under 2 minutes" is about how long the form takes, so every duplicate report's real form time is now dropped from that measure (`apps/api/src/reports/measures.ts`, `earliest()`). Whether that is intended is in the Decisions list.
- **Nothing can be joined to a closed incident.** This is stricter than the spec, which only limited undo to before closure. More under quality finding 5.

**Deferred on purpose**
- AI hints in the duplicate candidates (already known). The business document puts "flagging likely duplicates" with AI reporting, and AI is out of the first release by decision, so nothing to tell the business.

**Missing**
- **Duplicates are not closed to investigation work.** A duplicate can still open an investigation and be linked to one from its own page. The spec implies the work is done on the kept incident. See quality finding 3.
- **Pickers outside today's list still use the old style.** These were not in the owner's list of screens, but the owner's request was about large hospitals in general:
  - The training course owner is chosen from only the first 100 staff (`apps/web/src/components/training/catalogue.tsx` line 76, `/training/people?pageSize=100`). Hospital staff after the 100th cannot be made course owners.
  - Risk owners (`/risks/people`) and policy owners and approvers (`/policies/people`) still use the old lists.
- **The spec still says "Status: … Nothing is built yet."** (`docs/specs/incident-duplicates.md` line 1-4). It also does not record the decisions taken since: severity on all three counts, triage over both reports, no kept reference for follow-up codes, and no joining to a closed incident.

**Success measures**
- **Share of reports triaged within deadline (95%).** Marking a report as a duplicate takes it out of this measure, including a report that was already overdue. I checked by running it: before marking, 1 measured and 0 on time; after marking, 0 measured. A unit can therefore make late triage disappear by marking. This is a finding.
- **Time for staff to submit a report (under 2 minutes).** It can still be produced, but it is now computed on events, not on reports (see "Delivered differently").
- **Change in reporting volume.** The main figure is now events, with duplicates shown beside it. Which number is the reporting-culture measure is a business decision (see Decisions).

---

### Quality check

#### Blocks a pilot

**1. The kept incident's record does not show what happened to it.** (Traceability; checked by running it.)
- After a report is joined to incident A, A's timeline shows only "reported", and A's audit trail shows only `incident_reported`. The join, its reason and any later undo are recorded only on the duplicate.
- Once a join is undone, nothing on A shows that a report was ever joined to it.
- Worse, when the duplicate needed a second signature, `markDuplicate` sets `signOffNeeded: true` on A. There is no audit entry, no timeline event and no revision bump on A (`incidents.service.ts`, the `tx.update(incidents).set({ signOffNeeded: true })` in `markDuplicate`). A control on the record changes and leaves no trace. That breaks the project rule that every change to a record is audited, and the business promise of a tamper-evident trail.
- A surveyor tracing A from first report to closure would see a second-signature requirement with no recorded cause.
- **What would satisfy them:** on the kept incident, add a timeline event and an audit entry for "report INC-… joined (by, when, reason)" and "INC-… separated again". Audit the carried-over sign-off requirement, naming the report that caused it.

**2. Marking a report as a duplicate takes it out of the "triaged within deadline" figure.** (Follow-through and the success measure; checked by running it.)
- A report that sat untriaged past its deadline and is then marked as a duplicate leaves both the numerator and the denominator (`measures.ts`, `where … status <> 'duplicate'`). The 95% figure can be improved by marking.
- Marking a report is a triage decision, so a surveyor would expect it to count as one.
- **What would satisfy them:** count duplicates in the triage-timeliness figure, with the marking time as their triage time. They can stay out of the event counts.

#### Should fix

**3. A duplicate can still open or join an investigation.**
- On a duplicate's page the investigations panel still offers "Open an investigation" and "Link to an investigation". The API answers `canOpenInvestigation: true`, and `GET /incidents/:id/investigation-candidates` returns 200. Checked by running it.
- `InvestigationsService.link` has no status check (`apps/api/src/investigations/investigations.service.ts` around line 299).
- This sends the event's root-cause work to the report that was set aside, which the spec's "link, don't fold" was meant to prevent.
- **Fix:** refuse both with a 409 on a duplicate, hide the buttons, and point to the kept incident.

**4. The duplicate's reporters are not told when the event is closed.** (Reporting culture: feedback.)
- The closing notification goes only to the kept incident's own reporter and assignee (`incidents.service.ts`, status move drafts `to: [incident.reportedBy, incident.assignedTo]`).
- A nurse whose report was joined gets one notice ("joined to…") and nothing after it, unless she goes back to look. Closing the loop with the reporter is exactly what the business document and accreditation bodies look for.
- **Fix:** on closing or reopening the kept incident, also notify the named reporters of its duplicates. Consider passing on the kept incident's reporter-visible comments as well.

**5. A late second report of an event that is already closed cannot be joined.**
- `kept_closed` refuses it. The handler can only "not take it forward", which is impossible for a serious report and loses the link for a minor one. Otherwise the report must be handled and closed on its own, so the event is counted twice.
- Second reports that come days later are common, for example an error found later on a chart audit.
- **What would satisfy them:** allow joining to a closed incident. The reporter would see the closing words at once, and undo would be refused as now. Or say plainly in the guide what to do. This is a business decision (see Decisions).

**6. The kept incident's handler is not told that another report was joined.**
- The joined report may hold new facts. Its assignee is notified, but the kept incident's assignee is not.
- **Fix:** add an in-app notice to the kept incident's assignee. Finding 1's timeline event would also show it.

**7. People picker: wrong filter and wrong sort order for browsing.**
- **The role filter is the system role.** Add a job-role filter (see "Delivered differently").
- **People are sorted by `users.name::text`, the stored name in all its languages as one piece of text.** Those keys come out as `"ar"` before `"en"`. So for a hospital with Arabic and English names, an English or French reader paging through hundreds of staff gets the list in Arabic alphabetical order. Staff with an English name only come after all the others. Code: `people.controller.ts` line 182; the demonstration hospital's names are stored in three languages.
- **Fix:** sort by the reader's language, falling back to the hospital's default language.

**8. The incident PDF of a kept incident lists only the references of its joined reports.**
- If a surveyor asks "show me how you handled this event", the PDF does not show each joined report's time, who joined it, when, or the reason.
- **What would satisfy them:** add an "Also reported as" table to the PDF, with the reason only for readers allowed to see the reporter, as on screen.

#### Nice to have
- **Reporter wording.** "Your report was joined to an **earlier** report of the same event" (`en.json` `incidents.duplicates.reporterJoined`) is untrue when the kept incident is the later, more severe report. "Another report" would be accurate and less dismissive.
- **Possible duplicates only matches same unit and same category.** The only fallback is typing a reference, and the incident list has no free-text search. A second report filed under the unit where the error was noticed, or under a neighbouring category, will not be suggested. Consider also offering same unit with any category.
- **Arabic name search** uses `ilike` with no normalisation of أ/إ/ا, ة/ه or ى/ي. Searching "احمد" will not find "أحمد". At hundreds of staff, search is the main way to find someone.
- **Follow-up code on a duplicate.** An anonymous reporter can no longer add information ("Nothing more can be added here"). A line telling them how to add new facts, for example by making a new report, would keep the channel open.
- **"Discussed at" on the kept incident** does not include committee discussions recorded against its duplicates.

---

### Decisions (for the business or owner)
1. **The reporting-culture number.** For "change in reporting volume", should the pilot's headline figure be reports (every submission) or events (duplicates left out)? The current build shows events, with duplicates beside them.
2. **The "under 2 minutes" measure.** Should it count every report's form time (the usability measure the business set), or only the earliest report of each event (as built)?
3. **Late reports of a closed event.** Allow joining to a closed incident, or require reopening it, or accept that such events are counted twice?
4. **Triage timeliness.** Confirm that marking a report as a duplicate counts as its triage decision for the 95% target, and is not left out.
5. **What "role" means in the picker.** Job role (nurse, pharmacist), system role, or both?
6. **Investigation work on a duplicate.** Confirm it must always go to the kept incident; finding 3 assumes it does.
7. **Other people pickers.** Should the pop-up picker also replace the course-owner, risk-owner and policy owner/approver pickers before the pilot?

---

### What I checked, and how
- **Ran:**
  - `vitest` on `test/incident-duplicates.e2e-spec.ts`, `test/people-picker.e2e-spec.ts` and `test/committees-records.e2e-spec.ts`: 26 of 26 passed.
  - A probe test of my own, run against the test database through a config in the scratchpad (no repository files changed): `/tmp/claude-0/-home-user-Trustline/27e57dce-c135-50c8-8f6c-7e38b18410e5/scratchpad/probe/probe.e2e-spec.ts`. It confirmed:
    - the drop in the triage-timeliness figure (1 measured becomes 0);
    - that a duplicate can open an investigation and is offered investigations to join;
    - that the kept incident's timeline and audit trail are empty of the join.
- **Read only:**
  - the documents: spec, contract (including the changes after security review 33), RESUME, business requirements, and the pilot guide's sections on duplicates, linking and the picker;
  - the duplicates logic in the API, the measures, breakdowns and pack changes;
  - the web dialogs and panels, the picker, the `/people` controller, the link dialog, the minutes records and the "Discussed at" panel;
  - the English wording.
- **Could not check:**
  - the screens in a browser. The web app was not run, so the triage drawer, picker paging, the phone layout and the Arabic/RTL screens were not used by hand;
  - the picker with a real list of hundreds of staff. The development database has no demonstration hospital loaded, so the sort-order finding comes from the code and the shape of the seed data;
  - whether the kept incident's closing notification reaches the duplicate's reporters. Read in the code (it does not), not run.

## Decisions taken (3 Dec)
1. Reporting volume: keep events as the headline with duplicates beside it (the owner-approved spec).
2. "Under 2 minutes": every report's own form time counts.
3. A late report can be joined to a closed incident; its reporter sees the closing words at once; undo stays refused after closure.
4. Marking counts as the report's triage decision for the 95% target (marking time = triage time).
5. The picker filters by both system role and job role.
6. Investigation work always goes to the kept incident.
7. The pop-up picker also replaces the course-owner, risk-owner and policy owner/approver pickers.
