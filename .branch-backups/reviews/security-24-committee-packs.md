# Security review 24: committee packs

## Decisions

- H1: salt the fingerprint with a secret per-pack salt that is never returned.
- H2: the small-cell rule wins over the serious-events list for readers without incidents.view over the unit: the serious list becomes a count (itself hidden under 5), and complementary hiding applies (a second cell is hidden whenever one is; `reported` and `byType` follow the same rule).
- M1: when a child unit's cell is hidden, the parent's matching cell is hidden too for the same readers.
- M2, L1, L2, L3: fix as recommended. L4, L5: noted, no change now.

## Committee packs: security review

**Scope.** I reviewed `apps/api/src/reports/packs/*`, migrations 0086, 0087, 0088 and the new 0092, `test/report-packs.e2e-spec.ts`, the spec sections and the web contract. The tree changed while I worked. HEAD is now `fbba95f`, a checkpoint that adds automatic drafts (`draftAfterSnapshot`), `GET /:id/chairs`, `withinReach`, the chair notification and 0092. These findings are against that current state. I changed no files.

### High

**H1. The published fingerprint gives away every hidden "fewer than 5" cell.**
- Where: `packs.service.ts:30` (`signed`), the hash at `:250`, returned at `:491`; the PDF cover and every page footer at `pdf.ts:64` and `:98`.
- The hash is SHA-256 of the canonical JSON of the full, unhidden `content`. Every reader with `reports.view` gets it, along with every other hashed field: `number`, `kind`, `month`, `unitId`, `commentary`, `asAt` and the rest of `content`.
- `incidentsAsRead` only nulls a hidden cell's `count`/`share` and adds `fewerThanFive`. So a reader with no incident rights can try the values 0 to 4 in each hidden cell until the hash matches.
- Proven with the real `contentHash` and `incidentsAsRead`: `/tmp/claude-0/-home-user-Trustline/27e57dce-c135-50c8-8f6c-7e38b18410e5/scratchpad/proof/offline.ts` (run with `npx tsx`). The reader saw mild, severe and death as hidden and got back `mild 2, severe 1, death 0` in 8 tries. `topCategories` shares can be found the same way, since the total follows from a visible cell's count and share.
- Smallest fix: add a random 32-byte salt to what is hashed, kept in a new column that the pack view and the PDF never return. The chair and later checks still compare the same hash. Alternatively, hash a version with the hidden cells already hidden, kept beside the full content.
- Add a test: a viewer cannot reproduce `contentHash` from what `GET /:id` gives them.

**H2. Hiding small cells is undone by plain arithmetic inside the same pack.**
- Where: `content.ts:142-157` (what is stored) and `:219-227` (what is hidden).
- Only `byHarm` and `topCategories` are hidden.
  - The `serious` list gives each severe, death and sentinel event with its `harmLevel`. So the hidden `severe` and `death` cells are just a count of that list. In the e2e test the viewer sees `severe: fewer than 5` and also sees the one severe incident listed (`report-packs.e2e-spec.ts:241-243`).
  - `reported` and `byType` are not hidden. With one hidden harm cell, it equals `reported` minus the visible cells.
- An attacker needs only `reports.view` over a unit: they get exact severe and death counts for a small ward.
- Fix: for the same readers, also drop `harmLevel` from `serious`, or show `serious` only when its own count is at least 5. Hide at least two cells per split (complementary hiding), or hide `reported` when any harm cell is hidden.
- The spec lists both the serious list and the small-cell rule, so the business has to pick which one wins. Record the decision in the spec.

### Medium

**M1. Comparing packs of a unit and the unit beneath it.**
- Where: `content.ts:219` (hiding is judged per pack); `reads` at `packs.service.ts:75`.
- Reach over a department includes every ward under it (`scope.ts` subtree), so one reader can open both packs.
- The department's visible cell minus its other wards' visible cells gives the hidden ward cell, whenever the department has no incidents of its own (common).
- Fix: when a child's cell is hidden, also hide the parent's matching cell. Or show unit packs to readers without incident rights only where the unit has no packed children. Or record the residual risk as accepted in the spec.

**M2. The chair's eligibility is checked only when the pack is sent.**
- Where: `packs.service.ts:77` and `sign` at `:336-369`.
- A chair who later loses `reports.view` over the scope can still read the pack while it awaits signature (sections beyond their reach included, since `withinReach` returns the chair the whole content at `:404`) and can still sign and issue it.
- A disabled chair is stopped only because their session is revoked.
- Fix: re-run `mayChair(tx, auth.user.id, pack.orgUnitId)` inside the signing transaction. In `reads`, let `chairId === auth.user.id` count only when the chair still holds `reports.view` over the scope.

### Low

- **L1. The chair can be the person who prepared the pack** (`:242`). Only "not the submitter" is checked. A creates and writes the commentary, B submits naming A, and A signs their own work. Fix: also refuse `chairId === pack.preparedBy` (it is null for automatic drafts).
- **L2. Two drafts for one month and scope can be made at once** (`create`, ~`:116-126`). The "one in preparation" check takes no lock and has no unique index. Fix: a partial unique index on `(tenant_id, month, coalesce(org_unit_id, '0000…'))` where `status <> 'issued'`.
- **L3. Sections out of reach still show their commentary.** `withinReach` drops an out-of-reach section's figures but `commentary` comes back whole (`:490`). `comment` also lets a preparer write on a section they cannot see (it checks `pack.content.sections`, not `sectionsFor`). Fix: filter commentary to the caller's sections in both places.
- **L4. The send-back reason is free text kept in the audit log** (`report_pack_sent_back.reason`). Someone could type a patient detail there. This follows existing practice; I am noting it, not asking for a change.
- **L5. The PIN is recorded as a password** (existing code, `signatures.ts:75` writes `method: 'password'`). `confirmPassword` also accepts the signing PIN, so a chair who signs with a PIN gets a signature marked `password`. This is not new in this feature.

### Checked and sound

- **Row-level security and tenant references:** RLS is on with the `tenant_isolation` policy. Every reference (unit, the three people, signature) is a `(tenant_id, …)` composite key, so none can point into another hospital. Every access is inside `withTenant(auth.tenant.id)`, which comes from the session. The raw SQL uses parameters; the one `sql.raw` is a fixed table name.
- **Grants:** SELECT, INSERT and UPDATE only, with no blanket or default grants elsewhere. Without DELETE, the 0088 trigger guarding updates only is sound.
- **Freezing trigger:** number, month, scope and preparer never change. While awaiting signature, content, commentary, hash, `as_at`, chair and submitter are fixed; issued, nothing changes; the status can only move in the allowed order. I found no way round it for the app role. Going back to draft is audited, and the chair's fingerprint check (`input.contentHash === pack.contentHash`, re-hashed) stops a swap.
- **Who reads what:** a pack someone may not read is 404 everywhere. Non-chairs are refused before the password is tried. The `pack_in_preparation` id is shown only to people who can already read that draft. The list is filtered to readable packs.
- **Chair rules:** active staff, `reports.view` over the scope (walking up the unit tree), and not the submitter. The database check `chair_id <> submitted_by` backs this up. External reviewers cannot chair (`kind='staff'`). `submit` now checks the sender's reach over every section (`section_out_of_reach`).
- **Password signing:** reuses `confirmPassword`, which re-checks the credential under a row lock, counts towards lockout and audits failures.
- **No free text from records:** references, ids, levels, counts and dates only. Documents show a title only when open to all staff; risks show a title, as decided. No `channel`. The PDF takes the reader's hidden view and escapes all output.
- **Audit and export:** all seven actions are audited in the same transaction, the automatic draft with a null actor. The export entry lists every column, and `content_hash` is marked as not secret. The new email carries the number and month only.

### Not checked

- I could not run the e2e suites. Several other agents' full runs (including a worktree applying 0090 and 0091) were using the shared database, and my scoped runs timed out before any test ran. So the database-level claims above are from reading the migrations, not from running them.
- I did not review `riskPackSection` itself beyond its scope filter.