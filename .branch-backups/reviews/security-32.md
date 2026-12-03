# Decisions: all recommendations taken (2 Dec)

## Security review 32: people picker, investigation candidates, minute item records

I reviewed branch `claude/wonderful-mendel-bb1urc` at 785f45e and changed no repository files. These pass: `people-picker`, `committees-records` and `committees-records-reach` e2e (19 of 19), and `src/database/tenant-isolation.spec.ts` (9 of 9). I proved M1 with a throwaway spec run against the test database: `/tmp/claude-0/-home-user-Trustline/27e57dce-c135-50c8-8f6c-7e38b18410e5/scratchpad/probe32/probe.e2e-spec.ts` (config next to it).

I found nothing at critical or high severity: one medium and two low findings.

### Medium

**M1. `q` matches part of an employee number, so a caller can rebuild any number in reach. The contract promises numbers are never shown.**
- **Where:** `/home/user/Trustline/apps/api/src/identity/people.controller.ts:113-116`. The match is ``${users.employeeNumber} ilike %q%``, a contains search.
- **Proven:**
  - The caller is a built-in `department_manager` for D1. That role holds `investigations.manage`, so `for=investigation` reaches every member of staff (`reachFor`, line 212-218).
  - The same person gets `total: 0` from `for=training&unitId=<D2>`. So they cannot see D2 numbers through the training file.
  - Bob's number was `X771d571d5Q` and Bob works in D2. The caller sent `GET /people?for=investigation&unitId=<D2>&q=<fragment>` over and over, growing the fragment one character at a time and checking whether Bob stayed in `items`.
  - After 311 requests they had the whole number (case aside). Nothing slowed or stopped the requests.
- **Who can do this hospital-wide:** anyone with `investigations.manage` anywhere, any chair of an active committee (`for=committee`), and anyone holding an action-managing permission for the whole organization.
- **Who should see numbers:** only `users.manage` (`GET /users`) and training readers within their reach (training file).
- **Fix (smallest):** match the number exactly, ignoring case: `lower(${users.employeeNumber}) = lower(${input.q})`. Typing a full number then still finds the person, and fragments find no one.
- **Stricter fix:** allow number matching only where the caller already sees numbers (`users.manage`, or `training.view`/`.manage` over the person's unit).
- **Test:** a fragment of Bob's number returns no one, and the full number finds Bob.

### Low

**L1. A record whose module is switched off can never be removed from a minute item.**
- **Where:** `/home/user/Trustline/apps/api/src/committees/item-records.ts:85,89,95,104` sets `canOpen = false` for everyone when the record's module is off. `meetings.service.ts:747-755` then keeps every such record "in its place, whatever the request says".
- **Scenario:**
  - A risk is named while the risks module is on, and the client then drops the module.
  - No preparer can take that reference off the draft minutes. The only way out is to delete the whole item (`meetings.service.ts:638`), which discards its text too.
  - This does not expose anything, but it fixes a record into minutes that nobody can correct before signing.
- **Fix:** treat a record whose module is off as removable by a preparer for the whole organization (`committees.manage` for the whole organization). Or drop such records silently when the item is rewritten, with the audit noting it.

**L2. The migration and the contract describe the wrong file state (documentation only).**
- **Where:** the header of `/home/user/Trustline/apps/api/drizzle/0122_committee_item_records.sql:4-5` says "unnumbered; to be numbered and registered". The contract points to `drizzle/pending/committee_item_records.sql`.
- **Actual state:** the migration is numbered 0122 and in the journal (`meta/_journal.json:863`).
- **Fix:** correct the comment and the contract, so nobody later "registers" it a second time.

### Checked and sound
- **`GET /people`, reach and filters:**
  - Each purpose's reach is applied as an AND condition, and `unitId`, `orgUnitId` and `role` are added as further AND conditions. So filters only narrow.
  - `role=external_reviewer` returns nobody, because of `kind = 'staff'`.
  - Only active staff are listed. Email and number never appear in the answer (the probe checked the body).
  - Search text has `%`, `_` and `\` escaped, and all SQL is parameterised.
  - `pageSize` is at most 50. The query is strict zod, and empty values are dropped.
  - Module gating holds: `permissionInUse` for training, investigations and actions, and `for=investigation_signer` needs `investigations.manage` for the whole organization. Its condition (`signsInvestigations`) matches `assertSteps` in `report.service.ts:770-805`.
  - Chairs qualify only through a whole-organization assignment of an active committee's chair role.
- **`GET /people/filters`:**
  - Units are limited to active ones in reach.
  - The role list (codes and names, without the external reviewer's) does not depend on reach, as the contract says. It reveals no permissions.
  - Tenant: everything runs inside `withTenant` under row-level security. `unitAndBeneath` with another hospital's unit id gives nothing (tested).
- **`GET /incidents/:id/investigation-candidates`:**
  - It requires `investigations.manage` and the investigations module.
  - The incident must be seen in full (`seenInFull`). Unknown, another hospital's, and partly seen incidents all give the same 404.
  - Only open investigations within `unitWithin(['investigations.manage'])` are listed. A NULL unit needs a whole-organization grant, which matches `managesUnit`. So titles, leads and references appear only for investigations the caller could manage anyway.
  - `alreadyInvestigated` reveals no more than the incident's own detail page already gives a full reader (`incidents.service.ts:945-958`).
  - The link itself still goes through `managed()`, `seeInFull` and `assertFree`.
- **Minute item records:**
  - **Table:** row-level security with `tenant_isolation`, and grants of SELECT, INSERT and DELETE only (no UPDATE).
  - **Foreign keys:** composite keys to the item (`tenant, meeting, item`, which also ties the item to its meeting), incident, investigation, risk and `added_by`.
  - **Check constraint:** exactly one record type per row.
  - **Freeze trigger:** reuses `committee_minutes_open()` with `FOR SHARE`. While minutes are sent, `writable()` blocks changes.
  - **Hash:** records are part of the signed content and its hash.
  - **`unknown_record`:** the same answer for a record that does not exist, one of another type, another hospital's, or one the caller cannot read. Resending a kept record that cannot be read is accepted without error, but the caller would need its id, which they are never given (`id: null`). So there is no usable way to learn whether a record exists.
  - **`GET /committees/discussed`:** 404 for any record the caller cannot read, and only signed minutes of committees the caller reads (all tested).
  - **Meeting view and PDF:** both go through `view()`, so the header-only rule holds and readers who cannot open a record get `id: null`. PDF output is escaped.
  - **Pack:** `recordsDiscussed` gives references only, from signed minutes.
  - **Audit:** `committee_item_records_set` is written in the same transaction, with types and references only, never patient data.
  - **Export:** the table is covered by the data export.
- **Secrets:** none in the files reviewed.

### Could not check
- Whether the hospitals treat employee numbers as sensitive, for example as a sign-in or badge identifier in other systems. This decides how serious M1 is.
- Whether the API has rate limiting anywhere. The 311 requests ran unthrottled in the test application. A proxy in production may limit them.
- The web picker screens (out of scope here).

### Decisions
1. M1: should `q` match employee numbers only exactly, or also only for callers who already see numbers? I recommend both: exact match, and only for `users.manage` or training readers of that unit.
2. L1: who may take off a record whose module the client no longer has? I recommend a preparer with `committees.manage` for the whole organization, audited.
3. Should the people API have a per-user rate limit? Paged search is easy to script; I recommend one.
## Decisions taken (3 Dec)
1. Employee numbers match only exactly, and only for callers who already see numbers (users.manage, or training readers of that unit).
2. A preparer with committees.manage for the whole organization may take off a record whose module the client no longer has; audited.
3. Yes: a per-user rate limit on the people search.
