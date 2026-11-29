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
