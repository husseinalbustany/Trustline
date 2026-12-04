# Third-party service providers: API contract for the screens

Spec: `docs/specs/third-party-providers.md` (PCI DSS 12.8). Branch `karim/tpsp`.

## Module and permissions

- **Module:** a new module, `providers` ("Third-party providers"). It is in
  `MODULES`, in the Complete plan, and in `everything`, the plan of every
  client that existed before plans, which by definition holds every
  module.
- **Web config:** add `providers` to `apps/web/src/config/modules.ts`
  (`moduleCodes`, `moduleRules: { built: true, requiresAnyOf: [] }`). Add a
  menu item with `module: "providers"`.
- **Permissions:**
  - `providers.view` reads the register. It is held by Administrator,
    Quality officer and External reviewer.
  - `providers.manage` keeps the register. It is held by Administrator and
    Quality officer.
  - Both count only when held for the whole organization. Show the register
    only to `providers.view` (and `.manage` for the forms).
- **Owner access:** a provider's **owner** may open that provider's page
  (read only) without `providers.view`, because they receive its reminders.
- **Status codes:**
  - 401 with no session;
  - 403 `missing_permission` (with `permission`);
  - 404 for another client's provider, a bad id, or the module being off.

## Routes (`/api/v1/providers`)

| Route | Who | Body / query | Answers |
|---|---|---|---|
| `GET /providers` | view | `?status=onboarding\|active\|ended&q=&page=` | `{ total, page, pageSize: 20, items: [ListItem] }` |
| `GET /providers/:id` | view, or its owner | | `Provider` |
| `POST /providers` | manage | `CreateBody` | 201 `Provider` |
| `PATCH /providers/:id` | manage | `UpdateBody` (with `revision`) | `Provider` |
| `POST /providers/:id/end` | manage | `{ endedOn: day, reason: {lang}, revision }` | `Provider` |
| `PUT /providers/:id/responsibilities` | manage | `{ lines: [{ requirement: '1'..'12', responsibility, note?: {lang} }], revision }` | `Provider` |
| `POST /providers/:id/reviews` | manage | `{ reviewedOn: day, outcome, aocDate?: day, aocExpiresOn?: day, note?: {lang}, revision }` | 201 `Provider` |

### Field values

- **`accountData`:** `handles` (stores, processes or transmits account data)
  or `could_affect` (could affect its security).
- **`status`:** `onboarding`, `active` or `ended`. Create and update accept
  `onboarding` or `active`; ending is its own route.
- **`compliance`:** `aoc` (has an Attestation of Compliance),
  `in_client_assessment` (covered by the client's own assessment) or
  `not_assessed`.
- **`responsibility`:** `provider`, `client`, `shared` or `not_applicable`.
- **`outcome`:** `compliant`, `not_compliant` or `no_evidence`.

### CreateBody

- **Required:**
  - `name` and `services`: per-language text, checked against the client's
    languages;
  - `accountData`;
  - `ownerId`: an active member of staff.
- **Optional:**
  - `status`: default `onboarding`;
  - `dueDiligenceOn`, `dueDiligenceNote`;
  - `writtenAcknowledgement`: default false;
  - `agreementSignedOn`, `agreementReference` (text, at most 200 characters);
  - `compliance`: default `not_assessed`;
  - `aocDate`, `aocExpiresOn`, `nextReviewOn`.

### UpdateBody

Any of those fields, plus `revision`.

### What the API fills in

- With `compliance: 'aoc'`, an `aocDate` with no `aocExpiresOn` gets an
  expiry one year later.
- Changing away from `aoc` clears both AOC dates.
- A provider created `active`, or moved to `active`, gets `nextReviewOn` one
  year from today unless one is given.
- A review sets `nextReviewOn` one year after `reviewedOn`. If an `aocDate` is
  given, the provider becomes `compliance: 'aoc'` with the new dates.
- Reviews can't be edited or deleted.

### Provider (as returned)

```
{ id, reference: 'TPP-2026-00001', name, services, accountData, status,
  owner: { id, name }, dueDiligenceOn, dueDiligenceNote,
  writtenAcknowledgement, agreementSignedOn, agreementReference,
  compliance, aocDate, aocExpiresOn, nextReviewOn,
  ended: { on, reason } | null,
  standing: { aoc: 'ok'|'due'|'past'|null, review: 'ok'|'due'|'past'|null },
  responsibilities: [{ requirement: '1'..'12', responsibility|null, note }],
  reviews: [{ id, reviewedOn, outcome, aocDate, aocExpiresOn, note, reviewedBy: { id, name }, recordedAt }],
  createdAt, revision }
```

- **`standing`:**
  - `due` means within 30 days;
  - `past` means the AOC expired (on or before today) or the review is
    overdue (the review day has passed);
  - `null` when there is no date, or the provider has ended.
- **`responsibilities`:** always 12 lines. `null` means "not stated".

### ListItem

```
{ id, reference, name, status, accountData, compliance, aocExpiresOn, nextReviewOn, owner: { id, name }, standing }
```

The list is ordered by reference. `q` searches the reference and the name.

## Errors with a code

| Status | Code | When |
|---|---|---|
| 400 | `language_mismatch` | Text not in the client's languages. |
| 400 | `unknown_owner` | Owner is not an active member of staff. |
| 400 | `aoc_without_attestation` | AOC dates given without `compliance: 'aoc'`. |
| 400 | `aoc_expires_before` | Expiry not after the AOC date (`field: 'aocExpiresOn'`). |
| 400 | `duplicate_requirement` | The same requirement twice in the matrix. |
| 400 | `review_in_future` | `field: 'reviewedOn'`. |
| 400 | `aoc_date_required` | A review with an expiry but no AOC date. |
| 409 | `stale_provider` | Old `revision`. |
| 409 | `provider_ended` | Any change to an ended provider. |
| 409 | `already_active` | Moving an active provider back to onboarding. |

Any other bad shape is 400 with no code.

## Notifications (`notifications.kinds.*` in the web dictionaries)

All four carry `data: { providerId, reference, day }`. Link them to
`/providers/:providerId`.

| Kind | When | Where it goes |
|---|---|---|
| `provider_aoc_expiring` | AOC expires within 30 days (`day` = expiry) | In-app, and the morning digest's "providers" section |
| `provider_aoc_expired` | AOC expired (`day` = expiry) | In-app, and email at once |
| `provider_review_due` | Review due within 30 days (`day` = review day) | In-app, and the digest |
| `provider_review_overdue` | Review day passed (`day` = review day) | In-app, and email at once |

Suggested wording (en):

- "The Attestation of Compliance of {reference} expires on {day}."
- "The Attestation of Compliance of {reference} expired on {day}."
- "The yearly review of {reference} is due on {day}."
- "The yearly review of {reference} was due on {day}."

## Audit

Actions, in area `providers` and entity `provider`:

- `provider_created`
- `provider_updated` (the names of the changed fields)
- `provider_ended`
- `provider_responsibilities_set`
- `provider_reviewed`

The API words them in en/ar/fr.

## Choosing the owner

`GET /people?for=provider` is the people picker for a provider's owner. It
needs `providers.manage` (403 `missing_permission` otherwise). It returns any
active member of staff of the client and takes the same filters as the other
purposes (`q`, `unitId`, `role`, `jobRoleId`, `page`).
