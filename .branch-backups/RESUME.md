# Where to resume (written 3 December 2026, evening, Beirut)

Everything is merged into `claude/wonderful-mendel-bb1urc`. Migrations run to
0125; tests use `<db>_test`. No pending SQL. `pnpm test` runs the main suite
and then the timing-sensitive files on their own (`apps/api/test/timing-files.ts`).
Lint, typecheck and the web build pass at 59f9503; see the last "Verified"
commit for the final full API runs.

## Done on 3 December
- The owner's three saved items, all reviewed and fixed:
  - **Pop-up people picker** for large hospitals (department, role, job role,
    name or employee-number search, paging, several at once) on every screen
    that picks people: investigations, actions, committees, training, risks,
    documents, approval routes, triage assignee. `GET /people` with purposes
    (contracts/people-picker-contract.md); rate-limited; employee numbers only
    matched in full by callers who already see them; names sorted in the
    reader's language; Arabic search normalised.
  - **Link to an investigation** from the incident page (and remove).
  - **Duplicate reports** (docs/specs/incident-duplicates.md, contract
    incident-duplicates-contract.md): mark/undo, severity rule, triage over
    both, reporter and anonymous views, kept incident's own trail, counts,
    no investigations on a duplicate, closure notices to duplicate reporters.
- Committee minute items name the records discussed; "Discussed at" panel.
- Regulator-reporting section in the pilot guide; guide and supplements
  updated for every new screen.
- Outside surveyors can never be assignees or owners.
- Reviews: language 20, security 32 and 33, quality 9 — all fixed.
- Timing-sensitive tests run separately; flaky tests explained and fixed.
- Gallery and presentation (57 slides) updated.

## First jobs next session
1. Language review of the last wording (duplicates, minute records, picker,
   surveyor refusal, timeline entries on the kept incident).
2. Screens not tried in a browser: three duplicate refusals that need two
   triagers with different reach; the policy approval step in ar/fr (Omar
   was checking at close); joining to a closed incident; the risk assessment pickers and the import batch owner picker (switched to the pop-up, typecheck only).
3. The risk/policy screens still load `/risks/people` and `/policies/people`
   once for names; drop when names come another way.
4. Deferred, by decision: training policy→retraining decision step and
   awareness campaigns, FMEA, file attachments, AI extras (incl. AI hints
   in duplicate candidates), branding, SSO, mobile app, admin 2FA, forgot
   password, safety alerts and good catch (Phase 1, after the pilot starts).

## Waiting on the owner
- Written acceptance from both pilots of what is not in the pilot (guide
  section 13): regulator reporting, patient identifiers, NCC MERP.
- Safety alerts and "good catch" after the pilot starts: confirm.
- CBAHI pilot: keep the 45-day sentinel default or use CBAHI's own.
- Approval for the portal's written-request screen (blocked by a safety check).
- Sidebar placement: Committees under Reports, Actions under Incidents.
- Mail service, AI keys, plan prices, the lawyer's review.
