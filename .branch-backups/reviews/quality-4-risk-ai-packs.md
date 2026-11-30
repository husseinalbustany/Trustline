# Quality review 4: risk management, AI insights and the assistant, committee packs

## Decisions (30 November 2026; the business asked for work to continue without questions)

- Q1: AI stays off for both pilots until the legal review and the business turn it on; drafting is gated the same way on pilot clients.
- Q2: closing a risk that is before a committee is routed to a member of that committee.
- Q3: yes, closures of High and Extreme (or escalated) risks appear in the pack.
- Q4: yes, a pack belongs to a named committee with a meeting date; signature meaning "presented to and reviewed by <committee> on <date>"; one list of committees (the risk committees become committees).
- Q5: FMEA stays later; the pilot hospital is told plainly that HIRA and the area assessment are what is offered.
- Q6: yes, a training section in the pack.
- Q7: "Ask the policies" stays Phase 2, behind the legal review.
- R1-R3, S5: Karim. P1, S1: Ziad. S2: Maya. S3: pilot go-live checklist. A1-A4: Karim after the risk items.

# Quality review: risk management, AI insights and chat assistant, committee packs (branch claude/wonderful-mendel-bb1urc, HEAD 08f98c2)

## 1. Verdict

- **Risk management:** ready for a pilot once three conditions are met (R1 to R3).
- **Committee packs:** ready for a pilot once one condition is met (P1).
- **AI insights and the chat assistant:** not ready to offer to a client. They are switched off for every client until Trustline clears them. Before clearing, four things are needed (A1 to A4) and the business has to answer Q1.

The risk module answers most of what a surveyor asks: the register, the criteria, the top risks and what was done about them, and who accepted a risk and when. The gaps are where a high risk can leave the committee's view without the committee knowing.

## 2. Business check

**Delivered**
- **The register.** It covers department and organisation-wide risks, a 5×5 matrix the client can configure, controls, reviews, the heat map, and incidents linked to risks.
  - Screens: `/risks`, `/risks/heat-map`, the risk page, settings, "My risks", "Reviews due", committee pages.
  - Tests: `apps/api/test/risks*.e2e-spec.ts` (7 files). Screenshots in `shots-risk/` (`register-`, `heat-`, `risk-`, `f5-signed`, `f7-closed`, `f9-*`, `f11-*`).
- **Signed acceptance above tolerance and signed closure.** Both go through the approval engine (`risks-approvals.e2e-spec.ts`, `f5-signed.png`, `f7-closed.png`).
- **Assessments.** The area form and HIRA, with rows carried to the register (`risks-assessments.e2e-spec.ts`, `f11-completed.png`).
- **Success measure "overdue corrective actions under 10%".** It can now be produced: it is on the dashboard and in monthly snapshots (`dash-mona-en-1280.png`, `risks-measures.e2e-spec.ts`). Two new measures (risks past review, risks not addressed) also have month-end history.
- **Committee packs.** A frozen monthly report with commentary, signed by a chair with a fingerprint, plus a server-made PDF (`report-packs.e2e-spec.ts`, `shots-packs/RPT-2026-00001-en.pdf`).
- **AI on incidents, for whoever triages.** Category and severity suggestions, likely duplicates, a closure summary and possible causes, each with evidence and the fixed notice. Incidents that need a medical decision are kept out of it (`ai-insights.e2e-spec.ts`, `flow-insights-*.png`, `s4-medical-*.png`).

**Delivered differently**
- **AI on incident reports.** The business document says AI turns a typed description into a report and suggests category, severity and location while the person reports. What was built suggests category and harm to the person triaging, after the report is in. Nothing helps the reporter, and nothing suggests a location. A client would notice, but it is consistent with the "not now" decisions.
- **The chat assistant.**
  - Only managers holding `assistant.use` can use it.
  - It reads incidents plus document titles and review dates. It does not read document text, and it does not read risks, actions or training.
  - The business's analytics example, "falls by ward, last 6 months", cannot be answered: the figures it is given are by status, by type for this month and last, and by category for last month only.
- **Committee pack sign-off.** The business decided "signed by the committee chair". As built, the chair is any person holding `reports.view` over the scope, chosen when the pack is sent. The pack names no committee.

**Deferred on purpose (listed in the specs)**
- Risks: links to training and to investigations, opportunities, FMEA, JHA, a shared library of controls, AI suggestions on risks, bow-tie diagrams, key risk indicators.
- Assessments: no reminder when an assessment is due for review, and a raised row does not carry its rating (`risk-management.md:2349`).
- Packs: emailing packs on a schedule. This is Phase 2 in the business document, so it is consistent.
- AI:
  - voice, including voice reporting;
  - "consequential" actions;
  - clusters and trends, the periodic digest, AI triage ranking;
  - suggestions inside investigations;
  - recognising names in free text.
- **The business expected some of this in this phase.**
  - The roadmap puts "AI triage" and "Ask the policies" in Phase 2. Risk management and scheduled reports are in the same phase.
  - Against that, the decision at the top of the business document says "AI features are not in the first release". So whether AI is deferred or shipped is for the business to settle (Q1).

**Missing (asked for, not excluded, not built)**
- **"Ask the policies".** The business wants "a chat that answers only from approved documents, with references". The assistant is never given document text (`drafting.service.ts:846-880`, "No text of the documents"). No spec lists this as excluded.
- **"Drafting the monthly committee summary".** This is in the business document's AI table. Pack commentary is written entirely by hand. `risk-management.md:1623` names it as "later", but no AI spec excludes it.
- **Training in the committee pack.** The business wants "% trained per department, overdue and expiring … exportable as evidence". The training module now exists, but `packs/content.ts` has no training section.

**Success measures**
- Overdue actions, risks past review and risks not addressed: these can be produced, with history.
- No measure tells whether AI saves time. The share of suggestions "used" is recorded, but it is inflated (see A3).

## 3. Quality check, ranked

### Must fix before the risk module goes to a pilot

**R1. An Extreme risk can be closed while still rated Extreme, and the committee it was escalated to never decides on it or sees it in the pack.**
- **What I saw:**
  - In `f7-closed.png`, RSK-2026-00001 is Closed with current rating Extreme · 16 and the pill "Above tolerance, not addressed", and it is still "Before Governing body".
  - The closure reason was "Lights fitted and no falls for a quarter". The review just before it recorded "No change, Extreme 16 → Extreme 16".
  - The closure was signed by one Quality officer.
- **In the code:**
  - `approvals.service.ts:448-500` checks only that no actions are open. It does not look at the current rating, the standing against tolerance, or the escalation.
  - The signed closure content (`approvals.service.ts:86-92`) does not include the rating being closed.
  - `risks/pack-section.ts` reports escalations, de-escalations and acceptances, but not closures.
- **Why a surveyor objects:**
  - That reason describes a risk that was treated, not a risk that no longer exists. A treated risk should be re-rated down and kept, or closed with a rating that shows it is within tolerance.
  - A governing-body risk vanishing on one officer's signature, with nothing in the board's pack, is exactly the "when did the board last see it" question failing.
- **What would satisfy them:**
  - Require the closure to state its basis: "no longer exists", "merged", or "treated to within tolerance". For "treated", require a current rating within tolerance first.
  - Put the current rating and the committee into the signed closure content.
  - Add "Closed in the month (High, Extreme or escalated)" to the pack's Risks section.
  - **Recommended:** when the risk is before a committee, route the closure to a member of that committee.
  - Do not show the standing pill on a closed risk.

**R2. A hazard rated Extreme in an assessment arrives on the register as "Not rated yet" and sits there.**
- **What I saw:**
  - In `f11-completed.png`, the row "Slips, trips and falls" is rated Extreme · 16 and raised as RSK-2026-00007.
  - In `print-mona-en-1280.png` and `register-*`, that risk shows "Not rated yet · Proposed".
  - The spec admits it: "a row's raised risk taking the row's rating as a suggestion" is not done.
- **What follows:**
  - The risk is missing from the heat map, the "two highest bands" tile and automatic escalation.
  - It is missing from `risks.not_addressed`, which counts only open risks.
  - Nothing puts a deadline on a proposal.
- **Why it matters:** the assessment is the proactive evidence surveyors look for, and its worst finding is the one the system then hides.
- **What would satisfy them:**
  - Carry the row's rating onto the proposal and show it.
  - Count proposals rated High or Extreme in the dashboard and the "not addressed" measure.
  - Remind the unit's managers when a proposal has waited more than N days.

**R3. "Review due" is permanently on for every Extreme risk.**
- **In the code:** `risks/common.ts:239-246` marks a risk "due" when its next review is within 30 days. The Extreme review interval is 30 days.
- **What I saw:** in `risk-mona-en-1280.png`, a risk added minutes earlier already says "Review due". "Reviews due" will always list every Extreme risk.
- **Why it matters:**
  - The flag stops meaning anything on exactly the risks it matters for.
  - Managers learn to ignore it.
- **Fix:** use a window that scales with the interval, for example the reminder lead the risk check already uses (14 days, or a quarter of the interval).

### Must fix before packs are used as committee evidence

**P1. A pack is not tied to any committee or meeting, and the chair's signature does not say what it attests.**
- **What I saw:**
  - The cover of `RPT-2026-00001-en.pdf` reads "Committee chair Dina Director … Signed by Dina Director on Nov 29, 2026".
  - It names no committee, no meeting date and no attendees, and gives no statement of what signing means.
  - The signing panel (`k4-sign.png`) says only "Your signature issues the pack".
  - `reports/packs/` holds no committee entity. The risk module's committees (`risk_committees`) are a separate concept.
- **Why a surveyor objects:**
  - JCI and CBAHI ask for evidence that leadership and the governing body received and acted on quality and risk reports.
  - A document signed by "a person with report access" proves neither.
- **What would satisfy them:**
  - The pack names the committee it is for. Reusing `risk_committees`, renamed to general committees, is the cheap path.
  - The chair is drawn from that committee's chair role.
  - The signature meaning reads "presented to and reviewed by <committee> on <meeting date>".
  - **Later:** a short "decisions and actions arising" section, whose actions go into the shared actions engine.

### Should fix before the pilot's first survey

**S1. Pack contents a quality committee will ask for.**
- Missing sections:
  - risk closures (see R1);
  - when the committee last reviewed each escalated risk (committee reviews exist, but the pack does not show them);
  - a training section;
  - actions on incidents, once they exist.
- The PDF's "Target met" column says "Not set" when there is no figure (`RPT-2026-00001-en.pdf`, page 2), while the screen says "Not judged". "Not set" reads as if the target is missing.
- A pack can be signed for a month in which every figure is "No figure", with no warning. That happened for October 2026 in the demo, before the modules started. It should say "no figures were taken for this month" and ask before signing.
- The screen title "Risks in the two highest bands" and the PDF title "High and extreme risks" name the same list differently.

**S2. The printed register is too thin for a surveyor.**
- Page 1 of `f12-register.pdf` is blank under the header.
- When background colours do not print (`f12-register.pdf`, page 2):
  - the Extreme cells lose both fill and border;
  - so the worst cells are the least visible.
  - Fix: give the Extreme cells a heavy border or an icon in print.
- The printed rows carry only the title, band, owner and next review. A register a surveyor reads on paper also needs cause, controls (with effectiveness), treatment and actions, and acceptance where there is one.
- Recommendation: a landscape table, matching the CSV columns.

**S3. Committees have no members at launch.**
- In `committees-mona-en-1280.png`, both starting committees say "No role is set". The Governing body's notices go to quality managers.
- This is a pilot-setup condition: the go-live checklist must assign the committee roles. Until it does, "escalated to the governing body" escalates to the quality office.

**S4. Proactive assessment evidence.**
- Assessments have no review reminders.
- JHA and FMEA are not built.
- JCI-style surveys commonly ask for at least one proactive risk assessment of a high-risk process each year, usually an FMEA. HIRA and the area form cover environment-of-care rounds but not that.
- Tell the pilot hospital plainly, or bring FMEA forward.

**S5. The dashboard's "My tasks" panel shows incidents only.**
- `dash-mona-en-1280.png` says "No open incidents are assigned to you", even for a person who has risks and actions due.
- The spec says "My risks and actions" is this panel for the module.

### Before AI insights or the assistant are cleared for any client

**A1. A comment written by the assistant is posted under the person's name, unmarked, and cannot be edited first.**
- **What I saw:**
  - In `flow-chat-proposal-en-1280.png`, the confirmation card shows the text "Sample comment proposed by the fake provider." as fixed text. The only choices are Confirm or Cancel.
  - On the incident (`flow-incident-comment-en-1280.png`), it appears as "Internal comment added · Sample Manager", with no AI mark.
  - The person can choose to make it visible to the reporter.
- **Why it matters:**
  - Decision 7 of `ai-insights.md` requires a text that began with the assistant to say so in its history.
  - A surveyor or lawyer reading the incident cannot tell machine-written text from staff-written text. The audit entry (`assistant_comment_added`) is not visible on the incident.
- **Fix:**
  - Make the comment editable before confirming.
  - Show "drafted with the AI assistant" on the comment and in the incident's timeline.

**A2. A client-facing promise about removing names is stronger than what was built.**
- `en.json:3775` says: "Names of people are removed before anything is sent".
- `ai-providers-and-allowances.md`, "Limits of name removal", says plainly that names written in free text with no title before them go out unchanged.
- The same screen says drafting is processed "by the Anthropic API, in any region the provider has", which a Saudi or UAE client will read against the residency rules.
- **Fix:** reword it to what is true ("Names Trustline knows, and identifiers, are removed…; other names typed in free text may not be"). Have the legal review see the exact wording.

**A3. "Use" saves nothing for two of the four kinds, yet counts as used.**
- `usedOther` says "Marked as used. Nothing was saved to the incident." That applies to similar reports, because incidents cannot be linked as duplicates, and to possible causes, because there is no investigations module.
- The "share used" figure, which is the AI quality check the spec relies on, is therefore inflated.
- Asking twice stacks identical cards: two "Category and harm" cards in `flow-insights-en-1280.png`.
- A closure summary is offered on an incident that is still New.
- **Fix:**
  - Either add "link as duplicate" and a place for hypotheses, or rename the button "Noted" and leave it out of "used".
  - Replace an older open suggestion of the same kind instead of stacking a new one.
  - Offer the closure summary only once the incident is in progress or later.

**A4. The assistant cannot answer the question its own input box suggests.**
- The placeholder is "How many falls were reported on Ward A this month?" (`en.json:5080`).
- The counted figures it receives (`incidents/ai-sources.service.ts:275-312`) have no breakdown by unit, and no category breakdown for this month.
- It knows nothing about risks, so it cannot answer the spec's own example: "What changed in the top risks since the last committee meeting?"
- It finds documents by matching words of four or more letters against titles. That will do poorly with Arabic word forms.
- In a demo, this is the first question people type.
- **Fix:** add counts by unit and by category for the period asked, plus the risk register's summary within the person's reach. Until then, change the placeholder.

## 4. Questions for the business

1. **AI in the first release.** The decision says "AI features are not in the first release", yet drafting shows "In use" on a demo client, and insights and chat are built but gated. Is AI off for both pilots? If it is on, which provider and region does each pilot accept?
2. **Closing escalated risks.** Who may close a risk that is before the governing body: a quality officer, or a member of that committee?
3. **Closures as committee business.** Must closures of High and Extreme risks appear in the committee pack? (Recommended: yes.)
4. **Committees and packs.** Should packs belong to a named committee and record a meeting date, with "presented to and reviewed by" as the signature meaning? Should the risk committees and the report-pack committees be one list?
5. **FMEA.** Is it needed for the JCI pilot's survey year, or is HIRA plus the area assessment acceptable to the pilot hospital?
6. **Training and packs.** Should training compliance be a section of the monthly pack now that the module exists?
7. **"Ask the policies".** Is it still Phase 2? If it is, the assistant has to read approved document text, which goes back to the legal review.

## 5. What I checked and how

- **Read:**
  - `docs/business-requirements.md` and the five specs named;
  - `apps/api/src/risks/{approvals.service,common,pack-section}.ts`;
  - `apps/api/src/reports/packs/` (content, signing);
  - `apps/api/src/incidents/ai-sources.service.ts`;
  - `apps/api/src/assistant/assistant.service.ts`;
  - `apps/api/src/drafting/drafting.service.ts` (`readableMatching`);
  - `apps/web/src/components/ai/{insights-panel,assistant}.tsx`;
  - the dictionary strings quoted above.
- **Looked at:**
  - English screenshots across `shots-risk/`, `shots-ai/` and `shots-packs/` (about 20 of them);
  - `f12-register.pdf` and `RPT-2026-00001-en.pdf`.
- **Could not run:** Docker is not available here, so I ran neither the apps nor the tests. Each "how I know it works" above rests on the test files existing and on the screenshots, not on a test run of my own.
- **Not checked:**
  - the Arabic and French screens and AI answers, which belong to the language reviewers (note that Arabic answers are always in Modern Standard Arabic and need native testers per country);
  - CSV contents;
  - the risk check and the monthly draft as they run in the background;
  - whether the register row leaves out an acceptance in some paths. One printout (`f12-register.pdf`) has no "accepted until" on RSK-00002 while another (`print-mona-en-1280.png`) has it. They may have been taken at different moments, so I have not counted this as a finding.
