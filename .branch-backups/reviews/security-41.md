# Security review 41: re-review of the fixes for review 39 (redaction register)

Scope: `git diff 86c5adc HEAD -- apps/api deploy docs` (ziad/security-39 at 605afb1, ziad/housekeeping-23514 at cc400cd, migration 0139). Read-only review, saved by the lead from the reviewer's report.

## Status of review 39 items

| Item | Status |
|---|---|
| M1 | Closed in code, database and tests. **Not deployable as built** (M1 below). |
| M2 | Closed. Column, export and platform log details all gone. |
| S1 | Closed. YAML single-quoted, round-trips checked with PyYAML. |
| S2 | Closed. |
| S3 | Closed, but the operator name is self-declared (C3). |
| C1 | Closed. |
| C2 | Closed, with one false break (C2 below). |

## Findings

### M1 (must): the redaction job cannot read the signing key in Azure, and the obvious fix would merge two trust boundaries
- `deploy/azure/run-job.sh:61` reads `audit-signing-key`, but `main.bicep:476` gives the job identity only `database-url-app` and `database-url-platform`. Every run in Azure fails with Key Vault 403 (it fails closed).
- Granting `audit-signing-key` to the job identity would give one identity both the owner database URL and the checkpoint private key, so it could rewrite the trail and re-sign checkpoints. That breaks reviews 12, 14 and 39 M1.
- Fix: a dedicated `audit-redaction-key` that signs redaction rows only, held in its own secret and read by a separate identity used only by `redact-audit-entry`, with just-in-time activation where possible. The API gets only its public key in a separate verifier list that never verifies checkpoints. Document this in the README identity table.

### S1 (should): bind every register row to its sealed trail entry
- Someone holding the redaction key and the owner URL can still sign a row from any sealed body to any edited body (`chain-check.service.ts:566`).
- Fix: the full check requires that every valid register row has exactly one sealed `audit_entry_redacted` entry later in the chain with the same redactionId, seq and fieldPath, and that every such entry names a valid row.

### C1 (could): undoing a redaction goes unnoticed
- Restoring the masked value makes the body match the seal again, and the check passes. Fix: if a seq has valid rows, the body must equal the last row's `redacted_body_hash`. S1 covers this too.

### C2 (could): smaller points
- A path key such as `-1` is accepted. PostgreSQL treats it as the last element, but `valueAt` does not, so a legitimate redaction is reported as broken. Refuse a leading `-`.
- The job builds on the previous row without verifying its signature. Call `checkRedaction` and refuse a row that fails.
- `id` is not signed. The S1 cross-check would detect a changed id.
- `single_line` lets U+0085, U+2028 and U+2029 through, and YAML folds them. Refuse them.

### C3 (could): the operator name is self-declared
- Also record the container group name. Keep the Activity Log at least as long as purge records.

## Housekeeping (cc400cd)
Sound. The cut-off `least(run, now()) - 2 years` can only make retention longer, and the SECURITY DEFINER function enforces the 2 years on its own.

## Decisions
1. The redaction key is separate from the checkpoint key and held by its own identity. Never grant `audit-signing-key` to the job identity.
2. The sealed `audit_entry_redacted` entry is required evidence, cross-checked both ways (S1).
3. A retired redaction key still verifies old rows (lead's decision) but signs nothing new.
4. The operator name shown to the client is intended accountability. Confirm it with the data protection officer.
5. Register rows written under 0138 are unsigned and must be handled by hand. Section 5.3 was not used before this fix.
6. Section 5.3 stays unusable in production until M1 is fixed.

## Sound
- No grant was widened.
- 0139 is applied, and its constraint is present.
- The card-number guard runs on every free-text field.
- Ed25519 verification uses keys from the environment only.
