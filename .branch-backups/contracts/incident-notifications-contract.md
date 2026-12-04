# External notifications of an incident: API contract for the screens

Spec: `docs/specs/incident-notifications.md` (PCI DSS 12.10.1). Branch
`karim/incident-notifications`. Module `incidents`.

## Who

- **Read:** `incidents.view`, and seeing the incident in full (not as its
  reporter only).
- **Keep:** `incidents.triage` over the incident's unit or handling
  department.
- **Status codes:**
  - 401 with no session;
  - 403 `missing_permission` (with `permission`);
  - 404 for an incident the caller does not see in full, or another client's.
- **The log's `mayKeep`** says whether to show the forms.

## Routes

| Route | Body | Answers |
|---|---|---|
| `GET /incidents/:id/notices` | | `Log` |
| `PUT /incidents/:id/notices/clock` | `{ suspectedAt: ISO datetime }` (not in the future) | `Log` |
| `POST /incidents/:id/notices` | `{ recipientType, name, dueHours \| dueAt (exactly one), note? }` | 201 `Log` |
| `PATCH /incidents/:id/notices/:noticeId` | `{ revision, name?, dueAt?, note?, sent?: { at, method, theirReference? }, notRequired?: { reason } }` | `Log` |
| `GET /settings/incident-notices` | | `{ defaults: [{ recipientType, name, hours }], starting }` |
| `PUT /settings/incident-notices` | `{ defaults: [...] }` (at most 20; `hours` 0 to 8760) | same |

- **The settings routes** need `settings.manage` or `incidents.triage` for
  the whole organization (the Administrator or the security officer). `starting: true` means the client still has the
  built-in defaults.
- **Field values:**
  - `recipientType`: `card_brand`, `acquirer`, `customer_bank`, `regulator`,
    `data_protection_authority` or `other`;
  - `method`: `email`, `portal`, `phone`, `letter` or `other`.

### Log

```
{ incident: { id, reference }, suspectedAt, mayKeep,
  items: [{ id, recipientType, name, dueHours|null, dueAt, status: 'pending'|'sent'|'not_required',
            sentAt|null, sentBy: { id, name }|null, method|null, theirReference|null,
            notRequiredReason|null, note|null, suggested, overdue, revision }] }
```

- **Order:** items are sorted by due time.
- **`overdue`:** pending, and the due time has passed.
- **`suspectedAt`:** defaults to when the incident was reported until it is
  set.
- **Moving the clock:** setting `suspectedAt` moves every pending entry that
  has `dueHours`. An entry given a `dueAt` keeps it.

## What happens on its own

- **Suggested entries:** when an infosec client's incident is first triaged
  to severity `death` (Critical) or as a Major incident (sentinel), the
  client's defaults are added, with `suggested: true`.
  - The built-in defaults are Acquirer 24 h, Visa 72 h, Mastercard 24 h,
    American Express 72 h, and Data protection authority 72 h.
  - The screen should prompt for bank customers: they are added by hand,
    each with its contract's hours.
- **Closed entries:** an entry that is sent or not required can't be changed
  (409 `notice_closed`).

## Errors with a code

| Status | Code | When |
|---|---|---|
| 400 | `due_required` | Neither or both of `dueHours` and `dueAt`. |
| 400 | `suspected_in_future` | |
| 400 | `sent_in_future` | |
| 400 | `sent_or_not_required` | Both given. |
| 400 | `card_number_detected` | Infosec clients: a name, note, reference or reason looks like a card number. Show the "never enter card numbers" warning beside these fields. |
| 409 | `stale_notice` | Old `revision`. |
| 409 | `notice_closed` | |

## Notification

`incident_notice_overdue` is about the incident (`incidentId`, `reference`).
It goes to the assignee and to those who triage for the whole organization,
and is emailed at once. Its wording is in `notifications.kinds`.

## PDF and export

- **PDF:** the incident PDF has an "External notifications" section for those
  who see the incident in full. It shows recipient, due time and outcome,
  never the note.
- **Export:** the full export has `incidents/notices`,
  `incidents/notice_clocks` and `settings/incident_notice_defaults`.
