# Decisions: all recommendations taken (2 Dec)

## Security review 30: staff import and `GET /me/waiting`

Branch `claude/wonderful-mendel-bb1urc` at HEAD (d1fda67). I changed no repository files. I ran `apps/api/test/staff-import.e2e-spec.ts` and it passes (6/6). I also ran a probe spec of my own from the scratchpad against the test database, at `/tmp/claude-0/-home-user-Trustline/27e57dce-c135-50c8-8f6c-7e38b18410e5/scratchpad/probe/probe.e2e-spec.ts`. Its output is in `.../probe/out.txt` in the same folder.

There are no critical or high findings. The privilege rule, tenant isolation, the user-limit race and the token handling all hold. What I found is two races, one size limit and three counting gaps.

### Medium

**M1. Two imports at once can give two people the same employee number.**
- Where: `/home/user/Trustline/apps/api/src/identity/staff-import.service.ts:176-180` and `:208`. The `users` table in `/home/user/Trustline/apps/api/src/database/schema.ts:279-293` has no unique constraint on `(tenant_id, employee_number)`.
- Scenario, proven by the probe: two admins import files that both contain employee number `C-…-1` (different emails). Both checks pass and both imports return 201. The database then holds two users with that number.
- Why it matters: the duplicate check runs before any lock, and only email has a constraint behind it. The job-role and training-record imports (`/home/user/Trustline/apps/api/src/organization/job-roles.service.ts:225`, `/home/user/Trustline/apps/api/src/training/records.service.ts:409`) match people by employee number. From then on they refuse that number as `ambiguous_person`, until someone finds and edits the duplicate by hand. Training compliance evidence for that person is blocked. Add user and PATCH do not check employee numbers either, so the import's promise that a taken number is "never written over" does not hold in general.
- Fix: a migration adding a partial unique index on `users (tenant_id, employee_number) where employee_number is not null`. Map error 23505 on it to 409 `list_changed`. If duplicates may already exist, clean them up first.

### Low

**L1. An email race in two imports gives an unhandled 500.**
- Where: `staff-import.service.ts:113`. `createUser` is not wrapped the way `users.controller.ts` `guarded()` wraps it.
- Proven: two imports of the same new email at once return 201 and 500. The database log line names only the constraint, with no address. Nothing is half-written; the transaction rolls back.
- Fix: catch 23505 in `import()` and answer 409 `list_changed`.

**L2. The body limit is 100 kB, but the contract promises 500 rows and 500,000 characters.**
- Where: `/home/user/Trustline/apps/api/src/security/import-body.ts:28-35`. Only the policy import routes get 2 MB; `/staff-imports` keeps Nest's default.
- Proven: a CSV of 450 rows and 120,432 characters gets **413** at `/staff-imports/check`. The limit fails closed, so it is safe, but the contract and the `csvText` max of 500,000 in `staff-import.controller.ts:7` cannot be reached, and a real 500-row list with long Arabic names can hit it.
- Fix: either say "at most ~100 kB" in the contract and drop the zod max to match, or add `staff-imports(/check)?` to the import-body route list with its own permission check (`users.manage` org-wide, not suspended). I would take the first.

**L3. Emails are sent one by one after commit, inside the request** (`staff-import.service.ts:133-137`).
- With 500 invitations the request can outlast a proxy timeout. The client then sees a failure for an import that committed, and a retry shows everyone as `email_taken`.
- If the process stops partway through the loop, or `deliver`'s follow-up update throws, the remaining people get no email. Their `email_queue` rows stay `sending` forever (the worker never takes this category), and they are not listed in `notSent`.
- No link leaks: only the hashes are stored, and the tokens die with the process. The cost is availability and accuracy.
- Fix: cap invitation sending per request (for example 100), or say in the response or contract that a timed-out import may have committed. Wrap each `sendInvitation` in try/catch so one database error is recorded in `notSent` instead of aborting the loop.

**L4. `/me/waiting` counts investigation report steps the caller cannot open.**
- Where: `/home/user/Trustline/apps/api/src/investigations/report.service.ts:438-452`.
- `assignedTo` matches a *named* route signer who holds `investigations.manage` anywhere (`approval-engine.service.ts:300,330`). The route is organisation-wide (`setRoute`, `:711`).
- Scenario: a person is named as a route step and holds `investigations.manage` for D2 only. A D1 report in review then counts in their `approvals.investigations`. Opening it gives 404, because `readable()` (`investigations.service.ts:541-547`) needs team membership or a read permission over D1.
- This breaks the contract's claim that a count never includes something the person could not open. The disclosure is limited: one count of serious-event reports in a unit they cannot see, which the engine's notifications already tell them about.
- Fix: in `stepsWaitingIn`, AND the existing `unitWithin(auth, ['investigations.view','investigations.manage'], i.org_unit_id)` condition, or an "on the team" exists-clause. Add a test with a named signer limited to D2.

**L5. `/me/waiting` counts report packs and committee minutes the chair can no longer open.**
- Where: `/home/user/Trustline/apps/api/src/reports/packs/packs.service.ts:186-192` and `/home/user/Trustline/apps/api/src/committees/meetings.service.ts:782-788`. Both count by `chairId` alone.
- But `isChair` (`packs.service.ts:113-115`, security review 24 M2) needs `reports.view` over the pack's scope. A meeting needs `standing.reads` (`committees/access.ts:65-70`).
- Scenario: a chair loses `reports.view` or the chair role. The badge keeps counting packs or minutes that answer 404.
- The contract lists this as "known, accepted", but for packs it undoes the point of review 24 M2. Badges with no matching item will also produce support calls.
- Fix: filter packs by `reachOf(auth, ['reports.view'])` over `org_unit_id`. Filter minutes to committees whose chair or member role the caller still holds (or `committees.view`/`manage`). Then drop the "accepted" note.

**L6. No test covers the import's main privilege check.**
- `cannot_grant_higher_access` (`staff-import.service.ts:229-231`) is never exercised: every import in `staff-import.e2e-spec.ts` is made by the full administrator.
- My probe shows the code is right. A hospital role holding only `users.manage@all` gets `cannot_grant_higher_access` for `administrator@all` and for `quality_officer` (own unit), and may grant its own role `@all`.
- Fix: add that case to the spec, plus a department-scoped `users.manage` holder refused with 403.

### Checked and sound
- **Permission:** both routes call `requireEverywhere(req, 'users.manage')` before parsing. Strict zod bodies. 401, 403 and 400 are tested. Writes are refused while suspended by the session guard.
- **Privilege escalation:** each role entry is checked with `mayGrant` at its place, the same rule as `assertCanGrant`:
  - with no `@`, the role applies to the home unit;
  - `@all` needs the whole organisation;
  - the `GRANTED_BY` exceptions are the same as Add user, and no one can target themselves because their own email is `email_taken`;
  - `external_reviewer` is refused, which is stricter than Add user;
  - unknown places and roles block the import;
  - grants are deduplicated;
  - role permissions are checked again at commit time, so a role widened after the check cannot slip through.
- **Tenant isolation:** all lookups (users, org units, roles, job roles) run inside `withTenant` under RLS, and those tables have tenant-scoped unique keys and composite foreign keys. The test shows another hospital's units and job roles are unknown.
- **Limit race:** `makeRoom` takes a transaction-scoped advisory lock and counts again under read committed, and `createUser` checks again per person. Concurrent imports cannot both take the last place.
- **All-or-nothing:** one transaction, and any problem refuses the whole file.
- **`listHash`:** recomputed from the CSV at commit and compared. It is a guard on what was seen, not a security boundary, which is correct because everything is validated again at commit.
- **Audit:** `user_created`, `user_job_roles_changed` and `sign_in_link_created` are written in the import's transaction. No contact details go in `changes`.
- **Invitation links:**
  - random 32 bytes, stored only as a hash, 72 hours, single use;
  - earlier links are voided;
  - the token sits in the URL fragment;
  - a failed send voids the link;
  - in production, outbox mode is refused before anything is written (503);
  - the log line holds only the tenant id and an error code.
- **Email enumeration:** problems are shown only to org-wide user managers, who can already list every user (all kinds and statuses) through `GET /users`. Lookups are tenant-scoped, and uniqueness is per tenant, so nothing leaks across hospitals.
- **CSV/formula injection:** names and other cells are stored as written. Every CSV export goes through `csvCell`, which neutralises `= + - @ |`, full-width forms and format characters. `z.email` blocks header injection into mail.
- **`/me/waiting`, other counts:** one `withTenant` transaction; requires a session; returns counts only. Own actions, training, investigation team membership and checks are the caller's own rows. Document and risk step counts use the same queries as the existing `/policies/awaiting` and `/risks/mine` lists, which already show those items, so they reveal nothing new.

### Could not check
- Actual SMTP failure handling for invitations: tests use the outbox.
- That the invitation wording exists in `ar` and `fr`. I saw only `en` at `email/wording/en.ts:141`; the bilingual reviewer should confirm.
- Behaviour behind a real reverse proxy with a 500-row send: timeouts.
- `approvals.documents` is gated on `policies.approve` (`policies/library.service.ts:584`), while `myApprovals`/`summary` are not. That may under-count "no change" review signers who lack that permission. It is a correctness question, not a security one, and I did not verify it.
- `reviewsAwaitingFor` runs one query per pending review in the hospital on every sidebar load. This is a cost concern for the "cheap call", not security.

### Decisions
1. Add a unique index on `(tenant_id, employee_number)` (M1). This is a schema change and needs a cleanup of any existing duplicates. Yes or no?
2. For the body limit, choose between a smaller contract (about 100 kB) and a larger body limit for staff imports (L2). I recommend the smaller contract.
3. Choose between capping invitations per request and moving them to the worker, which would break the "token only in memory" rule (L3). I recommend a cap plus per-person try/catch.
4. Should the waiting counts follow each area's *read* rule as well as its assignment rule (L4, L5), withdrawing the contract's "known, accepted" note on packs and minutes? I recommend yes.
5. Does the organisation-wide investigation route keep allowing a named signer who cannot read every unit? That signer can never decide such reports and the run stalls. This goes beyond this branch and needs a product decision.
6. A unit coded `all` cannot be targeted as `role@all`; that syntax always means the whole organisation. Should unit code `all` be reserved, or the place match be made case-insensitive and documented?
## Decisions taken (2 Dec)
1. Yes: unique index on (tenant_id, employee_number); the migration stops with a clear message if duplicates exist.
2. Smaller contract: about 100 kB per file.
3. Cap of 100 invitations per import, with per-person try/catch.
4. Yes: waiting counts follow each area's read rule too; the "known, accepted" note is withdrawn.
5. A named signer on the organisation-wide investigation route must be able to read every unit; refused when the route is set.
6. Unit code `all` is reserved.
