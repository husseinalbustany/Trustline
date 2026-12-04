# Evidence file attachments (Ziad, 4 December 2026; PCI gap 1)

Spec: `docs/specs/attachments.md`. Branch `ziad/attachments`. Migration
`apps/api/drizzle/pending/attachments.sql` (safe to repeat; to be numbered).
All routes are under `/api/v1/attachments`, need a session, and are core.
Each record type answers 404 when its module is off for the client.

## Records and who may do what

| `recordType` | Purposes | See and download | Add | Remove (own file / anyone's) | Open while |
|---|---|---|---|---|---|
| `incident` | `evidence` | sees it **in full** (its reporter as such does not) | may triage it, or its assignee | uploader / may triage | not closed, rejected or duplicate |
| `action` | `evidence`, `completion_evidence` | reads the action | its owner, or manages it | uploader / manages | open or in progress |
| `investigation` | `evidence` | reads it | its team, or manages investigations there | uploader / lead or manager | open or in review |
| `document` | `supporting` | full sight of it, or its owner | its owner, or manages it | uploader / manages | not retired |
| `risk_review` | `evidence` | sees the risk | recorded the review, or manages the risk | uploader / manages the risk | the risk is open |
| `provider_review` | `evidence` | reads the register (whole organization), or the provider's owner | `providers.manage` (whole organization) | the same | the provider is not ended |

- **`canAdd`:** the list answers it (already false once the record is
  closed).
- **`canRemove`:** each file answers it.
- **Hiding controls:** show "Add file" only when `canAdd` is true, and
  "Remove" only when a file's `canRemove` is true.

## Upload

The file is the **raw body**, not a form. This is the API's protection
against forms posted from other sites; a multipart body gets 415.

```
POST /api/v1/attachments?recordType=incident&recordId=<uuid>&purpose=evidence
Content-Type: application/octet-stream
X-File-Name: <encodeURIComponent(file.name)>
<the file's bytes>
```

In the browser:

```js
fetch(`/api/v1/attachments?${new URLSearchParams({ recordType, recordId, purpose })}`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/octet-stream', 'X-File-Name': encodeURIComponent(file.name) },
  body: file,
})
```

**Answer:** 201 with the attachment:

```json
{ "id": "…", "recordType": "incident", "recordId": "…", "purpose": "evidence",
  "fileName": "alert screenshot.png", "contentType": "image/png", "sizeBytes": 70,
  "sha256": "…64 hex…", "scanStatus": "not_scanned", "uploadedAt": "…",
  "uploadedBy": { "id": "…", "name": { "en": "…" } }, "removed": null }
```

**Limits:**
- **Size:** 20 MB per file.
- **Count:** 20 files per record at once, and 50 over its life.
- **Accepted types:** PDF, PNG, JPEG, docx, xlsx, pptx, and `.txt`, `.csv`
  and `.log` as UTF-8 text. The type is decided by the file's bytes, and the
  extension must match them.
- **Hint for the file picker:** `accept=".pdf,.png,.jpg,.jpeg,.docx,.xlsx,.pptx,.txt,.csv,.log"`.

**Errors** (show a message for each `code`):

| Status | `code` | Suggested message |
|---|---|---|
| 400 | `card_number_detected` | "This file or its name looks like it holds a card number. Card numbers must never be stored in Trustline." The body has nothing else. |
| 400 | `purpose_not_allowed` | |
| 400 | `invalid_file_name` | |
| 400 | `file_required` | |
| 400 | (no code) | invalid address |
| 401 | | no session |
| 403 | `missing_permission` | |
| 404 | | not a record you can see, or another client's |
| 409 | `record_closed` | "This record is closed: files can no longer be added or removed." |
| 409 | `too_many_files` (with `max`) | |
| 413 | `file_too_large` (with `max` in bytes) | |
| 415 | `file_type_not_allowed` | "This kind of file is not accepted. Use PDF, PNG, JPEG, Word, Excel, PowerPoint, or a text or CSV file." |
| 503 | `uploads_busy` | retry after the `Retry-After` header |

**The card-number check** applies only to clients whose profile has the card
guard (information security). It checks the file name, and the whole content
of text, CSV and log files. **Show this warning on the upload form for those
clients:** "Never attach files that hold card numbers or other cardholder
data." PDFs, images and Office files cannot be checked.

## List

`GET /attachments?recordType=…&recordId=…` answers:

```json
{ "canAdd": true, "purposes": ["evidence"],
  "items": [ { …the fields above…, "canRemove": true } ] }
```

- Newest first.
- Removed files are included, with `removed: { at, by: { id, name }, reason }`
  and no download. Show them struck through, with who removed them and why.

## Download

`GET /attachments/:id/download` sends the bytes:

- `Content-Disposition: attachment` (with the name);
- `Content-Type: application/octet-stream`;
- `X-Content-Type-Options: nosniff`;
- `Content-Security-Policy: sandbox`;
- `X-Content-SHA256`.

**Rules for the screen:**
- Use a plain link, or `<a download>`. **Never** show the file inline, in an
  iframe, or in an `<img>`.
- Show `sha256` (shortened, with a copy button) beside each file. An assessor
  asks for it.

**Errors:**
- 404 for what you cannot see.
- 409 with:
  - `file_removed`;
  - `scan_pending` ("Being checked for malware. Try again in a minute.");
  - `file_infected` ("Malware was found in this file. It cannot be downloaded.");
  - `scan_failed`.

`scanStatus` is one of `not_scanned` (show "Not scanned for malware"),
`pending`, `clean`, `infected` or `scan_failed`.

## Remove

`POST /attachments/:id/remove` with body `{ "reason": "…" }` (1–2000
characters).

- **Success:** 200 with the attachment, now with `removed` set.
- **What it does:** the file's bytes are deleted; the row and its hash stay.
- **Errors:**
  - 400: no reason;
  - 403 `missing_permission`;
  - 404;
  - 409 `record_closed`;
  - 409 `already_removed`.

## Audit

Each entry is filed under the record (a risk review's under its risk, a
provider review's under its provider). Every entry carries the file's
SHA-256, never its content.

| Action | Details |
|---|---|
| `attachment_added` | `recordType`, `recordId`, `purpose`, `fileName`, `contentType`, `sizeBytes`, `sha256` |
| `attachment_downloaded` | `recordType`, `recordId`, `sha256` |
| `attachment_removed` | `recordType`, `recordId`, `sha256`, `reason` |
| `attachment_scanned` | `recordType`, `recordId`, `sha256`, `result` |

The wording is in en, ar and fr.

## Data export

- **What it includes:** the full export lists every attachment in
  `attachments/attachments.jsonl` (removed ones too, with hashes). It holds
  the files that are kept and not infected under
  `attachments/<recordType>/<recordId>/<id>-<name>`, each checked against
  its hash.

## Where to put it in the screens

A "Files" panel on each record's page:
- incident (handlers' view);
- action (with "Proof of completion" as a second list, using purpose
  `completion_evidence`, near the Complete button);
- investigation;
- document (owner and managers: "Supporting files");
- risk review (in the review's row);
- provider review (in the provider's review history).

## Not built yet

- The record's own timeline does not yet say a file was added or removed;
  the audit trail does.
