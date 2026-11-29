# Security review 22: chat assistant and review 21 fixes (bfbd9c9..968177e)

## Decisions: fix everything
- M1: claim the proposal before acting (status confirming, once), or act inside the locked transaction; Promise.all e2e.
- M2: exclude assistant_actions from the export (the audit trail records confirmed actions); correct the spec sentence.
- M3: for holders of assistant.use, sign-in links are emailed only, never returned to an administrator (as for PIN users).
- M4: comment_incident only on a reference in the person's own messages; visibility chosen by the person on the confirmation screen, default internal; proposals and outcomes in history; no re-proposal of the same kind on the same target after a refusal.
- L1 to L7 as proposed (L2: app.user_id and a restrictive policy; retention via a definer purge function with a fixed search_path).

# Security review 22: the chat assistant and the review 21 fixes (bfbd9c9..968177e)

Worktree: `/home/user/Trustline/.claude/worktrees/agent-a401760666624b587`. Line numbers below are under `apps/api/`.

I found no critical or high problems: 4 medium, 7 low and some residual points. Every review 21 fix does what was decided. There is one functional side effect in L5, listed as L7 below. The assistant's routes, permission, tenant isolation, grants and trigger are sound. Its weak points are elsewhere:
- confirming an action can run it more than once;
- the full data export gives administrators parts of what staff said;
- an administrator can still get into a manager's account;
- nothing in the code ties a proposal to the person's own words.

## How I tested

- **Test suite:** all 75 files, 1,209 tests, passed against `trustline_ai` (the worktree `.env` points every URL there).
- **Probe:** I wrote it against an exported copy of 968177e: `/tmp/claude-0/-home-user-Trustline/27e57dce-c135-50c8-8f6c-7e38b18410e5/scratchpad/r22/tree/apps/api/test/zr22-probe.e2e-spec.ts`. Its output is in `/tmp/claude-0/-home-user-Trustline/27e57dce-c135-50c8-8f6c-7e38b18410e5/scratchpad/r22/probe-log.txt`.
- **Cleanup:** no `zr22` tenants or conversations are left, and the gate in `trustline_ai` is off, as I found it.
- **No changes:** the worktree is unchanged (`git status` is clean).

## Medium

**M1. Confirming an action is not claimed before it runs, so concurrent confirms (or a confirm and a cancel) run it more than once.**
- **Where:** `src/assistant/assistant.service.ts:348-407`.
  - The row is locked and checked as `proposed` in a first transaction (350-359), which commits.
  - The comment or draft then runs in its own transaction (364-378).
  - Only then is the proposal decided (385-386).
- **Proven (P1):** three parallel `POST /ai/assistant/actions/:id/confirm` returned `[200, 500, 500]`. There were **3 comments** on the incident but **one** `assistant_comment_added` audit entry. The other two failed on the `assistant_actions_decided_once` trigger after the comment was already written.
- **Same cause:**
  - a Cancel that lands during a confirm does not stop the action;
  - a crash between the action and the decision leaves it `proposed`, so it can be confirmed again.
- **Fix:**
  - Claim the proposal before acting, e.g. `UPDATE … SET status='confirming' WHERE id=$1 AND status='proposed' RETURNING`. This needs a new enum value, which the trigger allows to move on once.
  - Or run the service call inside the transaction that holds the row lock.
  - Add a `Promise.all` e2e test.

**M2. The full data export gives administrators what staff said to the assistant, including actions that were never taken.**
- **Where:** `src/exports/coverage.ts:151` exports `assistant_actions` with every column: `user_id`, `created_at`, `params` and `summary`, for every status.
- **Proven (P4b):** a cancelled proposal keeps its whole comment text, its target and the person's id.
- **What the export holds:**
  - cancelled and expired comment texts;
  - draft requests;
  - `other.what`, which is a summary of what the person asked for (e.g. "triage INC-… and assign to …");
  - `not_found` references, which show the person asked about an incident they cannot see.
- **Why it matters:**
  - Decision 4 says administrators see "only the audit trail of actions taken through the assistant".
  - It also contradicts the spec's L6 sentence that "no record of Trustline's ties a moment of the assistant's use to a person". Exported `assistant_actions` rows give person plus time, and they line up with the exported `ai_requests` times.
- **Fix:** exclude `assistant_actions` from the export (the audit trail already records each confirmed action). Or export only `done` and `refused` rows, without `params` or `summary`. Also correct the spec sentence.

**M3. An administrator can read a manager's conversations by taking over the account.**
- **Where:**
  - `POST /users/:id/invite` returns the raw reset token to the administrator (`src/identity/users.controller.ts:548-588`, `provisioning.service.ts:490`);
  - security review 11 blocked this only for PIN and SSO users.
- **Scenario:** an administrator with `users.manage`:
  1. creates a reset link for a manager who holds `assistant.use`;
  2. sets a new password and signs in as them;
  3. calls `GET /ai/assistant/conversations`.
- **How visible it is:** the link creation is audited (`sign_in_link_created`) and the victim finds their password changed, so it is detectable. But decision 4 then holds only against honest administrators.
- **Proof:** by reading; I did not run it end to end.
- **Fix:** for holders of `assistant.use`, send the link by email only, never return it, as for PIN users. Or, after a password set through an administrator-held link, hide the conversations that existed before.

**M4. Nothing in the code limits actions to the person's own words. Only the prompt does.**
- **Where:** `src/assistant/assistant.service.ts:322-332` accepts a `comment_incident` on any incident the person can see, with the text and visibility the model chose.
- **Proven (P4):**
  - the person asked only "What is open today?";
  - the model, following an instruction planted in a report, proposed a comment on that report, `visibility: everyone`, carrying another incident's reference and details;
  - it was stored as `proposed`.
- **Scenario:**
  1. A reporter (possibly anonymous, through the public form, with a follow-up code) plants the instruction.
  2. One click by a manager on a busy screen publishes other incidents' details into that report's thread.
  3. The reporter reads them.
- **The spec's claim:** "Actions come only from the signed-in user's own words … the check is in the system, not in the assistant's instructions."
- **Refusals are not final either:** after `internal_not_allowed`, nothing stops a re-proposal with `everyone`. The model never sees outcomes: history carries only message text.
- **Fix:**
  - Refuse `comment_incident` unless its reference appears in the person's own messages (`referencesIn` over the user turns, already computed as `said`).
  - Make visibility the person's choice on the confirmation screen, defaulting to internal.
  - Put proposals and their outcomes into history, and refuse a new proposal of the same kind on the same target after a refusal in that conversation.

## Low

- **L1. The hourly limit is easy to get round.**
  - **Where:** `assistant.service.ts:468-483`. It counts stored messages.
  - **Proven, deleting (P2):** after a 429, deleting the conversation gave 201.
  - **Proven, concurrency (P3):** with 29 of 30 used, 10 parallel messages all got 201.
  - **Fix:** take a per-user advisory transaction lock around check-and-reserve. Count in a small per-person-per-hour counter that deleting a conversation does not touch, purged after the hour (hour granularity keeps the L6 concern small).
- **L2. Separation between people is only in the API.**
  - **Where:** the RLS on `assistant_conversations`, `assistant_messages` and `assistant_actions` is tenant-only (checked in the DB). `trustline_app` reads everyone's conversations.
  - **Scenario:** any SQL injection, or a future query missing `userId`, exposes all of them.
  - **Fix:** set `app.user_id` in `withTenant` and add a restrictive policy on `user_id`. Retention would then run through a `SECURITY DEFINER` purge function with a fixed `search_path`.
- **L3. Confirm ignores the gate, the client's AI switch and `answers`.**
  - **Where:** `assistant.service.ts:350-366` checks only `actions`.
  - **Scenario:** a proposal stays confirmable for 15 minutes after Trustline withdraws clearance.
  - **Fix:** check `offerOf(...,'assistant')` in the first transaction.
- **L4. `start_draft` ignores whether the client has the policies module.**
  - **Where:** `assistant.service.ts:334-338` and `:370-377`.
  - **Proven (P5):** for a client without policies, `/ai/drafts` gave 404, but the assistant proposed a draft. On confirm it was refused only by drafting's AI gate (`ai_not_offered`).
  - **Fix:** check `auth.tenant.modules.includes('policies')` in propose and in confirm.
- **L5. A person cannot delete their own conversation, or cancel a proposal, while the subscription is suspended.**
  - **Where:** `session.guard.ts:87-97`.
  - **Fix:** `@OpenWhileSuspended()` on `DELETE conversations/:id` and on cancel.
- **L6. Expired proposals still read as `proposed`.**
  - **Cause:** they show `proposed` until someone clicks, and a cancel after expiry is recorded as `cancelled`.
  - **Fix:** derive `expired` in `actionView`, and record `expired` on a late cancel.
- **L7. The review 21 L5 fix blocks the way back.**
  - **Where:**
    - `src/insights/settings.service.ts:207-210` requires a signature newer than the switch-off;
    - `sign` refuses the same version as `agreement_already_signed` (`:307`, `:315`).
  - **Result:** once switched off, the medical option cannot come back until the version changes. It fails safe.
  - **Missing test:** the e2e stops at the 409 and never tests a client getting the option back.
  - **Fix:** allow re-signing the current version when the switch was turned off after the last signature.

## Review 21 fixes: checked

- **H1. Sound.**
  - `content.sent` holds every candidate sent, for automatic runs too.
  - `views()` shows the suggestion only if the viewer sees all of them in full (`seenBy` → `seenInFull`).
  - `use` returns `view.content`.
  - An e2e test with two triagers exists (`ai-insights.e2e-spec.ts:453`).
  - Rows from before the fix fall back to `matches`. That does not matter: nothing was released.
- **M1. Sound by reading.**
  - The CHECK now requires `cleared_by`. It is live in `trustline_ai`.
  - Cleanup no longer nulls it.
  - `test/support/ai-gate.ts`: holders take a shared advisory lock, and the last one out turns the gate off only if the tests cleared it. `withGateOff` takes the lock alone. I found no race in the order of lock, check and write.
  - An e2e test covers `not_cleared` on asking, the panel, on arrival and daily, with nothing sent.
  - Residuals:
    - a crashed run leaves the gate cleared with the test reference until the next run ends;
    - it creates a permanent platform admin, `ai-tests-gate@test.invalid`, whose random password is not kept, in any DB the tests touch.
- **M2. Sound.**
  - In the DB: column INSERT grants without the `confirmed_*` columns, plus the triggers `ai_agreements_signed_unconfirmed` and `ai_suggestions_written_undecided` (`search_path` set).
  - Tested as the owner role.
- **M3. Sound.**
  - No medical state while the agreement is a draft or insights are not cleared.
  - `sign` gives 409 `agreement_draft`.
  - The portal confirm gives 409 `agreement_draft` or `insights_not_cleared`.
  - The version contains "draft" and is tied to the flag by `agreement.spec.ts`.
- **L1:** `hasReason` only.
- **L2:** 40 automatic runs per client per hour, for every channel. Residual: a sustained flood still reaches 80% of a 500-run allowance in about 10 hours.
- **L3:** every placeholder kind. Nit: the regex hard-codes the kinds instead of using `PLACEHOLDER_KINDS`.
- **L4:** the specialist must hold `incidents.triage` for the incident's units and is notified. Self-naming is still allowed.
- **L5:** needs a new signature; see L7 above.
- **L6:** the function takes only the tenant, works out the month itself, and returns only open, used, dismissed and empty. Cumulative counts can still be polled and differenced, which is accepted.
- **L7:** `use` and `dismiss` follow the panel's reason.
- **Duplicates prompt line and the 12-character passage minimum:** done.
- **The reporter in `ai-sources`:** correct. Their events and comments are excluded. Every user's name is removed anyway, so the model sees nothing different.
- **Migrations 0076 and 0077 were edited in place.**
  - In `trustline_ai` the final objects are present: the CHECK, the triggers, the column grants and `ai_suggestion_outcomes(uuid)`.
  - The hash recorded there for 0077 is not the file's: the DB was migrated from an intermediate version.
  - Any other database that already ran the earlier 0076/0077 will not get these fixes. I did not check `trustline` or `trustline_risk`.

## Sound in the assistant

- **Who:**
  - `assistant.use` is in no built-in role, the Administrator's included, and is granted by holders of `settings.manage`.
  - Every conversation route checks it.
  - `own()` and `ownAction()` filter by `user_id`, so another person's conversation, an administrator's request included, and another client's give 404 (tested).
  - Settings need `settings.manage` for the whole organization.
  - Conversations and messages are excluded from the export.
  - The audit holds no content (`messages` count, `actionId`, visibility, outcome).
  - `trustline_platform` has no grants on the assistant tables.
- **What it reads:**
  - Figures are counted in SQL over `seenInFull`.
  - Incidents: `seenInFull` only, named ones first. No reporter, channel or follow-up data. Medical incidents get facts only.
  - Documents: `readsPublished`/`fullSight`, active only, and confidentiality respected through the audience. Titles and dates only.
  - Sources are kept only if they were given.
  - Another department's incident is not sent even when named (tested).
- **Actions:**
  - Parameters are stored by the server. Confirm takes an empty strict body.
  - The trigger freezes params and summary and allows one decision, by any role.
  - The summary is built from the database rows (reference, type name), never from the assistant's words.
  - Only the two kinds can run; `other` is refused at once.
  - Execution goes through `incidents.comment` (visibility, `internal_not_allowed`) and `drafting.start` with the person's own `auth`.
  - Expiry is enforced on confirm and kept as `expired`.
- **Prompt injection:** every record goes through `asData`. The answer is a Zod schema with no control characters. The worst a planted instruction can do is a proposal the person must confirm (but see M4).
- **L6 from review 13:**
  - `ai_requests.user_id` is null, and `ai_requests` holds no content.
  - The assistant does not help write reports.
  - Through the API, only M2 and M3 link a person to a moment of use. With direct database access, conversations and messages link it at once (L2).
- **Retention:** hourly, per client, by last activity, cascading, audited without an actor.
- **Gate:** `not_cleared` is checked last; nothing is kept on a refusal (tested).
- **Suspension:** writes are refused by the guard.
- **Migrations:** RLS with `tenant_isolation` on all four tables; composite foreign keys to users, conversations, messages and `ai_requests`; grants as written (column UPDATE only on `last_activity_at` and on `status`/`result`/`decided_at`); the trigger function has `search_path = pg_catalog, public, pg_temp`.

## Not checked

- How a real model behaves: injection resistance, whether it guesses reporters, and the quality of answers in Arabic.
- M3 end to end; it is proven by reading only.
- The screens, which are not built.
- The gate and migration state in `trustline` and `trustline_risk`.
- Load beyond the probe's races.