# Security review 27: committees, action sources, investigations step 1, command palette

## Decisions

All accepted with the recommended fixes. M3: the person who sends minutes cannot be the chair who signs them (as for packs). M5: view-only readers see signed minutes only. M1-M5, L2, L5, L6: Ziad. M6, L1: Hadi. L3, L4: Karim. L7: Maya.

## Security review: committees, action sources, investigations step 1, command palette

Branch `claude/wonderful-mendel-bb1urc`, reviewed by reading the code and inspecting the local database read-only. **The e2e tests could not be run** (see "Could not check"), so every finding below is from reading, not from a live exploit.

No critical or high findings. Tenant isolation is sound on all nine new tables. There are six medium findings and seven low ones.

---

### Medium

**M1. A holder of `risks.manage` can make themselves chair of any committee, then read, prepare and sign its minutes.**
- File: `/home/user/Trustline/apps/api/src/risks/risks.controller.ts:220-229` (`PATCH /risks/settings/committees/:id`, gated only by `requireEverywhere(req, 'risks.manage')`), with `/home/user/Trustline/apps/api/src/committees/access.ts:54-60` (`standingOf`).
- Before this work, committee roles only gave risk rights. Now the chair role gives `reads`, `prepares` and signing.
- Exploit: `PATCH /risks/settings/committees/<id> { chairRoleId: <a role I hold org-wide>, revision }`. Then `GET /committees/meetings/<id>`, `POST …/return`, `POST …/send { chairId: me }`, `POST …/sign`.
- Built-in roles are not affected (Administrator and Quality officer hold both permissions). Any custom role with org-wide `risks.manage` but no `committees.*` is.
- No test covers it.
- Fix: in `updateCommittee`/`createCommittee` (`/home/user/Trustline/apps/api/src/risks/settings.service.ts:1008, 1049`), require `committees.manage` to change `memberRoleId`/`chairRoleId`, and refuse a role the caller holds (`cannot_change_self`). Engineers have uncommitted `committee_created`/`committee_updated` audit codes, so new `/committees` routes look in progress; the old risk routes must get the same rule.

**M2. The minutes' free text is copied into the audit trail, which is append-only.**
- File: `/home/user/Trustline/apps/api/src/committees/meetings.service.ts`
  - line 414: `committee_item_added` writes `title`;
  - line 445: `committee_item_updated` spreads `...changes`, i.e. the full `title`, `discussion` (up to 8000 chars) and `decision`;
  - line 368: `committee_meeting_updated` writes `place`;
  - line 689: `committee_meeting_cancelled` writes `reason`.
- Registered so in `/home/user/Trustline/apps/api/src/audit/actions.ts:431-442`.
- `ProvisioningService.audit()` does not filter, and `trustline_app` has only INSERT and SELECT on `audit_log`.
- Effect: a patient detail typed into a discussion and then corrected stays in the trail for good. Anyone with `audit.view` (the External reviewer's built-in role has it) reads the text of every draft edit, including for committees and drafts they cannot open.
- This breaks the rule the actions engine follows (`actions.service.ts:411-420`, "never the text") and that investigations follow (`reasonGiven: true`).
- Fix: audit `{ itemId, changed: ['discussion', …] }` and `reasonGiven: true`; drop `title`, `discussion`, `decision`, `place` and `reason` from the detail lists in `audit/actions.ts`. The cancel reason is already on the row.

**M3. One person can write, send and sign minutes alone.**
- File: `/home/user/Trustline/apps/api/src/committees/meetings.service.ts:555-586` (`send`); line 559 only checks `mayChair`.
- A chair has `prepares`, so they can write every item and proposed action, `POST …/send { chairId: <self> }`, and sign.
- The test does exactly this as normal flow (`/home/user/Trustline/apps/api/test/committees.e2e-spec.ts`, "second" meeting, `as(chair)…send({ chairId: chair.id })`).
- Packs refuse it: `/home/user/Trustline/apps/api/src/reports/packs/packs.service.ts:297` (`chair_is_preparer`, security review 24 L1).
- The signing creates actions assigned to any staff member, as signed committee decisions.
- Fix: in `send`, `if (input.chairId === auth.user.id) throw new ConflictException({ code: 'chair_is_preparer' })`. Better, record who edited the minutes and refuse a chair who is the only author. If the business wants a chair to self-sign, the spec should say so.

**M4. A unit's pack leaks the committee's organization-wide actions to unit-scoped readers.**
- File: `/home/user/Trustline/apps/api/src/reports/packs/packs.service.ts:306-314`, with `/home/user/Trustline/apps/api/src/committees/pack-section.ts:14-37`.
- `committeeActionsSection` is added to every pack sent to a committee, including a pack with an `orgUnitId`. It lists every overdue action of that committee (reference, title, owner name, due day, meeting reference) with no unit filter.
- An issued pack is read by `reports.view` over the pack's unit (`packs.service.ts:107-109`), with no per-reader gating of this key (`hiddenKeys`/`incidentsAsRead` do not touch it).
- So a department manager with `reports.view` for unit A reads another unit's committee action titles and owners, without being a member or holding `committees.view`.
- The sender's `section_out_of_reach` check (line 301-303) does not cover this section either.
- Fix: add the section only when `pack.orgUnitId === null`. Or, when reading, return only the counts unless the reader reads the committee (`standingOf(...).reads`).

**M5. `committees.view` (the External reviewer) reads unsigned drafts.**
- File: `/home/user/Trustline/apps/api/src/committees/meetings.service.ts:135-140, 254-309` (`get`/`view`); `meetingsOf` (127-133) lists every status.
- Spec decision 2 says `committees.view` reads "its meetings, signed minutes and actions". The code returns items, discussion, decision, proposed actions and attendees for `planned`, `draft`, `awaiting_signature` and `cancelled` meetings to anyone whose `standing.reads` is true.
- Request: External reviewer `GET /committees/meetings/<draft id>` returns 200 with the draft discussion.
- No test for a view-only reader on a draft.
- Fix: in `view()`, when the caller is neither member nor manager and `status !== 'signed'`, return the header only (reference, day, status) with `items: []`, `attendees: []`.

**M6. The "never cancel a sentinel event's investigation" lock can be walked round.**
- File: `/home/user/Trustline/apps/api/src/investigations/investigations.service.ts:280-298` (`unlink`) and `:304` (`cancel`).
- Path 1: link any second incident, `DELETE /investigations/<id>/incidents/<sentinel>`, then `POST …/cancel`. `unlink` only refuses the last incident and then recomputes `sentinel` to false. The test encodes this as expected behaviour (`/home/user/Trustline/apps/api/test/investigations.e2e-spec.ts:128-132`).
- Path 2: `investigations.sentinel` is a snapshot from open/link time. Nothing in `incidents/` updates it, so an incident flagged sentinel at triage after the investigation opened leaves `sentinel = false` and the investigation cancellable.
- Fix: in `unlink`, refuse an incident that is sentinel unless another active investigation covers it (409 `sentinel_needs_investigation`). In `cancel` and in `view`'s `moves`, compute sentinel live from `linked.forInvestigation(...)` rather than from the stored column.

---

### Low

**L1. The reason for moving an investigation's due day is thrown away.**
- `/home/user/Trustline/apps/api/src/investigations/investigations.service.ts:185-212`.
- `dueReason` is required by `updateSchema` but never stored (there is no column in `0105`). The audit entry still says `reasonGiven: true`, which the system cannot back up.
- Fix: keep it as a note row, as the actions engine does, and audit its `noteId`.

**L2. The freeze triggers hold at rest; four hardening gaps** (`/home/user/Trustline/apps/api/drizzle/0104_committee_meetings.sql:139-180`).
- Verified: on a signed or cancelled meeting, the triggers block UPDATE and DELETE of the meeting, INSERT/UPDATE/DELETE of children, and moving a child to another meeting. Setting another `app.tenant_id` does not get round them (RLS and the composite keys stop it).
- Gaps:
  - `committee_minutes_open()` reads the meeting's status without a lock. A raw-SQL UPDATE of an item, racing `sign()` between its read of the minutes and its commit, lands in signed minutes with a hash that no longer matches. The API is safe because every write takes `FOR UPDATE` on the meeting first. Fix: add `FOR SHARE` to the trigger's `SELECT` on `committee_meetings`.
  - Before signing, `reference`, `committee_id`, `tenant_id`, `created_by` of a meeting are freely updatable (full UPDATE grant, no keep-shape trigger as `investigations` and `actions` have). Fix: refuse changes to those columns in `committee_meeting_open()`.
  - `actions_committee_item_fk` (`0106`) is `(tenant_id, committee_item_id)`, so the item may belong to another meeting. Fix: `(tenant_id, committee_meeting_id, committee_item_id)` → `committee_minute_items(tenant_id, meeting_id, id)`; that unique key already exists.
  - `committee_proposed_actions.action_id` has no foreign key. Fix: `(tenant_id, action_id)` → `actions(tenant_id, id)`.

**L3. A committee action's id on the risks routes returns 500 to its owner, and nobody can work a committee action.**
- `/home/user/Trustline/apps/api/src/risks/work.service.ts:750-762` and `:814`; `/home/user/Trustline/apps/api/src/risks/register.service.ts:1398-1407`.
- For a `committee` action `riskId` is null, so `actionContext` returns `{ risk: undefined }` to the owner and `callerFor` dereferences it. Others get 404. Read, not run.
- There is also no route to mark in progress, complete, verify or cancel a committee action, though owners are sent `action_assigned`.
- Fix: in `actionFor` and `action`, 404 unless `sourceType` is `risk` or `assessment`; add committee action routes under `/committees` using `callerFor`.

**L4. The engine accepts any active user as owner, not only staff.**
- `/home/user/Trustline/apps/api/src/actions/actions.service.ts:262-268` (`assertOwner`), used by `create` and by `update` when the owner changes.
- An External reviewer can be made owner through the risks routes. They cannot write (`read_only_access`), so the action can never be completed by its owner. The committees layer does check `kind = 'staff'` (`meetings.service.ts:503`).
- Fix: add `eq(users.kind, 'staff')` to `assertOwner`.
- On reach: the engine has no notion of reach by design. For committees the reach is the whole organization (both permissions and committee roles are org-wide only), so no manager assigns outside their reach there.

**L5. The migration's audit entry names the wrong migration.**
- `/home/user/Trustline/apps/api/drizzle/0104_committee_meetings.sql:189, 207` write `'migration': '0106_committee_meetings'`. The file is 0104, and 0106 is the action foreign keys.
- `0105` writes `'investigations_step1'`, not a file name.
- If already applied to real clients, leave the rows and note it; otherwise correct the string.

**L6. Signing fails late on a passed due day.**
- `sign()` creates actions through `engine.create`, which refuses a due day in the past (`actions.service.ts:322`). Minutes whose proposed due day has passed between writing and signing fail with 400 after the password was accepted, and must be sent back.
- No integrity loss (the transaction rolls back). Worth a 409 with its own code checked before `signatures.sign`.

**L7. The palette can put typed text in a URL.**
- `/home/user/Trustline/apps/web/src/components/shell/command-palette.tsx:33, 112, 125`.
- Anything shaped like `A1-B2…` with a digit is offered as "open record" and, if chosen, sent as `?q=` to `/policies/documents`. A pasted hyphenated identifier (a record number, a phone number) would reach access logs.
- Fix: only offer it when the prefix is a known one or the pattern matches the client's document numbering.

---

### Checked and found sound

- **Tenant isolation.**
  - All nine new tables have RLS on, the `tenant_isolation` policy for `trustline_app`, and composite `(tenant_id, …)` foreign keys for every reference to users, units, committees, packs, signatures, incidents, investigations and meetings.
  - Confirmed in the live database: grants match the migrations. There is no DELETE on meetings, investigations, members or incident links, and only column-level UPDATE on `investigation_members` and `investigation_incidents`. `audit_log` and `signatures` remain INSERT/SELECT only. No grant was widened; `trustline_platform` gets nothing.
  - Every service call is inside `TenantDb.withTenant(auth.tenant.id, …)`; no tenant is taken from a body or URL.
- **Input.** All bodies and queries use `z.strictObject`; ids are parsed. No query is built by string joining (the raw SQL in `committee-risks.ts`, `committee-check.service.ts`, `visibility.ts` and the investigations list is parameterised).
- **Who reads committees.** Meetings, PDF and list return 404 for outsiders and other tenants, 403 for readers who try to write. Standing is read from the database on each request, not from the session.
- **Signing.**
  - Only the named chair signs. A non-chair is refused before the password check, so there is no password oracle.
  - Under a row lock, `sign()` re-checks status, `committee.active`, chair eligibility (`mayChair`: active, staff, org-wide chair role) and the hash, recomputed from current rows with the stored salt and compared to both the stored hash and the one the chair sent.
  - The hash uses `canonicalJson`, so the jsonb round trip of matters arising is stable. The salt is not returned to readers.
- **Actions at signing.** Created in the signing transaction, each audited by the engine. Owner and unit are validated at proposal and again by the engine.
- **Minutes PDF.** All text is HTML-escaped, CSS strings are escaped, CSP is `default-src 'none'`; signed minutes only; each print is audited.
- **Investigations.**
  - Team membership adds nothing in `incidents/visibility.ts`.
  - `forInvestigation` selects reference, unit, sentinel flag and dates only: no description, reporter, channel or anonymity.
  - `canOpen` is computed per reader.
  - Linking requires `seenInFull`, and an unseen, foreign or missing incident gives the same 400.
  - The one-open-investigation rule takes a per-incident advisory lock before checking, in both `open` and `link`. It is application-only; there is no database constraint.
  - A cancelled investigation is frozen by trigger, and the cancel reason is shown only to managers and team.
- **Export.** All nine new tables and the new `actions` columns are in `exports/coverage.ts` and `coverage-columns.ts`.
- **External reviewer.** Every non-GET is refused by `SessionGuard`; they cannot be chair or lead, or join a team (`kind = 'staff'` checks).
- **Command palette.** It only calls list endpoints, which filter by the caller's visibility. An unreadable record, a missing one, and a 400/403/404 all show the same "not found" note. `CRT` navigates without a lookup. It adds no existence oracle beyond what the API gives.
- **Secrets.** None found in the reviewed files; tests use `example.invalid` and random passwords.

### Could not check

- **Tests did not run.** `pnpm exec vitest run test/investigations.e2e-spec.ts test/committees.e2e-spec.ts` failed in global setup: `column "theme" of relation "users" does not exist`. The working tree's `schema.ts` has an uncommitted `users.theme` column with no migration applied locally. The seed that setup started ran in a transaction and rolled back. I did not apply migrations or change files.
- So `tenant-isolation.spec.ts`, the export coverage spec, and `pnpm lint`/`typecheck` were not run.
- **Test gaps** (from reading the specs): M1, M3 self-send being refused, M4, M5, the chair losing the role between send and sign (`chair_not_eligible` at sign), signing with non-empty matters arising, concurrent open/link of the same incident, and a team member who cannot see a linked incident (`canOpen: false`).
- **Not reviewed:** email templates for the four committee notification kinds (the notification data carries ids, reference and day only), the web screens for committees, and the uncommitted work in `audit/actions.ts`, `schema.ts`, `auth.service.ts` and `exports/`.