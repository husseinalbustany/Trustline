# Security review 39: audit redaction register

Scope: `git diff 0b5ab73 83339cc` (merge of `ziad/redaction-register`, migration
0138). Read-only review. Severity: must / should / could.

Threat model assumed (as in reviews 12 and 14): the chain must detect tampering
by anyone holding the owner database role (DBA, leaked owner URL, a migration),
which is why checkpoints are signed with a key the database does not hold and
the head is logged outside the database.

## Findings

### M1 (must): any owner-level tampering can be passed off as a redaction

`apps/api/src/audit/chain-check.service.ts:455-506`, `redactedAsRecorded`
(lines 116-124). The check accepts a body that no longer matches its seal if
the register holds rows leading from the sealed `body_hash` to the hash now.
Nothing ties a register row to the job: no signature, no key, no binding to
the field or the marker. Whoever can insert into `audit_redactions` (the owner)
can rewrite **any** column of **any** entry (action, actor, entity, changes,
not only one `changes` key), and insert one row:

```sql
-- as owner, any entry, even before the last signed checkpoint
update audit_log set action = 'sign_in', changes = '{}' where id = :entry;
insert into audit_redactions (tenant_id, seq, entry_id, field_path, original_value_hash,
  original_body_hash, redacted_body_hash, ordered_by, reason)
select c.tenant_id, c.seq, c.entry_id, '{x}', repeat('0',64), c.body_hash,
       encode(sha256(convert_to(<body rebuilt as below>, 'UTF8')), 'hex'), 'x', 'x'
from audit_chain c where c.entry_id = :entry;
```

I confirmed the body hash can be rebuilt in plain SQL: on the local database,
200 of 200 sampled `audit_chain.body_hash` values matched a pure-SQL rebuild of
`bodyOf()`. The weekly full check then returns `passed` with `redacted: 1`.
The platform log row and the client notice are both skipped. Before this change
the same edit was a confirmed `content_changed` break with notices to the
client. So this is a regression in the evidence the chain gives.
No test covers a register row the job did not write.

Smallest fix: sign each register row and accept only signed rows.
- Add `key_id` and `signature` to `audit_redactions`. The job signs
  `trustline-audit-redaction-v1\n{tenantId}\n{seq}\n{entryId}\n{fieldPath}\n{originalBodyHash}\n{redactedBodyHash}\n{orderedBy}\n{reason}\n{redactedAt}`
  with a key held in Key Vault. The owner database URL must not give access to
  that key: use a dedicated redaction key, or the checkpoint key through the
  existing keyring (`this.keys`).
- In `check()`, a register row that is unsigned, signed with an unknown key or
  carries a bad signature is `content_changed` (or a new `bad_redaction`).
- Also make the redaction visible to the hospital. Write an
  `audit_entry_redacted` entry into the client's own `audit_log` (sealed, so
  it shows in the trail viewer, with seq, register id and field path), and
  notify the `audit.view` and `settings.manage` holders the first time a check
  reads a new redaction. Today the count is stored only in
  `audit_chain_verifications.redacted`, and no screen shows it. The spec says
  so itself.
- Add a test: an owner-inserted, unsigned register row plus an altered entry
  must give `failed`.

### M2 (must): `original_value_hash` is a PAN in all but name

`redact-audit-entry.ts:428` stores `sha256(JSON text of the masked value)`,
unkeyed. Three places hold it: the register, the `platform_audit_log` details
(line 440), and the client's export (`audit/audit_redactions` and the Trustline
records, `trustline-records.ts:81`). `coverage.ts` even keeps it "to show later
what was removed", which is the same thing as brute-forcing it. For a field
that is only a card number, the work is a known BIN plus 9 free digits plus
the Luhn digit. That is about 10^9 SHA-256 calls, under a second on one GPU.
The check never reads the column.

Fix today: drop it. Migration 0139:
`ALTER TABLE audit_redactions DROP COLUMN original_value_hash` (row triggers do
not block DDL). Also remove it from `checkRedaction`/`record`, the
`platform_audit_log` details, `coverage*.ts`, `trustline-records.ts`, the test
and the docs. The 0138 rows already written hold it, so after the migration the
`platform_audit_log` rows with `action = 'audit_redaction'` need it removed
(5.1 masking). If someone needs a fingerprint, use HMAC-SHA256 with a key from
Key Vault (`AUDIT_REDACTION_HMAC_KEY`), never export it, and record the key id.
I see no current need, so dropping it is the better choice.

### S1 (should): run-job.sh lets a single backslash through into YAML double quotes

`deploy/azure/run-job.sh:51`. Inside single quotes, `'\\'` is two backslashes,
so the pattern refuses only `\\`. I checked this: `a\b` and `x\` are accepted.
YAML double-quoted scalars then process escapes. A trailing `\` escapes the
closing quote and swallows the next variable, so the YAML breaks or the values
merge (I confirmed this with a YAML parser). `\x22`, `\n` and `\u…` bring back
the quotes and line breaks that the comment says are refused. The node checks
run after decoding, so the marker's digit check still holds. But `ordered_by`
and `reason` can be silently changed into what lands in the register and the
platform log. Inputs are copied from a client's written order. The same bug
was already in `create-admin` (line 43): a password containing `\` is changed
without warning.

Fix: use `*\\*` (unquoted) in both `case` patterns. Better still, emit YAML
single-quoted scalars (`'%s'`, with each `'` doubled), because they have no
escapes.

### S2 (should): the card-number guard is too narrow, and covers only the marker

`redact-audit-entry.ts:347`. `/[0-9]{6,}/` passes `4000 0000 0000 0002` and
`4000-0000-0000-0002`. `orderedBy` and `reason` have no check at all, and they
go into the register, Trustline's log and the client's export. "reason, with
the incident reference" invites copying from the client's email.
Fix: one `looksLikePan()` (13 to 19 digits, spaces or dashes allowed between
them, Luhn-valid) applied to the marker, `orderedBy` and `reason`. Use it
again in the purge job.

### S3 (should): the redaction does not record who at Trustline ran it

`platform_audit_log.admin_id` is null (line 439), and the details hold only
the client's `orderedBy`. Fix: `run-job.sh` passes
`REDACT_OPERATOR=$(az account show --query user.name -o tsv)` and the job
records it in the details. Also see M1 for the entry in the client's trail.

### C1 (could): "not even the owner" overstates the immutability triggers

Migration 0138 lines 41-56 and the spec. The owner gets past all three triggers
with `set local session_replication_role = replica`, which `delete-client.ts:171`
and `test/cleanup.ts` do themselves, or with `ALTER TABLE … DISABLE TRIGGER`.
Deleting a hash-bearing row fails safe: the entry then shows as broken. But the
owner can rewrite `ordered_by`, `reason` and `redacted_at` without detection.
The M1 signature covers these if they are signed. Change the wording to
"refused to the application and platform roles; for the owner, a guard
against accidents, with integrity from the signature".

### C2 (could): smaller hardening points

- `REDACT_SEQ` goes through `Number()`, so `0x10` and `1e1` are accepted.
  Use `/^[1-9][0-9]{0,15}$/`.
- The check ignores `entry_id` and `field_path`. Compare `entry_id` with
  `row.id`. Store the marker, and check that `changes #> field_path` is that
  marker as a string. This is cheap, though it does not replace M1.
- Two rows for one seq with the same `redacted_at` are ordered by a random
  uuid. The job cannot produce this, and a forged branch fails safe.

## Decisions

1. **`original_value_hash`: drop it (M2).** It serves no part of the check,
   and every place that keeps it, the client export included, is a store of
   brute-forceable card data. If a fingerprint is ever needed, use HMAC with a
   Key Vault key and keep it out of exports.

2. **`body_hash` of a redacted entry: it cannot be changed, and it does leak.
   Accept the residual risk on the record and fix it in chain v2.**
   - The body is `bodyOf()`. A reader of the trail or export knows every part
     of it except the masked value: id, tenant, seq, time, actor, action,
     entity, `changes::text` with the marker in place (jsonb text is
     canonical), and the ip commitment. So `body_hash` is an oracle for the
     masked value. So is `hash` (one more SHA-256), and so is every later link
     and signed checkpoint. Leaving `body_hash` out of an export therefore
     hides nothing.
   - The real question is how much of the masked field is unknown. For a field
     that is a bare card number, it is about 10^9 guesses, which is trivial.
     For a free-text field whose surrounding text is known elsewhere, the
     unknown is the card number and where it sits, which is also trivial. The
     common case is a user who removed the number themselves: the next
     `changed.description` entry's `to` is the same text without it. For long
     free text that appears nowhere else, brute force is not practical.
   - The hash cannot be rewritten. A re-seal from that entry onward cannot be
     told apart from tampering, and it contradicts the signed checkpoints and
     the externally logged heads.
   - **Today:** add a paragraph to card-data-purge.md section 5.3 and the
     purge record. For each masked entry, record whether the rest of the field
     is known elsewhere. If it is, say that the chain's hashes of that entry
     can confirm a guessed card number, and tell the assessor. They decide
     whether it is in scope. The likely position is that it is not "stored
     PAN" under 3.5.1.1, because it is not a hash used to protect the PAN.
     Still, it is recoverable, and the assessor must see this. Keep `audit.view`
     and exports limited, as step 1 already requires. Do not claim the hashes
     reveal nothing.
   - **Next chain version (`trustline-audit-entry-v2`):** do not hash
     `changes` in clear. Commit to it as `H(salt ‖ changes)`, with a random
     256-bit salt per entry. Better still, commit to each JSON leaf with its
     own salt, using a Merkle root. A redaction masks the leaf, destroys that
     leaf's salt, and records the leaf's commitment in the (signed) register.
     The check can then verify every other field of a redacted entry against
     the seal, which also closes most of M1 cryptographically. The remaining
     hash no longer reveals anything about the card number.

3. **The redaction register goes ahead only with M1 fixed.** Until register
   rows are signed, a passed full check no longer proves the trail is
   unchanged since the last signed checkpoint. Section 5.3 should not be used
   in production before then, except under the review-38 containment.

## Checked and sound

- RLS: `audit_redactions` has `tenant_id`, an FK to `tenants`, RLS enabled and
  the `tenant_isolation` policy for `trustline_app` (schema and migration agree).
  The check's read also filters `tenant_id` explicitly.
- Grants: `REVOKE ALL` from app and platform, then `SELECT` only to
  `trustline_app`. The platform role has nothing. The e2e test covers app
  insert/update/delete/truncate and platform select/insert (42501), and that a
  client cannot read another client's rows. No grant was widened. The new
  column `audit_chain_verifications.redacted` uses the existing table-level
  INSERT grant.
- Chains of redactions: each row must start from the previous result, and the
  last must equal the current hash. Branches, gaps and later changes fail. The
  tests cover entries changed after, before, and on top of a redaction.
- The job refuses an entry that is already changed (no laundering through the
  job itself), takes the same advisory lock as the check, and builds the path
  from `^[A-Za-z0-9_-]{1,100}$` keys with parameterised SQL (`jsonb_set`,
  `create_missing` false). I found no SQL injection.
- Client deletion: `delete-client.ts` removes every table that has `tenant_id`,
  with triggers suspended, so register rows go with the client.
- The masked value is never logged or printed, and is not in the platform log
  (apart from its hash, M2).

## Not checked

- I did not run the e2e suite (read-only review). The proof of M1 is the
  read-only SQL rebuild of body hashes, plus reading `redactedAsRecorded`.
- How `with-key-vault.js` would expose a signing key to the job (M1 fix design).
- ACI behaviour with the generated YAML against a live subscription.
