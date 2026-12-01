# Training API contract (steps 1 to 3), for the web

All under `/api/v1`. Errors are `{ code }` where named. Client text is `{ en?, ar?, fr? }`.

## Job roles (core)

| Route | Who | Body / query | Answer |
|---|---|---|---|
| `GET /job-roles` | anyone signed in (`includeInactive=true`: `organization.manage` for the whole organization) | | `{ items: { id, code, name, active, revision }[] }` |
| `POST /job-roles` | `organization.manage`, whole organization | `{ code: /^[a-z][a-z0-9_]{1,39}$/, name }` | 201 the job role; 409 `code_taken` |
| `PATCH /job-roles/:id` | the same | `{ name?, active?, revision }` | the job role; 409 `stale_job_role` |
| `GET /users/:id/job-roles` | `users.manage` | | `{ items: { id, code, name, active, since }[] }` |
| `PUT /users/:id/job-roles` | `users.manage` over the person's unit | `{ jobRoleIds }` | the same; 400 `unknown_job_role`; 409 `external_reviewer` |

## Training (`@ForModule('training')`)

| Route | Who | Body / query | Answer |
|---|---|---|---|
| `GET /training/settings` | anyone | | `{ defaultDueDays, renewBeforeDays, escalateAfterDays, complianceTarget, revision }` |
| `PATCH /training/settings` | `training.manage`, whole organization | any of those, `revision` | the settings; 409 `stale_settings` |
| `GET /training/me` | anyone | | `{ today, items: assignment[] }` |
| `GET /training/courses` | anyone (unpublished: managers) | `q, delivery, ownerUnitId, active, page, pageSize` | `{ items: course & { publishedVersion, manages }, total }` |
| `POST /training/courses` | `training.manage` over `ownerUnitId` | `{ code: /^[A-Z0-9][A-Z0-9-]{1,19}$/, name, description?, delivery: classroom\|on_the_job\|online\|blended, ownerId, ownerUnitId, durationMinutes, renewalMonths?, renewBeforeDays?, retrainWithinDays?, locales, references?, documentIds? }` | 201 course view |
| `GET /training/courses/:id` | as the list | | course view |
| `PATCH /training/courses/:id` | its managers and owner | fields, `active?`, `revision` | course view |
| `PUT /training/courses/:id/versions/draft` | the same | `{ name?, content?: { heading: Localized\|null, text }[], links?: { url: https, label }[], changeSummary?, revision }` (the course's revision) | course view |
| `POST /training/courses/:id/versions/draft/publish` | the same | `{ retrainingNeeded, password, revision }` | course view; 401 `wrong_password`; 400 `missing_language`, `no_content`; 409 `no_draft` |
| `GET /training/requirements` | `training.view` or `.manage` | `courseId, orgUnitId, jobRoleId, includeEnded` | `{ items: requirement & { course: { code, name }, openAssignments, manages } }` |
| `POST /training/requirements` | `training.manage` over `orgUnitId` | `{ courseId, orgUnitId, jobRoleId?, kind: mandatory\|recommended, dueDays? }` | 201 requirement & `{ covers, pending }`; 409 `course_not_published`, `requirement_exists` |
| `PATCH /training/requirements/:id` | the same | `{ kind?, dueDays?, revision }` | requirement |
| `POST /training/requirements/:id/end` | the same | `{ reason, revision }` | requirement |
| `GET /training/assignments` | readers of the people | `courseId, orgUnitId, jobRoleId, userId, state=open\|due\|overdue\|completed\|withdrawn, page, pageSize` | `{ today, items, total }` |
| `POST /training/assignments` | `training.manage` over each person | `{ courseId, userIds, dueOn, reason }` | 201 `{ asked, made }`; 400 `unknown_person`, `due_in_past` |
| `GET /training/assignments/:id` | its person, readers | | assignment & `{ events, moves: ('change_due'\|'withdraw')[] }` |
| `POST /training/assignments/:id/due` | managers | `{ dueOn, reason, revision }` | assignment |
| `POST /training/assignments/:id/withdraw` | managers | `{ reason, revision }` | assignment; 409 `not_open` |

Course view: course fields, `manages`, `published` and `draft` (`{ id, version, status, name, content, links, changeSummary, retrainingNeeded, contentHash, signatureId, publishedAt, publishedBy }` or null; `draft` for managers only), `versions` (managers), `documents` (as risk controls show them), `people`, `moves: ('edit'|'edit_draft'|'publish')[]`.

Assignment: `{ id, userId, courseId, status, state: due|overdue|completed|withdrawn, reasons, requirementId, dueOn, originalDueOn, assignedAt, assignedBy, completedAt, withdrawnAt, withdrawnWhy, revision, person: { id, name, orgUnitId }, course: { id, code, name, delivery } }`.

Notifications: kinds `training_assigned`, `training_due_soon`, `training_overdue`, with `trainingAssignment: { id }` and `data: { code, dueOn }`; dictionary entries use `{code}` and `{date}` (from `dueOn`). Permission labels `training.view`, `training.manage`, and the audit actions, areas and entities are in the three dictionaries.

Risk notifications: `serious` is now true only for Extreme.

## Step 4: training records, voids and retraining

| Route | Who | Body | Answer |
|---|---|---|---|
| `POST /training/courses/:id/complete` | the person, with an open assignment of an online or blended course | `{ password }` (password or signing PIN) | 201 record; 401 `wrong_password`; 409 `nothing_to_complete`; 400 `not_online`; 404 unknown or unpublished course |
| `POST /training/records/external` | `training.manage` over the person's unit, not for oneself | `{ userId, courseId, completedOn, expiresOn?: day \| null, issuer, number, password }` | 201 record; 403 `same_person`; 400 `unknown_person`, `unknown_course`, `completed_in_future`, `expires_before_completed`; 409 `course_not_published` |
| `GET /training/records/:id` | the person, readers of their training | | record view |
| `GET /training/people/:userId/records` | the same | | `{ items: record view[] }`, newest first |
| `POST /training/records/:id/void` | a manager of the course (`training.manage` over its owning unit), not the record's person | `{ reason, password }` | record view (`voided: true`); 403 `same_person`; 409 `already_voided` |

Record: `{ id, userId, courseId, versionId, how: 'online' | 'external' (later 'session', 'imported'), completedOn, expiresOn | null, certificateNumber ('CRT-YYYY-NNNNN'), signatureId (online), recordedSignatureId and recordedBy (external), externalIssuer, externalNumber, contentHash, createdAt }`. The record view adds `course: { code, name }` (the name as published in that version), `version` (its number), `voided`, and `counts` (not voided, not expired, and not of a version before one published with "retraining needed").

- Completing online or recording training done elsewhere completes the person's open assignment of the course (`status: 'completed'`, `recordId`). An outside record that has already expired completes nothing.
- Voiding keeps the record (struck: `voided: true`, `counts: false`) and opens the assignment it completed again (`state` back to due or overdue).
- **Retraining:** publishing a version with `retrainingNeeded: true` asks the course again of everyone whose latest record is of an earlier version: a new assignment with `reasons: ['retraining']`, due within the course's `retrainWithinDays`, and a `training_assigned` notification; one open already gains the reason and the earlier due day. Their old records show `counts: false`.
- **"My training"** can show records from `GET /training/people/<own id>/records`.
- **Morning digest:** a section "Training due: {count}", listing course codes and linking to `/<lang>/training` (due within 7 days or overdue).
- New audit actions in the three dictionaries: `training_completed`, `training_recorded_external`, `training_record_voided`.

## Step 6 (part): the certificate PDF (Ziad, 30 November 2026)

`GET /api/v1/training/records/:id/certificate?locale=&second=`

- **Who:** the record's person and the readers of their training, as `GET /training/records/:id`. Anyone else gets 404, including another client's record; no session gets 401.
- **`locale`:** the page's language, one of the client's (default: the client's). **`second`:** another of the client's languages, side by side (A4 landscape).
  - 400 `language_mismatch` with `field: 'locale' | 'second'`, including `second` equal to `locale`;
  - 400 for any other key.
- **Refusals:** 410 `{ code: 'voided' }` for a voided record; 503 `pdf_unavailable | pdf_busy | pdf_timeout | pdf_failed`.
- **The answer:** `application/pdf`, `attachment; filename="<CRT-number>-<locales>.pdf"`, `Cache-Control: no-store`, and `X-Content-SHA256`.
- **What it shows:**
  - the organization;
  - the person's name and employee number (if any);
  - the course's name as published in that version, its code and version number;
  - how it was done (online, external, session, imported), with the issuer and their number for training done elsewhere;
  - the completion day, and "Valid until" the expiry day or "Does not expire";
  - the certificate number;
  - the first 16 hex characters of the record's `contentHash` ("Fingerprint of the record");
  - a QR code to `<web>/<locale>/training/certificates/<CRT-number>`;
  - "Printed on <day>" and page x of y at the foot.

  An expired record prints with "Expired on <day>" across it. Nothing is stored.
- **Audit:** `training_certificate_printed` with `{ recordId, certificateNumber, languages, pages, sha256 }`, entity `training_course` (the record's course). The label in en, ar and fr is in `apps/api/src/audit/wording/*.ts`. **Web:** add it to the three dictionaries.
- **For Hadi:** the certificate reads only the record view's fields, plus the person's `name` and `employeeNumber`.
  - When sessions and quizzes add certificate data (the trainers of a session, the session's day and place, a quiz score), add it to the record view and tell me the field names. I'll put them on the certificate:
    - `how: 'session'` will show "Training session" and, once named, the trainers;
    - `how: 'imported'` shows "Record imported into Trustline".
  - The QR code points at a web page for `GET /certificates/:number`, which the spec lists but which isn't built yet. If you build that route, keep the path `/training/certificates/<number>` on the web side.

## Quality review 5: the training file (T2), the attendance sheet (T5), imports (T9) (Ziad, 30 November 2026)

All under `/api/v1`. No session gets 401. PDF failures answer 503 `pdf_unavailable | pdf_busy | pdf_timeout | pdf_failed`, as the certificate does. Exports answer with `Content-Disposition: attachment`, `Cache-Control: no-store` and `X-Content-SHA256`. `locale` must be one of the client's languages (default: the client's), else 400 `language_mismatch` with `field: 'locale'`. Any other query key gets 400.

### T2: a person's training file

`GET /training/people/:userId/file`

- **Who:** the person, or anyone who reads that person's training (`training.view` or `training.manage` over their unit; the External reviewer included, decision Q6). Anyone else gets 404, including another client's person.
- **Answer:**
  ```
  { person: { id, name, employeeNumber, unitName: Localized | null, active, jobRoles: [{ code, name }] },
    asOf,
    assignments: [{ id, course: { code, name }, state: 'due'|'overdue'|'completed'|'withdrawn', reasons, dueOn, assignedAt, completedAt, withdrawnAt }],
    records:     [{ id, course: { code, name }, version, how: 'online'|'session'|'external'|'imported', completedOn, expiresOn, expired, certificateNumber, externalIssuer, voided }],
    quizzes:     [{ id, course, attempt, startedAt, submittedAt, score, passed }],
    attendance:  [{ id, session: { id, reference, startsAt }, course, how: 'own_device'|'shared_device'|'qr'|'paper', at, paperReference, signatureId, struck: { at, reason } | null }] }
  ```
  Each list is newest first.
- **Paper:** `how: 'paper'` has `signatureId: null`. Show it as "Recorded from paper (sheet {paperReference})", never as signed (decision 10).

`GET /training/people/:userId/file/export?format=csv|pdf&locale=`

- **Who:** the same people as the file.
- **CSV:** one row per entry, with the columns person, employee number, section, date, code, course, outcome, details and reference.
- **PDF:** A4 landscape.
- **Audit:** `training_file_exported`, entity `user`, with `{ format, locale, pages?, sha256 }`.

### T5: the attendance sheet of a held session

`GET /training/sessions/:id/sheet`

- **Who:** a trainer of the session, or a reader of training over its unit. Anyone else gets 404.
- **Not held yet:** 409 `not_held`.
- **Answer:**
  ```
  { session: { id, reference, course: { id, code, name, version }, startsAt, endsAt, place, trainers: [name] },
    signOff: { by, at, listHash, signatureId },
    rows:   [{ name, employeeNumber, state: 'invited'|'attended'|'absent'|'excused'|'not_yet', how, at, signatureId, paperReference }],
    struck: [{ name, employeeNumber, how, at, signatureId, paperReference, struckAt, reason, struckBy }] }
  ```
  A row's `how`/`at` comes from the person's latest attendance that was not struck.
  - Show `how: 'paper'` as "Recorded from paper (sheet X)", never "signed".
  - Show the state `invited` as "Did not sign".

`GET /training/sessions/:id/sheet/export?format=csv|pdf&locale=`

- **CSV:** the list rows, then the struck rows, which have "Struck entries" in the outcome column.
- **PDF:** A4 landscape: the header, the sign-off (who, when, the list fingerprint), the list, then the struck entries with their reasons.
- **Audit:** `training_attendance_exported`, entity `training_course`, with `{ trainingSessionId, reference, format, locale, pages?, sha256 }`.

### T9: imports (check first, then import, all or none)

Both imports take the CSV file's text as a JSON body (`csv`, at most 100,000 characters and 500 data rows; split larger files). The CSV reader accepts:
- a byte-order mark;
- CRLF or LF line endings;
- quoted cells;
- a comma or a semicolon, whichever the heading line uses.

Headings are matched case-insensitively. Line numbers count from the heading line, which is line 1.

The general errors:
- 400 `not_csv` (unclosed quote or empty);
- 400 `csv_headings` with `expected: [...]`;
- 400 `csv_empty`;
- 400 `csv_too_long` with `limit`;
- 400 for any other body key.

Every import needs the `listHash` from its check:
- 409 `list_changed` if the file, or what it finds, has changed since the check;
- 400 `import_has_problems` with `rows: [...]` (only the rows with problems) while any row has one.

**Who holds which job role.** Needs `users.manage` over the whole organization (else 403).

- `POST /job-roles/imports/check {csv}` returns 200.
  - **Headings:** exactly `employee_number`, `job_role` (the job role's code). There is one row per person and job role.
  - **Answer:** `{ rows: [{ line, employeeNumber, jobRoleCode, person: { id, name } | null, jobRole: { id, code, name } | null, held, problems: string[] }], total, problems, listHash }`.
  - **Problems:** `unknown_person` (another client's people are unknown too), `ambiguous_person` (the employee number is used twice), `unknown_job_role`, `job_role_switched_off`, `duplicate_row`.
- `POST /job-roles/imports {csv, listHash}` returns 201 `{ listHash, rows, people, added }`.
  - It adds the job roles to those people already hold and never removes any. `held: true` rows change nothing.
  - **Audit:** `user_job_roles_changed`, per person.

**Past training records.** Needs `training.manage` over the whole organization (else 403).

- `POST /training/records/imports/check {csv}` returns 200.
  - **Headings:** `employee_number`, `course_code`, `completed_on` (YYYY-MM-DD) are required; `expires_on` and `reference` (the old system's number, up to 100 characters) are optional.
  - **Answer:** `{ rows: [{ line, employeeNumber, courseCode, completedOn, expiresOn, reference, person: { id, name } | null, course: { id, code, name, version } | null, problems }], total, problems, listHash }`.
  - **`expiresOn`:** when blank, it is the one computed from the course's renewal period.
  - **Problems:**
    - `unknown_person`, `ambiguous_person`;
    - `unknown_course`, `course_not_published`;
    - `bad_completed_on`, `completed_in_future`, `completed_too_early` (more than 10 years ago);
    - `bad_expires_on`, `expires_before_completed`, `expiry_beyond_renewal`;
    - `reference_too_long`, `duplicate_row`;
    - `already_recorded` (a record of that person, course and day that is not voided).
- `POST /training/records/imports {csv, listHash, password}` returns 201 `{ batchId, listHash, imported, assignmentsCompleted, records: [{ line, id, certificateNumber }] }`.
  - **Wrong password:** 401.
  - **Each record:**
    - `how: 'imported'`, against the course's current published version;
    - signed by the importer (`recordedBy` and `recordedSignatureId`, meaning `training_recorded`);
    - the `reference` is kept as `externalNumber`.
  - **Assignments:** the latest record per person and course that counts today completes their open assignment of that course.
  - **Audit:** `training_record_imported`, per record, with `{ batchId, listHash, position, userId, courseId, version, signatureId, certificateNumber, completedOn, expiresOn, reference? }`.

**Web:** add these labels to the three dictionaries:
- the audit actions `training_file_exported`, `training_attendance_exported` and `training_record_imported`;
- the problem codes above;
- the field labels `format` and `trainingSessionId`.

Suggested flow: choose the file, then check it and show the rows with their problems (nothing is written). Import only when `problems` is 0, sending the check's `listHash`; records also need the password.

## Quality review 5 (T3, T6, T8, T13, T14, T15)

- **Expiry (T3):**
  - an assignment's `state` can be `'expired'`: an open renewal past its due day (the expiry day). `GET /training/assignments?state=expired` lists them; `state=overdue` no longer includes them. Show "Expired" in red, as non-compliant;
  - renewals have `reasons: ['renewal']`, due on the expiry day, made by the training check from `renewBeforeDays` before it (the course's own, which a new course takes from the settings when left out);
  - notifications: `training_expiring` (`data: { code, dueOn, days: 60 | 30 | 7 }`), `training_expired` (`data: { code, dueOn }`), both about the assignment; `training_overdue_digest` once a week to those who manage training (`data: { overdue, days, week }`, no record to open; link to the compliance list), also emailed weekly;
  - the settings' `renewBeforeDays` and `escalateAfterDays` now do what the page says. `complianceTarget` is for the compliance figures (Karim's T1).
- **Blended courses (T8):** `POST /training/courses/:id/complete` on a blended course answers `201 { onlinePart: { id, completedAt, signatureId }, records: recordId[] }` and completes nothing by itself (409 `already_completed` the second time). The session's sign-off makes the record only for attendees who did the online part (and passed the quiz, if any); the others' records are made when they do it (`records` in that answer). Say on the screen: "Online part done; the session completes the course."
- **Signing closes (T13):** two hours after a session's end the check sets `signingClosedAt`; signing then answers 409 `too_late`. The trainer can still sign off.
- **Certificates (T14, T15):** `status` can be `'superseded'` on `GET /training/certificates/:number` and in the certificate data (a version needing retraining was published since); the PDF says so across it. A session's PDF names its trainers.
- **The list (T6):** each person on a session's list carries `paperReference` (the sheet, when entered from paper) and `strikeReason` (when struck).
