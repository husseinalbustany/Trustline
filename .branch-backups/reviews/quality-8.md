# Decisions: all recommendations taken (2 Dec)

## Quality review 8: all modules together, final pre-pilot check

Branch `claude/wonderful-mendel-bb1urc` at HEAD 8724048. I changed no files. I read the business requirements, every spec, the pilot set-up guide, the five role guides (`docs/training-guides/*.docx`), quality reviews 1–7 and security review 30, then the code wherever two modules meet. Earlier findings that are now fixed are not repeated (review 7's B1 and B2, action print, the 45-day sentinel cap).

### Verdict

**Ready for a pilot once four named conditions are met.** Taken together, the modules hold up well. The sentinel event can be followed from report to triage, two-person closure, an RCA within 45 days, signed approval, actions with a required effectiveness check, and into the committee pack and the measures. A surveyor can follow that chain on screen. Status words and overdue rules are mostly the same across modules. The audit trail and the signatures would satisfy JCI or CBAHI.

What fails is at the joins, and in the pilot material rather than the engine:
- A small hospital cannot close a death or a sentinel event if it follows the guide.
- Owners of incident, RCA and committee actions are never emailed.
- The go-live practice records stay in the hospital's measures for good.
- The role guides say nothing about investigations, committees or the action tracker.

All four are cheap to fix: mostly guide changes plus one digest change.

### Blocks a pilot

**B1. In a small hospital, a death or sentinel event cannot be closed.**
- **What I saw:** closing one needs a second person holding `incidents.sign_off` who did not ask for the closure (`apps/api/src/incidents/status.ts:150`, moves at 176–196). Among the built-in roles only the Quality officer holds it (`apps/api/src/identity/permissions.ts:210-218`).
- **Why the guide doesn't cover it:** section 5 solves the "nobody left to approve" problem for RCAs only. Its option 2 (an "RCA approver" role for the medical director) gives investigation permissions, not `incidents.sign_off`. Risk closures that need a second signature have the same single-Quality-officer problem (guide line 245).
- **Scenario:** a hospital with one Quality officer picks option 2. The first death is triaged and closure is asked for. It then sits in "Awaiting sign-off" for good, and the go-live check at guide line 589-591 cannot pass.
- **What would satisfy:** in section 5 and the checklists, require at least two people who can sign off incident closures. Add `incidents.view` and `incidents.sign_off` to the RCA approver role, or name a deputy Quality officer. Do the same for risk closures.

**B2. Owners of actions from incidents, investigations, committees, and of standalone actions, are never emailed.**
- **The spec says** these reminders "reach the person through the morning digest ('Actions due')" (`docs/specs/actions.md:198-201`).
- **The code differs:** the digest's actions section comes from the risks module (`apps/api/src/email/digest.service.ts:133-158`). That uses `RISK_SOURCES = ['risk','assessment']` (`apps/api/src/risks/work.service.ts:62,705`), and its links go only to risks and assessments.
- **No other email covers them:** `action_assigned`, `action_due_soon` and `action_overdue` are in-app only (`apps/api/src/email/kinds.ts:18-40`).
- **Scenario:**
  - A biomedical engineer owns the "stronger" action from a sentinel RCA, and rarely signs in.
  - They get no email when it is assigned, when it is due soon, when it is overdue, or in the morning summary.
  - The first email anyone gets is the managers' weekly count, 14 days after it is overdue.
  - A client without the risk module gets no actions in the digest at all.
- **Why it matters:** this directly undermines the "overdue actions under 10%" measure and guide section 8 ("Remind the owner… 7 days").
- **What would satisfy:** build the digest's actions section from the tracker's "mine" list (every source), as `checksDigestFor` already does for effectiveness checks. Add a test with an incident action and a committee action.

**B3. The go-live practice records stay in the real figures for good.**
- **What the guide asks:** practice incidents, a practice sentinel event, an RCA and actions, made in the pilot hospital itself (guide lines 491-493, 589-595, 612-614).
- **Why they can't be removed:**
  - Records cannot be deleted.
  - A sentinel event cannot be set aside (`serious_cannot_be_rejected`).
  - `incidentFigures` counts every report sent, whatever its status (`apps/api/src/reports/measures.ts:323-355`).
- **Where they show up:** the practice sentinel event appears in "Reports submitted", "Triaged on time", "Sentinel events investigated in time", the pack's list of serious and sentinel events (with its reference), and the first three months that become the reporting baseline when none is entered.
- **Scenario:** a surveyor reads month one's signed pack and asks about the sentinel event that never happened.
- **What would satisfy:** run the go-live checks in a separate practice client set up the same way, or before the first counted month with the baseline entered by hand. Say which in the guide. (Decision 1.)

**B4. The role guides handed to staff do not cover the journeys a surveyor traces.**
- **What I saw:** the Quality officer guide never mentions investigations or RCA. It does not explain the action tracker or what to do after "not effective", and it does not cover committee meetings or signing minutes. The Department manager guide does not mention investigations either, although that role holds `investigations.manage`.
- **Committee chairs have no guide at all.** Neither does the medical director in the "RCA approver" role from guide section 5.
- **What would satisfy:** before go-live, add sections on running an RCA, approving it, actions and checks, and committee meetings and minutes, plus a one-page chair guide.

### Should fix

1. **No printable or exportable incident record, and no incident list export.** This has been open since quality reviews 1 and 2.
   - Every other module has one: the RCA PDF, action PDF, minutes PDF, document PDF, risk print and CSV, actions CSV, and training files.
   - Incidents have only on-screen views (`incidents.controller.ts` GET routes) and counts by type, harm or month (`reports.controller.ts:64-79`).
   - Questions it cannot answer: "Give me Q3's falls with status and harm", a file for a regulator, a legal hold.
   - Fix: a printed or PDF incident record (with its timeline, actions, investigation and linked risks) and a CSV of the incident list as filtered, both audited like the others.
2. **Committee minutes cannot point to what was discussed, are permanent once signed, and carry no privacy warning.**
   - Minute items are free text only (`docs/specs/committees.md` decisions 4-5; `apps/api/src/committees/input.ts`). After signing, the database refuses any change.
   - The only "do not name people" hints are on other screens; `committees.items.*` in `en.json` has none.
   - The result: a patient-safety committee will type the patient or case name to say which case. It can never be removed, and it goes into the PDF and to the External reviewer. Nothing on the RCA or risk page shows "presented to the committee on <date>".
   - Fix: an optional "record discussed" reference (INC/INV/RSK) on an item, shown back on that record, plus the same privacy warning used on investigation notes.
3. **The audit trail can only be reached from incidents, documents and users.**
   - Reference search covers incident references and document numbers only (`apps/api/src/audit/trail.service.ts:175-180`).
   - The "Audit trail" link (`auditPathFor`) is only on `incident-detail.tsx`, `document-page.tsx` and `user-form.tsx`.
   - "Who did what on INV-…, RSK-…, ACT-…, CMT-…" means filtering by area and date by hand.
4. **Committee chairs need `reports.view` to sign packs, but the guide says chair roles need no permissions** (guide lines 261-265).
   - The pack chair must hold `reports.view` over the scope (`apps/api/src/reports/packs/packs.service.ts:112-115, 310, 363`). Members also need it to read an issued pack.
   - Scenario: following the guide, the chair is not offered when the first monthly pack is sent (`chair_not_eligible`).
   - Fix: say so in step 4 and add "a pack sent and signed" to the go-live checks in 11.3.
5. **Leadership is neither told of sentinel events nor able to see them.**
   - `sentinel_flagged` goes to whoever can sign off a closure and to organization-wide triagers (`incidents.service.ts:1686`).
   - The Approving authority (the medical director or CEO) holds no incident permission (`permissions.ts:262-275`).
   - JCI and CBAHI both expect leadership to be informed. Regulator reporting is deferred, so nothing tracks notification to the MOH or the patient safety centre either.
   - Fix: a guide step giving leadership `incidents.view` (or a "sentinel alert" role), and telling the business that regulator tracking is not in the pilot.
6. **The guide makes the Actions module sound automatic.**
   - Guide 1.1 says "Actions come with every module that makes them".
   - In fact the single tracker across sources, its CSV, unit views and standalone actions need the `actions` module in the plan (`tracker.controller.ts:66-72`, `subscriptions/modules.ts:14`).
   - Fix: list **Actions** among the modules to include.
7. **Incident categories are fixed, and there is no "who was affected".**
   - The ten default categories cannot be edited (`apps/api/src/incidents/categories.ts`; no write route).
   - Incidents do not record whether a patient, staff member or visitor was affected (`schema.ts:738-790`), so staff injuries (the ISO 45001 claim) cannot be separated from patient harm.
   - A CBAHI hospital's own taxonomy cannot be matched. This has been open since review 1, and the guide does not say it.
8. **The guide does not cover Reports › Settings.**
   - Without an entered baseline, the "more reports" target becomes the first three months, practice records included.
   - Targets are per client (decided 28 Nov). Agreeing them belongs in 11.1 "Decisions".
9. **The "Accreditation standard" choice changes nothing.** It is stored and shown only (`platform-tenants.controller.ts:48`). The CBAHI pilot runs on the JCI-shaped defaults: 45 days, and the sentinel question asked only at severe harm or death. (Decision 3.)
10. **The dashboard has no investigations tile.** "Sentinel events without an approved investigation" and "overdue RCAs" appear only on the Investigations page and in the pack. The other modules all have tiles.

### Nice to have

- **Action pills differ on the risk page.** There, "In progress" is amber and a failed check shows a green "Effectiveness checked" beside a red "Not effective" (`components/risks/risk-sections.tsx:403-443`). The tracker, investigation and committee pages use one pill, `stateOf` (`lib/actions.ts:153-160`). Use one everywhere.
- **The guide is missing:**
  - forgotten passwords: administrator reset links, with reporting without sign-in as the night-shift fallback;
  - setting up External reviewer access before a survey, and what they will see;
  - where to see the daily audit-chain check.
- **A monthly pack can sit as a draft for ever.** Only one `report_pack_drafted` notice is sent.
- **The sentinel question gives no guidance.** Its help could point to the hospital's own sentinel event list (for example wrong-site surgery or a retained object, whatever the harm).
- **README line 213** still lists investigations and actions as not built.
- **Guide 2.3 and 11.1** still say "There is no bulk import of users". Update them when the staff import screen ships (known).

### Business check

**Delivered**
- **Incidents:** reporting signed in, by public link or QR, anonymous with a follow-up code; triage, deadlines, two-person closure for sentinel events and deaths; feedback to the reporter.
- **Investigations:** timeline, 5 Whys, fishbone, causes, recommendations, strength check, signed approval, bilingual PDF, grouped incidents, sentinel closure gate.
- **Risk management:** 5×5 matrix, registers, controls, reviews, heat map, escalation to committees, signed acceptance and closure.
- **Actions:** one tracker, owners and due dates, escalation, effectiveness check with a required follow-up after "not effective".
- **Policies:** versioning, approval routes, e-signature, acknowledgement, bilingual PDF, import of existing documents.
- **Training:** matrix, signed attendance, quizzes, certificates, expiry, compliance.
- **Reports:** measures over 12 months, Pareto, CSV, signed committee packs.
- **Committees:** meetings and minutes, signed, with actions arising.
- **Audit and exit:** tamper-evident audit trail, External reviewer, full data export.
- **Languages:** English, Arabic and French.
- Evidence: the e2e suites named in reviews 4–7 (API 1621/1621 at 77a4027 per commit 024aa7f). I did not re-run them.

**Delivered differently**
- **Categories:** "configurable" in the business document; built as ten fixed ones.
- **Exports:** Excel/PDF asked; built as CSV plus PDFs, and no incident record or incident list at all.
- **Evidence on an action:** text plus a reference, no files.
- **Escalation:** stops at the source's managers.
- **Training matrix:** filled by hand and CSV import, not from SSO or HR data.
- **Action reminders:** in-app only outside risks (B2).

**Deferred on purpose, but the business document expected them in MVP or Phase 1, so the business must be told**
- SSO and the embedded "Report" button.
- AI drafting and report structuring.
- File attachments.
- Patient identifiers, people involved, medication details and the NCC MERP index (the compliance table claims "built-in harm scales").
- Regulator-reporting tracking.
- A second sign-in factor (MFA).
- Report builder and scheduled reports.
- Already known: FMEA, branding, mobile app, training-policy link.

**Missing (asked for, not excluded in any spec, not built)**
- **Safety alerts and lessons-learned broadcast.** Named in the Phase 1 MVP scope line.
- **"Good catch" recognition.** Suggested for Phase 1, waiting on the business.
- **Incident category management.** Asked under Administration.
- **Category-specific forms.**
- **A printable or exportable incident record.**

**Success measures**
- All six measurable ones are produced, with month-end history: time to report, reporting volume, triaged on time, overdue actions, policies past review, acknowledgement.
- Two caveats: practice records pollute them (B3), and the volume baseline is not in the guide (S8).

### Decisions

1. **Go-live practice:** run it in a separate practice client (recommended), or in the pilot client before the first counted month?
2. **Small hospitals:** must every client have at least two people able to sign off sentinel or death closures and risk closures before go-live? (Recommended: yes, a checklist item.)
3. **CBAHI pilot:** keep the JCI-based defaults (45 days, the sentinel definition), or set CBAHI's own? Should "Accreditation standard" drive them?
4. **Leadership:** should the medical director or CEO be alerted to every sentinel event and able to read it? (Recommended: yes.)
5. **Regulator reporting, patient identifiers and NCC MERP** are not in the pilot: confirm that both pilot hospitals accept this in writing.
6. **Safety alerts and "good catch":** keep them in Phase 1 as the business document says, or move them later?
7. **Incident categories:** let each pilot edit its list, or agree one fixed list with both pilots before go-live?

### What I ran, read and could not check

- **Ran:** read-only queries only. The database holds 23 tenants, including the demo ones. I also checked the role guides by extracting their text.
- **Read:**
  - the business document, all specs, the pilot guide, the role guides, and reviews 1–7 and security 30;
  - the API: incidents status and closure, the measures, packs and their sections, the investigations pack section, the tracker, actions measures and reminders, email kinds and the digest, the risk digest, permissions, audit search;
  - the web: navigation, the action and risk pills, the incident and investigation components, the audit links, the English dictionary.
- **Could not check:**
  - I did not start the apps or drive any screen, so B1–B4 come from reading the code and documents.
  - I did not open the Arabic or French screens, the PDFs, or real email.
  - I did not time a report.
  - I did not see the staff import screen or the accessibility pass, which are both in progress.
## Decisions taken (2 Dec)
1. Go-live practice runs in a separate practice client set up the same way; the pilot client starts clean.
2. Yes: at least two people able to sign off sentinel/death closures and risk closures, as a checklist item.
3. The pilot keeps the JCI-based defaults (45 days, sentinel question); "Accreditation standard" driving them is later. To confirm with the CBAHI pilot.
4. Yes: leadership is alerted to sentinel events — holders of incidents.view for the whole organization receive the sentinel notice; the guide gives the medical director that role.
5. Regulator reporting, patient identifiers and NCC MERP are not in the pilot: needs written acceptance from both pilots (owner).
6. Safety alerts and "good catch" stay in Phase 1, built after the pilot starts (owner to confirm).
7. One agreed category list for the pilot; category management in the next session.
