# Security review 28: investigations steps 2-5, the Actions module, the theme route

## Decisions

All accepted with the recommended fixes. M1: the sentinel flag is remembered once set; releasing a wrongly flagged incident is a separate audited step by a second person. L3: prior note text is kept in an insert-only versions table. H1, L1, L2: Karim (and check the committee source for the same owner effect). M1, M2, L3-L6: Hadi.

## Security review 28: investigations steps 2–5, the Actions module, `PUT /me/theme`

Four findings are proven by running requests against the test database; the rest are read from code. No critical findings. No repository files were changed.

The probe spec is at `/tmp/claude-0/-home-user-Trustline/27e57dce-c135-50c8-8f6c-7e38b18410e5/scratchpad/probe/probe.e2e-spec.ts` (config `vitest.probe.config.ts` one level up). It created throwaway hospitals tagged `sr28` in the test database.

### HIGH

**H1. An investigation's lead with no `investigations.manage` manages its actions through `/actions/:id`.**
- **Where:** `/home/user/Trustline/apps/api/src/actions/access.service.ts:48` (`ownsSource: record.ownerId === auth.user.id`), fed by `/home/user/Trustline/apps/api/src/investigations/recommendations.service.ts:75` (`ownerId: r.leadId`).
- **Why:** the investigations module's own route sets `ownsSource: false` (`recommendations.service.ts:83-91`, "makes none by being lead"). The tracker's `callerOf` ignores that and treats the lead as the source's owner, which the engine treats as a manager.
- **Proven:** the lead held only the `reporter` role.
  - `GET /investigations/actions/:id` gave `moves: []`, and `POST …/cancel` gave 403.
  - `GET /actions/:id` gave `moves: ['edit','complete','cancel'], editable: 'all'`.
  - `PATCH /actions/:id {ownerId, title}` gave 200, and `POST /actions/:id/cancel` gave 200.
- **Impact:** any member of staff named lead can rewrite, reassign, cancel or reopen the corrective actions of an RCA, including a sentinel event's. From the code they can also verify them (not run). This needs the `actions` module to be on.
- **Fix:** add `ownerManages?: boolean` to `ActionSourceRules` and register `investigation` with `false`. In `callerOf`, use `ownsSource: rules.ownerManages !== false && record.ownerId === auth.user.id`. Add an e2e test with a lead who holds no manage right, on both routes; the existing test's lead is a department manager, so it misses this.
- **Not checked:** whether the `committee` source's `ownerId` has the same effect (it was review 27's scope).

### MEDIUM

**M1. The sentinel closure rule is bypassed by clearing the flag.**
- **Where:** `/home/user/Trustline/apps/api/src/investigations/investigation-check.service.ts:89` (`if (!incident.isSentinel) return null`), called from `/home/user/Trustline/apps/api/src/incidents/incidents.service.ts:1717` with the current flag.
- **Proven:**
  1. Triage with `isSentinel: true`, ask for sign-off; closing gives 409 `investigation_required`.
  2. Withdraw the request, triage again with `isSentinel: false`, ask for sign-off again.
  3. The second signer closes it: 200 `closed`, with no investigation.
- **Why it matters:** the second sign-off is sticky for exactly this reason (`status.ts:76-84`, `signOffNeeded`), but the investigation requirement is not. The triager who wants it closed removes the requirement themselves; the signer sees an ordinary sign-off.
- **Knock-on (from code):** once unflagged, `cancel` and `unlink` in `investigations.service.ts:304,329` also stop protecting the investigation, since both judge by the flag now.
- **Fix:** keep a memory of the flag, as `sign_off_needed` does: a boolean set whenever `is_sentinel` becomes true and never cleared. Pass it to the guard and to `LinkedIncidents.forInvestigation` in place of the live flag. If a wrongly flagged incident must be released, make that a separate audited step by a second person.

**M2. Whoever wrote the report can approve it, if they are not on the team and did not press submit.**
- **Where:** `/home/user/Trustline/apps/api/src/investigations/report.service.ts:264-266` (`preparers` = team as submitted + submitter). `/home/user/Trustline/apps/api/src/investigations/analysis.service.ts:449-454` lets any holder of `investigations.manage` write the analysis and the draft without being on the team.
- **Proven:** a second Quality officer, not on the team, wrote the summary, findings, conclusions and a root cause. The lead submitted. The same Quality officer approved with their password: 200 `approved`.
- **Also (from code):** a member removed with `PUT /:id/members` just before submission is no longer in `content.team`, so they can approve too.
- **Impact:** the spec's "people who prepared the report never decide a step of it" does not hold. For a sentinel event this is the control that opens the closure.
- **Fix:** at submit, exclude everyone who wrote, corrected or removed an analysis entry or recommendation, every past member in `investigation_members` (removed rows are kept), and whoever saved the draft. The draft's editors need recording, for example a `draft_edited_by uuid[]` on `investigations`. Store the list on the report row (`prepared_by uuid[]`, insert-only) and use it in `blockOf`, `start` and `decide` instead of recomputing from `content.team`.

### LOW

**L1. A unit manager moves a standalone action into a unit outside their reach.**
- **Where:** `/home/user/Trustline/apps/api/src/actions/actions.service.ts:406` checks only that the new unit is active. `/home/user/Trustline/apps/api/src/tracker/tracker.service.ts` `create` checks `covers(auth, 'actions.manage', input.orgUnitId)`, but `update` does not.
- **Proven:** D1's manager got 403 on `POST /actions {orgUnitId: d2}`. They then created in D1 and sent `PATCH /actions/:id {orgUnitId: d2}`: 200. D2's manager now reads and manages it; D1's manager gets 404.
- **Impact:** planting work in another unit's tracker; no data is read.
- **Fix:** in the tracker's `update`, when `orgUnitId` changes on a standalone action, require `covers(auth, 'actions.manage', newUnit)`.
- **Related:** `makeAction` (`recommendations.service.ts:291`) and a manager's `PATCH` accept any active unit for a sourced action, which decides which `actions.manage` holders read it. Consider limiting it to the source's unit or the caller's reach.

**L2. While suspended, the engine does not hold "only complete".**
- **Where:** `actions.service.ts` `update` (376), `verify` (473), `cancel` (504), `reopen` (524) and `correct` (583) never check `who.suspended`; only `create` and `movesFor` do.
- **Why it matters:** SessionGuard leaves every incidents route open while suspended, so `PATCH /incidents/actions/:id`, `/verify`, `/cancel` and `/reopen` go through. `incident-actions.controller.ts` says the engine refuses them.
- **Status:** read from code, not run.
- **Fix:** `if (who.suspended) throw forbidden('subscription_suspended')` at the top of those five.

**L3. An interview note can be rewritten or taken off by any team member, and the earlier text is gone.**
- **Where:** `/home/user/Trustline/apps/api/src/investigations/analysis.service.ts:228-250`, and the grant `UPDATE ("text", …)` at `0110_investigations_analysis_to_deadlines.sql:144`.
- **Impact:** the audit says only `changed: ['text'], reasonGiven`. A member can alter a colleague's record of a witness statement without trace of what it said.
- **Fix:** copy the prior text to an insert-only `investigation_note_versions` table in `correctNote`, or limit correction and removal to the author and managers.

**L4. Nothing in the database stops a decided report changing status.**
- **Where:** `0110…sql:258` grants `UPDATE ("status", "decided_at")` on `investigation_reports` with no trigger.
- **What holds:** content and hash are safe (no grant), and the investigation row is frozen by `investigations_fixed`.
- **Impact:** the application role could turn an `approved` report into `returned`, which would also drop it from the PDF query.
- **Fix:** a BEFORE UPDATE trigger refusing any change when `OLD.status <> 'in_review'`, as other signed records have.

**L5. Read-only readers get the working draft.**
- **Where:** `/home/user/Trustline/apps/api/src/investigations/report.service.ts:76`; `GET /:id/report` returns `draft` to anyone who reads the investigation, the External reviewer included.
- **Impact:** an unsubmitted draft may quote interviews that the approved report later drops.
- **Fix:** return `draft` only when `onTeam || manages`; others get `current` (the submitted content).

**L6. The two action routes disagree on when an owner reads.**
- **Where:** `recommendations.service.ts:333-334` lets the owner read at any status; the tracker and incidents limit the owner to open, in progress or completed.
- **Fix:** apply the same status condition in `actionFor`.

### Checked and found sound

**Notes (interviews)**
- Returned only when `onTeam || manages`, and `null` for view-only readers.
- An External reviewer cannot be put on a team (`assertStaff` requires `kind = 'staff'`).
- Not in the report content (`contentOf` calls `analysisOf(…, false)`), so not in the PDF.
- Audit entries carry kind and id only; notifications carry reference and `serious` only.
- No other code reads `investigation_notes` except the full data export.
- By the spec's decision, the unit's Department manager reads interview notes of their own staff; that is the owner's call.

**Frozen report**
- `investigation_reports` has INSERT and `UPDATE (status, decided_at)` only.
- The signature is over the stored `content`; the hash is checked in tests.
- A submission waits on the investigation's row lock; analysis writes are refused once not open.

**Approval and password signature**
- The team as submitted and the submitter are refused (`same_person` / `not_assignee`).
- Authorisation is checked before the password, then again under lock.
- `confirmPassword` counts failures and locks as sign-in does; nothing is logged.

**Sentinel rule**
- Module off and suspended are skipped as the spec decides.
- Both closing moves pass the guard; asking for sign-off does not.
- Reopen-and-close stays guarded.
- Unlink and cancel of an investigation are refused for a sentinel event (subject to M1).

**Recommendation to action**
- Made once: investigation and recommendation rows are locked, `actionId` is checked, and there is a unique index.
- The owner must be active staff.
- `/investigations/actions/:id` answers 404 for other sources and for non-readers.

**Tracker**
- List, counts, CSV and `?reference=` are all ANDed with `reach`, so the reference lookup is no existence oracle.
- A source whose module is off is excluded.
- The CSV neutralises every cell (`policies/csv.ts`); the audit omits the search text.
- The verifier is never the owner or the completer.
- An owner changes only status and due day, with a reason; `originalDueOn` is kept.
- By the spec's rule, `actions.manage` holders read sourced actions of their units (title, description, source reference) even when they cannot see the source incident or investigation; worth the owner knowing.

**Incident actions**
- No reporter field on the action, its events or notifications; `createdBy` is the triager.

**Tenant isolation**
- All twelve new tables have RLS with `tenant_isolation`, composite tenant foreign keys and column-level grants.
- DELETE is granted only on `investigation_recommendation_causes`.
- No grant was widened on audit tables.
- `tenant-isolation.spec.ts`, `investigations-analysis`, `investigations-recommendations` and `actions-tracker` specs pass.

**Input and output**
- Strict zod schemas on every body and query; no string-built SQL.
- Every interpolated value in the PDF HTML is escaped, and the page's CSP is `default-src 'none'`.

**Theme**
- `PUT /me/theme` takes a strict enum, changes the caller's own row only, and is audited.
- Migration 0108 adds a column with a CHECK and no grant change; 0108 and 0110 are in the journal.

**Secrets**
- None found in the files reviewed.

### Not checked
- Web screens.
- The approval engine internals and the `committee` source (review 27).
- Timing of refusals.
- The PDF renderer process itself.
- Behaviour under a real suspended subscription (L2 is from code).
- The full test suite was not run, only the four specs named and the probe.