# Decisions: all recommendations taken (2 Dec)

## Verdict
The company can use this for a first assessment once a few conditions are met. The 12.8 provider register, the 12.4.2 recurring checks with sign-off and the incident notification log are better than the spreadsheets they replace. But evidence files and the system inventory have no screens yet, which leaves the two most-asked-for kinds of evidence outside Trustline. And two statements in the officer's guide would mislead an assessor or the officer.

## What I did and did not check
I read the deployment, research and setup docs, all eight specs, and the code that matters here: compliance service, input and reminder job, `email/channels.ts`, the card-number guard and where it is applied, provider input, evidence-view kinds, the starter checks, and the web component and app folders. I confirmed the e2e test files exist for every feature but did not run them, because Docker is not available here, so I did not use any screen. I did not check the acknowledgement model in code beyond the schema and `docs/specs/policies-and-procedures.md`.

## What is sound
- **12.8.1–12.8.5 (providers):**
  - "handles" vs "could affect" account data;
  - the written agreement kept separate from the AOC, as 12.8.2 requires;
  - due diligence date and note;
  - yearly reviews that can never be changed;
  - reminders before and when an AOC expires, the lapsed ones emailed at once;
  - a responsibility matrix, audited.
- **12.4.2 / 12.4.2.1 (compliance calendar):**
  - the reviewer can never be the performer, refused by the API and by the database;
  - whoever recorded a result can never sign it;
  - signing needs the password, the hash covers what was signed, and a signed record can never be changed;
  - the next due date is counted from the due day, so a late review does not hide a missed quarter (`performedAt` against `dueOn` shows lateness).
- **12.10.1 (external notifications):**
  - the clock starts at "suspected at", not at triage;
  - suggested entries are marked "not required" with a reason, never deleted;
  - overdue entries are emailed at once;
  - the log is in the incident PDF.
- **Card numbers:** the check runs in the shared text schemas, so it covers more than the guide says (document sections, drafts, CSV imports and file names too).
- **Attachments (API):**
  - file type taken from the bytes;
  - SHA-256 checked again on every download;
  - every download audited;
  - removal needs a reason and keeps the row.
- **Evidence view:** honestly framed: it says it is "a way of finding records" and never that a requirement is met. Hidden kinds and cut-short lists are disclosed, and the QSA's reading of it is audited.

## Misleading as written (fix before anyone relies on it)
1. **The guide (section 8, lines 377–380) says "reviewer ≠ performer" is "the independence 12.4.2.1 asks for". It is not.**
   - 12.4.2 asks that the review be done by someone other than the people who do the tasks (daily log review, firewall config, etc.).
   - 12.4.2.1 asks that the review be signed off by **personnel responsible for the PCI DSS compliance programme**.
   - Trustline enforces neither. The reviewer can be any active staff member, and nothing checks that the performer is independent of the people who own the tasks.
   - Fix: reword the guide (performer = independent of the task owners; reviewer = the PCI compliance manager). Optionally require the reviewer to hold `compliance.manage` (~1.5 h).
2. **The guide's section 14 says the card check "does not cover document text, risk text or training content". It does cover them** (`policies/input.ts`, `i18n/text.ts`). It errs on the safe side, but correct it (0.25 h).
3. **The guide's AOC wording.** "AOC expires" is the brands' 12-month validity convention, not a date printed on the AOC. Fine if the wording says so (0.25 h).
4. **Default notice "Acquirer: 24 hours".** The research says the acquirer must be told "immediately". A 24-hour default may become the de facto internal target. Default it to 1–4 hours and add a note (0.25 h).
5. **The guide's table says "PCI DSS v4.0"; the product says "v4.0.1"** (0.1 h).

## Gaps, ranked

### Must, before the first assessment
1. **No screens for attachments (built only in the API).**
   - ASV scans, pen-test reports, provider AOCs and signed agreements, data-flow diagrams (12.5.2) and tabletop material (12.10.2) cannot be attached from the app.
   - The calendar's "where the evidence is kept" is a pointer; a QSA will follow it outside Trustline.
   - Build the upload, list and remove panel on incidents, actions, investigations, documents and provider reviews: ~6 h.
2. **Control check occurrences cannot take files.**
   - The record type is missing from the attachments registry, yet 12.4.2.1 asks for documented results.
   - Add a `control_check_occurrence` record type, open until signed: ~2 h, plus it in the panel above.
3. **Results not done, and remediation.**
   - 12.4.2.1 requires "remediation actions taken for any tasks not being performed". Today a "not done" or "done with issues" result can be signed with nothing linked.
   - Require a note and a linked action (or create one) before signing: ~3 h.
4. **One quarterly check covers five tasks with one result.**
   - The QSA wants a result for each task, so the guide should configure five 3-month checks (log review, network control config, configuration standards on new systems, security alerts, change management), each tagged 12.4.2.
   - Guide change only: ~0.5 h. (Later: a per-task checklist inside the check.)
5. **Inventory (12.5.1, 12.3.3, 4.2.1.1): API only, no screen, no import.**
   - Either build a minimal screen plus CSV import (~6 h), or write into the scope procedure that the cloud or CMDB inventory is the record of reference.
   - In the second case the yearly `technology_review` and `crypto_review` checks attach its export, which needs gap 2.
   - Certificate and key expiry reminders are in-app only, and the owners of those keys rarely sign in. Email them (~1 h).
6. **Card data found in Trustline (12.10.7): no purge runbook.**
   - Text in signed or audited records, files on closed records, backups and soft-deleted blobs cannot be cleaned from the screens.
   - The guide only says "tell whoever operates the server".
   - Write and test an operator runbook (database rows and versions, blob and backup handling, effect on the audit chain, an audit entry recording that a purge happened): ~4 h.
7. **Calendar reminders are in-app only, and a performed check waiting for signature never escalates.**
   - `review_due` is sent once and there is no overdue for an unsigned review.
   - A missed quarter of 12.4.2 is a finding.
   - Email the three kinds and add `control_check_review_overdue` to the reviewer and the compliance managers: ~2 h.
8. **Annual re-acknowledgement of an unchanged policy (12.6.3) is not possible.**
   - Acknowledgement is per version, and a "no change" review does not ask staff again.
   - Workaround now: publish a new version of the security policy every year (process note, 0.5 h).
   - Proper fix: an "acknowledge again every N months" setting per document: ~5 h.

### Should
9. **The evidence view leaves out incidents and notification logs.**
   - 12.10.1.b asks for past incidents showing the plan was followed.
   - Add incidents by category or major flag, and the notice log, under 12.10.x and 12.10.7: ~3 h.
10. **No print or export of the evidence view**, while a QSA builds a working-paper file: CSV or PDF, ~2 h.
11. **The plan test (12.10.2) is a single result.**
    - A checklist of the 12.10.1 elements covered in the occurrence, with lessons learned linked to actions (12.10.6): ~3 h.
12. **Off-cycle occurrences.**
    - 12.5.2.1 and 12.5.3 also require a scope review "upon significant change", and the calendar is time-based only.
    - Add an "add an occurrence now" route: ~1.5 h.
13. **Missing starter checks:**
    - segmentation testing every 6 months for service providers (11.4.5/11.4.6);
    - internal and external pen tests every 12 months (11.4.2/11.4.3);
    - awareness programme review (12.6.2);
    - charter review (12.4.1);
    - IR team training at the frequency set by the TRA (12.10.4.1).
    - About 1 h.
    - Frequencies under one month (11.6.1 weekly, payment-page checks) cannot be expressed; say so in the guide.
14. **The provider matrix stops at requirements 1–12.**
    - Shared responsibilities are usually agreed at sub-requirement level (e.g. 8.4 vs 8.3).
    - Allow sub-requirement lines: ~2 h.
    - Also allow a contract or agreement file on the provider itself, not only on a review (~1 h with gap 1).
15. **Inventory not in the evidence view, and no "last confirmed current" date per component** (12.5.1 "kept current"): ~2 h.

### Later
- Targeted risk analysis form linked to the requirement it sets a frequency for, with training renewal following it (12.3.1, 12.10.4.1): ~6 h.
- A playbook checklist on an incident (12.10.1.b): ~5 h.
- A log of bank customers' requests for compliance status (12.9.2): ~3 h.
- Policy acknowledgement by vendors and partners (12.1.1).
- An optional link from SIEM alerts into incidents.

## What the company must still do outside Trustline
- The 24/7 on-call rota and paging (12.10.3).
- Phishing simulations, and the "multiple methods" of awareness (posters, emails, briefings) for 12.6.3.
- Screening before hire (12.7.1), kept in HR.
- Daily log review in the SIEM (10.4.1).
- ASV and pen-test reports produced by the vendors.
- Customer contracts and the published responsibility matrix (12.9.1/12.9.2).
- Writing every policy and course; the starter items arrive as empty drafts.
- The targeted risk analyses themselves, kept as documents until a form exists.
- Confirming with the QSA that Trustline is out of scope, and recording that in the scope document.
- Deciding with the QSA whether Trustline's own hosting goes on the 12.8.1 list.
- Getting the notification deadlines from the acquirer agreement and each bank contract.
- Two people holding Information security officer, or the first major incident cannot be closed.

Rough total for the "must" items: about 27–30 team hours, or about 21 h if the inventory stays outside Trustline.

## Questions for the owner
- Inventory: build the screen now, or name the cloud inventory as the record of reference?
- Should the reviewer of a check be required to be the PCI compliance manager (12.4.2.1), or only advised to be?
- Is publishing a new version of the security policy every year acceptable until scheduled re-acknowledgement exists?

## Files
- /home/user/Trustline/docs/deployments/pci-company-setup.md (lines 377–380, 625–630, 78)
- /home/user/Trustline/apps/api/src/compliance/compliance.service.ts (`assertPeople`, `sign`)
- /home/user/Trustline/apps/api/src/compliance/compliance-check.service.ts (no escalation once performed)
- /home/user/Trustline/apps/api/src/compliance/starters.ts
- /home/user/Trustline/apps/api/src/email/channels.ts (lines 114–119, in-app only)
- /home/user/Trustline/apps/api/src/providers/input.ts (`REQUIREMENTS` 1–12 only)
- /home/user/Trustline/apps/api/src/evidence/pci-evidence.service.ts
- /home/user/Trustline/apps/api/src/security/card-guard.ts
- /home/user/Trustline/docs/specs/attachments.md ("screens to come"; no control-check record type)
## Decisions taken (4 Dec)
- Owner questions, decided on the recommendation: build the inventory screen (in progress); the reviewer of a control check must hold compliance.manage for the whole organization (12.4.2.1); publish a new version of the security policy yearly until scheduled re-acknowledgement exists (later, ~5 h).
- Tonight: guide corrections (misleading 1-5, gap 4, gap 8 workaround, outside list) — Omar; reviewer rule, acquirer default 4 h, missing starter checks (13) — Hadi; calendar emails and review-overdue escalation (7), certificate/key expiry emails (5) — Karim.
- Next session (must): attachment screens incl. control-check occurrences (1, 2), remediation before signing a not-done result (3), card-data purge runbook (6). Then the "should" list.
