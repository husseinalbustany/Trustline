# Full data export

Status: proposed, not built. Read CLAUDE.md, README.md,
`modules-and-subscriptions.md` ("When a subscription lapses"),
`audit-trail.md` and `reports-and-measures.md` first.

`modules-and-subscriptions.md` promises that on cancellation "the client can
export its data first", but nothing does it: today a client can take out only
some CSV lists of the policies module and print one document at a time
(quality review 3, "Missing" and S6). This spec defines a full export of a
client's data:

- before its contract ends, and on request at any other time;
- what it contains, and in what form;
- who may ask for it, and how it is approved, delivered and expired;
- what happens around cancellation;
- what personal data it carries, and what Trustline's own staff can and
  cannot do.

Trustline's clients are any organization, not only hospitals. Each choice
made here where the business has not decided is marked **Recommended**. What
the business must decide is listed at the end.

## What exists today

- **Exports:** CSV files of the document library, of the acknowledgements of
  a version, the import register, overdue acknowledgements, and one person's
  acknowledgements (`apps/api/src/policies/library.service.ts`). They are
  made with `apps/api/src/policies/csv.ts`, at most 50,000 rows, and each is
  audited.
- **Printing:** browser print of one version in one language
  (`print-view.tsx`).
- **Statuses:** `cancelled` ends every session and link, refuses sign-in, and
  deletes nothing (`modules-and-subscriptions.md`, "Status"). A subscription
  has start, renewal and trial-end dates, and no end date. Status changes are
  made by Trustline staff, never by a date passing.
- **The platform role** (`trustline_platform`) cannot read a client's data.
- **No file storage** exists yet. Attachments come later.
- **No signing key** exists yet. `audit-trail.md` adds one, for audit
  checkpoints.

## What the archive contains

One ZIP archive per export, built from one consistent moment of the
client's data. Machine-readable files are the reference; CSV and HTML are for
people.

```
README.<lang>.txt           what is here and how to check it, in each of the client's languages
manifest.json               every file, its size and SHA-256; counts; the moment; who asked and approved
manifest.sig                Trustline's Ed25519 signature of manifest.json, with the key id
schema/                     a JSON Schema for every .jsonl file (format "trustline-export", version 1)
organization/               the organization: identifier, name, languages, default language, time zone,
                            standard, settings (reporting, response rules, email, documents, reports);
                            the subscription's plan, status, modules and dates (no price, no note)
structure/                  org_units.jsonl (+ .csv)
people/                     users.jsonl (+ .csv), roles.jsonl, role_assignments.jsonl
incidents/                  incidents.jsonl (+ .csv), events.jsonl (+ .csv), comments.jsonl,
                            categories.jsonl
documents/                  documents.jsonl (+ .csv: the master list), types, categories, audiences,
                            versions.jsonl, approval_routes, approval_runs, approval_run_steps,
                            review_rounds, reviews, acknowledgements.jsonl (+ .csv), signatures.jsonl,
                            imports, import_batches, reminders, settings
documents/<number>/v<n>/    content.json (every section in every language, as stored),
                            <lang>.html for each language, and the PDFs (below)
notifications/              notifications.jsonl (who was told what, and when)
                            email_log.jsonl (the emails of the last 30 days: to whom, the subject, how it went; email.md, section 8)
reports/                    measure_snapshots.jsonl (+ .csv), report_packs.jsonl, packs/<number>.<lang>.pdf
audit/                      audit_log.jsonl, audit_log.<lang>.csv (worded as the viewer),
                            audit-chain.jsonl (the chain file of audit-trail.md), checkpoints.json
```

### Every module's records

- **Every table holding the client's data is either exported or excluded for
  a stated reason.**
  - **Recommended:** a registry (`apps/api/src/exports/coverage.ts`) lists
    each table with `tenant_id` as `export` (its file and columns) or
    `exclude` (with the reason).
  - `export-coverage.spec.ts` fails for a table that is in neither list. It
    works like `tenant-isolation.spec.ts`, which fails for a table without a
    policy. A new module's tables cannot be forgotten.
- **A module that is off is still exported.** Switching a module off deletes
  nothing (`modules-and-subscriptions.md`), and the data is the client's.
- **Excluded, with the reason:**
  - `sessions`, `user_tokens`: hashes of secrets, of no use outside
    Trustline;
  - `users.password_hash`, `failed_attempts` and `locked_until`: never leave
    Trustline;
  - `incidents.follow_up_code_hash`: the secret of an anonymous reporter;
  - `email_queue` and `email_outbox`: copies of messages and addresses, kept
    30 days for support only (`email.md`, section 7);
  - `audit_chain_heads`: rebuilt from the chain.
- **Single sign-on identifiers** (`users.sso_subject`) are included.
  **Recommended:** they let the client match accounts in its next system.

### Documents with every version's text, signatures and hashes

- **Every version, of every document, drafts and withdrawn ones included,**
  with:
  - its sections in every language, exactly as stored (Markdown limited to
    paragraphs, headings, lists and bold);
  - its status and dates;
  - its change summary, contributors, review rounds and approval run.
- **The HTML of each version and language** is made with the same safe
  renderer as the screens, entirely self-contained: no scripts, no loaded
  fonts or images, nothing from elsewhere. It carries the control block
  (number, version, owner, effective day, approvals, or "Approved before
  Trustline" with its details and differences) and the notes per section
  ("fallback", "translation not updated").
- **PDFs,** once the shared renderer of `reports-and-measures.md` exists.
  **Recommended:** a PDF of every version that was ever published, in force
  or superseded, in each language, and side by side when the version has
  two languages. Drafts and withdrawn versions get JSON and HTML only.
- **Signatures:** every signature (approval, review, no-change review,
  acknowledgement, import), with signer, time, meaning, method and
  `content_hash`. The README says how to recompute a version's hash:
  - it is SHA-256 of the canonical JSON (keys sorted) of
    `{ documentId, number, versionId, version, sections, content, changeSummary, acknowledgementRequired, acknowledgeWithinDays }`,
    as `policies-and-procedures.md` ("Signatures") and
    `apps/api/src/approvals/signatures.ts` define it;
  - for an import, the signed fields of `signedImport`.

  So anyone can confirm that what was signed is the text in the archive.
- **Reviews and acknowledgements**, those of people who have left included,
  with due days, times and the fingerprints of what was signed.

### Incidents

- **Every incident, with its timeline and every comment, internal ones
  included,** and its reporter for a named report.
- **An anonymous report names nobody** here either, because nothing records
  who made it.

### The audit trail with its chain

- **Every entry**, with its body as hashed, the chain, and the signed
  checkpoints.
- **The archive's audit trail can be checked** with the same published
  verifier, offline (`audit-trail.md`).
- **The export's own entries** (`data_export_*`) up to the moment of the
  snapshot are in it.

### Users

- **Every account:** name, email, phone, job title, employee number, unit,
  status, preferred language, created on and last signed in.
- **Roles and their grants.**
- **External reviewers** with their periods.
- **No password hashes**, and nothing else from the exclusions above.

### Records Trustline keeps about the client

The subscription (without price or Trustline's note) and the platform's log
entries about the client are not readable by the application role.
**Recommended:** the worker adds them through the platform role, limited to
those columns: action, time, the staff member's name and the details (decision
7). The entries the client's own log mirrors are already in `audit/`.

## Formats

- **JSON Lines** (`.jsonl`): one object per line, in UTF-8.
  - Ids are UUIDs.
  - Times are ISO 8601 in UTC (`Z`).
  - Days are `YYYY-MM-DD` on the client's calendar, whose time zone is in
    `organization/`.
  - Text in several languages is an object per language, as stored
    (`{"en": …, "ar": …}`).
  - The keys are English and stable, since this is a machine format.
  - Each file has a JSON Schema in `schema/`.
- **CSV** for the tables people open: users, units, incidents, events,
  documents, acknowledgements, reviews, measures and the worded audit log.
  - The same rules as today's exports (`csv.ts`, moved to a shared place):
    UTF-8 with a byte-order mark, every cell quoted, CRLF lines, and formula
    starts neutralised. Every name and title in them was written by someone
    other than whoever opens the file.
  - Headings and values in the language chosen at the request.
  - Split into parts of at most 1,000,000 rows, since spreadsheets open no
    more.
- **HTML and PDF** for each document version, as above. Committee packs as
  PDF.
- **The archive:**
  - **Recommended:** ZIP (ZIP64 for size), which every system opens without
    extra software;
  - `manifest.json` lists every file with its size and SHA-256, the number of
    rows of each table, the moment of the data, the format version, the
    client, who asked and who approved, the chain's head, and its latest
    signed checkpoint;
  - `manifest.sig` is the Ed25519 signature of the manifest's bytes, by
    Trustline's export key (its own key id, published with the audit keys);
  - the download page and the audit entry give the SHA-256 of the archive
    itself, so the client can confirm that the file it holds is the one
    made.
- **Checking the archive:** the README explains, in each of the client's
  languages, how to:
  1. check the signature on the manifest with the published key;
  2. check each file against the manifest;
  3. check the audit chain with the verifier;
  4. recompute a document signature's hash.

## Who may ask, and two-person approval

- **New permission:** `data.export` (core).
  - Only a grant for the whole organization counts, since an export holds
    everything.
  - Built-in: the Administrator only.
  - It is given to existing clients' Administrator roles by migration, with
    one audit entry per client.
- **An export sees everything:** reporters' names, internal comments,
  restricted documents, the whole trail. Giving someone `data.export` is
  giving them all of that, and the role editor says so.
- **Request:** a holder asks for an export, with:
  - a reason: `contract_end` or `on_request`, and a note;
  - the language of the CSV and the README's first language (one of the
    client's);
  - whether to include PDFs.

  They give their password again, checked as for signatures, on the same lock
  as sign-in. Nothing is made yet.
- **Approval:** another holder of `data.export` approves or refuses the
  request (refusing needs a reason), with their password, within 7 days.
  - Otherwise the request lapses.
  - The person who asked can never approve (403 `same_person`).
  - The person who asked may cancel the request until it is made.
- **A client with one holder** cannot export alone. Its administrator gives a
  second person the permission, which is itself audited and seen by every
  administrator. Whether Trustline may count as the second person, on the
  written request of the client's contract contact, is decision 3.
- **One at a time.** **Recommended:** one export requested or in the making
  per client at a time (409 `export_in_progress`). There is no other
  frequency limit: the approval is the limit.
- **Everyone with authority is told.** At the request, the approval, the
  readiness and every download, every holder of `data.export` or
  `settings.manage` for the whole organization is told:
  - in the app;
  - and by email at once, since a full export is something an administrator
    must know about the same day. The email carries no name: "A full export
    of your organization's data was requested. Open Trustline to see who
    asked." (`email.md`, section 2).

## How it is made, delivered and expired

- **Made in the background** by an export worker, started by `main.ts` like
  the others. It claims requests with `SKIP LOCKED`, and any number of
  processes may run it. It works in three phases:
  1. **Data:** one `REPEATABLE READ, READ ONLY` transaction under
     `TenantDb.withTenant()`, so every file comes from the same moment. It
     reads table by table, by key, in batches that keep each statement under
     the application role's 15-second limit, and is never idle for 60
     seconds. It records that moment.
  2. **Documents:** HTML, and PDFs through the shared renderer, made from the
     files of phase 1, outside the transaction.
  3. **Archive:** the manifest, the signature, and the ZIP.

  A failure records its kind (never content), is retried twice, and tells
  the person who asked and the approver.
- **Size:** today everything is text: a large client with 10,000 incidents
  and 1,000 documents makes an archive of tens of megabytes. PDFs are the
  slow part, at about a second each. The page shows progress by phase.
- **Kept until downloaded:**
  - **Recommended:** in object storage in the client's data region
    (`tenants.data_region`), encrypted with a key of its own per export;
  - deleted when it expires;
  - never copied into backups;
  - single-tenant and on-premises deployments use their own volume. See
    decision 4.
- **Downloaded** from Administration, "Data export":
  - by the person who asked or the approver only;
  - each time with the password again;
  - at most 5 downloads, within 7 days of readiness (decision 8).

  After that it is `expired` and its file is deleted. The record of the
  export stays.
- **Passphrase.** **Recommended:** an optional passphrase, chosen by the
  person who asked, which encrypts the ZIP (AES-256) and is never stored
  (decision 5). Without one, the file is protected in storage and in
  transit, and is the client's to protect once downloaded.

## At the end of a contract

What `modules-and-subscriptions.md` says today:

- past due: everything works;
- suspended: read-only, with safety work open;
- cancelled: access ends on the agreed date, the client can export its data
  first, and deletion follows the contract's retention period.

**Recommended:**

- **An end date.** Trustline staff set the contract's end date on the
  subscription (`ends_on`, audited in both logs). It changes no status by
  itself, as with the other dates.
- **Notices before the end.** At 90, 30 and 7 days before it, the client's
  administrators are told in the app and by email: "Your organization's
  contract ends on <day>. You can export its data before then."
- **While suspended, exporting stays open** (`@OpenWhileSuspended()` on the
  request, approval and download). A client in a billing dispute must still
  be able to take its data, just as a hospital can always take someone's
  access away (decision 6).
- **An exit window after cancellation.** A cancelled client today has nobody
  able to sign in.
  - When Trustline staff cancel, they set an exit window (`exit_until`, 30
    days by default).
  - Until then, holders of `data.export` for the whole organization may sign
    in, and every route but signing in and out, `/auth/me` and the export
    routes answers 403 `subscription_cancelled`. Everyone else stays shut
    out, the public routes stay closed, and no session from before comes
    back (`access_reset_at`).
  - See decision 2.
- **After the exit window,** the data is kept, read by nobody, until the
  retention date in the contract (decision 9), then deleted.
  - Deletion is a command run by Trustline staff from the command line, like
    `platform:create-admin`, as the owner role, and needs two staff members.
  - It refuses before the date, and when no export was downloaded, unless
    the client's written instruction is recorded.
  - It produces a **deletion certificate**, signed with Trustline's key:
    - the client's identifier and id;
    - the day;
    - the number of rows deleted from each table;
    - the audit chain's last checkpoint;
    - the day the last backup holding the data expires.

    The certificate is sent to the client's contract contact and kept in
    `platform_audit_log`.
  - The `tenants` row stays as a stub (the identifier and status `deleted`,
    with no name), so that platform log entries keep their reference and the
    identifier is never reused.
- **Decision 8 and deletion conflict.** Decision 8 says acknowledgement
  records are kept "at least six years after the document is retired" and
  that "nothing in Trustline deletes them earlier". Deleting at the
  contract's retention date can come sooner.
  - **Recommended:** decision 8 holds while the client is a client. At exit,
    custody passes to the client with the archive, and the contract says so.
  - The alternative is a paid, read-only archive held by Trustline for the
    rest of the period. This is decision 1.

## Personal data (PDPL, GDPR)

- **Roles.**
  - **Recommended reading, for legal review:** the client is the controller
    of the personal data in its account, and Trustline is its processor.
  - Under the GDPR (Article 28(3)(g)) and the Saudi and UAE PDPL, a processor
    returns or deletes the data at the end of the service, as the controller
    chooses. The export is that return, and the deletion certificate is that
    deletion.
  - The business document already recommends legal review before the first
    Saudi contract (decision 11).
- **What the archive holds about people:**
  - staff: names, emails, phones, job titles, employee numbers, units, and
    sign-in times and addresses (in the audit trail);
  - who reported each named incident;
  - signatures and acknowledgements;
  - the free text of incidents and comments, which by rule holds no patient
    identifier but is written by people and may.

  The README says so plainly, in each of the client's languages.
- **Kept to what is needed:** secrets and their hashes, and copies of email,
  are left out (see "Excluded"). Addresses already cleared from the audit
  trail (`audit-trail.md`, "Personal data") are not in it; their commitments
  are.
- **Where the data goes.** The archive is kept in the client's data region
  until it is downloaded. Where the client then takes it is the controller's
  choice and responsibility, and the request screen says so.
- **A person's own data.** A member of staff asking the organization for
  their own data (a subject access request) is answered by the controller.
  **Recommended later:** a per-person export built on the same machinery
  (their account, their audit entries, their signatures and
  acknowledgements, the incidents they reported by name), run by the
  client's administrator.

## What Trustline staff can and cannot do

**Cannot:**

- request, approve or download an export;
- open, read or receive an archive;
- read any of the client's data. The platform role still cannot, and this
  spec gives it nothing more than the status columns below.

Storage keys for archives are given to the export worker only.

**Can:**

- see each export's status, reason, times, size and number of downloads (not
  who asked: names are the client's data), through a policy on
  `data_exports` limited to those columns;
- set the contract's end date, the exit window and the retention date;
- send the client the notices;
- run the deletion after the retention date, with a second staff member,
  and issue the certificate;
- if decision 3 allows it, record a second approval for a client with one
  administrator, on the written request of its contract contact. This
  releases nothing to Trustline.

**Operators with infrastructure access** (the database's owner, the storage)
could technically read data, as for any hosted service. This is limited by:

- per-export encryption keys held in a key service whose use is logged;
- archives that expire;
- the audit chain, which shows any change made to the data's record.

## Data outline (not a schema)

- **`data_exports`** (a tenant table, under `tenantIsolation()`, with grants
  for `trustline_app`, and a column-limited select policy for the platform
  role):
  - `reason`, `note`, `locale`, `include_pdfs`;
  - `requested_by`, `requested_at`, `approved_by`, `approved_at`,
    `refused_reason`;
  - `status`: requested, approved, refused, lapsed, cancelled, making,
    ready, failed, expired;
  - `snapshot_at`, `phase`, `size_bytes`, `archive_sha256`,
    `manifest_sha256`;
  - `storage_key` (not readable by the platform role), `expires_at`,
    `downloads`, `last_downloaded_at`;
  - `error_kind`, `revision`.
- **`subscriptions`:** `ends_on`, `exit_until` and `retain_until`, written by
  the platform role. The application role reads the first two.
- **Keys:** the export signing key and the audit checkpoint key are separate
  keys from the same infrastructure (`audit-trail.md`).

## API outline (under `/api/v1/exports`, `@ForModule('core')`)

| Route | Who | Body / query | Answers |
|---|---|---|---|
| `GET /` | `data.export` (whole organization) | `page`, `pageSize` | the exports, newest first |
| `POST /` | the same | `{ reason, note?, locale?, includePdfs?, password }` | 201 the request; 409 `export_in_progress` |
| `POST /:id/approve` | the same, not the person who asked | `{ password, revision }` | the export; 403 `same_person`; 409 `stale_export`, `lapsed` |
| `POST /:id/refuse` | the same | `{ reason, revision }` | the export |
| `POST /:id/cancel` | the person who asked | `{ revision }` | the export |
| `POST /:id/download` | the person who asked, or the approver | `{ password }` | the archive (`Content-Disposition: attachment`, `Cache-Control: no-store`); 410 `expired`; 409 `download_limit` |

Further rules:

- Every route answers 401 without a session, 403 without the permission, 404
  for an export of another client, and 400 for anything but its strict input.
- All of them stay open while the subscription is suspended, and during the
  exit window.
- On the platform side (`/api/v1/platform/tenants/:id/…`): the contract's
  dates (`ends_on`, `exit_until`, `retain_until`) and the exports' status.

## Audit

In the client's log, through `ProvisioningService.audit()` in the same
transaction:

- `data_export_requested`, `data_export_approved`, `data_export_refused`,
  `data_export_cancelled`, `data_export_lapsed`;
- `data_export_ready`, with the archive's hash and the row counts;
- `data_export_failed`, with the kind;
- `data_export_downloaded`, with who, the archive's hash and the address;
- `data_export_expired`;
- `contract_end_set`, mirrored from the platform.

In the platform's log: `contract_end_set`, `exit_window_set`,
`retention_set`, `client_data_deleted` (with the certificate's hash) and
`second_approval_recorded`.

## Tenant isolation

- **The worker** works client by client under `TenantDb.withTenant()`, so
  row-level security limits every read to that client.
- **The coverage test** names every table with `tenant_id`.
- **An end-to-end test** makes two clients, exports one, and checks that no
  id of the other appears in any file.
- **A test for secrets** checks that no file contains a password hash, a
  token hash or a follow-up code hash of any of the test's accounts.
- **Storage keys** are per client and per export, so one client's download
  cannot name another's file.

## Languages (en, ar, fr)

- **The README** is in each of the client's languages, with the requester's
  language first.
- **CSV headings and values, and the README's text,** are in
  `apps/api/src/exports/wording/<lang>.ts`, one file per language with the
  same keys, checked by a test.
- **The screens** (the request, approval, download and contract-end notices)
  use the web dictionaries.
- **The notices' emails** use the email wording files.
- **Document HTML and PDF** follow the version's languages.
- **The machine files** (JSON Lines, schemas, the manifest) use English keys
  and are never translated.

## Order of build

1. **The coverage registry and its test.** The shared signing keys come with
   step 3 of `audit-trail.md`.
2. **Request and approval:** `data.export`, the two-person rule, password
   re-entry, notices, audit, and the web page.
3. **The worker:** the consistent snapshot, JSON Lines with schemas, CSV, the
   manifest and its signature, storage, download, expiry, and the tests of
   isolation and of secrets.
4. **Documents:** HTML for every version now; PDFs once the shared renderer
   exists (`reports-and-measures.md`, step 7).
5. **The audit trail with its chain** in the archive, once `audit-trail.md`
   step 2 is built (until then, the entries without a chain).
6. **The contract's end:** the end date, the notices, the exit window, and
   Trustline's view of the status.
7. **Deletion after retention,** with the deletion certificate.
8. **Later:** a per-person export, and attachments once file storage exists.

The reviews:

- `security-reviewer` after steps 2, 3, 6 and 7;
- `bilingual-reviewer` after steps 2 and 3 (README, CSV, notices);
- `quality-reviewer` at the end.

## Decisions needed

1. **Retention after exit and decision 8:** custody passes to the client with
   the archive and Trustline deletes after the agreed period (recommended),
   or Trustline keeps a paid, read-only archive until six years after the
   last retirement.
2. **The exit window:** 30 days (recommended), and only holders of
   `data.export` may sign in during it.
3. **A client with one administrator:** may Trustline record the second
   approval on the written request of the contract contact, or must the
   client always name a second person?
4. **Where archives are kept:** the object storage provider in each region,
   the key service, and the equivalent on single-tenant and on-premises
   deployments.
5. **A passphrase on the archive:** optional (recommended), compulsory, or
   none. AES-encrypted ZIPs do not open with every system's built-in tool.
6. **Exporting while suspended** stays open (recommended).
7. **Trustline's records about the client** (the platform's log entries
   naming its staff) are included (recommended).
8. **Expiry:** 7 days and 5 downloads (recommended).
9. **The retention period after the contract ends**, to be written into
   contracts (for example 90 days after the exit window).
10. **Charging:** whether an export on request is charged, and whether the
    export at exit is always free (recommended).
11. **Legal review** of the processor's obligations under the Saudi and UAE
    PDPL and the GDPR, and of the deletion certificate.
12. **The first release without PDFs:** JSON, CSV and HTML first, with PDFs
    added once the renderer exists (recommended), or wait for the renderer.

## Decided by the business (28 November 2026)

Every recommendation in this spec is accepted. In particular:

- **Records after the contract ends:** custody passes to the client with the
  signed export; Trustline deletes its copy after a 90-day exit window. A
  paid read-only archive may be offered as an option.
- **A client with one administrator:** Trustline approves on the contract
  contact's written request, and that request is recorded.
- **First release:** JSON, CSV and documents as HTML; PDFs follow once the
  renderer exists.
- **Legal review** of the export and retention terms (PDPL and GDPR) before
  the first contract is signed.
- Every other decision in "Decisions needed" follows the recommendation
  written there.

## Built (steps 1 to 3, API, 28 November 2026)

This covers steps 1 to 3 of "Order of build", following the decisions
above. The HTML of documents (from step 4) and the audit trail with its
chain (step 5) are included, since both were ready. The web page is not
built. Reviews are still due: `security-reviewer` after steps 2 and 3, and
`bilingual-reviewer` for the README, the CSV files and the notices.

### The coverage registry (step 1)

- **`apps/api/src/exports/coverage.ts`** lists every table with
  `tenant_id`:
  - `exported(file, { omit, keep })`: its file, with every column left out
    or kept given a reason;
  - or `excluded(reason)`.
- **`coverage.spec.ts`** reads the live schema and fails for:
  - a table in neither list;
  - a listed table that does not exist;
  - a column whose name looks like a secret (`SECRET_LIKE`: hash, secret,
    token, salt, password, pin, key, code) that is neither left out nor
    kept with a reason;
  - a reason, left-out or kept column, or CSV column that is not there.
- **Adding a table** is one line. The AI tables were added this way when
  that branch merged.
- **Excluded:**
  - `sessions`, `user_tokens` and `sign_in_codes`;
  - `email_queue` and `email_outbox`;
  - `audit_chain_heads`, which is rebuilt from the chain.
- **Left out:**
  - the password, PIN and follow-up code hashes;
  - the sign-in and signing counters and locks;
  - Trustline's note on the subscription;
  - an export's own storage key and wrapped key.

### Request and approval (step 2)

- **`data.export` (core):**
  - built-in for the Administrator;
  - given to existing clients by migration 0069, with one audit entry per
    client;
  - only a grant for the whole organization counts.
- **Routes** (`/exports`, `@ForModule('core')`):
  - list, ask, approve, refuse, cancel and download;
  - all except the list are `@OpenWhileSuspended()` (decision 6);
  - 401 without a session, 403 without the permission, 404 for another
    client's export, 400 for anything but strict input.
- **The two-person rule:**
  - asking and approving take the password again, through
    `AuthService.confirmPassword` (the same counter and lock as sign-in);
  - the person who asked can never approve or refuse (403 `same_person`),
    and is the only one who may cancel, until the export is being made;
  - an approval comes within 7 days, else the request lapses (409
    `lapsed`; the worker marks it lapsed);
  - one export is asked for or in the making per client at a time, held by
    a partial unique index (409 `export_in_progress`).
- **Audit:** nine actions in the `exports` area, worded in all three
  languages:
  - `data_export_requested`, `_approved`, `_refused`, `_cancelled`;
  - `_lapsed`, `_ready`, `_failed`, `_downloaded`, `_expired`.
- **Notices:** one notification kind, `data_export_changed` with
  `data.change`.
  - It goes to every active holder of `data.export` or `settings.manage`
    for the whole organization, in the app and by email at once.
  - It is compulsory, and sent while suspended.
  - The email names nobody: "Open Trustline to see who asked."
  - A failure is told to the person who asked and the approver only.

### The worker, the archive and the download (step 3)

- **`ExportWorker`**, started by `main.ts`, runs every 30 seconds, client by
  client:
  - lapses requests;
  - expires archives past their last day, or 1 hour after their fifth
    download;
  - claims one approved export with `for update skip locked`, refreshes its
    claim at each phase, and retakes a claim silent for 30 minutes;
  - on a failure, records the kind of failure only, and tries 3 times in
    all.
- **`ArchiveBuilder`** (`exports/archive.ts`):
  - **Data:** one `repeatable read, read only` transaction under
    `withTenant`. Each exported table is read by primary key in batches of
    2,000 and written as JSON Lines, with its JSON Schema generated from
    the catalogue:
    - times as UTC `Z`, days as `YYYY-MM-DD`;
    - the organization and its plan, with no price;
    - the audit trail's chain file (`audit/audit-chain.jsonl`, the
      verifier's format, in full) and `checkpoints.json`;
    - the worded audit log (`audit/audit_log.<lang>.csv`).
    Then, through the platform role, Trustline's records about the client:
    action, time, staff name and details (decision 7).
  - **Documents and CSV files**, outside the transaction, from the phase 1
    files:
    - CSV files, in the language asked for, for users, units, incidents,
      events, documents, acknowledgements, reviews and measures. They use
      the shared cell rules, split at 1,000,000 rows;
    - for each version, `documents/<number>/v<n>/content.json` and a page
      `<lang>.html` for each language it is written or shown in:
      self-contained, with a CSP of `default-src 'none'`, the control
      block, "Approved before Trustline", fallback and "translation not
      updated" notes, and its signatures with their `content_hash`. The
      stored Markdown subset is rendered by `exports/html.ts`, which
      escapes everything.
  - **Archive:**
    - a README in each of the client's languages, the one asked for first;
    - `manifest.json`, listing every file with its size and SHA-256, the
      counts, the moment, who asked and who approved, and the chain's head
      and latest checkpoint;
    - `manifest.sig`, signed with Trustline's Ed25519 export key;
    - the ZIP (`exports/zip.ts`: deflate, UTF-8 names, ZIP64 where needed).
- **Keys:**
  - `ExportKeys` signs with `EXPORT_SIGNING_KEY`, a key separate from the
    audit key, read the same way (`audit-keys.ts`);
  - its public keys are published at `/audit/keys` under `exportKeys`;
  - production refuses to start without it.
- **Storage** (`exports/storage.ts`):
  - a directory of the deployment's own (`EXPORT_STORAGE_DIR`);
  - each archive encrypted with AES-256-GCM under a key of its own, which
    is kept on the record only wrapped by `EXPORT_STORAGE_KEY`; production
    refuses to start without that key;
  - file names are built from ids only;
  - the file is deleted when the export expires, and the record stays.
- **Download:**
  - for the person who asked or the approver (403 `not_yours`), with the
    password again;
  - counted and audited before a byte is sent;
  - at most 5 times (409 `download_limit`), within 7 days (410 `expired`);
  - `Content-Disposition: attachment`, `Cache-Control: no-store`, and
    `X-Archive-SHA256`.
- **Tests** (`test/data-export.e2e-spec.ts`):
  - the routes' refusals;
  - the two-person rule, lapse, cancel and refuse;
  - the archive: `unzip -t`, every file against the manifest, the
    signature against the published key, and the chain checked by
    `scripts/verify-audit-chain.mjs`;
  - no id of another client, and no secret of any account, in any file;
  - five downloads, then expiry with the file deleted.
- **Unit specs:**
  - `coverage.spec.ts`, `zip.spec.ts` and `html.spec.ts`;
  - `wording.spec.ts`, which checks the same keys and placeholders in en,
    ar and fr.

### Security review 19 (fixed)

- **H1: Trustline's records about the client.** In
  `organization/trustline_records.jsonl`, an allowlist of detail keys per
  action (`exports/trustline-records.ts`) keeps only what the client's own
  log mirrors. Trustline's note, the AI spending limit and connection ids
  are never in it, and an action not listed goes with no details. The e2e
  test sets a note and a limit and finds neither in any file.
- **M1: the retry cap.** A claim silent for 30 minutes is taken over only
  within the 3 tries; at the last, the export fails as `stopped`, audited
  and told.
- **M2: overlapping runs.**
  - Working files and the stored archive are per attempt
    (`work/<client>/<export>/<attempt>`, `<client>/<export>/<attempt>.zip.enc`).
  - A heartbeat every minute, and at each phase, checks the claim is still
    the run's (its attempt). Otherwise the run aborts and touches nothing
    of the other's.
- **M3: the second person.** Approval is refused (403
  `approver_not_independent`, with `reason`) when the approver's account,
  or every grant of theirs giving `data.export` for the whole
  organization, was made by the requester or within the last 7 days.
  Holders are told when someone is given `data.export` (see "Built, steps 6
  and 7").
- **L1:** `data.export` counts only together with `incidents.see_reporter`
  for the whole organization: on every route, in the exit window, and in
  who counts as a holder for Trustline's second approval. Reporters stay
  in the archive.
- **L2:**
  - AI request costs and Trustline's connection ids are left out;
  - `exports/coverage-columns.ts` lists every exported column. The archive
    reads only those, and the coverage test fails for a column decided
    nowhere.
- **L3:** batches are sized by what the last one weighed, and wide tables
  start at 50 rows.
- **L4:** a download is counted only after the whole file is decrypted and
  its tag checked (409 `archive_unavailable` otherwise).
- **L5:** production needs `EXPORT_STORAGE_DIR`, kept at 0700, and refuses
  an export key equal to the audit key.
- **L6:** document folder names are unique across the archive.
- **L7:**
  - each run does the quick work (lapse, expiry) for every client first,
    and begins no export after 10 minutes;
  - one archive is ready per client: a newer one expires the older
    (`by: replaced`).
- **L8:**
  - the organization's email switch no longer silences the export and
    contract-end emails;
  - the README gives the keys' full address, the OpenSSL 3 and jq commands
    (run as written by the e2e test), and advice to save `keys.json` with
    the archive.
- **L9:** a wider isolation check, tests of the records, the cap,
  overlapping runs, the one-ready rule and a tampered file; the test
  clean-up removes the run's archive files.
- **0071:** the schema comment now names the right migration.

## Built (steps 6 and 7, API)

The migrations are:
- 0076, generated from `schema.ts`;
- 0077, custom: the grants, and `data_export_second_approval()`;
- 0078, the Approving authority's description reworded by language review
  11, audited per client.

The web page and the portal's screens are not built.

- **The contract's dates:**
  - Trustline's staff set `subscriptions.ends_on`, `exit_until` and
    `retain_until` (`PUT /platform/tenants/:id/contract`).
  - Each change is in Trustline's log (`contract_end_set`,
    `exit_window_set`, `retention_set`) and the client's
    (`contract_end_set`).
  - Cancelling a subscription sets the exit window to 90 days (the
    business's decision) unless staff set one, and the retention date to its
    end unless later.
- **Notices before the end:** `ContractNotices` runs hourly (started by
  `main.ts`), 90, 30 and 7 days before `ends_on` on the client's calendar.
  - It tells the client's holders of `data.export` or `settings.manage` for
    the whole organization, in the app and by email (`contract_ending`):
    compulsory, sent while suspended, sent whatever the organization's
    switch says.
  - Each notice goes once per end date. A date set late gets only the
    nearest notice.
- **The exit window:**
  - While the subscription is cancelled and the window is open on the
    client's calendar, only those who may export (`data.export` and
    `incidents.see_reporter` for the whole organization) can sign in.
  - Their context has `tenant.exit = { until }` and no modules. Only routes
    marked `@OpenInExitWindow()` answer (sign-out, `/auth/me`, `/exports`);
    every other route answers 403 `subscription_cancelled`.
  - Everyone else is refused as before, and the public routes stay closed.
    Sessions from before the cancellation stay void.
  - The export emails go on during the window.
- **Trustline's second approval** (decision 3):
  `POST /platform/tenants/:id/exports/:exportId/approve` records it, with
  the contract contact's written request.
  - The database function `data_export_second_approval()` (SECURITY
    DEFINER, `pg_temp` last in its `search_path`) does it, and only when no
    other independent holder of the client could approve (409
    `not_alone`).
  - It writes `data_export_approved_by_trustline` in the client's log and
    tells the holders. Trustline's log records `second_approval_recorded`.
  - It releases nothing to Trustline: only the person who asked may
    download.
- **Trustline's view of the exports:** status, reason, times, size and
  downloads, through column grants and a SELECT policy for the platform
  role, never who asked.
- **Deletion:**
  - Asked for by one member of staff (`POST /platform/tenants/:id/deletion`)
    after the retention date, for a cancelled client, and only once an
    export was downloaded or the client's written instruction is recorded.
  - Approved by another (`…/deletion/:id/approve`, 403 `same_person`), and
    cancellable.
  - Carried out by `pnpm --filter api platform:delete-client --deletion <id>
    --backups-expire-on <day>`, as the owner, in one transaction:
    - it re-checks everything, and records the chain's head and last
      checkpoint;
    - it deletes every row of every table with `tenant_id` (from the
      catalogue, so a new module's too), counting each, and refuses if a
      table without `tenant_id` points into them;
    - it keeps the client's row as a stub (status `deleted`, no name, the
      identifier never reused);
    - it writes the deletion certificate, signed with Trustline's export
      key, into `client_deletions` and Trustline's log
      (`client_data_deleted`);
    - it removes the client's archives from storage.
- **The `data.export` grant notice:** someone given `data.export` for the
  whole organization is named to the other Administrators
  (`data_export_granted`). It goes to neither the person given it nor the
  one who gave it, as for `policies.import`
  (`ProvisioningService.tellOfWatchedGrants`).
- **Tests:** `test/contract-end.e2e-spec.ts`:
  - the dates and their audit;
  - the notices;
  - the grant notice;
  - the exit window;
  - Trustline's approval, with `not_alone` and a download;
  - deletion: refusals, two people, the certificate verified against the
    published key, the stub, and nothing left of the client.

### Not done here

- **Sending the deletion certificate** to the client's contract contact:
  built (29 November 2026, migrations 0081 and 0082). Staff record the
  contact on the contract page (`contractContact`, audited in both logs),
  and a deletion is refused without one (`no_contract_contact`). The
  deletion keeps the contact as it stood (`certificate_to`). Once the
  deletion has committed, the command sends the certificate and its
  signature to the contact by email in the client's language
  (`platform/certificate-mail.ts`), and records how it went
  (`certificate_delivery`: sent, kept with no mail service, or failed). The
  portal can send it again
  (`POST /platform/tenants/:id/deletion/:deletionId/certificate/send`).
- **The optional passphrase** on the archive (decision 5): AES ZIP
  encryption needs a tool to check it against, and none is installed here.
- **PDFs** wait for the renderer (decision 12).
- **Storage** is a volume, not object storage per region with a key service
  (decision 4).
- **A per-person export** (step 8).
