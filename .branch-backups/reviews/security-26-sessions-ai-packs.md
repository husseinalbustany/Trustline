# Security review 26: training sessions and quizzes, AI A1-A4, committee packs P1/S1

## Decisions

All accepted with the recommended fixes. 1, 2, 3, 6 and the suspended-hospital note (decision 21) to Hadi, migration 0102. 4 and 5 to Ziad.

## Security review: branch claude/wonderful-mendel-bb1urc (training sessions and quizzes, AI A1–A4, committee packs P1/S1)

I found no critical or high problems. Tenant isolation, RLS, grants and composite foreign keys hold for every new table. The findings are one medium and five low.

I ran these tests and all passed: `training-sessions`, `training-quizzes`, `training-certificates`, `ai-assistant`, `report-packs` and `src/database/tenant-isolation.spec.ts` (55 tests). I changed no files.

### Findings, most severe first

**1. Medium: a trainer can permanently lock any attendee's signing PIN from the shared tablet, and the audit names the wrong person**
- **Where:** `apps/api/src/training/sessions.service.ts:403-413`, which calls `confirmPassword` with the attendee's id. That code is in `apps/api/src/identity/auth.service.ts:697-731`.
- **What an attacker can do:**
  - A trainer sends `POST /training/sessions/:id/attendance {userId: <victim>, password: "x"}` for anyone on the list, or for any active staff member if walk-ins are on.
  - With `SIGNING_PIN_MAX_FAILURES = 10`, `MAX_FAILED_ATTEMPTS = 5` and a 15-minute lock, 5 wrong tries, a 15-minute wait, then 5 more lock a PIN-only person's signing PIN until an administrator resets it. That person then cannot sign anything (documents, attendance, sign-offs).
  - The per-session cap (10 in 10 minutes) does not prevent this, because the 5 and 5 fall in different windows.
  - The same request also locks a password user's sign-in for 15 minutes, again and again.
  - The shared tablet is the only way another person's wrong guesses can count against someone's PIN.
  - The `password_confirmation_failed` and `signing_pin_locked` audit rows name the victim as the actor (`auth.service.ts:710-718`) and do not record `deviceUserId`. An administrator investigating the lock sees the victim "failing".
- **Smallest fix:**
  - On the shared tablet, cap wrong tries per (session, attendee). Add an `attendee_id` column to `training_signing_failures`, and allow fewer than the PIN limit, e.g. 3 per 10 minutes, before 429.
  - Pass a `deviceUserId` into `confirmPassword` so it goes into the failure audit's `changes`.

**2. Low: parallel requests get past the shared-tablet cap**
- **Where:** `sessions.service.ts:398-413` and `:474-479`.
- **What an attacker can do:** the failure count is read in one transaction, the slow password check runs outside any transaction, and the failure row is written in a third. A trainer firing requests at once gets about 5 guesses per person on the list instead of 10 per session. With walk-ins, the "list" is every staff member, which is what the spec's cap ("so that the list of names cannot be used to guess passwords") is meant to stop. Each account's own 5-per-15-minutes lock still holds, so this is no worse than the sign-in page.
- **Smallest fix:** in `signable`, take `pg_advisory_xact_lock(hashtext(sessionId))` or lock the session row with `for update`. Insert a provisional failure row before `confirmPassword` and delete it on success, so the count covers requests still in progress.

**3. Low: refusals on the shared tablet reveal the attendee's account state**
- **Where:** `sessions.service.ts:404-413` passes the errors from `confirmPassword` straight through.
- **What an attacker can do:** the trainer can tell `401 wrong_password` from `401 password_locked`, `403 signing_pin_required` and `403 signing_pin_locked`. That reveals whether any listed person signs with a PIN (single sign-on only), has no credential, or is locked.
- **Smallest fix:** when `shared`, turn every refusal from `confirmPassword` into one `401 {code:'wrong_password'}`. Keep the revocation of the trainer's session on a PIN lock.

**4. Low: signing a pack does not fully re-check the committee**
- **Where:** `apps/api/src/reports/packs/packs.service.ts:447-451` (and `eligible`, line 336).
- **What happens:**
  - `mayChair(tx, user, unit, held?.chairRoleId ?? null)`: if the committee's chair role is cleared after the pack is sent (`risks/input.ts:207` allows `chairRoleId: null`), the chair-role condition is dropped. Anyone named as chair who still holds `reports.view` can then sign.
  - `committees.active` is not checked again at signing, so a pack can be signed for a deactivated committee.
  - `eligible` accepts the chair role assigned at any unit. Committee membership elsewhere (`risks/visibility.ts:70-80`) needs a whole-organization assignment (`org_unit_id is null`).
- **Smallest fix:** at signing, select `active` and `chairRoleId`, and throw `403 chair_not_eligible` unless the committee exists, is active and has a chair role. In `eligible`, add `and cr.org_unit_id is null`.

**5. Low: the training section of a pack has no small-cell hiding**
- **Where:** `apps/api/src/reports/packs/content.ts:367-395`; read through `withinReach` (`packs.service.ts` ~545), which gives issued packs whole to readers.
- **What happens:** the section names no one, as the spec requires. But any `reports.view` holder over the scope sees per-unit `due/completed/overdue`. "1 due, 0 completed, 1 overdue" in a unit of one or two people identifies a person's missed training. They need no training permission to see it. The incidents section has small-cell rules for the same reason (security reviews 16/24).
- **Smallest fix:** for readers without `training.view` or `training.manage` over a unit, hide `byUnit` cells below `SMALL_CELL` (5) with `hideSmall`, including the complementary hiding.

**6. Low (defence in depth): the database does not freeze a held session's list**
- **Where:** `apps/api/drizzle/0096_training_sessions.sql`.
- **What happens:** the trigger guards only `training_sessions`. `training_session_people` has UPDATE and DELETE, and `training_attendance` has INSERT, with nothing stopping either once the session is `held`. Today only the application enforces this. The signed `list_hash` would show a later change, but would not prevent it.
- **Smallest fix:** add a BEFORE INSERT/UPDATE/DELETE trigger on `training_session_people` and a BEFORE INSERT trigger on `training_attendance` that refuse when the session's status is `held` or `cancelled`.

### Checked and found sound
- **Tenant isolation:**
  - All 10 new tables have RLS and the `tenant_isolation` policy, and grants are narrow.
  - Attendance, strikes, failures and grants are insert-only. The attempts grant allows UPDATE only on the four columns written at submission, and a trigger allows only one submission.
  - Every link is a composite `(tenant_id, id)` foreign key. All access goes through `withTenant(auth.tenant.id)`.
  - The check-in route never takes the tenant from the request body.
  - The migrations are in the journal.
- **Signing as someone else:** you can only sign for someone else as a trainer, with that person's own credential. A trainer cannot be on the list. Attendees must be active `staff`. A person signs a session once (unique key and 409).
- **QR code:**
  - The code is an HMAC-SHA256 of the session's 32-byte secret, cut to 64 bits, which cannot be guessed. It is valid for the current and previous 30 seconds and compared in constant time.
  - A wrong, old or unknown code, or another hospital's session, gives the same 404 before any password check, so it is no password oracle.
  - The secret is never returned and is left out of the export.
  - A photo of the code forwarded within about 60 seconds still works. The spec accepts this, and the trainer can strike the signature.
- **Strikes and sign-off:**
  - Strikes, paper entries and marks need a trainer, the right revision and status `signing`.
  - A struck signature cannot be re-signed or restored, and the marks cannot set anyone to `attended`.
  - Sign-off re-checks the trainer's own password, locks the row, and builds records only from attendance that was not struck and is still `attended`.
  - A sign attempt racing with sign-off is rolled back by the session trigger.
- **Quizzes:**
  - Right answers and explanations are never sent before a pass, and attempts are sent without `correct`.
  - Submission locks the row (`for update`) and the database allows it once. Two starts at once fail on the unique attempt number. The answer keys must be questions that were asked.
  - Extra attempts need `training.manage` over both the course and the person's unit, and are refused for oneself.
  - Note, not a finding: the list of wrong questions after a failure gives away true/false answers (accepted as decision 12). Course owners count as managers and so see the answers.
- **Certificate check by number:**
  - Anyone signed in can call it, but it answers only for the person or readers of their training. Out of reach and unknown look the same (404).
  - The numbers are sequential, but you can only list ones you could already read.
  - The PDF is HTML-escaped and rendered with no network access.
- **People list:**
  - It needs `training.view` or `training.manage`, filtered by unit reach; people with no unit appear only for a whole-organization grant.
  - It returns id, name and unit only, active staff only, with the search wildcards escaped.
  - It is tested against an outsider and the other hospital.
- **AI (A1–A4):**
  - The crossed unit-by-category figures use `seenInFull(auth)`. The risk summary uses `within(reachOf(risks.view|manage))` on open risks only.
  - Only references, bands, scores, codes and unit or category names go to the provider: no risk titles and no reporters. Handler names stay in the `people` redaction list.
  - The edited comment body is checked (`text(1,2000)`, strict object, only for `comment_incident`). The audit stores `edited`, not the text.
  - `draftedWithAssistant` cannot be forged: the public comment schema is `strictObject({body, visibility})`, and the mark is read only from the timeline event that the assistant's confirmation writes.
  - The insights change for replaced suggestions re-checks visibility before deciding.
- **Packs:**
  - Sending a pack checks the committee within this hospital (404 for another's, plus the composite foreign key), the chair's role and scope, and that the chair is neither the sender nor the preparer.
  - The training section requires training reach at sending (`section_out_of_reach`).
  - The committee-review list uses the preparer's risk reach and the unit subtree, and goes with the risks section in `withinReach`.

### Could not check
- I did not test the attacks in findings 1 and 2 directly, because I may not add test files. They follow from the code paths cited; no existing test covers parallel requests or PIN lockout on the shared tablet.
- The web screens: the shared tablet keeping nothing of the last person, and the walk-in lookup, which the spec lists as not done.

One non-security point: no training route has `@OpenWhileSuspended`, but decision 21 says attendance signing, sign-off and online completion stay open while a hospital is suspended.
