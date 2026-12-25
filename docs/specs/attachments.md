# Evidence file attachments

Status: API built 4 December 2026 (PCI gap 1, `docs/deployments/pci-company.md`);
screens to come. See "Built" at the end. Read CLAUDE.md, `industry-profiles.md`
(decision 10, card numbers), `audit-trail.md` and `data-export.md` first.

An assessor asks for evidence: the screenshot of the alert, the vendor's
letter, the log extract, the signed review. Today a record can only name
evidence in text (an action's `evidenceReference`). This spec lets people
attach files to the records that need evidence. The files are kept in the
company's own storage, checked for malware, and traced in the audit trail.

## Records that take files

| Record | `recordType` | Purpose of the files |
|---|---|---|
| Incident | `incident` | `evidence` |
| Action | `action` | `evidence`; `completion_evidence` (the proof given when it is completed) |
| Investigation | `investigation` | `evidence` |
| Controlled document | `document` | `supporting` (e.g. the approval minutes, a vendor's letter; never the document's own text) |
| Risk review | `risk_review` | `evidence` |
| Third-party provider review | Third-party provider review | `provider_review` | `evidence` (the AOC, the provider's letter) |

Each module tells the attachments area who may see the files of one of its
records, who may add or remove them, and whether the record is still open.
It uses the record's own rules, so attachments never widen what anyone
sees. The attachments area never reads another area's tables.

## Who may do what

| Record | See and download | Add | Remove (record still open) | Open while |
|---|---|---|---|---|
| Incident | whoever sees the incident **in full** (its handlers). Its reporter, if they see it only because they reported it, does not. | whoever may triage it, and its assignee. Its named reporter too while it is still `new`, so that a photo can follow the report (the mobile app); they still see and remove nothing, and only those told who reported see who added these files (`uploadedBy` is null for the others, and the audit trail says "The reporter") | whoever added the file, or anyone who may triage it | not `closed`, `rejected` or `duplicate` |
| Action | whoever may read the action | its owner, and anyone who manages it | whoever added it, or a manager | `open` or `in_progress`; `completion_evidence` is also accepted in the call that completes it (see below) |
| Investigation | whoever may read it | its lead, its team, and whoever manages investigations covering it | whoever added it, the lead, or a manager | `open` or `in_review` |
| Document | whoever may manage the document | its owner, and `policies.manage` covering it | whoever added it, or the owner | not `retired` |
| Risk review | whoever may read the risk | whoever recorded the review, and risk managers covering the risk | whoever added it, or a manager | the risk is `open` |

- **Removing** a file is allowed only while its record is open. A reason is
  required. The file's bytes are deleted from storage (a wrong file, or one
  holding data that must not be kept, has to go). The row stays, without the
  bytes, marked `removed`, with who removed it, when and why. Once the
  record is closed, nothing can be removed. **Recommended.**
- **A file is never changed.** A corrected file is a new file, and the
  first one is removed (while the record is still open) or kept.
- **Another client's record, or one the caller cannot see:** 404, as for
  the record itself.

## Limits

- **Size:** 20 MB per file. The web app's proxy does not buffer `/api`,
  so this is the API's own limit.
- **Count:** at most 20 files per record, removed ones not counted, and
  50 per record over its life.
- **Types:** the type is decided from the file's first bytes, never from
  its name or the browser's word. Only these are accepted:

| Kind | Detected by | Stored as |
|---|---|---|
| PDF | `%PDF-` | `application/pdf` |
| PNG | PNG signature | `image/png` |
| JPEG | `FF D8 FF` | `image/jpeg` |
| Office (docx, xlsx, pptx) | ZIP signature, with `[Content_Types].xml` as an entry and the matching extension | the Office type |
| Text, CSV, log | valid UTF-8 with no NUL byte, and extension `.txt`, `.csv` or `.log` | `text/plain` or `text/csv` |

  Anything else gets 415 `file_type_not_allowed`. This includes SVG, HTML,
  scripts, executables, archives and macro-enabled Office files (`.docm`,
  `.xlsm`), which are refused by extension.
- **File names:** at most 200 characters, with path parts and control
  characters removed. The name is kept for display and download only. It
  never forms a storage path.

## No card numbers (information-security profile)

For a client whose profile asks for the card-number guard
(`industry-profiles.md`, decision 10):

- **The file name** is checked like any text. A name holding what looks
  like a full card number is refused with 400 `card_number_detected`.
- **Text, CSV and log files** have their whole content checked before
  anything is stored. One that holds what looks like a full card number is
  refused with 400 `card_number_detected`. The answer and the logs never
  hold the number, the line or the file name.
- **PDFs, images and Office files cannot be read for this.** The upload
  form warns: "Never attach files that hold card numbers or other
  cardholder data." If one is found later, removing it deletes its bytes,
  while the record is still open.
- **The check runs for every profile** on text files and names. In
  healthcare it is advisory: it is logged as a count, never refused.
  **Recommended:** no. Refuse only where the profile asks, as with text
  everywhere else. As built: refused only where the profile asks.

## Storage

Behind an interface, `AttachmentStore`, with `put`, `get` and `delete` by an
opaque key. The key is `<tenantId>/<attachmentId>`, never derived from the
file name.

- **Local disk** (`ATTACHMENT_STORE=local`, the default; for the compose
  deployment).
  - Files live under `ATTACHMENT_STORAGE_DIR` (a volume), owned by the API's
    user with mode 0700.
  - Each file is encrypted with AES-256-GCM under `ATTACHMENT_STORAGE_KEY`
    (32 bytes, base64). The key is kept with the other secrets, never in
    the database.
  - In production the API does not start with local storage unless both
    variables are set.
- **Azure Blob Storage** (`ATTACHMENT_STORE=azure-blob`; for App Service).
  - The container is `ATTACHMENT_BLOB_CONTAINER` in the account at
    `ATTACHMENT_BLOB_ACCOUNT_URL`.
  - The API authenticates with its **managed identity**: no account key or
    connection string anywhere. It uses App Service's identity endpoint, or
    the instance metadata service on a VM or container instance.
    `ATTACHMENT_BLOB_CLIENT_ID` selects a user-assigned identity. The
    identity needs **Storage Blob Data Contributor** on the container only.
  - Azure encrypts the data at rest. The account must have public access
    off, TLS 1.2, private networking, and soft delete with versioning off,
    so that a removed file is really gone after the soft-delete window. The
    deployment guide sets this up.
  - Implemented with the Blob REST API over `fetch`, with no new
    dependency.
- **Integrity:** the SHA-256 of the bytes is computed by the API while it
  receives them, stored on the row, written to the audit entry, and checked
  again on every download. A mismatch gives 500 `attachment_corrupt` and is
  logged.

## Malware scanning

A hook, `MalwareScan`, with three modes (`ATTACHMENT_SCAN`):

- `none` (the default for compose):
  - every file is `not_scanned`;
  - downloads are allowed;
  - the screens say "Not scanned for malware".
- `azure-defender`:
  - Microsoft Defender for Storage scans each new blob and writes its
    verdict to the blob's index tag `Malware Scanning scan result`.
  - A new file is `pending`, and cannot be downloaded (409
    `scan_pending`).
  - The API reads the tag when someone asks for the file, at most once a
    minute per file, and records `clean` ("No threats found") or
    `infected`.
  - An infected file is never served (409 `file_infected`). Its bytes are
    deleted from storage, unless Defender has already deleted them. The
    row stays. Its uploader and those who may remove files from the record
    are told in the app. Every verdict is audited.
- `required`:
  - as `azure-defender`, and the API refuses to start unless the store is
    `azure-blob`;
  - **Recommended for the PCI company.**

A file still `pending` after 24 hours is marked `scan_failed`, cannot be
downloaded, and is listed for an administrator. It can only be removed.

## Serving files

- **Not displayed in the browser:** files are downloaded, never opened
  inline from the app's domain. Each download is sent with:
  - `Content-Disposition: attachment; filename*=UTF-8''<name>`;
  - `Content-Type: application/octet-stream`;
  - `X-Content-Type-Options: nosniff`;
  - `Content-Security-Policy: sandbox; default-src 'none'`;
  - `Cache-Control: no-store`;
  - `X-Content-SHA256`.
- **No previews:** the app does not show previews, so a PDF or image cannot
  run anything in the app's origin.
- **No direct storage links:** no link points straight at storage (no SAS
  URLs). Every download goes through the API's access check and is
  audited.

## Upload (why not a form)

The API accepts only JSON bodies, which is its protection against forms
posted from another site. A file is therefore sent as the raw body with
`Content-Type: application/octet-stream`, which a page on another site
cannot send without asking permission. Permission is never granted. Its
name goes in the header `X-File-Name` (UTF-8, percent-encoded), and the
record and purpose in the address:

```
POST /api/v1/attachments?recordType=incident&recordId=<uuid>&purpose=evidence
Content-Type: application/octet-stream
X-File-Name: alert%20screenshot.png
<bytes>
```

- **The body is read** only for a live session, and only up to 20 MB. A
  larger body gets 413 `file_too_large`, with `max`.
- **Limits:** at most 4 uploads are read at once per API process; the
  next gets 503 `uploads_busy` with `Retry-After`.
- **The record's own rules** are checked after reading, inside the
  transaction that stores the row. A file that fails any check is not
  stored.
- **Completing an action with evidence:** upload the file with purpose
  `completion_evidence` before completing it. Completing then names those
  files. While the action is open, its completion evidence can still be
  added.

## API

All routes are under `/api/v1/attachments`, need a session, and are
available to every client (core). Each record type still answers 404 when
its module is off.

| Route | Does |
|---|---|
| `POST /attachments?recordType&recordId&purpose` | Upload. 201 with the attachment's fields. |
| `GET /attachments?recordType&recordId` | The record's attachments, removed ones included (marked), newest first; with `canAdd` and, per file, `canRemove`. |
| `GET /attachments/:id/download` | The file, as above. Audited (`attachment_downloaded`). |
| `POST /attachments/:id/remove` with `{ reason }` | Removes it (bytes deleted), while the record is open. 409 `record_closed` otherwise. |

Fields: `id, recordType, recordId, purpose, fileName, contentType, sizeBytes,
sha256, scanStatus, uploadedBy {id,name}, uploadedAt, removed {by, at, reason} | null`.

Errors:

| Status | Code | When |
|---|---|---|
| 400 | | the address, `purpose` or name is invalid |
| 400 | `card_number_detected` | the name or a text file holds what looks like a card number (where the profile asks) |
| 400 | `purpose_not_allowed` | the purpose doesn't apply to this record type |
| 401 | | no session |
| 403 | `missing_permission` | the caller can see the record but may not add or remove |
| 404 | | the record, or the attachment, is not one the caller can see |
| 409 | `record_closed` | the record is closed |
| 409 | `too_many_files` | the record already has the maximum number of files |
| 409 | `scan_pending`, `file_infected`, `scan_failed` | the file cannot be downloaded yet, or at all |
| 413 | `file_too_large` | over 20 MB |
| 415 | `file_type_not_allowed` | not one of the accepted types |
| 503 | `uploads_busy` | too many uploads at once |

## Data (sketch)

Table `attachments`. It has `tenant_id`, the tenant-isolation policy, and
grants SELECT, INSERT and UPDATE to `trustline_app`. There is no DELETE: a
removal clears the bytes and marks the row.

| Column | |
|---|---|
| `id` | uuid |
| `record_type` | enum |
| `record_id` | uuid |
| `purpose` | enum |
| `file_name` | text |
| `content_type` | text |
| `size_bytes` | integer |
| `sha256` | char(64) |
| `storage_key` | text |
| `scan_status` | enum: `not_scanned`, `pending`, `clean`, `infected`, `scan_failed` |
| `scan_checked_at` | timestamptz |
| `uploaded_by` | uuid |
| `uploaded_at` | timestamptz |
| `removed_by`, `removed_at`, `remove_reason` | set together, or none |

- **Index:** `(tenant_id, record_type, record_id)`.
- **Record check:** a trigger refuses a `record_id` that is not a record of
  that type in the same client.
- **Write-once:** a second trigger keeps every column except the removal
  and scan fields unchanged once written.

## Audit

Every entry is written in the same transaction as the change. Each entry
carries the hash; none carries the file's content.

| Action | Fields |
|---|---|
| `attachment_added` | `recordType`, `recordId`, `purpose`, `fileName`, `contentType`, `sizeBytes`, `sha256` |
| `attachment_downloaded` | `recordType`, `recordId`, `sha256` |
| `attachment_removed` | `recordType`, `recordId`, `sha256`, `reason` |
| `attachment_scanned` | `recordType`, `recordId`, `sha256`, `result` |

The record's own timeline names added and removed files where it has one
(incidents, actions, investigations).

## Data export

The client's full data export includes every attachment that is not removed
and not infected:

- **Files:** under `attachments/<recordType>/<recordId>/<attachmentId>-<safe name>`.
- **Index:** `attachments.csv` lists every attachment (removed and infected
  ones too), with its hash, so the archive's reader can check each file.
- **Size:** the export's size limits count the files.

## Tenant isolation

- **Database:** row-level security on `attachments` (`tenantIsolation()`),
  with every read and write inside `withTenant`.
- **Storage keys** start with the client's id. A key is read only from a row
  found under the client's own row-level security.
- **Tests:** another client's record, or another client's attachment id,
  gets 404 on every route.

## Settings

| Variable | |
|---|---|
| `ATTACHMENT_STORE` | `local` (default) or `azure-blob` |
| `ATTACHMENT_STORAGE_DIR` | local store: required in production |
| `ATTACHMENT_STORAGE_KEY` [SECRET] | local store: 32 bytes, base64; required in production |
| `ATTACHMENT_BLOB_ACCOUNT_URL` | azure-blob, e.g. `https://<account>.blob.core.windows.net` |
| `ATTACHMENT_BLOB_CONTAINER` | azure-blob |
| `ATTACHMENT_BLOB_CLIENT_ID` | azure-blob: the client id of a user-assigned identity, optional |
| `ATTACHMENT_SCAN` | `none` (default), `azure-defender` or `required` |

## Languages

- **Wording to write:** the screens' wording (upload, list, remove, scan
  states and the warning), in en, ar and fr; Maya and Omar.
- **API wording:** the audit labels in three languages.

## Order of build

1. This spec, then the table, storage interface, local store, type
   detection, card-number check, routes and audit, with incidents and
   actions as the first record types. Tests.
2. Investigations, documents and risk reviews registered as record types.
3. Azure Blob store and Defender scan mode; data export.
4. Screens (web).
5. `provider_review` when the provider register exists.

## Decisions needed

1. Removal deletes the bytes and keeps the row (recommended), or files are
   never removed.
2. Whether healthcare clients also get the card-number check on files
   (recommended: no; as built, only where the profile asks).
3. 20 MB and 20 files per record are enough for evidence
   (screenshots, letters, log extracts)?
4. Malware scanning `required` for the PCI company (recommended), which
   means Azure Blob storage with Defender for Storage on.

## Built (API, 4 December 2026)

- **Record types:** all six are registered, each by its own module
  (`*/attachments.ts`), through `AttachmentRegistry`.
- **Provider reviews:** seen by those who read the register for the whole
  organization and by the provider's owner. Added and removed by
  `providers.manage` for the whole organization, until the provider is
  ended. Filed in the audit trail under the provider.
- **Card-number check:** only where the profile asks (decision 2 as
  recommended).
- **A removed file:** its download answers 409 `file_removed`.
- **Storage:** local (AES-256-GCM, the key bound to each file) and Azure
  Blob (managed identity, REST); both are unit-tested, Azure Blob against a
  fake `fetch`.
- **Deployments:**
  - Compose wires the local store: a volume, the secret
    `attachment_storage_key`, and backups and restores of both file volumes.
  - The Azure template wires Blob Storage with Defender for Storage and
    `ATTACHMENT_SCAN=required`. Untested against a live subscription.
- **Data export:** the files are written under `attachments/`, each checked
  against its hash.
- **Tests:**
  - `test/attachments.e2e-spec.ts` covers:
    - 401, 400, 403 and 404 (including another client's);
    - 413, 415, and multipart refused;
    - the card-number check on names and CSV;
    - download headers and hash;
    - removal with a reason;
    - the closed record;
    - the action's completion evidence;
    - the provider review;
    - the database guards (another client's record, written once, no
      delete).
  - `src/attachments/attachments.spec.ts` covers types, names and stores.
  - The same e2e file also covers investigation, document and risk-review
    files: who sees them, the purposes allowed, and that a risk review's
    entry is filed under its risk.
- **Not built:** the timeline entries on the record (the audit trail has
  them), and a separate `attachments.csv` index (the exported list has
  every hash).
