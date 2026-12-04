# Decisions: all recommendations taken (2 Dec)

## Security review 36: compliance calendar, incident notifications log, PCI inventory, starter content, people picker

I found no critical or high problems. There are two medium findings, five low findings and two informational notes.

**What I read:** the five specs, migrations 0129, 0130 and 0131, `apps/api/src/compliance/*`, `apps/api/src/inventory/*`, `apps/api/src/starter/*`, `apps/api/src/incidents/notices.*`, `notice-check.service.ts`, the notices parts of `records.service.ts` and `record-pdf.ts`, `people.controller.ts`, `permissions.ts`, the card guard and the export coverage.

**Tests:** I ran 6 files (the compliance-calendar, incident-notices, pci-inventory and starter e2e specs, plus `src/database/tenant-isolation.spec.ts` and `src/exports/coverage.spec.ts`). All 48 tests pass. I changed no files.

**HEAD moved during the review**, from 1531513 to d701357, which adds `for=inventory`. I reviewed it too.

### Medium

**M1. Free text goes into the audit log, which can never be changed or deleted.**
- **Where:**
  - `/home/user/Trustline/apps/api/src/compliance/compliance.service.ts:312` stores the end reason.
  - `compliance.service.ts:346` stores the evidence reference (`evidenceReference`).
  - `/home/user/Trustline/apps/api/src/inventory/inventory.service.ts:208` and `:384` store the retire reasons.
  - `inventory.service.ts:338` and `:365` store `algorithm`, a free 200-character line, on create and update.
- **Why it is a problem:**
  - Other modules record that a reason was given, not its text (`reasonGiven: true` in committees, `noteId` in training). Providers store only `endedOn`. These modules break that rule.
  - The app role has SELECT and INSERT only on `audit_log`, and the chain is hashed.
- **Scenario:** someone pastes a key, a password or personal data into a retire reason, an evidence reference or the algorithm field. They can correct the record, but the copy in the audit log stays forever. It is also copied into the full data export. A card number written in a format the guard misses (review 34, M1) ends up there the same way.
- **Fix:** audit `{ reasonGiven: true }` and `{ evidenceReferenceGiven: true }`. For `algorithm`, audit only that it changed (it is already in `changed`). Add an e2e test that reads the audit `changes` back and finds none of these texts.

**M2. "No key material stored" is a promise only; nothing enforces it.**
- **Where:** `/home/user/Trustline/apps/api/src/inventory/input.ts:126-163`. `purpose` takes up to 2000 characters over several lines in each language. `algorithm` (200), `issuer` (300) and `name` also accept anything. Nothing in the API checks for key material.
- **Scenario:** the inventory's own wording invites the entry. A user records a key and pastes `-----BEGIN PRIVATE KEY-----…` (an RSA-2048 key fits in 2000 characters) into its purpose. Or they type a 64-character hex AES-256 key as the "algorithm". The card guard does not catch either, since hex letters break the digit runs.
- **Result:** Trustline then holds key material that is readable by `inventory.view`, including external reviewers, and appears in the export. Through M1, the algorithm field also lands in the audit log for good. That brings Trustline into scope for 3.6/3.7, which this inventory exists to avoid.
- **Fix:** add a `noSecretMaterial` refine on every inventory text field, returning 400 `secret_detected`. It should match:
  - PEM armour (`-----BEGIN`);
  - long base64 runs (40 or more characters without spaces);
  - hex runs of 32 or more characters;
  - `ssh-rsa` / `ssh-ed25519` keys.

  Add an e2e test.

### Low

**L1. The reviewer signs whatever is in the database at the moment of signing, not what they saw.**
- **Where:** `compliance.service.ts:359-376`. The performer may record the result again until the occurrence is signed (`:336-341`). `sign` re-reads the row after the password and signs it as it is then.
- **Scenario:** the reviewer opens a result of `not_done`. The performer changes it to `done` while the reviewer types their password. The reviewer's signature then covers `done`.
- **Fix:** `sign` takes the `performedAt` the reviewer saw (or the content hash), and refuses with 409 `occurrence_changed` if it differs.

**L2. No foreign key from the occurrence to its signature.**
- **Where:** `/home/user/Trustline/apps/api/drizzle/0129_compliance_calendar.sql` and the `controlCheckOccurrences` table in `schema.ts` (around line 8462).
- **The gap:** `signature_id` has no `(tenant_id, signature_id) → signatures(tenant_id, id)` key. Every other signed table has one (`approval_run_steps`, `document_reviews` and others).
- **Fix:** add the composite foreign key.

**L3. Sent and not-required notifications are final only in the API.**
- **Where:** `/home/user/Trustline/apps/api/drizzle/0130_incident_notices.sql` grants UPDATE on `incident_notices` and adds no trigger. The service's 409 `notice_closed` (`notices.service.ts:221`) is the only protection. The compliance calendar does have a database trigger for its signed rows.
- **Fix:** add a BEFORE UPDATE trigger that refuses any change when `OLD.status <> 'pending'`. It does not affect the reminder job or `setClock`, which update pending rows only. Add a test that the app role cannot update a sent row.

**L4. Reading the log: the controller and the service disagree.**
- **Where:** `notices.controller.ts:45` calls `requirePermission(req, 'incidents.view')`. The service, and the PDF path that calls it directly (`records.service.ts:58`), use `seenInFull`, which includes the incident's assignee.
- **Scenario:** an assignee without `incidents.view` is possible, because `for=incident_assignee` lists all staff. That assignee:
  - is emailed `incident_notice_overdue`;
  - gets 403 on `GET /incidents/:id/notices`;
  - yet sees the notices in the incident PDF.

  Nothing is exposed beyond what the spec allows; the access rule is simply inconsistent.
- **Fix:** drop the controller check. The service already returns 404 to anyone who does not see the incident in full.

**L5. Starter loading holds one database connection and waits on others.**
- **Where:** `/home/user/Trustline/apps/api/src/starter/starter.service.ts:190-220`. The advisory-lock transaction keeps its pooled connection while `risks.create`, `documents.create` and `courses.create`, and the audit write, each open their own.
- **Scenario:** one whole-organization manager sends about 10 loads at once. The pool's default maximum is 10. The waiting loads hold connections for up to `lock_timeout` (5 s), and the load holding the lock cannot get a connection. Every client on the API waits or fails meanwhile, and repeated bursts keep it that way.
- **Fix:** use `pg_try_advisory_xact_lock` and return 409 `load_in_progress` at once, or serialise loads per client in the process before taking a connection.

### Informational
- **I1. Stale migration headers.** 0129 and 0130 still say "unnumbered; to be numbered and registered". The same was noted for 0127 in review 35.
- **I2. Test gaps:**
  - nothing shows that `trustline_app` cannot DELETE `control_checks` or `control_check_occurrences`, or UPDATE a signed occurrence through the app role (the existing test uses the owner role);
  - no card-number test for starter content (its text is constant, so the risk is low);
  - nothing shows that a performer or reviewer loses access after being replaced on the check.

### Checked and sound
- **Row-level security and policies:** all 9 new tables have RLS on and the `tenant_isolation` policy for `trustline_app`; the isolation spec passes.
- **Grants:** only `trustline_app` was given anything, never DELETE, and no existing role's grants were widened. The audit log is still INSERT and SELECT only.
- **Foreign keys:** every reference is composite with `tenant_id` (users, incidents, components, checks, occurrences), apart from L2.
- **Tenant from the session:** every query runs inside `withTenant(auth.tenant.id)`, and each reminder job runs per client. Another client's check, occurrence, inventory item or incident is 404 (tested).
- **Compliance calendar:**
  - **Permissions:** writes need `requireEverywhere('compliance.manage')`; reading needs view or manage for the whole organization, or being the check's performer or reviewer.
  - **Independence:** enforced on create and update (400), by the CHECK constraints on `control_checks` and on occurrences, and by `same_person` after the people change (tested).
  - **Signing:** the password check goes through the shared `confirmPassword`, with its lockout and PIN rules.
  - **After signing:** the trigger plus no DELETE grant make a signed occurrence final. The next due day counts from the previous due day.
  - **Reminders:** once per occurrence and kind, to active staff only.
  - **Starter checks** are for infosec clients only.
- **External reviewers:**
  - `compliance.view` and `inventory.view` are in `READ_ONLY_PERMISSIONS`;
  - they are given only to infosec clients' external reviewers, by the profile and by the migrations;
  - external reviewers can never be performers, reviewers or owners (`kind = 'staff'`).
- **Notifications log:**
  - **Permissions:** writes need `incidents.triage` over the incident's unit or its owning unit; the notice is checked against the incident in the URL.
  - **The defaults** need `settings.manage` or `incidents.triage` for the whole organization.
  - **Moving the clock** moves only pending entries counted from it, and is audited from/to.
  - **Audit entries** hold no note or reason text.
  - **The PDF** shows names, dates and the recipients' references only, escaped through `table()`/`e()`.
  - **Overdue reminders** go once per entry and due time.
- **Inventory:**
  - read for the whole organization, with view or manage;
  - write with `requireEverywhere('inventory.manage')`;
  - items are retired, never deleted (tested at the database);
  - a component must be in use and the client's own;
  - reminders go once per item and end date.
- **Starter content:**
  - each kind needs its module and its manage permission for the whole organization;
  - the unit must be the client's own and active;
  - "once only" is read from the audit log;
  - concurrent loads are serialised (subject to L5).
- **Card-number guard:** every free-text field in the three modules goes through `line`, `text`, `localizedText` or `optionalLocalizedText`, all refined by `noCardNumber`; identifiers are not scanned.
- **SQL:** no query is built by joining strings; LIKE patterns are escaped and parameterised.
- **`GET /people` for `compliance` and `inventory`:** whole organization only, through `covers(…, null)` (review 35 L1 pattern), with a test for each.

### Not checked
- I did not query the live database's grants as owner, because I did not have its credentials (`.env` not read). I took the grants from the migration text plus the passing isolation test.
- I did not run the full suite or the web screens; the inventory has no screens yet.

### Decisions for the owner
1. **Audit log:** forbid free text in audit `changes` outright (M1), and enforce it with a test over every `audit()` call?
2. **Key material:** block outright like card numbers, or warn and require an audited override (M2)?
3. **Signing:** make the reviewer's signature bind to the version they saw (L1)?
4. **Notifications log:** finality in the database for sent and not-required entries (L3), to match the compliance calendar?
5. **Starter loading:** refuse a concurrent load at once (409), or queue it (L5)?

## Decisions taken (4 Dec)
1. No free text in audit `changes` for these modules (reasons, evidence references, algorithm): record that it was given or changed; a test reads the audit back.
2. Key material is blocked outright (400 `secret_detected`), like card numbers.
3. The reviewer's signature binds to the version they saw (409 `occurrence_changed`).
4. Sent and not-required notifications are final in the database too (trigger).
5. A concurrent starter load is refused at once (409 `load_in_progress`).
L2, L4, I1, I2: fix.
