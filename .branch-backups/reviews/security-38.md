# Decisions: all recommendations taken (2 Dec)

## Review of 1586602..HEAD on claude/wonderful-mendel-bb1urc (apps/api, docs/deployments)

**Scope.** Three of the features you listed are not in this range. They merged before 1586602: the compliance.manage reviewer rule with `for=compliance_reviewer` (merge 100f83f and the people controller), starter `inCatalogue` (cd3c5a2) and the purge runbook (5360924). `git diff 1586602 HEAD -- docs/deployments` is empty. I reviewed them anyway, against the code as it is now.

**Tests.** I ran `vitest` on attachments, compliance-calendar, pci-evidence and pci-inventory e2e: 42 of 42 pass. I changed no files.

### Findings

**1. Medium: a reviewer's signature does not cover the evidence files.**
- **Where:** `apps/api/src/compliance/attachments.ts:35`, with `compliance.service.ts:373-450`.
- **Problem:** `open: row.status !== 'signed'` lets the performer add or remove files while the occurrence is `performed` and waiting for a signature. But `signedContent()` (line 435) does not list the attachments. `asSeen()` only compares `performedAt`, and adding or removing a file does not change `performedAt`.
- **Scenario:** The reviewer opens the check and sees file A. The performer removes A (`POST /attachments/:id/remove`) and uploads B. The reviewer then signs. The signature hash says nothing about which files were evidence, and the sign request does not detect the change (no 409).
- **A smaller race:** `AttachmentsService.upload` reads the occurrence through the resolver without a lock, while `sign()` locks it `FOR UPDATE`. An upload that runs at the same moment as signing can commit after the occurrence is signed.
- **Smallest fix:**
  - Put the list of kept attachments (id and sha256) in `signedContent()`.
  - Have the sign request send the list the reviewer saw, and return 409 `occurrence_changed` if it differs. Alternatively, have attachment add and remove bump a revision that `asSeen` checks.
  - In the resolver, lock the occurrence (`.for('share')`) so an upload waits for a sign that is under way.
- **Tests:** No test covers either case.

**2. Medium (runbook is wrong): what the audit-chain check reports after "Option A" masking.**
- **Where:** `docs/deployments/card-data-purge.md`, §5.3, against `apps/api/src/audit/chain-check.service.ts:388-470, 301-310, 535`.
- **What the runbook says:** the nightly check reports the chain broken at the masked entry, and a later tampering "may not be told apart from it".
- **What the code does:**
  - A nightly check starts from the last trusted signed checkpoint (`fromSeq = last.seq`). If the masked entry is older than that checkpoint, nightly checks keep passing and keep signing checkpoints. Only the client's weekly full check (`fullCheckDayOf`) reports `content_changed`.
  - The full check throws at the first broken entry and stops reading.
  - Result: tampering anywhere between the masked entry and the last checkpoint signed before the masking is never found again. The nightly checks start after that range, and the full check stops before it. This is a permanent blind spot, not a "may".
- **Fix:** Correct §5.3 to describe this. Make proposal 3 (an insert-only table of recorded redactions that the check honours) a precondition for Option A, not a nice-to-have.

**3. Low (runbook gap): the step 4 search only covers tables with `tenant_id`.**
- **Where:** card-data-purge.md, step 4 SQL.
- **Problem:** The search joins on a `tenant_id` column. Tables without one (`platform_audit_log`, `client_deletions`, `export_second_approvals`, `tenants`, `ai_provider_connections`) are never searched. `platform_audit_log.changes` can hold text.
- **Fix:** Add a second pass over those tables (no tenant filter), or state that they are out of scope.

**4. Low (runbook): JSON masking can abort the whole purge.**
- **Where:** card-data-purge.md §5.1.
- **Problem:** `regexp_replace(col::text, …)::jsonb` breaks the JSON if the digits are stored as a JSON number rather than a string. The marker would replace a bare number unquoted, the cast to jsonb fails, and the transaction aborts.
- **Fix:** Add a note to quote the marker in that case, or to mask through `jsonb_set` on the specific key.

**5. Low (design note, not a regression): a reviewer keeps signing rights after losing compliance.manage.**
- **Where:** `compliance.service.ts:286` and `signable()` line 425.
- **Detail:** A reviewer who later loses `compliance.manage` keeps signing their checks. This is documented as intended. The new review-overdue escalation also still goes to them. Worth confirming that this matches 12.4.2.1.

### Checked and sound
- **Migration 0135:** the enum value is compared as text in the same transaction. The replaced `attachments_record_exists` keeps all six earlier record types and adds the occurrence with a same-tenant check, so no cross-hospital foreign key is possible. No new table, so no grant or RLS change is needed.
- **Migration 0136:** constraint changes only; no grants widened.
- **Attachment resolver:**
  - The lookup runs inside `withTenant` (RLS), and a record from another hospital returns null, so 404.
  - Readers match `ComplianceService.readable()`: view or manage for the whole organization, or the performer, or the reviewer.
  - Adding is limited to managers and the performer; removing others' files to managers.
  - The module and subscription are checked by `AttachmentsService.access`.
  - Nothing can be changed once the occurrence is signed, apart from the race in finding 1.
- **Reminder emails:**
  - Each email carries only the reference, a date, a count and a link. The check id must match a UUID pattern, and references are system-generated (CHK-, KEY-) and at most 80 characters.
  - No free text and no card data.
  - Escalation recipients are correct: the reviewer plus whole-organization `compliance.manage` holders. Each is sent once per occurrence through `control_check_reminders`.
- **PCI evidence incidents:**
  - Gated by module plus `incidents.view` or `.triage` for the whole organization, then filtered by `seenInFull`.
  - Fields returned: reference, category name, status, the major flag and counts of external notifications. No description and no reporter.
  - Runs inside `withTenant` in read-only mode.
- **people `for=compliance_reviewer`:**
  - Requires `compliance.manage` for the whole organization.
  - Lists active staff holding it organization-wide. External reviewers are excluded by `kind = 'staff'`.
- **Starter `inCatalogue` / `byCodes`:**
  - Runs inside `withTenant`. `training_courses` has `tenantIsolation()` and a unique (tenant, code).
  - Returns only the id and code, and only when the caller may load courses (training.manage for the whole organization).
  - Another hospital's courses cannot be seen.
- **Runbook claims I confirmed:**
  - The owner role bypasses RLS: no `FORCE ROW LEVEL SECURITY` anywhere, so naming `tenant_id` in every statement is required, as the runbook says.
  - `audit_log` has no UPDATE trigger.
  - `attachments_written_once` allows setting `removed_at` once.
  - The control-check signed trigger exists.
  - Blob soft delete is 7 days (`main.bicep:372`).
  - The API accepts traffic only from web (`ipSecurityRestrictions` Deny).
  - pgaudit is loaded for the owner role.

### Not checked
- That the "card-number refusals log a count only" claim in §7 holds: the guard throws a bare 400 code, and I found no logging of the text, but I did not trace every exception filter.
- Azure details: the resource group name `rg-trustline`, the restore command, and whether a restored server is private.
- The whole test suite and the timing tests (I ran only the four affected e2e files).
- Web changes.
## Decisions taken (4 Dec)
1. The signature covers the evidence files: kept attachments (id, sha256) go into signedContent; sign sends the list seen, 409 `occurrence_changed` if different; the resolver locks the occurrence so an upload waits for a signing under way.
2-4. Runbook corrected: the blind spot is stated plainly and the redaction register becomes a precondition for masking the audit trail (Option A); a second search pass over tables without tenant_id; JSON masking via jsonb_set or a quoted marker.
5. Signing re-checks that the reviewer still holds compliance.manage for the whole organization (refuse with `reviewer_not_compliance_manager`); escalations follow the same rule.
