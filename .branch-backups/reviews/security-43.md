# Security review 43: re-review of the fixes for review 41 (redaction key, identity, trail cross-check)

Scope: be447af and f18de55. Read-only review, saved by the lead.

## Status of review 41
- M1: closed. No identity holds both the owner URL and the checkpoint key.
- S1: closed as specified.
- C1: closed.
- C2: closed.
- C3: partly closed; see S3.

## Must
None.

## Should
- **S1.** Anyone holding the redact-id identity (owner URL plus redaction key) can still rewrite a whole sealed entry and leave a "field masked" notice in the trail. The cross-check makes this visible, not impossible.
  - Fix: re-apply the job's marker and path rules inside the check, and require one fixed marker template such as `^\[card data removed[^\]0-9]*\]$`.
  - Fix: put redact-id behind PIM or just-in-time access.
  - Fix: alerts on any container group using redact-id, and on Key Vault SecretGet of audit-redaction-key.
  - Long term: per-field commitments in the seal.
- **S2.** Nothing reads `RedactionKeys.problems`, so a malformed key list silently becomes a break every hospital with a redaction sees.
  - Fix: log the problems at boot, and refuse to start in production when there is one, or when AUDIT_REDACTION_KEY is present in the API process.
  - No upgrade path for existing Azure vaults. Fix: a one-time script that adds audit-redaction-key and audit-redaction-public-key, plus a README step.
- **S3.** The Activity Log is kept 90 days only. Fix: export the Activity Log and Key Vault AuditEvent diagnostics to Log Analytics or immutable storage for the purge retention period.
- **S4.** A retired key still verifies new rows, so retiring a key after a compromise achieves nothing. Fix: a cut-off per retired key, anchored to a trusted checkpoint.

## Could
- **C1.** The daily check misses a few edges that the weekly full check catches. Count trail entries per id inside the window.
- **C2.** Masking an audit_entry_redacted entry breaks the check for good. Refuse it in the job.
- **C3.** Stale comments in run-job.sh.
- **C4.** The compose instructions write the private key to the current directory. Use a mktemp -d folder with mode 0700.

## Decisions (lead)
1. Ziad's refusal of a retired key id with no public key stands. Never remove a redaction public key while rows it signed are kept; say so in both READMEs. Until the S4 cut-off is built, retiring a key is not a response to a compromise; record that.
2. The separation is between machine identities, not people. Accepted for now. For the fintech's Azure, recommend PIM for resource group Contributor and the redaction identity.
3. The redaction key plus the owner URL can rewrite an entry, visibly. Limit it with the S1 fixes now (fixed marker template, rules in the check, alerts). Plan per-field commitments for chain v2.
4. Rows signed under the review 39 code are breaks. Production has none; staging or demo environments clear them by hand.
5. Section 5.3 stays off in production until S1 (template and rules), S2 and S3 are done.
