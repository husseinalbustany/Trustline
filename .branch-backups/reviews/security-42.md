# Security review 42: acknowledging a policy again every N months (B3)

Scope: merge 56963ff and migration 0140_reacknowledge.sql. Read-only review, saved by the lead from the reviewer's report.

## Findings
- **S1 (should).** `document_acknowledgements_close_round` never checks that the round is due, and never moves `documents.acknowledgement_round` forward; the caller does that separately.
  - Proved as `trustline_app` in a rolled-back transaction: closing a round on a 12-month document opened today worked; 3 acknowledgements went to 0; the round number stayed 1.
  - A second close then hit the `once_key` unique key, so that hospital's nightly policy check stops until someone repairs the data by hand. No audit row is written.
  - The test at `reacknowledge.e2e-spec.ts:268` says the opposite of what it checks.
  - Fix: the function itself raises unless the round is due (today in the hospital's time zone, under `FOR UPDATE OF d`) and moves the round number and opening day forward. Remove that update from `publisher.ts`, revoke UPDATE on those two columns from `trustline_app`, and reset them on publish through a trigger or function. Correct the test.
- **S2 (should).** Copying and clearing are two statements, so under READ COMMITTED a row added between them (for example by `askJoiners`, which takes no document lock) is deleted without being kept. Fix: one statement, `WITH gone AS (DELETE … RETURNING *) INSERT … SELECT FROM gone`.
- **C1 (could).** The function is owned by a superuser. This is the same as the other SECURITY DEFINER functions. Later: a dedicated owner without superuser rights.
- **C2 (could).** The round number comes from two places: the document row and `max(rounds)+1`. Use one source.

## Sound
- RLS, the tenant_isolation policy and tenant-scoped foreign keys; SELECT only for the app role, nothing for the platform role.
- `search_path`, the EXECUTE grants, and the tenant and argument checks.
- Signatures kept; two checks at once handled by SKIP LOCKED and the document lock.
- The setting is validated, permission-checked in the API and audited; the nightly step runs inside withTenant.

## Decisions
1. The function is the only gate: it checks the round is due and changes the state itself.
2. Moving rows to the rounds table is acceptable only if the move is one atomic statement.
3. The setting is a normal document field; no extra permission is needed.
4. Tests must prove the refusals their titles name.
5. C1 goes on the backlog for all SECURITY DEFINER functions together.
