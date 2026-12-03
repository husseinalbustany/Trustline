# Minute items: the records discussed — API contract for the screens

Quality review 8, should-fix 2. Branch `karim/minute-references`. Core (no module needed for the
committee side; each record type is read under its own module's rules).

## What changes for the screens

1. On the minutes editor, each item can name the incidents, investigations and risks it
   discussed (up to ten).
2. The meeting view, the minutes PDF and the committee pack show them.
3. Each incident, investigation and risk page can show "Discussed at <committee> on <date>".

## 1. Naming the records (minutes editor)

`PUT /api/v1/committees/meetings/:id/items/:itemId/records`

```json
{ "records": [{ "type": "incident", "id": "<uuid>" }, { "type": "risk", "id": "<uuid>" }], "revision": 7 }
```

- **Who:** the meeting's preparer, while the minutes are `planned` or `draft`, as for the other item routes.
- **What it does:**
  - replaces the item's list **of the records the caller reads**: send all of those each time; `[]`
    takes all of them off;
  - **keeps every record already on the item that the caller cannot read** (shown to them with
    `id: null`, `canOpen: false`), whatever the request says. The caller can neither send it back
    (it has no id for them) nor take it off. It stays in its place, and the records sent fill the
    other places in the order sent, then follow (decision of 3 Dec). Sending such a record's id
    anyway is not an error: it is kept once;
  - keeps the order sent for the records the caller reads;
  - drops duplicates;
  - returns the meeting view (as `GET /committees/meetings/:id`).
- **`type`:** `incident`, `investigation` or `risk`.
- **Errors:**

  | Status | Body | When |
  | --- | --- | --- |
  | 400 | `unknown_record` (with `type`, `id`) | The record does not exist, is of another type, or is one the caller cannot read and that is not already on the item. |
  | 400 | `too_many_records` (with `max: 10`) | More than ten records, counting the kept ones the caller cannot read. |
  | 400 | (no code) | Bad shape: unknown field, bad uuid, other `type`. |
  | 403 | `missing_permission` | A reader who does not prepare the minutes. |
  | 404 | | Meeting or item not found, or another client's. |
  | 409 | `stale_meeting` | Old `revision`. |
  | 409 | `minutes_frozen` | Sent, signed or cancelled. |

- **Picking records:** use the existing lookups, which already list only what the caller reads:
  - `GET /incidents?reference=…&page=1&pageSize=5`;
  - `GET /investigations?reference=…`;
  - `GET /risks?q=…&pageSize=5` (as the command palette does).

  A risk or investigation picker should only be offered when that module is on (`modules` in the session).
- **Privacy warning (web):** show the same privacy warning used on investigation notes next to
  the picker. The minutes are read by every committee member, and the reference (and the item's
  own text) is visible to them even when they cannot open the record. So: no patient
  identifiers in the item's text.
- **Audit:** `committee_item_records_set` on entity `committee_meeting`, details
  `{ itemId, records: [{ type, reference }] }`. The API's audit wording is in en/ar/fr; no web key
  was needed, since committee audit labels come from the API's wording, as before.

## 2. In the meeting view

`GET /api/v1/committees/meetings/:id` → each `items[]` now has:

```json
"records": [
  { "type": "incident", "id": "<uuid>", "reference": "INC-2026-00007", "canOpen": true },
  { "type": "risk", "id": null, "reference": "RSK-2026-00003", "canOpen": false }
]
```

- **`canOpen: false`:** the caller cannot open the record (or its module is off). `id` is then
  `null`, so show the reference as plain text, not a link.
- **Saved references:** each reference is saved as it was when the record was named.
- **Signed minutes:** the records are part of the content the chair signs (in the hash), and are
  frozen with the minutes. The database refuses changes once the minutes are signed or cancelled.
- **Header-only view:** the minutes view that shows only the header (a `committees.view` reader
  of unsigned minutes) still has `items: []`.

Suggested wording (web dictionaries, en/ar/fr): an item sub-heading "Records discussed" /
"السجلات التي نوقشت" / "Dossiers examinés", and a button "Add a record".

## 3. In the minutes PDF and the pack (API only, nothing for the screens)

- **Minutes PDF:** each item has a "Records discussed" heading (ar "السجلات التي نوقشت", fr
  "Dossiers examinés") with the references only.
- **Committee pack:** an organization-wide pack sent for signature now has
  `content.committeeActions.recordsDiscussed`:

  ```json
  [{ "type": "incident", "reference": "INC-…", "meeting": "CMT-…", "meetingOn": "2026-11-12" }]
  ```

  - It lists the records named in the committee's **signed** minutes of meetings held in the
    pack's month, by reference only, because pack readers may not read the records.
  - The pack PDF shows them in the "Actions from the committee" section as "Records discussed
    in the month" (Record · Meeting · Held on).
  - Packs sent earlier don't have the field, so treat it as missing or `[]`.
  - If the pack screen shows `committeeActions`, add this list under it.

## 4. "Discussed at" on each record

`GET /api/v1/committees/discussed?type=incident|investigation|risk&id=<uuid>`

```json
{ "items": [
  { "committee": { "id": "…", "code": "quality", "name": { "en": "Quality committee" } },
    "meeting": { "id": "…", "reference": "CMT-2026-00004", "meetingOn": "2026-12-01" },
    "item": { "id": "…", "position": 2, "title": { "en": "Falls" } } }
] }
```

- **What it lists:** only **signed** minutes, and only those of committees the caller reads
  (`committees.view`, `committees.manage` or membership). Newest meeting first.
- **Committee name:** as signed. Show it with `pick()`.
- **404:** the caller cannot read the record (or it does not exist, is another client's, or its
  module is off).
- **Empty `items`:** the caller reads the record but no committee that discussed it. Hide the
  block then.
- **400:** bad `type`, bad `id`, or an extra query field.
- **Display:** "Discussed at {committee} on {date}", linking the meeting to
  `/committees/meetings/:id`. One line per item, so the same meeting can appear twice if two of
  its items named the record. Suggested wording (en/ar/fr):
  - en: "Discussed at {committee} on {date}";
  - ar: "نوقش في {committee} بتاريخ {date}";
  - fr: "Examiné en {committee} le {date}".

## Data

- **Table:** `committee_item_records`. It has tenant-safe composite foreign keys to the item,
  incident, investigation, risk and user, RLS `tenant_isolation`, and grants SELECT, INSERT,
  DELETE to `trustline_app`.
- **Freeze:** the `committee_item_records_fixed` trigger (`committee_minutes_open()`) freezes it
  with the minutes.
- **Migration:** `apps/api/drizzle/0122_committee_item_records.sql` (written by hand, safe to
  re-run; numbered and registered in `meta/_journal.json`).
- **Export:** `committees/item_records`.
- **Removing an item** removes its records.

## Kept records the caller cannot read (3 Dec)

A preparer may not read every record already named on an item: the
Quality officer named a D1 incident, and the chair, who reads D2 only,
prepares the minutes. Such a record comes back with `id: null`.

- **Screen:**
  - show it as a fixed, unremovable chip with its reference and "You
    cannot open this record";
  - send only the records the caller can open (`id` not null);
  - the response shows the full list, the kept ones included.
- **API:** `PUT …/records` keeps it in its place whatever is sent. Only
  someone who reads it can take it off.
- **Tests:**
  - `test/committees-records-reach.e2e-spec.ts`: "a preparer who cannot
    read a record already named keeps it";
  - `test/committees-records.e2e-spec.ts`: the chair's rewrite now keeps
    all three.

## A record whose module the client no longer has (security review 32, L1)

Nobody can open such a record: its module is off. Normally a record the
caller cannot open is kept whatever they send. For this one, a preparer
with `committees.manage` for the whole organization (the Quality officer)
decides:
- **sent:** it is kept;
- **not sent:** it is taken off. The audit entry
  (`committee_item_records_set`) lists it under `takenOffUnavailable` (type
  and reference).

Any other preparer keeps it, as before.

**Screen:** in the meeting view, such a record comes, for a
whole-organization preparer while the minutes are planned or draft, as
`{ type, id, reference, canOpen: false, removable: true }`, **with its id**
(3 Dec). So the screen treats it like any other chip:
- sending it back keeps it;
- leaving it out (its remove button) takes it off.

It still cannot be opened: no link. Everyone else gets such a record as
`{ type, id: null, reference, canOpen: false }`, a fixed chip, kept
whatever they send.

Test: `apps/api/test/committees-records-module-off.e2e-spec.ts`.
