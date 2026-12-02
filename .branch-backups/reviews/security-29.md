# Decisions: all recommendations taken (2 Dec)

## Security review 29: committees, investigations and actions follow-through after quality review 6 (0113 to 0115) and `GET /people`

Branch `claude/wonderful-mendel-bb1urc` at 9cbe6e0. I reviewed `git diff 98c7d82..HEAD` (98c7d82 is the merge of security review 28) for `apps/api/src/{committees,investigations,actions}`, `apps/api/src/identity/people.controller.ts` and migrations 0113, 0114 and 0115. Nothing was modified.

I ran `src/database/tenant-isolation.spec.ts`, `test/committees-quality-6`, `test/investigations-quality-6` and `test/actions-follow-through` against the local Postgres. All 4 files and 26 tests pass.

There are no critical or high findings. Findings M1 and M2 below are not covered by any test.

### Medium

**M1. Once an action is reopened, its earlier text can no longer be corrected, but every reader of the action still sees it.**
- **Where:**
  - `/home/user/Trustline/apps/api/src/actions/actions.service.ts:697` (`reopen` copies `completionNote`, `evidenceReference`, `verificationNote` and `cancelReason` into `action_text_versions`, reason `reopened`, field `cycle`).
  - `:297` (`earlierOf` serves those rows).
  - `/home/user/Trustline/apps/api/src/actions/access.service.ts:118,125` (`earlier` is returned in every action detail).
  - `:783` (`correct` can only change the action's current columns).
  - `action_text_versions` is granted INSERT and SELECT only (0115). By design no route can change these rows.
- **Scenario:** a verifier types a patient's name in the note for "not effective" and sends `next: 'reopen'` in the same call (`POST …/verify {outcome:'not_effective', note:'…', next:'reopen'}`). The note becomes the reopen reason, which can be corrected (and the old text kept, restricted), and also the `verificationNote` of the earlier cycle.
  - The manager corrects the reopen note. The earlier cycle still shows the original text to the action's owner, the source's readers and `actions.manage` holders.
  - No route can remove it. A completion note that was never corrected before a reopen ends the same way.
- **Why it matters:** security reviews 15 and 17 (L4, L5) required any text on an action to be correctable so that a patient detail typed by mistake can be taken out. A4 undoes that for every reopened cycle.
- **Fix:**
  - Let `correct` take `{ field: 'earlier', versionId, part: 'completionNote'|'verificationNote'|'cancelReason'|'evidenceReference', text }`.
  - It inserts a new `reopened` row that replaces the old one (add a `replaces` column; `earlierOf` shows only rows not replaced) and keeps the old row as `corrected`, so the table stays insert-only.
  - Add an e2e test: correct an earlier cycle, and check that `earlier` no longer shows the old text.

**M2. An investigation's sentinel deadline, documented as "never moved", is pushed later by unlinking an incident. The change is not audited.**
- **Where:** `/home/user/Trustline/apps/api/src/investigations/investigations.service.ts:334`. `unlink` recomputes `sentinelDueOn` from scratch with `sentinelDeadline()` (`:575`), using the sentinel days as currently set. Link (`:297`) and `incidentFlagged` keep the earliest date, but unlink does not. The audit entry at `:338` holds only `{ incidentId }`. Nothing in the database stops it: `trustline_app` can update the whole `investigations` table (0105), and 0114 adds no trigger.
- **Scenario:**
  1. A sentinel investigation was opened with 45 days, so `sentinelDueOn` is day 45.
  2. A holder of `investigations.manage` for the whole organisation (often the Quality officer leading it) sets `sentinelDays` to 365. That change is audited.
  3. They then unlink any non-sentinel incident from the investigation. `sentinelDueOn` becomes reported day + 365.
  4. `overdue`, the due-soon and overdue reminders, the immediate warning to managers for a late sentinel investigation, and the weekly count all stop.
  5. The audit trail shows the unlink but not the deadline change.
- **Fix:**
  - In `unlink`: if no sentinel incident remains, set `sentinelDueOn` to null. Otherwise use `min(row.sentinelDueOn, recomputed)`, unless the departing incident was the one that set the deadline. Even then, compute with the sentinel days stored at open, not the current setting.
  - Add `sentinelDueOn: {from, to}` to the audit whenever it changes.
  - Optionally add a BEFORE UPDATE trigger refusing `NEW.sentinel_due_on > OLD.sentinel_due_on` unless `NEW.sentinel` is false.

### Low

**L1. `GET /investigations/sentinel-events` can name an investigation the caller cannot read.**
- **Where:** `investigations.service.ts`, the lateral join near `:449`.
- **What happens:** incidents are limited to the caller's `investigations.view`/`investigations.manage` reach by the incident's unit. The investigation shown with each one (`id`, `reference`, `status`) is not checked against `readerCondition`, and an investigation's unit can differ from its incidents' units.
- **Impact:** a unit-scoped reader learns that a case exists in another unit, and its reference and status. Only identifiers and status are exposed, no content.
- **Fix:** add `and (${this.readerCondition(auth)})` to the lateral subquery, or return `investigation: { underWay: true }` without id or reference when the caller cannot read it.
- The same endpoint also returns each sentinel incident's reference and reported day even when `canOpen` is false. That is consistent with the existing linked-incidents view, so I have not counted it as a separate finding.

**L2. Committee reminders go to people who no longer prepare the meeting, or are not staff.**
- **Where:** `/home/user/Trustline/apps/api/src/committees/committee-check.service.ts:206`.
- **What happens:** `minutes_not_sent` goes to the meeting's `created_by` if that user is still active, even after they lost `committees.manage` or the chair role. `activeOf` does not filter `kind = 'staff'`, although its comment says it does.
- **Impact:** a former preparer keeps receiving committee codes, meeting references and due days. Only short metadata is exposed.
- **Fix:** send only to active staff who still pass `standingOf(...).prepares`. Fall back to `keepers()` otherwise.

**L3. Renaming anyone named in sent minutes blocks the signature.**
- **Where:** `meetings.service.ts:810`. `sign` recomputes the hash with names as they are now (`namesFor`), so any rename of an attendee, guest, owner, chair or sender between sending and signing gives 409 `content_changed`.
- **Impact:** a holder of `users.manage` can hold up a signature. There is no integrity loss, and the minutes can be sent again.
- **Fix:** keep the `names` snapshot taken at sending (e.g. in a `sent_names` column) and hash that, rather than reading names again at signing.

### Checked and found sound

**Tenant isolation**
- The four new tables (`committee_reminders`, `committee_meeting_guests`, `investigation_sentinel_alerts`, `action_text_versions`) all have RLS and the `tenant_isolation` policy for `trustline_app`.
- Their foreign keys include the tenant (`(tenant_id, meeting_id|committee_id|incident_id|action_id|user_id)`), as does the new `committee_meetings.returned_by` key.
- Every route and scheduled check goes through `withTenant`, with the tenant taken from the session or the loop over clients.

**Grants and triggers**
- Insert-only tables get SELECT and INSERT only.
- `committee_meeting_guests` gets full CRUD, but the existing `committee_minutes_open` trigger freezes it once minutes are signed or cancelled, as it does attendees.
- No grant was widened, and nothing new can change or delete audit rows.
- There are no SECURITY DEFINER functions in 0113 to 0115.
- The backfill UPDATEs run as the migration owner.

**People picker (`/home/user/Trustline/apps/api/src/identity/people.controller.ts`)**
- Strict zod query; the session is required; 403 for anyone without standing.
- `for=committee` needs `committees.manage` for the whole organisation, or the chair role of an active committee.
- `for=action` is limited to the units where the caller manages actions of any source, counting only modules the client has; `orgUnitId` is ANDed with that reach, never widening it.
- Results are active staff only, with id, name and unit — no email or other fields. `ILIKE` wildcards are escaped, and there are at most 50 results.
- The picker is narrower than what the engine accepts for an owner, so it hides nothing the API would otherwise refuse.

**Committees**
- Guests must be active staff who are not members; people from outside are stored by name and only counted in the audit.
- The send-back comment is kept out of the audit and is shown only to preparers, the chair and whoever sent the minutes back.
- `signed_content` is stored without its salt, and no route returns it raw.
- Every change is audited in the same transaction.

**Actions**
- Unit reach (security review 28, L1) moved into the engine (`assertUnitReach`) and applies to creation, updates and follow-ups. `anyUnit` is set only for the committee source.
- Follow-ups use the same permission checks as `create`.
- Correcting a note checks that the note belongs to the action (404 otherwise), and the replaced text is kept.
- `earlierOf` never serves `corrected` rows.
- Reminders and notifications carry dates and references only.

**Investigations**
- The new list filters (`leadId`, `reference`, `sentinel`) are ANDed with reach.
- `GET settings/route/roles` needs `investigations.manage`.
- The working draft, including the two new reasons, goes only to the team and managers.
- Report content uses `analysisOf(…, false)`, so interview notes stay out of the signed report and the PDF.
- The untracked-sentinel alert is claimed once per incident and sent to unit managers, with the reference only.

**Secrets:** none found in the files reviewed.

### Could not check
- Web screens.
- Timing of refusals.
- The full test suite: I ran only the four specs above.
- The scheduled checks under concurrent API processes: I reasoned about them from the code only.
- The minutes and report PDF rendering beyond the HTML builders.

### Decisions
1. Make the text of earlier cycles correctable (M1). Without that, A4 reopens the patient-detail gap that reviews 15 and 17 closed.
2. Treat the sentinel deadline as fixed in the code and the database: only an earlier date or a reset to null, audited with from and to (M2). Decide whether a change to `sentinelDays` should ever affect open investigations; I recommend it should not.
3. Filter `sentinel-events` by investigation read access (L1).
4. Send committee reminders only to people who still prepare the minutes (L2).
5. Freeze the names at sending rather than at signing (L3). Low priority.
6. 0114 is not written to be safe to repeat (`ADD COLUMN` and `CREATE TABLE` without `IF NOT EXISTS`), unlike 0113 and 0115. This is not a security problem, but it is worth aligning.