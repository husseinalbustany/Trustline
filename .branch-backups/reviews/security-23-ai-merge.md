# Security review 23: AI insights and assistant merge

## Decisions

M1 and L1-L5 assigned to the API engineer (Karim) with the reset-link work, migration 0088.

## Security review: AI insights and chat assistant merge (90ae27d..0883cea, branch claude/wonderful-mendel-bb1urc)

**Summary.** I found no critical or high problems. There is one medium problem, which I proved end to end: the security-22 M3 fix (`reset_by_email_only`) can be got round in three API calls. The rest are five low problems. RLS, grants, the definer functions, tenant isolation, permission checks and export coverage are sound.

I ran `src/database/tenant-isolation.spec.ts` and `test/ai-assistant.e2e-spec.ts`: 28 tests, all passed. I also ran one probe against an exported copy of 0883cea in the scratchpad (details under M1).

**Your working tree was changing while I reviewed.** Uncommitted edits and new files appeared, from someone else's work: `apps/api/src/reports/packs/*`, `approvals/signatures.ts`, the audit wording files, `risks/settings.tsx`. I changed nothing in the repository, and the tests I ran were not affected by those edits.

---

### Medium

**M1. An administrator can still take over an assistant user's account and read their conversations.**
- **Where:** `apps/api/src/identity/users.controller.ts:578-586`.
- **The flaw:** the check looks only at the roles the person holds at the moment the link is made. Their conversations stay where they are.
- **The attack:** an administrator with `users.manage` and `settings.manage` (the built-in Administrator has both) does this:
  1. `PUT /users/:id/roles` with a list that leaves out the role carrying `assistant.use`. Removing a role is allowed, because `assertCanGrant` only checks what is given.
  2. `POST /users/:id/invite`. The purpose is now `password_reset` and the check finds nothing, so the raw token comes back.
  3. `POST /auth/invite/accept` with a password the administrator chooses.
  4. `PUT /users/:id/roles` to give the role back (`GRANTED_BY['assistant.use'] = 'settings.manage'`).
  5. Sign in as the person and call `GET /ai/assistant/conversations/:id`.
  
  The same works by taking `assistant.use` off the role itself with `PATCH /roles/:id` (the administrator does not hold that role) and putting it back afterwards.
- **Proven:** the probe `/tmp/claude-0/-home-user-Trustline/27e57dce-c135-50c8-8f6c-7e38b18410e5/scratchpad/r23/tree/apps/api/test/zr23-probe.e2e-spec.ts` printed:
  - direct reset: 409 `reset_by_email_only`
  - remove role: 200
  - reset after removal: 201, with the token
  - accept: 204
  - give role back: 200
  - sign in: 200
  - read conversation: 200, returning `["My private worry about my colleague","ok"]`
  
  It cleaned up after itself: no `zr23` tenants are left and the gate is off.
- **Not covered by tests:** the existing test (`ai-assistant.e2e-spec.ts:232-236`) only tries the direct reset.
- **How visible it is:** every step is audited, and the person finds their password changed, but decision 4 again holds only against honest administrators.
- **Smallest fix:** base the refusal on what exists, not on the roles held now.
  - Add a `SECURITY DEFINER` function, for example `public.assistant_has_conversations(p_tenant uuid, p_user uuid) returns boolean`. Give it the same fixed `search_path` and the same `app.tenant_id` check as `assistant_remove_old`, and grant `EXECUTE` to `trustline_app`.
  - In `invite()`, refuse `password_reset` when the person holds `assistant.use` or the function returns true.
  - Belt and braces: when a `password_reset` token an administrator received is accepted, remove that person's conversations and usage through a definer function in the same transaction. This is the spec's own alternative: "hide the conversations that existed before".
  - Add an e2e test that removes the role, resets, gives the role back, and expects either 409 or no conversations.

### Low

**L1. `assistant_remove_old` trusts the caller's retention period.**
- **Where:** `apps/api/drizzle/0085_ai_insights_and_assistant_grants_and_safeguards.sql`, the `assistant_remove_old(p_tenant, p_days)` function near the end.
- `trustline_app` passes `p_days` itself. Anything able to run SQL as the app (an injection, or a future bug) can call it with 7 and remove every person's conversations older than a week, whatever the client chose (up to 365). That is a destructive action across people that the restrictive policies were meant to confine.
- **Fix:** drop the parameter and read `retention_days` from `public.assistant_settings` inside the function, defaulting to 90 when there is no row.

**L2. A proposal can get stuck in `confirming`.**
- **Where:** `apps/api/src/assistant/assistant.service.ts:401-427`.
- If `incidents.comment` or `drafting.start` throws anything that is not an `HttpException`, the rethrow at line 418 skips `decide()`. The same happens if the process dies after the claim at line 395. The row then stays `confirming` for ever:
  - `expired()` only applies to `proposed`, and cancel refuses it;
  - the comment may or may not exist;
  - no `assistant_comment_added` entry is written.
- **Fix:** for any other error, decide `refused` with code `failed` before rethrowing (in `finally` or `catch`). Show a `confirming` row older than a few minutes as failed in `actionView`.

**L3. The audit trail tells administrators how much a person used the assistant.**
- **Where:** `apps/api/src/assistant/assistant.service.ts:193`.
- `assistant_conversation_deleted` records the actor, the time and `{ messages }`. It is in the audit trail and the full export, so administrators see when someone used the assistant and how much they said.
- The spec contradicts itself here: line 354 says deletions are audited, line 423 says the trail holds "only what they confirmed".
- **Fix:** drop the `messages` count, which is a measure of what was said, and make the spec say one thing.

**L4. The "never to themselves" rule for `ai.medical_agreement` can be got round with a second account.**
- **Where:** `apps/api/src/identity/scope.ts:106-114` and `apps/api/src/platform/platform-tenant-ai.controller.ts`, `agreementOf`.
- An administrator can create a user with an email they control, receive its invitation link (`POST /users` returns it), give it a role with `ai.medical_agreement`, and sign the agreement as that user.
- Trustline's confirmation of the paper addendum is the real control. But the portal's agreement view leaves out `signed_by`, so staff cannot check that the person who signed in the app is the one who signed the addendum.
- **Fix:** show the signer's name and email in the portal's agreement view, and have the person confirming check them against the addendum.

**L5. `say()` checks the conversation in one transaction and writes the reply in another.**
- **Where:** `apps/api/src/assistant/assistant.service.ts:263-274`.
- Two messages sent at once to the same conversation collide on `assistant_messages_seq_key`. A conversation deleted in between hits the RLS `WITH CHECK`. Either way the person gets a 500, after the provider call has been paid for.
- **Fix:** in the second transaction, lock the conversation with `select … for update` filtered on the user, throw 404 if it is gone, then work out `seq`.

---

### Checked and found sound

**Migrations 0084 and 0085**
- All 8 new tables have RLS on and the `tenant_isolation` policy for `trustline_app`. I confirmed this against `pg_policies`.
- `assistant_conversations`, `messages`, `actions` and `usage` also have restrictive policies on `app.user_id`.
- `ai_agreements_platform` is the only policy for `trustline_platform`.
- Every foreign key to tenant data is composite (`tenant_id`, …), including the new keys on `drafting_*` and `documents`.
- **Grants match the comments:**
  - nothing new is given to the platform beyond `SELECT` and the column `UPDATE` for confirmation on `ai_agreements`;
  - the application has no `DELETE` on suggestions, agreements or settings;
  - only column `UPDATE` on `ai_suggestions` and `assistant_actions`;
  - no `UPDATE` on messages.
- `audit_log` grants are unchanged: `INSERT` and `SELECT` only.
- **Definer functions:** `ai_suggestion_outcomes` and `assistant_remove_old` are owned by `trustline`, with `search_path = pg_catalog, public, pg_temp`. Every relation name is qualified, and the application has no `CREATE` on `public`. The triggers have fixed search paths too.

**The `TenantDb.withTenant` `userId` option**
- It is transaction-local (`set_config(..., true)`) and used only through `AssistantService.mine`. Left unset, the restrictive policies show no rows.

**Tenant isolation in the services**
- Both services take the tenant from `req.auth` only.
- Another hospital's conversation, action or suggestion returns 404 (RLS plus the user filters). The e2e test covers other-hospital and other-person access.

**Permissions**
- Every route checks `requirePermission` or `requireEverywhere`.
- `assistant.use` and `ai.medical_agreement` are in no built-in role, and `cannot_change_self` still holds.

**The assistant cannot act beyond the person's own rights**
- A confirmation runs `IncidentsService.comment` with the person's `auth`: visibility rules apply and internal comments are refused to someone who is only the reporter.
- A draft needs `policies.manage` and the policies module.
- The confirm is claimed once, under `FOR UPDATE`, and the trigger allows `proposed → confirming → done/refused` only.
- `refusalNow` re-checks the gate, the client's switch, answers, actions and the module.
- A comment is proposed only on a reference the person wrote themselves; visibility defaults to internal; a refused proposal is not offered again.

**Name redaction**
- Every provider call goes through `AiService.run`, which removes every user of the client plus the `people` passed in, from the system text and every message, history included.
- Insights withhold a suggestion when the model's own text names someone.
- Patient names are not removed (no recogniser of named entities). That is the documented reason for the clearance gate, which `offerOf` checks for both features.

**Export coverage**
- The four assistant tables (`assistant_actions`, `assistant_conversations`, `assistant_messages`, `assistant_usage`) are excluded, each with a reason.
- `ai_insight_settings`, `ai_agreements`, `ai_suggestions` and `assistant_settings` are exported with full column lists.

**Privacy**
- Assistant requests are recorded with no user. Reporters are never read.
- Audit `changes` hold no comment text or dismissal reasons, and the logs name failures by kind only.

**Secrets:** none found in the diff.

### Not checked
- The web screens: none are built.
- Behaviour against a real provider.
- The whole suite: I ran only the two files above, as the tree is being changed concurrently.
- `drafting.service` changes other than the parts the assistant uses.

**Files in the scratchpad:** the exported copy is `/tmp/claude-0/-home-user-Trustline/27e57dce-c135-50c8-8f6c-7e38b18410e5/scratchpad/r23/tree`. I removed its `.env` copies after the run, so put them back to re-run the probe.