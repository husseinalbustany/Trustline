# Quality review 5: training and awareness

## Decisions (30 November 2026, recommended choices taken)

- Q1: pilot training with T1-T6 done before go-live.
- Q2: expired mandatory training is non-compliant at once; no grace period.
- Q3: trainer qualification is later; any active staff member may train for the pilot.
- Q4: yes, importing past records and job roles is a go-live requirement.
- Q5: yes, a blended course needs both the online part and the session.
- Q6: confirmed, the External reviewer reads attendance lists and staff training files.
- Q7: escalation to training.manage over the unit is acceptable for the pilot.
- Q8: the course-document link and the revised-procedure decision are in the pilot; awareness campaigns later.
- Hadi: T3, T8, T13, T14, trainer on certificate. Karim: T1 and T4 (API), T5 reading. Ziad: T2 (API), T5 sheet PDF/CSV, T9 import. Maya: T6, T7, T10, T12 and the screens for T1, T2.

# Quality review: training and awareness (branch claude/wonderful-mendel-bb1urc, HEAD 3134e39)

## 1. Verdict

**Not ready for a pilot hospital's education department. A narrow pilot is possible with named conditions (T1 to T6).**

The parts of the module that produce evidence are good enough for a pilot: signed attendance (own phone, shared tablet, rotating QR), the trainer's hashed sign-off, quizzes scored on the server, signed course versions, and bilingual certificates with a check page. What a surveyor asks next is not answerable:
- who is not trained;
- whose training has lapsed;
- the training file of one named person;
- the signed sheet for last month's session.

No screen answers these. Expiry and escalation are also not built.

## 2. Business check

**Delivered**
- **Catalogue.** Each course has a code, a name and description per language, a delivery type, an owner and owning unit, a duration, a renewal period and its languages. Versions are signed and hashed when published, and "retraining needed" assigns the course again.
  - Screen: `/training/courses`.
  - Tests: `apps/api/test/training.e2e-spec.ts`, `training-review-25*.e2e-spec.ts`.
  - Screenshots: `d2-course-details-*`, `publish-sign-en-1280.png`.
- **Matrix by unit and job role.** Requirements are mandatory or recommended, each with a due period. The background check assigns joiners and movers and withdraws leavers.
  - Screen: `/training/matrix`.
  - Code: `training-check.service.ts`.
- **Signed attendance and trainer sign-off.**
  - Attendees sign three ways: on their own device, on the trainer's tablet, or by a QR code that changes every 30 seconds.
  - The trainer can strike a signature, enter attendance from paper, and mark people absent, excused or "not yet".
  - The trainer's sign-off hashes the list and makes the training records.
  - Test: `training-sessions.e2e-spec.ts`. Screenshots: `d2-session-*`.
- **Quizzes.** Pass mark, limited attempts, wait between attempts, time limit, extra attempts given with a reason. Answers are never sent to the browser before submission.
  - Test: `training-quizzes.e2e-spec.ts`. Screenshots: `d2-quiz-*`.
- **Certificates.** A server-made PDF in one language or two side by side (Arabic laid out right to left), with "valid until", a fingerprint, a QR code and a check page.
  - Tests: `training-certificate*.e2e-spec.ts`.
  - Files: `d2-CRT-2026-00001-*.pdf`, `d2-certificate-check-*`.
- **Records.** Training done elsewhere is recorded with the manager's signature. A record can be voided with a reason and a signature, and the void reopens the assignment. Records and assignments are in the full data export. Test: `training-records.e2e-spec.ts`.
- **Committee pack training section.** Counts only, with small cells hidden (`reports/packs/content.ts:367`).

**Delivered differently**
- **Training matrix.** It is a list of requirements, each showing "Open assignments: N" (`d2-lr15-matrix-en-1280.png`). It is not the grid of courses against job roles with the share compliant. A client will notice: the word "matrix" in the brochure means a grid.
- **Delivery types.**
  - On-the-job sessions are accepted by the API (`sessions.service.ts:54`), but the session planner offers only classroom and blended courses (`sessions.tsx:94`).
  - A blended course can be completed online alone, with no session (`records.service.ts:146`).
- **Online courses.** The screens let a manager write text only. Links to controlled documents (`documentIds`) and to video (`links`) exist in the API, but no screen sets them.
- **"% trained per department".** It appears only in the committee pack, and it measures something else: the share of assignments completed (see T4).
- **"Attendance records per employee".** Only the person's records are shown, inside the Administrator's Users page (`admin/user-form.tsx:544`). There is no record page for the person and no export.

**Deferred on purpose (the spec lists these)**
- Uploaded files, SCORM and xAPI packages, and LMS synchronisation. This matches Phase 4 in the business document.
- Job roles from single sign-on or HR data. The business document places "assigned automatically ... from SSO/HR data" in this module, and SSO in Phase 0. The decision taken since (SSO only for clients who ask) covers this, but **sales must not promise automatic assignment on joining**.
- AI-written questions. These are Phase 2 in the business document, but they are overridden by the "no AI in the first release" decision.
- People with no account, a public certificate check, continuing-education credits, competency frameworks beyond the on-the-job sign-off, and offline signing.

**Missing (asked for, not excluded in the spec, not built)**
- Compliance reporting:
  - by unit, course and job role;
  - the overdue, expiring and expired lists;
  - CSV export "as evidence for JCI and CBAHI".
- Renewal before expiry, reminders before expiry, and **escalation to managers for overdue staff**.
- Awareness campaigns (posters, safety messages, micro-learning).
- Links to the rest of Trustline:
  - a revised policy triggering training;
  - an action or RCA assigning training;
  - the "training alone is a weak corrective action" warning;
  - risk controls naming a course.
- Import of past records.
- The attendance sheet export.
- The person's training-file page and its CSV or PDF.
- Dashboard tiles and the `training.compliance` measure.
- Session reminders ("tomorrow", "not signed off") and the immediate email when a session is changed or cancelled.
- Finding a walk-in on the shared tablet by employee number.

**Success measures.** The business table sets no training measure. The spec's `training.compliance` (target 90%) cannot be produced:
- it is not in `reports/measures.ts`;
- it has no snapshots;
- no dashboard tile shows it.

The pack's "share" is a different number (T4). If the business reports a training figure to a pilot, it would be wrong today.

## 3. Quality check (ranked)

**T1. No compliance view. The coordinator's main question cannot be answered.** (Critical)
- **What I saw.** There is no Compliance page. `/training/assignments` loads a fixed `pageSize=100` (`work.tsx`, Assignments) and filters by state only. It has no unit, course or job-role filter, does not show the person's unit, and has no export.
- **Why a surveyor objects.** "Who in the emergency department is overdue on life support, and what are you doing about it?" is the spec's own test question. In a 600-bed hospital with 10 mandatory courses there are thousands of assignments; the page shows the first 100.
- **What would satisfy them.**
  - Build step 9 at its minimum: compliance by unit (with the units beneath it) and by course.
  - Each figure opens the list of people behind it (overdue, expiring, expired).
  - CSV of each view.
  - The unit, course and person filters the API already accepts.

**T2. A person's training file is only open to Administrators, and is incomplete.** (Critical)
- **What I saw.**
  - Records appear only on the Users admin page, which needs `users.manage` or `roles.manage`. The Quality officer, Department manager and External reviewer roles hold neither.
  - "Record training done elsewhere" is reachable from that page only (`d2-certificate-en-1280.png`).
  - The file shows records only: no assignments, quiz results, sessions attended, or campaigns.
  - There is no CSV or PDF.
- **Why it matters.** "Show me this nurse's training file" is the first thing a JCI or CBAHI surveyor asks on a staff-file review. The external reviewer role was granted `training.view` for exactly this (decision 19), yet has no screen to use it.
- **What would satisfy them.**
  - A `/training/people/[id]` page for anyone who reads that person's training, with assignments, records, quiz results and attendance, newest first, and CSV and PDF exports.
  - A person search from the compliance lists.
  - "Record training done elsewhere" moved there.

**T3. Expired training does not show as expired, and the settings promise things the system does not do.** (Critical)
- **What I saw.**
  - The training check neither renews nor reminds about expiry; it has no escalation (`training-check.service.ts` handles due-soon and overdue only).
  - When a record expires, the matrix assigns the course again with reason "Required for your job role", due *today + due days* (`reconcile()`, around line 218). So a nurse whose life-support training lapsed yesterday shows as **"Due"** for another 30 days, not "Expired" or "Overdue".
  - She is told nothing before it lapses.
  - `renewBeforeDays`, `escalateAfterDays` and `complianceTarget` are stored and used nowhere. The settings page still says "The person's managers are then told each week" and "below which a unit is flagged".
- **Why it matters.** Lapsed life support, fire safety and infection control is the commonest training finding in a survey. Showing it as "due" hides it from the quality team.
- **What would satisfy them.**
  - Implement renewal (`renewal`, due on the expiry day), the 60/30/7-day reminders, "expired" as its own state, and the weekly escalation.
  - Until then, hide the three settings and the course's "Ask for renewal" field, so the product does not promise them.

**T4. The committee pack's training share overstates compliance.** (High)
- **What I saw** (`reports/packs/content.ts:367-385`): the share is completed assignments divided by assignments due.
  - An assignment completed in 2024 still counts as "completed" after its record expired.
  - The new assignment after expiry is due in the future, so it is left out.
  - Recommended and manager-assigned courses count alongside mandatory ones.
  - It reads the current status, not the status at the month's end.
- **Why it matters.** A committee signs a pack that says 95% trained while lapsed records sit unseen. A surveyor who compares the pack with a staff file finds the gap, and the signed pack becomes evidence against the hospital.
- **What would satisfy them.** Compute the figure as the spec's `training.compliance`:
  - mandatory requirements only;
  - "holds a record that counts at the month's end";
  - worked out from the insert-only events.

  Use the same definition in measures, the pack and the dashboard.

**T5. Signed attendance cannot be shown to a reader or a surveyor, and cannot be exported.** (High)
- **What I saw.** A session is visible only to `training.manage` over its unit, its trainers and the people on its list (`sessions.service.ts:777`). `training.view`, and therefore the External reviewer, sees no session. There is no attendance sheet PDF or CSV.
- **Why it matters.** "Show me the signed attendance of last month's fire training" is the spec's own surveyor question. Today it can only be answered by a manager on screen.
- **What would satisfy them.**
  - Let readers see sessions and lists over their units.
  - Add the attendance sheet PDF and CSV. Each row says how the person signed, with the time and signature reference; the sheet carries the trainer's sign-off (who, when, list fingerprint) and the struck rows with their reasons.

**T6. Paper attendance is labelled "Signed", and the reasons behind a list are hidden.** (High)
- **What I saw.**
  - `d2-session-held-en-1280.png` shows "Amal Admin, **Signed**, signed …, from paper". The pill reads state `attended`, which is worded "Signed" (`session-page.tsx:332`).
  - The paper sheet's reference is not shown.
  - The reason for a strike is not shown.
  - The held session does not say who signed it off, or when.
- **Why it matters.** Decision 10 says paper is "never shown as signed by the attendee". An e-signature record that overstates what was signed is the kind of thing that discredits all the others in an audit.
- **What would satisfy them.**
  - A distinct "Recorded from paper (sheet X)" state.
  - The strike reason shown under a struck row.
  - "Signed off by … on …" on the held session.

**T7. On-the-job competency cannot be delivered from the screens.** (High)
- **What I saw.**
  - The session planner filters out on-the-job courses (`sessions.tsx:94`).
  - The error message says "Sessions are for classroom and blended courses".
  - My training tells the person "Done with your trainer at work: ask your manager". The manager has no screen to record it.
- **Why it matters.** Surveyors look first for competency assessment by direct observation (for example the JCI staff qualifications chapter and CBAHI competency requirements), more than for classroom hours.
- **What would satisfy them.**
  - Offer on-the-job courses in the planner.
  - Word the trainer's sign-off as "observed doing the task to the standard".
  - Show "not yet competent" as its own outcome.

**T8. A blended course is completed by its online part alone.** (High)
- **What I saw.** `completeOnline` accepts blended courses and makes the record, with no session (`records.service.ts:146`).
- **Why it matters.** Life support is the typical blended course: theory online, then hands-on skills. A certificate issued with no skills session would be a serious finding.
- **What would satisfy them.** For blended courses, the online step completes nothing by itself. The session's record is the training record and names both parts, as the spec says.

**T9. Going live needs staff, job roles and past records loaded, and there is no way to load them.** (High; pilot go-live)
- **What I saw.**
  - Job roles are set one person at a time on the Users page.
  - There is no CSV of people, and no import of past records (spec step 8, not built).
  - Training done elsewhere is entered one by one by a manager.
- **Why it matters.**
  - A 1,500-staff hospital cannot use a matrix by job role until every person has a role.
  - Its existing life-support and fire records would show every nurse as "Due" on day one.
- **What would satisfy them.** A CSV import of job roles, and of past records (signed by the importer, marked `imported`), before go-live.

**T10. People pickers stop at the first 100 names.** (Medium)
- **What I saw.** The "Assign a course" checkboxes and the trainer list load `/training/people?pageSize=100` with no search and no unit filter (`work.tsx`, `sessions.tsx:41`). The API already supports `search` and `orgUnitId`.
- **Why it matters.** The coordinator cannot reach anyone whose name sorts after the 100th.
- **What would satisfy them.** Search, filter by unit, and "everyone in this unit".

**T11. Links to policies, actions and risks are missing.** (Medium)
- **What I saw.** A course cannot be linked to its documents from the screens. Nothing connects to policies, actions or risks:
  - no "procedure revised, decide on retraining";
  - no action naming a course;
  - no "training alone rarely stops this happening again" warning (a sentence the presentation quotes);
  - no risk control linked to a course.
- **Why it matters.** "Who was trained on the revised falls procedure, and when?" has no answer. Linking policy to training is the module's selling point ("from policy to proof that staff were trained").
- **What would satisfy them.** Spec step 8, starting with the course–document link and the revised-procedure decision.

**T12. Online completion is weak evidence.** (Medium)
- **What I saw.**
  - The "Complete" button sits on My training. The person never has to open the content.
  - For a course without a quiz, a signature completes it.
  - The signing prompt says only "Your signature records that you have completed this course". It omits the course code and version, and the "and I understood it" the business asked for ("received and understood").
- **What would satisfy them.**
  - Show the full statement (course, code, version, "and I understood it"), as sessions already do.
  - Put Complete at the end of the course page.

**T13. Signing never closes by itself.** (Medium)
- **What I saw.** The spec says signing closes 2 hours after the end. That is enforced only when the trainer *opens* signing (`sessions.service.ts:805`), not when an attendee signs. No "not signed off" reminder exists.
- **Effect.** A session can stay in "Signing open" indefinitely: attendees can sign days later, and nobody gets a record.
- **What would satisfy them.** Close signing at end + 2 hours in the check, and send the "not signed off within 2 days" reminder.

**T14. The certificate check says "Valid" for a record that no longer counts.** (Medium)
- **What I saw.** `certificates.service.ts:68` knows only valid, expired and voided. A record of a version superseded by a "retraining needed" version is checked as "Valid … counts today", while the person's records say "Earlier version: no longer counts".
- **What would satisfy them.** A "superseded" status on the check page, and a mark on the PDF.

**T15. Smaller things that would embarrass us in a pilot.** (Low)
- The certificate of a session does not name the trainer, though the spec says it should. The data is loaded (`certificates.service.ts:114`) but not printed.
- My training gives no expiry warning, and there are no dashboard tiles.
- Awareness campaigns are absent altogether, but "Training & awareness" is the module's name.
- The floating "1 Insight" button covers the "Training sessions" menu item in every screenshot.

## 4. Questions for the business

1. Is a pilot of "catalogue, sessions, signed attendance, quizzes, certificates" acceptable, with T1 to T6 done before go-live? And which pilot (JCI or CBAHI) starts with training?
2. Once mandatory training expires, is the person non-compliant at once? Hospitals usually say yes, for example life support. Or is there a grace period? Today the system gives one silently (T3).
3. Must a trainer hold a valid record of the course they teach, or an instructor qualification, for life support? Today any member of staff can be a trainer.
4. Is loading historic records from the hospital's spreadsheet a go-live requirement (T9)?
5. Does a blended course need both the online part and the session (T8)?
6. Decision 19 said the External reviewer reads attendance lists and staff training files. Confirm, since the built code does not allow it (T2, T5).
7. Escalation goes to "people with `training.manage` over the unit" (decision 3). In hospitals this is usually the head nurse or line manager. Is that acceptable for the pilot?
8. Should awareness campaigns, or the policy-to-training link, be in the pilot? Both are in the business document's description of the module.

## 5. What I checked

- **Read:**
  - `docs/business-requirements.md`;
  - `docs/specs/training.md`, including the "Built" and security review 25 sections;
  - `apps/api/src/training/**`, with the services, the check and the controllers in detail;
  - `apps/web/src/components/training/**`;
  - the web pages and navigation;
  - the English training dictionary;
  - `reports/packs/content.ts`;
  - the built-in roles in `identity/permissions.ts`.
- **Looked at:** the `d2-*` screenshots (held session, matrix, My training, the certificate on the Users page) and the text of the EN and FR+AR certificate PDFs.
- **Not run:** I did not start the apps or run the tests, because engineers are editing the branch now. Statements about tests rest on the test files existing, not on running them. Each behaviour finding above comes from reading the code and is cited with the file.
- **Not checked:** the Arabic and French wording (left to bilingual-reviewer), security (covered by reviews 25 and 26), and how fast the check runs at hospital scale.

Key files:
- /home/user/Trustline/apps/api/src/training/training-check.service.ts
- /home/user/Trustline/apps/api/src/training/records.service.ts
- /home/user/Trustline/apps/api/src/training/sessions.service.ts
- /home/user/Trustline/apps/api/src/training/certificates.service.ts
- /home/user/Trustline/apps/api/src/reports/packs/content.ts
- /home/user/Trustline/apps/web/src/components/training/work.tsx
- /home/user/Trustline/apps/web/src/components/training/sessions.tsx
- /home/user/Trustline/apps/web/src/components/training/session-page.tsx
- /home/user/Trustline/apps/web/src/components/admin/user-form.tsx
- /home/user/Trustline/apps/web/src/i18n/dictionaries/en.json (training.settings)