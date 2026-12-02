# Decisions: all recommendations taken (2 Dec)

## Security review 31: incident categories, incident PDF and CSV, action PDF, digest and sentinel notices, audit reference search

Branch `claude/wonderful-mendel-bb1urc` at 4a06c79. I changed no repository files. The six in-scope e2e specs pass (15 of 15). I proved the two findings marked "proven" with a throwaway spec in my scratchpad, run against the test database: `/tmp/claude-0/-home-user-Trustline/27e57dce-c135-50c8-8f6c-7e38b18410e5/scratchpad/probe/probe.e2e-spec.ts`.

### High

**H1. When a reporter prints their own incident, the audit trail names them to people who are not told who reported.**
- **Where:** `/home/user/Trustline/apps/api/src/incidents/records.service.ts:74-76`. It writes `incident_printed` with the reader as the actor. `/home/user/Trustline/apps/api/src/audit/actions.ts:173` has no `maskActor`, so `maskedSql` (`/home/user/Trustline/apps/api/src/audit/trail.service.ts:151-158`) never masks it.
- **Proven:**
  - A plain `reporter` (D1) files a named report and calls `GET /incidents/:id/pdf`.
  - A user with a role of `audit.view` and `incidents.view` org-wide, without `incidents.see_reporter` (the shape of the built-in `external_reviewer`), opens the incident and gets `reporterShown: false`.
  - The same user calls `GET /audit/entries?reference=INC-…` and gets `incident_reported` with actor `{kind:"reporter"}` (masked), right beside `incident_printed` with actor `{kind:"person", name:"Person nurse"}`.
  - A plain reporter can only open an incident because they reported it, so the print names the reporter.
- **Wider effect:** the `actorId` filter lets that viewer list every incident a given member of staff has printed, which means every incident they reported. This undoes security review 14 H2 for any reporter who prints, and breaks the external reviewer's promise of "never reporters' names". The audit files under `/audit/exports/entries` go through the same masking, so they very likely leak the same way.
- **Fix:**
  - In `pdf()`, when `incident.access === 'reporter'` (or the reader is `reportedBy`), record `byReporter: true` in `changes`.
  - Add `maskActor` to `incident_printed`, and extend `maskedSql` to mask `incident_printed` when `(changes->>'byReporter')::boolean`.
  - Add the probe above as a test.

### Low

**L1. The CSV audit does not record a filter set to `false`.**
- **Where:** `/home/user/Trustline/apps/api/src/incidents/incidents.controller.ts:217` drops any key whose value is `false`.
- **Proven:** `?sentinel=false&mine=true` is audited as `filters:["mine"]`. The audit then says the export covered all incidents when it covered only non-sentinel ones, which matters when deciding what left the system.
- **Fix:** drop only the defaulted flags (`open`, `serious`, `overdue`, `assignedToMe`, `mine` when `false`). Keep `sentinel` whenever it is present. Values stay out.

**L2. The CSV stops silently at 10,000 rows and is read across separate transactions.**
- **Where:** `/home/user/Trustline/apps/api/src/incidents/records.service.ts:93-97`.
- **Truncation:** nothing in the file or the headers says rows were cut. A quality officer can hand a regulator a file believed to be complete.
- **Consistency:** each page of 1,000 is a separate `withTenant` transaction with OFFSET. A report filed during the export shifts the pages, so a row can appear twice or be missed.
- **Fix:**
  - Fetch `INCIDENTS_CSV_LIMIT + 1` rows in one transaction.
  - If the limit is exceeded, answer 413/422 `too_many_rows`, or set a header such as `X-Rows-Truncated: true` and record `truncated` in the audit.

**L3. Sentinel emails now reach external reviewers, including outside their access window.**
- **Where:** the new recipient set `mayViewEverywhere` at `/home/user/Trustline/apps/api/src/incidents/notifier.ts:345`, which calls `holders.everywhere('incidents.view')`.
- **Cause:** `AccessService.holders` (`/home/user/Trustline/apps/api/src/identity/access.service.ts:56-71`) filters only on `status = 'active'`. It ignores `kind = 'external_reviewer'` and `accessOpen`. The built-in `external_reviewer` holds `incidents.view` org-wide.
- **Scenario:**
  - An outside surveyor whose window has not opened gets "Incident INC-… is now a sentinel event" by email.
  - So does one whose last day has passed, until the daily `endExpired` run disables them.
  - Auth treats both as having no access. This is the first incident notification sent to org-wide view-only holders.
  - The disclosure is small: a reference and the fact it is a sentinel event.
- **Fix:**
  - In `mayViewEverywhere`, exclude `kind = 'external_reviewer'`, or at least require `accessOpen`.
  - Better, make `holders()` apply `accessOpen` for every notification.

**L4. Nothing caps how many categories a client can create.**
- **Where:** `/home/user/Trustline/apps/api/src/incidents/categories.service.ts:89-112`.
- **Effect:** `create` has no cap, but `reorder` accepts at most 500 ids (`categories.controller.ts:26`). Beyond 500 the list can never be reordered. Every category in use is also sent to the unauthenticated public form (`incidents.service.ts:463`).
- **Who can do it:** only `settings.manage` org-wide, so this is a robustness issue rather than an attack.
- **Fix:** cap at about 200 with 409 `too_many_categories`.

### Untested paths (the code is right; adding a test is the fix)
- The incident PDF for a handler without `see_reporter` ("Not shown").
- That deadlines and the assignee are blank in a reporter's PDF.
- A CSV cell starting with `=` or `@` (the excerpt goes through `csvCell`).
- That a reporter's CSV has empty deadline columns.

### Checked and sound
- **Categories:**
  - **Tenant isolation:** row-level security, the `tenant_isolation` policy and grants (SELECT, INSERT, UPDATE; no DELETE) have existed since 0010/0011. Incidents point to categories through a composite `(tenant_id, category_id)` key. Another hospital's category gives 404 on PATCH and 409 `list_changed` on reorder (tested).
  - **Permission:** all four settings routes call `requireEverywhere('settings.manage')`, and bodies are strict zod.
  - **Code-kept trigger:** it blocks changes to id, tenant and code. The application role cannot change or drop it, and there is no DELETE grant.
  - **Concurrency and revisions:** an advisory lock plus `FOR UPDATE`; `stale_category` is enforced.
  - **Audit:** all three changes are audited in the same transaction, and `changes` holds no patient data.
  - **Localized text:** names are checked with `localizedText(100)` and `fitsLanguages`.
  - **`last_category`:** keeps the report and public forms from ever having no category.
- **Switched-off or renamed categories cannot hide incidents:**
  - Measures (`reports/measures.ts:372`), breakdowns (`reports/breakdowns.ts:132`) and pack content group by category id with no `active` filter.
  - Packs take a snapshot of the names.
  - Triage keeps an incident's switched-off category: the web triage panel adds it back to the options (`triage-panel.tsx:225-227`).
  - Reporting with a switched-off category gives 400 `unknown_category`, and the public form keeps what the person wrote.
- **Incident PDF:** it is built from `IncidentsService.get`, so every redaction on the detail page applies: anonymous, not shown, internal comments and timeline entries, deadlines, assignee, and investigation only with full access. Actions and linked risks appear only with full access; risks need the module and the reader's own read rule. Every value is passed through `escapeHtml`, the page has a strict Content-Security-Policy, and other hospitals get 404.
- **Incident CSV:**
  - **Rows:** the same as `list()`: `visibleTo`, and deadlines only for incidents seen in full.
  - **Columns:** no reporter, assignee or channel column, and `channel` needs `see_reporter`.
  - **Cells:** every cell is neutralised by `csvCell`.
  - **Audit:** filter names only, never values (tested).
- **Action PDF:** it uses `access.detail` with `readable(auth)`, as `GET /actions/:id` does, and is audited.
- **Digest:**
  - **Actions section:** the person's own open actions, by reference only, for sources whose module the client has, under `withTenant`. No titles or patient details.
  - **Sentinel email:** reference only, internal. Recipients must be active and have full access.
- **Audit reference search:** `audit.view` org-wide, parameterised SQL, under `withTenant`, with the new joins under row-level security. Entries from modules the client does not have stay filtered out.

### Could not check
- Real SMTP delivery of the new sentinel recipients.
- Whether an external reviewer can accept their invitation before their window opens. This decides how often L3 actually happens.
- The new incident list filter on the web only offers categories in use, even though the contract says switched-off ones stay filterable (`incidents-list.tsx:171` does not pass `includeInactive=true`). This is a quality gap, not a security one; I am passing it on for the quality reviewer.

### Decisions
1. H1: mask `incident_printed` when the person who printed it is the incident's reporter, as is done for reporter comments? I recommend yes, with a test.
2. L3: should external reviewers be left out of sentinel emails altogether, or only when outside their access window? I recommend leaving them out altogether. Decision 4 asked for leadership, not outside surveyors.
3. L2: when the CSV passes 10,000 rows, refuse it or mark it as cut? I recommend refusing with `too_many_rows`, so a partial file is never taken for a complete one.
4. L4: cap categories per client at 200?
## Decisions taken (2 Dec)
1. Yes: mask `incident_printed` when the reporter prints their own incident; test.
2. External reviewers are left out of sentinel emails altogether; holders() also applies the access window.
3. Over 10,000 rows the CSV is refused with `too_many_rows`; one transaction.
4. At most 200 categories per client (409 `too_many_categories`).
