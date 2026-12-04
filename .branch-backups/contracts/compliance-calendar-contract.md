# Compliance calendar: API contract, for the screens

Spec: `docs/specs/compliance-calendar.md`. Branch `compliance-calendar`
(Hadi, 4 Dec). Module `compliance`: every route answers as if it did not
exist without it. All routes are under `/api/v1`.

## Who

| Who | What they can do |
|---|---|
| `compliance.view`, for the whole organization | Read every check and its history. The Administrator, Quality officer (Information security officer) and External reviewer have it. |
| `compliance.manage`, for the whole organization | Add, change and end checks, and see the starter checks. The Administrator and Quality officer have it. |
| A check's **performer** | Reads the check; records each occurrence's result. |
| A check's **reviewer** | Reads the check; signs each occurrence once performed. Never the performer. |
| Anyone else | 404 on a check, and an empty list. |

## Routes

### `GET /compliance/starters`

Needs `compliance.manage` (403 otherwise).

```ts
{ items: { code: string; title: Localized; description: Localized; requirements: string[]; frequencyMonths: number }[] }
```

An information-security client gets fifteen items (`operational_review`,
`scope_confirmation`, …, and from quality review 10 `segmentation_test`,
`penetration_tests`, `awareness_review`, `charter_review`,
`ir_team_training`); a hospital gets none. Use one to pre-fill the
"New check" form, then send its `starterCode`.

### `GET /compliance/checks?status=&state=&mine=&q=&page=`

- `status`: `active` | `ended`.
- `state`:
  - `due`: an unperformed occurrence due within 14 days;
  - `overdue`: an unperformed occurrence whose due day has passed;
  - `awaiting_review`: performed, waiting for the signature.
- `mine=true`: checks the caller performs or reviews. Without
  `compliance.view` this is always the case.
- `q`: reference or title.
- `page`: 20 a page.

```ts
{
  items: {
    id: string; reference: string; title: Localized; requirements: string[]; starterCode: string | null;
    frequencyMonths: number; performer: { id: string; name: Localized }; reviewer: { id: string; name: Localized };
    nextDueOn: string | null; overdue: boolean; active: boolean; revision: number;
    current: { status: 'open' | 'performed'; dueOn: string } | null;   // the occurrence not yet signed
  }[];
  total: number; page: number; pageSize: 20;
}
```

Sorted by `nextDueOn` (empty last), then reference.

### `GET /compliance/checks/:id`

The list item's fields, plus:

```ts
{
  description: Localized | null; createdAt: string; endedAt: string | null; endedReason: Localized | null;
  occurrences: {                       // newest due day first: the history
    id: string; dueOn: string; status: 'open' | 'performed' | 'signed'; overdue: boolean;
    result: 'done' | 'done_with_issues' | 'not_done' | null; note: Localized | null; evidenceReference: string | null;
    performedBy: { id: string; name: Localized } | null; performedAt: string | null;
    reviewedBy: { id: string; name: Localized } | null; reviewedAt: string | null; reviewNote: Localized | null;
    signature: { id: string; signedAt: string; contentHash: string } | null;
    mayPerform: boolean;               // the caller is the performer, and it is not signed
    maySign: boolean;                  // the caller is the reviewer, it is performed, and they did not perform it
  }[];
  you: { manages: boolean; performs: boolean; reviews: boolean };
}
```

### `POST /compliance/checks` (`compliance.manage`)

```ts
{ title: Localized; description?: Localized; requirements?: string[];   // "12.4.2", "A3.2.1"; at most 20
  frequencyMonths: number;             // 1 to 60
  performerId: string; reviewerId: string; firstDueOn: string;          // yyyy-mm-dd
  starterCode?: string }
```

Answers 201 with the check, which has one open occurrence due on
`firstDueOn`.

| Answer | When |
|---|---|
| 400 `reviewer_is_performer` | The performer and reviewer are the same person. |
| 400 `reviewer_not_compliance_manager` | The reviewer named (on create, or when changed) does not hold `compliance.manage` for the whole organization (12.4.2.1; quality review 10). Wording: `compliance.errors.reviewer_not_compliance_manager`. Pick reviewers from `GET /people?for=compliance_reviewer`, which lists only those who qualify; performers stay on `for=compliance`. |
| 400 `unknown_person` | The performer or reviewer is not an active member of staff. |
| 400 `unknown_starter` | No such starter check for this client. |
| 400 `language_mismatch` | Text in a language the client does not use. |
| 400 `card_number_detected` | Infosec client, and the text holds a card number. |
| 400 | Bad shape. |

### `PATCH /compliance/checks/:id` (`compliance.manage`)

```ts
{ revision: number; title?; description?; requirements?; frequencyMonths?; performerId?; reviewerId?;
  nextDueOn?: string }   // moves the open occurrence, while not performed
```

| Answer | When |
|---|---|
| 409 `stale_check` | The revision is not the current one. |
| 409 `check_ended` | The check has ended. |
| 409 `occurrence_performed` | `nextDueOn` sent once the occurrence was performed. |
| 400 | As for create. |

### `POST /compliance/checks/:id/end` (`compliance.manage`)

Body: `{ reason: Localized; revision: number }`. No new occurrence after
this. An open one can still be completed.

### `POST /compliance/occurrences/:id/perform` (the performer)

```ts
{ result: 'done' | 'done_with_issues' | 'not_done'; note?: Localized; evidenceReference?: string | null }   // 1 to 500 characters
```

Answers 200 with the check. It may be sent again until the occurrence is
signed.

| Answer | When |
|---|---|
| 403 `not_performer` | The caller is not the check's performer. |
| 409 `occurrence_signed` | The occurrence is already signed. |
| 404 | Not readable, or another client's. |

### `POST /compliance/occurrences/:id/sign` (the reviewer)

Body: `{ password: string; performedAt: string; reviewNote?: Localized }`.

`performedAt` is **required** (security review 36, L1). Send the
occurrence's `performedAt` exactly as the check gave it when the reviewer
read the result. If the performer records the result again in the
meantime, the answer is 409 `occurrence_changed`. Then reload the check,
show the new result, and let the reviewer sign again.

On success, 200 with the check:
- the occurrence is `signed`, with its signature, and is final;
- the next occurrence is due `frequencyMonths` after this one's due day;
- the check's `nextDueOn` is that day, or null if the check has ended.

| Answer | When |
|---|---|
| 403 `not_reviewer` | The caller is not the check's reviewer. |
| 403 `same_person` | The reviewer is the one who recorded the result (people changed since). |
| 409 `not_performed` | Not performed yet. |
| 409 `occurrence_signed` | Already signed. |
| 409 `occurrence_changed` | The result was recorded again since the reviewer read it (wording: `compliance.errors.occurrence_changed`). |
| 400 | `performedAt` missing or not a date-time. |
| 401 / 423 | Wrong password or locked, as for other signatures. |

## Notifications (in Trustline; email later)

Each kind has `data: { checkId, occurrenceId, reference, dueOn }`, and is
sent once per occurrence. Link to `/compliance/checks/{checkId}`.

| Kind | Sent to | When |
|---|---|---|
| `control_check_due` | the performer | due within 14 days |
| `control_check_overdue` | the performer and those who manage compliance | due day passed, not performed |
| `control_check_review_due` | the reviewer | performed |

## Wording already in the dictionaries

- `moduleNames.compliance`;
- `admin.permissions["compliance.view" | "compliance.manage"]`;
- `audit.areas.compliance`;
- `audit.actions.control_check_*`;
- `notifications.kinds.control_check_*`.

**Still needed from the screens:** the nav item, the screens' own wording,
and the error codes above.

## Suggested screens

- **Compliance calendar:** the list, with quick filters (Overdue, Due
  soon, Waiting for review, Mine).
- **A check:**
  - its details, and its people ("Performed by … · Reviewed by …,
    independently");
  - the current occurrence, with **Record the result** (performer) or
    **Review and sign** (reviewer, password);
  - the history of signed occurrences.
- **New check:** "Start from a suggested check" (starters) or blank.
