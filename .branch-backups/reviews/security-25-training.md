# Security review 25: training module API

## Decisions

All findings accepted with the recommended fixes. M1: publishing with retraining needs training.manage for the whole organization when the course has record holders outside the caller's reach. M4: languages change only through a new version. Assigned to the API engineer (Hadi); migration 0094 for L3-L5.

## Security review: training module API (branch claude/wonderful-mendel-bb1urc)

I changed no repository files. The two training e2e suites pass (13 tests). I proved the findings marked **[proved]** with a throwaway test that lives only in the scratchpad: `/tmp/claude-0/-home-user-Trustline/27e57dce-c135-50c8-8f6c-7e38b18410e5/scratchpad/poc/poc.e2e-spec.ts`, run with `vitest.poc.config.ts` in the same folder. The working tree is clean.

I found no critical problems. Tenant isolation, row-level security, insert-only grants and composite foreign keys are sound. The problems are inside a single hospital: who can change other people's training obligations, and self-dealing.

### High

**H1. A course owner can switch a course off and withdraw everyone's mandatory assignments across the hospital [proved]**
- **Where:** `apps/api/src/training/catalogue.service.ts:265-323` (`update`) together with `training-check.service.ts:61` and `:283-286`.
- **Why:** `managesCourse` accepts the course's owner, and `PATCH /training/courses/:id` has no `requirePermission`. The owner may change `active`, `renewalMonths`, `retrainWithinDays` and `locales`. The `wanted` step of the check needs `c.active`, so on its next run it withdraws every open requirement assignment of the course as `left_requirement`. It does this whatever the requirement's unit or who created it.
- **Proof:** a D1 department manager owned a course with owning unit D1, and the Quality officer made a whole-organization mandatory requirement on it. The manager sent `PATCH /training/courses/:id {active:false, revision}`, which returned 200. The next run withdrew 5 assignments, including a D2 person's (`["withdrawn","left_requirement"]`). Switching the course back on makes new assignments with fresh due days, so every overdue assignment is wiped. The owner can be any active staff member with no training permission.
- **Fix:** let only `covers(auth,'training.manage',course.ownerUnitId)` change `active`, `renewalMonths` and `retrainWithinDays`, not the owner. Also refuse to switch off a course that has active requirements outside the caller's reach (409), or end those requirements explicitly with a reason.

**H2. A manager can move or withdraw their own assignment, with no upper limit on the due day [proved]**
- **Where:** `apps/api/src/training/assignments.service.ts:408-461` (`changeDue`, `withdraw`), `:488-499` (`assignmentManaged`), and `input.ts:178` (`dueSchema`).
- **Why:** `assignmentManaged` lets the assignment's own person through, then checks only `managesUnit`. A department manager in their own unit passes both checks.
- **Proof:** a D1 manager moved their own mandatory assignment to `9999-12-31` (200), then withdrew it (200). The next check run re-made it with a fresh due day, so the overdue state is cleared.
- **Why it matters:** the spec forbids self-dealing on records (`same_person`), and this gets the same result by another route.
- **Fix:** in `changeDue` and `withdraw`, refuse with `ForbiddenException({code:'same_person'})` when `existing.userId === auth.user.id`. Also cap `dueOn`, for example at today + 365 days.

### Medium

**M1. Publishing with retraining reaches people outside the publisher's units [proved]**
- **Where:** `apps/api/src/training/records.ts:62-118` (`retrainAfter`), called from `catalogue.service.ts:450`.
- **Why:** any manager or owner of a course can publish with `retrainingNeeded:true`. Because of `recordCounts`, every earlier record of that course across the hospital stops counting at once.
- **Proof:** a D1 manager owning a D1 course first set `retrainWithinDays:1` (allowed) and then published. A D2 person got `["open",["retraining"],"<tomorrow>"]`, and their record no longer counted. Repeating "edit draft, then publish" (one password each time) resets compliance again each time. Duplicate assignments are not made, but due days only ever move earlier.
- **Fix:** require `training.manage` for the whole organization to publish with `retrainingNeeded` when the course has holders outside the caller's reach. Or limit `retrainAfter` to the caller's reach.

**M2. A user can give or remove their own job roles, and so their own mandatory training**
- **Where:** `apps/api/src/identity/users.controller.ts:161-185`. The comment there says "A job role is not access, so the caller may give it to themselves."
- **Why:** job roles decide which requirements cover a person. A department manager with `users.manage` can drop their own job role (for example registered nurse), and the check then withdraws their requirement assignments (`left_requirement`).
- **Fix:** refuse `userId === req.auth.user.id` with `cannot_change_self`, as role grants already do.

**M3. Training done elsewhere can be recorded with no expiry, and backdated before the version existed [proved]**
- **Where:** `apps/api/src/training/records.service.ts:179`, and `input.ts:201` (`expiresOn: day.nullable().optional()`).
- **Why:** sending `expiresOn: null` explicitly overrides the course's `renewalMonths`. `completedOn` has no lower bound.
- **Proof:** on a course with a 12-month renewal, `completedOn:'2021-01-01', expiresOn:null` returned 201 with `expiresOn` null. The signed record says the current version was completed in 2021, before it existed. Because of `holdsCountingRecord`, the check never asks that person to renew. A year before 2000 returns a 500 instead (`Invalid reference year: 1990` from `nextReference`).
- **Fix:** when `renewalMonths` is set, refuse a null expiry and an expiry later than `completedOn + renewalMonths`. Refuse `completedOn` earlier than a sensible floor (for example 10 years ago) with 400, not 500.

**M4. A course's languages can be widened after publishing, and the change summary is not checked**
- **Where:** `apps/api/src/training/catalogue.service.ts:284` and `:407-413`.
- **Why:** `update` calls `assertLanguages(auth, fields.locales ?? course.locales, fields.name, ...)`. With only `locales` in the body, `name` is undefined, so nothing is checked. Neither the course name nor the version already published is checked against the new languages.
- **Effect:** publish in `['en']`, then `PATCH locales:['en','ar']`. The course now claims Arabic, and Arabic readers sign "I understood" a version with no Arabic text, against decision 22.
- **Also:** `publish` leaves `changeSummary` out of `texts`, and nothing makes the client's default language one of the course's languages.
- **Fix:** in `update`, when `locales` changes, check `course.name` and the published version (name, content, links) against the new set (400 `missing_language`), or allow the change only through a new version. Add `draft.changeSummary` to `texts` when it is set. Require `auth.tenant.defaultLocale` in `locales`.

### Low

- **L1. Voiding a record fails with a 500 after a newer assignment is open [proved].** `records.service.ts:248-252`: if the person already has an open assignment of the course (for example after retraining), reopening the old one hits `training_assignments_one_open`. The record can then never be voided. Fix: if an open assignment exists, skip the reopen (or record an event against it), and catch 23505.
- **L2. Who may void is decided by the course, not by the person's unit.** `records.service.ts:273-277`. A D1 manager who owns a course passes `voidable` for a D2 person's record. The void is then rolled back only because the final `this.one()` returns 404 [proved: 404, nothing written]. The protection is accidental and runs after the password check. Fix: in `voidable`, also require `managesUnit(auth, record.personUnitId)`, as the spec rule for records of "people there" says.
- **L3. The database does not tie a completed assignment to its own record.** The trigger in `0093_training_records.sql:76-109` lets an open assignment become completed with any `record_id` in the tenant: another person's or another course's. Also, `training_records.version_id` has no foreign key forcing the version to belong to `course_id`. Fix: in the trigger, check that `NEW.record_id` matches `user_id` and `course_id`. Add a composite key on versions `(tenant_id, course_id, id)` and a foreign key from records `(tenant_id, course_id, version_id)`.
- **L4. History of who held a job role can be reopened.** `user_job_roles` has `UPDATE (until_at, ended_by)` (`0091:17`), so an ended row can be set back to null. Fix: a trigger that allows `until_at` to go only from null to a value, once.
- **L5. Gaps in the published-version trigger.** `training_course_versions_keep_published` (`0091:32-75`) still allows `retired_at`, `created_by` and `created_at` to change after publishing, and content to change in the same statement that publishes. Fix: freeze those columns too, and allow `retired_at` only when status goes to `retired`.
- **L6. Audit gaps.**
  - `putDraft` (`catalogue.service.ts:330-382`) writes the draft and bumps the course revision with no audit entry.
  - The check's step that drops the matrix reason (`training-check.service.ts:288-293`) is not counted in `training_assigned_by_system`.
  - `training_completed`, `training_recorded_external` and `training_record_voided` are audited against `training_course`, not the `training_record` entity type the spec lists.
- **L7. Small leaks across units.**
  - `GET /training/requirements` shows `openAssignments` for every requirement to anyone who reads training anywhere. Narrowed by unit and job role, that can show whether one named person has training open. Fix: show the count only for requirements the caller reads (`readsPeopleOf(auth, r.orgUnitId)`).
  - `GET /users/:id/job-roles` (`users.controller.ts:150-159`) checks only that `users.manage` is held somewhere, not over the person's unit. This matches the existing `GET /users/:id`.
  - `PUT` answers 403 `outside_scope` rather than 404 for a person outside reach.
- **L8. Export.** Every new table is in `COVERAGE` and `coverage-columns.ts`. The CSV files the spec asks for (records, assignments) are not in `CSV_FILES` yet.
- **L9. Training-check lock collisions.** The check's lock key `hashtext('training_check'), hashtext(tenantId)` can collide between two clients. The second client is then skipped for that run only.

### Checked and sound
- **Row-level security:** all 14 new tables have it enabled with the `tenant_isolation` policy (0090:261-271, 0093:62-63).
- **Grants:** `training_records`, `training_record_voids`, `training_notes`, `training_assignment_events` and `training_reminders` have SELECT and INSERT only. `trustline_platform` gets nothing. No default privileges were widened.
- **Foreign keys:** every link is a composite `(tenant_id, id)` key, including `notifications.training_assignment_id`, signatures and documents.
- **Tenant data access:** all of it goes through `TenantDb.withTenant(auth.tenant.id)`, and no tenant id comes from the body or URL. Another client's record returns 404 or `unknown_person` (the tests cover this).
- **Background check:** works one client at a time under `withTenant`, with a statement timeout. It takes a per-client advisory lock for the matrix. Reminders are claimed by a unique key with `FOR UPDATE SKIP LOCKED`, so they are safe across processes. It runs one audit entry per client. Logs carry the kind of error only.
- **Assignment trigger:** completed goes back to open only when a void exists, and withdrawn is final. Under row-level security the `EXISTS` subquery stays within the client.
- **Signatures:** the password or signing PIN check goes through `confirmPassword`, which locks after wrong PINs and audits failures, and is repeated under lock after it. Publish locks the draft, hashes `versionContent`, and the signature covers the same hash. A record's hash covers the version's own hash. A void signs the record's hash and the note id. Self-checks hold for recording outside training for yourself and for voiding your own record (403 `same_person`).
- **Concurrency:** concurrent completion or publish is handled by row locks and revisions.
- **Input and output:** schemas are strict, queries are parameterized (`escapeLike` for search), notifications carry only the course code and due day, and no hashes or notes text are returned.
- **External reviewer:** `training.view` only. Every write needs `training.manage`, staff kind, or the person's own assignment, so the reviewer can write nothing.
- **Job-role routes:** changing job roles needs `organization.manage` for the whole organization. Switched-off job roles are listed only with that permission.

### Not checked
- Performance of the check's `wanted` step on a large hospital (the 30-second statement timeout).
- The web screens.
- Whether `LinkedDocuments.describe` filters documents by the caller's reach (it is outside this diff).
- Suspended-subscription behaviour: the check skips clients through `entitlements.mayUse`; I did not test it.