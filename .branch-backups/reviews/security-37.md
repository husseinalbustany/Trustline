# Decisions: all recommendations taken (2 Dec)

## PCI DSS evidence view review (merge 9489bb1, plus maya/compliance web)

I found two leaks. In both, the evidence page shows record titles to readers who get 404 when they open those records in their own module. The external reviewer is one of those readers. The cause is the same in both: decision 3 assumes that holding `X.view` for the whole organization means reading every record of that kind. For risks and courses, that is not true.

### Medium 1: proposed and rejected risks are shown to `risks.view` holders, including the external reviewer
- **Where:** `/home/user/Trustline/apps/api/src/evidence/pci-evidence.service.ts:85` (the `risk` rule) and `:189-196` (the query reads every status).
- **The module's own rule:** `/home/user/Trustline/apps/api/src/risks/visibility.ts:163-169` lets only a manager (`risks.manage` covering the risk's unit) or the person who raised it see a proposed or rejected risk. A whole-organization `risks.view` holder gets 404 on `GET /risks/:id` for such a risk.
- **Scenario:** a staff member raises a risk as a proposal, for example "Card numbers found in a support mailbox", with reference `PCI DSS 3.2`. An external assessor holding the default `external_reviewer` role (`risks.view`) opens `GET /pci-evidence`. They see the reference, the full title in every language, and the status "proposed" under 3.2. Rejected proposals show the same way, and they are often the sensitive ones.
- **Proof:** the passing test asserts this behaviour. `/home/user/Trustline/apps/api/test/pci-evidence.e2e-spec.ts:136` expects the reviewer to see the record under 3.2, and line 106 shows that record is the starter risk with status `proposed`. I ran the file: 5 of 5 tests pass.
- **Fix:** in `records()`, add `status in ('open','closed')` to the risk query unless `covers(auth, 'risks.manage', null)`. The cleaner fix is to reuse `riskViewerOf` with `visible()` from `risks/visibility.ts` so the two rules cannot drift apart. Change the test at line 136 to expect no record for the reviewer, and correct spec decisions 3 and 6.

### Medium 2: draft, unpublished and switched-off courses are shown to `training.view` holders, including the external reviewer
- **Where:** `pci-evidence.service.ts:84` and `:180-187`.
- **The module's own rule:** `/home/user/Trustline/apps/api/src/training/catalogue.service.ts:212-219` (`readable()`). Someone who only holds `training.view` sees a course only if it is active and has a published version. Drafts, never-published courses and switched-off courses are for `training.manage` and the course owner. `get` (line 542) and the list both use this rule.
- **Scenario:** starter courses are loaded as drafts (`starter.service.ts:288`). Any course whose references name a PCI requirement and that has not been published shows its code and title to the reviewer. The page also labels it "active", because the status only reads `active`, which says nothing about publication. That mislabel also misleads an assessor.
- **Fix:** unless `covers(auth, 'training.manage', null)`, filter on `active` plus the existence of a published version, the same as `readable()`. Also report whether a course is published, so a draft is not shown as active.

### Low / Info
- **Low: silent cap.** `MOST = 2000` is applied to each kind (`:108`, used at `:168`, `:177`, `:186`, `:195`, `:213`). Past the cap, records are dropped without notice and a requirement can show "nothing yet". This does not leak anything, but it can make the evidence look incomplete. Either return a `truncated` flag or aggregate in SQL.
- **Info: the audit of reviewer reads is in place.** `ReviewerReads` is a global `APP_INTERCEPTOR` (`/home/user/Trustline/apps/api/src/audit/audit.module.ts:26`), so `GET /pci-evidence` by an external reviewer writes `external_reviewer_viewed`. The entry records the route but not which records were returned, the same as other list routes. No test asserts this for `/pci-evidence`; it is worth adding one.
- **Info: stale "no link" for checks.** The spec (decision 6) and `/home/user/Trustline/apps/web/src/components/reports/pci-evidence.tsx:37-40` say a check has no page. maya/compliance added `checkPath` (`/home/user/Trustline/apps/web/src/lib/compliance.ts:57`), so the page could link to it now. Readability only, not security.

### Checked and found sound
- **Tenant isolation:** all reads go through `withTenant(auth.tenant.id, …, read only)`, with the tenant taken from the session. There is no tenant or id input from the request. The `providers` to `provider_responsibilities` join is between two tables that both have RLS. The test confirms each client sees only its own records.
- **Gate:** `SessionGuard` is in place. The page requires `audit.view` or `reports.view` for the whole organization (`covers(..., null)`); a reader whose grant covers one unit gets 403 (tested). Other profiles get `available: false`, and the permission check runs first.
- **Module gating:** each kind requires its module to be on (`auth.tenant.modules`), as well as permissions for the whole organization.
- **Kinds without a leak:** documents use `policies.view_all`/`policies.manage` for the whole organization, which is full sight, restricted and draft documents included (`policies/visibility.ts:111`). Checks use `compliance.view` for the whole organization, the same rule as `ComplianceService.reads`. Providers use `providers.view` for the whole organization, the same rule as `readsRegister`, and the register list does not filter by status.
- **Reviewer limits:** read-only filtering (`auth.service.ts:268-274`) still applies. A reviewer of a hospital (non-infosec) client holds no `providers.view`/`compliance.view`.
- **Reference parsing:** no SQL is built from strings; `cardinality()` is a parameterised Drizzle `sql` call. The `NUMBER`/`LINE` regexes are anchored and do not backtrack badly: inputs of 5,000 to 10,000 adversarial characters took 1 ms or less. Inputs are already length-limited (references at most 30 or 20 lines; provider requirements are an enum).
- **Response contents:** no hashes, tokens or user personal data, only reference, title, status, due day and responsibility.
- **Compliance web** (`/home/user/Trustline/apps/web/src/components/compliance/`, `/home/user/Trustline/apps/web/src/lib/compliance.ts`): the scope check in the UI (`parts.tsx:14-15`) only shows or hides buttons. The API enforces `requireEverywhere('compliance.manage')` on writes, and `mayPerform`/`maySign` come from the server. I found nothing exposed wrongly.

### Not checked
- I did not write a test that exploits the two findings, because the task was read-only. The proof is the passing assertion at `pci-evidence.e2e-spec.ts:136` read together with `risks/visibility.ts:163-169`, and for courses `catalogue.service.ts:212-219` read together with `starter.service.ts:288`.
- I did not re-review the compliance API in depth; security review 36 already covered it.

## Decisions taken (4 Dec)
1. The evidence view reuses each module's own visibility rule (risks: riskViewerOf/visible; courses: readable()), so nobody sees a title there they could not open in the module.
2. Courses show whether they are published; a draft is never shown as active.
3. Past the cap, the view says the list is cut short (`truncated`).
4. Test that an external reviewer's read is audited; link checks to their page.
