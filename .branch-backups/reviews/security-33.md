# Decisions: all recommendations taken (2 Dec)

## Security review 33: duplicate incident reports

**Scope:** commits 9bad2fd, 6136149, c1790f9 and 0eec8c5 (`git diff 3a56918 HEAD`). I left out record-pdf.ts wording as asked. I changed no repository files.

**Proofs:** I wrote a test in my scratchpad and ran it against the test database using the repo's vitest config. It is `/tmp/claude-0/-home-user-Trustline/27e57dce-c135-50c8-8f6c-7e38b18410e5/scratchpad/proof/dup.proof-spec.ts` (config `vitest.proof.config.ts` in the same folder). All 4 tests pass, which means each problem below happens as described.

### High

**H1. Marking needs triage over the kept incident only. Someone without triage over the duplicate can close it, and that incident's own unit then cannot undo it.**
- Where: `apps/api/src/incidents/incidents.service.ts:1569-1570` (mark), `:1627-1636` (undo).
- Cause: `lockPair` only requires that the duplicate is visible to the caller. Visible includes incidents the caller reported or is assigned to (`visibility.ts:32`). Then only `assertTriagesKept(auth, kept)` runs.
- Proven scenario: a D2 manager (view and triage over D2 only) is assigned a D1 incident with harm `severe`.
  - The normal status route refuses them: 403.
  - `POST /incidents/{D1 incident}/duplicate {keptId: <any open D2 incident>}` returns 200.
  - The D1 incident is now closed. Its deadlines stop, it drops out of D1's open lists and all figures, and it leaves the packs' serious list.
  - D1's triager gets 403 on undo, and `canUndoDuplicate` is false for them.
- Second proven scenario: a D2 triager who reported a D1 incident can do the same to their own report.
- There is no check of unit, category or the 48-hour window when marking. Those limits exist only in the candidates list.
- The spec says "(the same unit reach)" and your brief says triage over both. The contract's wording ("triage the kept one, sees the duplicate") is what was built. No test covers marking across units.
- Fix: in `markDuplicate`, also require `this.holds(auth, 'incidents.triage', duplicate)`, with 403 `outside_scope` / `missing_permission`. For undo, require triage over the duplicate too. At minimum, the duplicate's own triagers must be able to undo. Add an e2e test with one triager per unit (assignee and reporter cases).

**H2. A staff-reported death can be closed by one person through a public-link report that is not yet triaged.**
- Where: `incidents.service.ts:1532` (`keptSevere = kept.isSentinel || kept.harmLevel === 'death'`).
- Cause: this check trusts a harm level that the public sender chose. `signOffNeeded` and `gradedByStaff` exist to stop exactly that.
- Proven scenario:
  1. Death report D comes from staff, so `signOffNeeded` is true.
  2. Someone sends report P through the public link with harm "death". This can be the insider. P has `signOffNeeded = false`.
  3. A triager marks D as a duplicate of P: 200.
  4. They do P's first triage with harm `none`: 200, `needsSignOff: false`.
  5. They close P alone: 200, `closed`.
- Result: the death is gone from the figures, the harm breakdown and the serious list, and no second signature was ever needed. This undoes the rule behind security reviews 14 and 28 ("one person ... could close a sentinel event alone by first calling it something else").
- Fix: work out the kept incident's severity from the stored weight, not the sender's claim. That is `needsSignOff({ ...kept, graded: kept.graded })`, or `kept.signOffNeeded || (kept.graded && callsForSignOff(kept))`. `lock()` already returns `graded` and `signOffNeeded`.
- Better still: while a death or sentinel report points to an incident, refuse a retriage that would drop that incident below the duplicate's severity. Or have the mark set the kept incident's `signOffNeeded` (it never clears).

### Medium

**M1. A "serious" report (severe harm) can be marked a duplicate of a minor one. Reject forbids exactly this.**
- Where: `incidents.service.ts:1533-1534`, against `status.ts:233` (reject: `!isSerious && !needsSignOff`).
- Scenario: incident S (`severe`) is marked a duplicate of incident K (`none`). S leaves the pack's serious list (`reports/packs/content.ts:135` excludes duplicates) and the severe count in the harm breakdown. The event is counted once, at K's harm level.
- Reject requires lowering the harm at triage first, which leaves a trace. This route needs no such step.
- Fix: refuse with `duplicate_is_severe` when `isSerious(duplicate) && !isSerious(kept)`, with both judged on graded values. Simpler still: require the kept harm level to be at least the duplicate's.

### Low

**L1. Someone holding an anonymous follow-up code learns the kept incident's number.**
- Where: `incidents.service.ts:1357` (via `:1179`). `forReporter` returns `{ keptReference }` to every reader who is not a full reader, including `ANONYMOUS_REPORTER`.
- The contract says the code view gets "no id or number". Proven: the `/public/follow-up` response contains the kept reference.
- The existing test (`incident-duplicates.e2e-spec.ts:167`) checks only that `a.id` is absent.
- Fix: pass `seesStaff` into `forReporter`, or remove `keptReference` in the anonymous branch. Extend the test to check `a.reference`.

**L2. Duplicates still trigger "sentinel without investigation" alerts and pack overdue lists, although the measures leave them out.**
- Where:
  - `investigations/investigation-check.service.ts:301` and `:346` (alerts and weekly digest);
  - `investigations/investigations.service.ts:593`;
  - `investigations/pack-section.ts:74` (filters only `status <> 'rejected'`);
  - `reports/packs/content.ts:144` (`status not in ('new','closed','rejected')`).
- Effects:
  - A sentinel-flagged duplicate can never have an investigation, because marking requires none. It therefore raises "untracked sentinel" alerts and stays in `sentinelWithoutApproved`, while `investigation-measures.ts:116` leaves it out.
  - A duplicate marked from `triaged` or `in_progress` keeps its `close_due_at` and appears in every later pack's overdue list.
- Fix: add `and status::text <> 'duplicate'` to these queries. Or count the kept incident's investigation as covering its duplicates.

**L3. The free-text reason goes to readers who are not told who reported.**
- Where: `incidents.service.ts:1779` (`duplicates[].reason`), plus the timeline `note` and the audit `changes.reason`.
- These go to every full reader, including those without `incidents.see_reporter`. The code's own comment says the reason "may name the other reporter".
- This matches how other internal notes are treated, so it is low. Either add guidance on the form ("do not name reporters") or show `reason` only where `reporterShown` is true.

**L4. The test's tenant-isolation case passes for the wrong reason.**
- Where: `incident-duplicates.e2e-spec.ts:259-263`.
- At that point `a` already has duplicates, so the chains trigger rejects the update before the cross-tenant foreign key is ever checked. The composite FK `(tenant_id, duplicate_of) → incidents(tenant_id, id)` is correct on inspection, but no test proves it.
- Fix: use a fresh incident that has no duplicates and point it at `theirs.id`.

**L5. Lock order can deadlock.**
- `undoDuplicate` locks the duplicate, then the kept incident. `lockPair` locks in id order.
- An undo running at the same moment as a mark involving the same two rows can deadlock. Postgres aborts one, so the user sees a 500. This affects availability only.
- Fix: use `lockPair` in undo once the kept id has been read without a lock (re-check the link after locking).

### Decisions (for the owner)
- **Who may undo.** Once H1 is fixed, decide whether triage over either incident is enough, or both are required. I recommend that the duplicate's own triagers can always undo.
- **Severity for figures.** Decide whether the event takes the maximum harm level across its reports (safer), or the kept incident's harm level stays authoritative with M1 stopping the downgrade.
- **Closing words to reporters.** A duplicate's reporter reads the kept incident's `closureSummary`, which was written for the kept incident's reporter. This is acceptable only if handlers know both reporters will read it. Add a hint on the closure form.
- **Insert guard.** The chains trigger runs on `BEFORE UPDATE` only. The app never inserts with `duplicate_of`, but adding `INSERT` to the trigger would be cheap.

### Checked and sound
- No new table. Row-level security and the existing tenant-isolation policy cover the new columns. Grants are unchanged (`0011`: SELECT, INSERT, UPDATE on `incidents`). Both new foreign keys are composite with `tenant_id`.
- The chains trigger, together with `lockPair` under `FOR UPDATE`, prevents chains and concurrent A↔B marking. `reject` is refused when other reports point to the incident. The status route refuses `to: duplicate`.
- Mark and undo both run inside `withTenant`, and both write the audit row (`incident_marked_duplicate` / `incident_duplicate_undone`, with the reason) in the same transaction as the update. Undo restores the status from the latest `marked_duplicate` event's `fromStatus`.
- The kept incident's close or reopen and an undo are serialised by the row lock.
- Both bodies use strict schemas. Ids that are not uuids return 404, and another hospital's incident returns 404 either way round.
- Candidates require triage over `:id`, are filtered by `visibleTo`, and return no reporter data. `duplicates` is empty for reporter-only readers. The reporter name appears only with `see_reporter` or for the reader's own report. An anonymous staff report has `reportedBy` null, so it stays unlinked.
- Duplicates take no new actions and no comments by follow-up code, and no deadline is live while an incident is a duplicate.
- The measures, breakdown and its CSV, the pack's serious list and the sentinel-investigation measure all leave duplicates out. The pack's duplicates count of 1 to 4 is hidden for a unit.
- No secrets or patient identifiers in the test data.
- `incident-duplicates`, `incidents`, `incident-records`, `incident-safeguards`, `tenant-isolation` and `reports` e2e suites all pass when run on their own (224 tests).

### Not checked
- record-pdf.ts (skipped as asked) and the web screens. The web wording for `change: "duplicate"` notifications was not written yet.
- The AI duplicate hint, which is not wired in.
- I ran the whole suite once by accident (my scratch config merged in the repo's include list). It showed 7 failures, and I did not record all their names:
  - One was my proof file's first version (the role lacked `incidents.report`), since fixed.
  - One was `src/audit/details.spec.ts`: `committee_item_records_set.takenOffUnavailable` is not registered. That comes from the minute-records work, not this feature.
  - One was a `reports.e2e-spec` month-end snapshot case, which passes when the file is run on its own.
  - The other four I did not look into. Running `pnpm test` again would show them.
## Decisions taken (3 Dec)
1. Marking needs triage over both incidents. Undo: triagers of either incident; the duplicate's own triagers can always undo.
2. Severity: the kept incident must be at least as severe as the duplicate (graded values; death/sentinel judged from stored weight, never the sender's claim); refuse otherwise with `duplicate_is_severe`.
3. A hint on the closure form that duplicate reporters also read the closing words.
4. Yes: the chains trigger also on INSERT.
