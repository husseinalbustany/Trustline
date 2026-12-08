# Committees: meetings, decisions and actions

Status: specified 1 December 2026 (Ziad). The recommendations below are
taken as decided, on the owner's request. This is the "later" part of P1
from quality review 4: it builds on committee packs
(`reports-and-measures.md`, "Committee packs") and on the shared actions
engine (`actions.md`).

## Why

A quality, safety or risk committee meets, takes a pack, discusses its
items and decides. A surveyor then asks three things:
- the signed minutes;
- what each decision led to;
- whether those actions were done.

Today, Trustline shows the pack and the chair's signature that the pack
was presented. The meeting, its decisions and what came of them are kept
on paper or in someone's mailbox.

## Words used here

- **Committee:** one of the organization's committees (`committees`).
  - Its **members** are the active holders of its member role, granted for the whole organization.
  - Its **chair** is a holder of its chair role, granted the same way.
  - This is how the risk module and packs already read membership.
- **Meeting:** one sitting of a committee on a day.
  - It has a reference, `CMT-2026-00004`.
  - It has its attendees, and the pack presented, if any.
- **Minutes:** the meeting's items, in order. Each item has a title, the discussion and the decision (none for an item noted only).
- **Action arising:** an action of the shared engine, with source `committee`, linked to the meeting and to the item whose decision called for it.
- **Matters arising:** the actions arising from the committee's *earlier* meetings that are still open (overdue ones first).

## Decisions taken (recommended, accepted)

1. **Committees are their own area (`committees/`) in the core module.** A client without risk management can still keep committees.
   - The risk module goes on escalating to them.
   - Committee packs go on being presented to them.
   - The risk settings' committee routes stay as they are and change the same rows.
2. **Permissions** are two new ones, both core and both for the whole organization only:
   - **`committees.view`:** read every committee, its meetings, signed minutes and actions. It is read-only, so the External reviewer may hold it: surveyors read committee minutes.
   - **`committees.manage`:** keep the committees and prepare any committee's meetings. This is the secretary's right. Built-in: the Quality officer and the Administrator.

   Without either permission:
   - a committee's **members** read their own committee;
   - its **chair** also prepares its meetings and signs its minutes.

   Anyone else gets 404, as with any record they may not read.
3. **A meeting** has:
   - a day, and a place (per language, optional);
   - its **attendees**, chosen from the members, each `present` or `apologies`. People who are not members are refused, and so is anyone already switched off;
   - the **pack presented**: optional, an issued pack of that committee;
   - the **minutes items**.

   It is `planned`, then `draft` (minutes being written, from the day of the meeting), then `awaiting_signature`, then `signed`. It can be `cancelled` before it is signed, with a reason.
4. **Minutes items** are structured: a title, the discussion and the decision, each written per language and checked against the client's languages. The decision is optional: an item may be noted only.
   - An item may list **proposed actions**: a title, an owner (any active staff), a due day, and optionally a unit.
   - An item may name the **records it discussed** (quality review 8, should-fix 2): up to ten incidents, investigations and risks, by reference, chosen among the records its preparer reads.
     - They are part of what the chair signs and are frozen with the minutes.
     - A reader of the minutes who cannot open a record sees its reference only, in the minutes, their PDF and the pack.
     - Each record shows "Discussed at <committee> on <date>" for the signed minutes that name it, to those who read both the record and the committee.
5. **The chair signs the minutes**, using the approvals area's signature service. The chair re-enters their password and the signature meaning is `committee_minutes_signed`.
   - **Sending:** the minutes are sent to one chair (a holder of the chair role). This fixes their content and its hash, as packs do. Sending them back to draft clears the hash.
   - **What the chair signs:**
     - the committee;
     - the day;
     - the attendees;
     - the pack presented and its fingerprint;
     - the matters arising as they stood;
     - every item, with its decision;
     - its proposed actions.
   - **409 `content_changed`** if the hash the chair saw is not the one fixed.
   - **After signing nothing changes.** The application cannot update or delete the meeting's attendees, items or proposed actions, and the database refuses it too. A mistake is put right by an item in a later meeting's minutes.
6. **Actions are created when the minutes are signed.** They are made by the engine, one per proposed action, with source `committee`, linked to the meeting and the item.
   - Owners are told then (the engine's `action_assigned`). An unsigned decision is not yet a decision.
   - After signing, a manager of the committee may still add an action to a signed item. It is shown as "added after the minutes were signed".
   - **The engine's rules for this source:**
     - the source record is the meeting: its reference, no unit, and the chair who signed as its owner;
     - managers are the holders of the chair role and of `committees.manage`;
     - `serious` is false;
     - the module is `core`.
   - **The source is named by one constant** (`COMMITTEE_ACTION_SOURCE`) until the engine's `committee` source is committed.
7. **Matters arising** are the open actions of the committee's earlier meetings: overdue first, then by due day.
   - The committee page shows them live.
   - A meeting shows them live until its minutes are sent, then as they stood when sent, and that list is part of what is signed.
8. **The pack gets a section, "Actions from the committee".** It is computed when the pack is sent to its chair, since that is when the committee is named, for that committee. It gives:
   - the open and the overdue actions arising, as counts as at that moment;
   - the overdue ones listed with their reference, title, owner and due day;
   - the actions completed in the pack's month.

   It is part of the pack's fingerprint. A pack sent before this was built has no such section.
9. **Notifications** (core, in-app and by email, never with the minutes' text):
   - **`committee_meeting_scheduled`:** to the members, when a meeting is planned or its day changes;
   - **`committee_meeting_tomorrow`:** to the members, the day before. It includes the number of matters arising;
   - **`committee_minutes_to_sign`:** to the chair it is sent to;
   - **`committee_minutes_signed`:** to the attendees who were present.

   Owners of actions are told by the engine.
10. **A PDF of the signed minutes** comes from the shared renderer. It is A4 portrait, in one of the client's languages.
    - **Content:** the committee, the day and place, the attendees and apologies, the pack presented, the matters arising as signed, then each item with its discussion, decision and actions (reference, title, owner and due day).
    - **Sign-off:** the chair, the time and the fingerprint.
    - **Footer:** page x of y.
    - The PDF exists only for signed minutes (409 `not_signed`), and each one is audited.
11. **Audit:** every change to a meeting, its attendees, items and proposed actions, and its sending, signing and cancelling, is audited in the same transaction. The actions are audited by the engine.
12. **Export coverage:** the new tables join the full data export.

## API outline (`/api/v1/committees`, `@ForModule('core')`)

| Route | Who | Notes |
| --- | --- | --- |
| `GET /committees` | any staff | those the caller reads |
| `GET /committees/:id` | reader of it | members by role (chair, members), its packs, escalated risks (when risks is on and the caller reads them), meetings, open actions, matters arising |
| `POST /committees`, `PATCH /committees/:id` | `committees.manage` | as the risk settings do |
| `GET /committees/:id/meetings`, `POST /committees/:id/meetings` | reader; preparer | `{ meetingOn, startsAtTime?, place?, packId? }` (`startsAtTime`: `HH:mm` on the client's clock, or null) |
| `GET /committees/meetings/:id` | reader | the meeting, minutes, matters arising, actions |
| `PATCH /committees/meetings/:id` | preparer | day, time of day, place, pack, `revision` |
| `PUT /committees/meetings/:id/attendees` | preparer | `{ attendees: [{ userId, status }], revision }` |
| `POST /committees/meetings/:id/items`, `PATCH …/items/:itemId`, `DELETE …/items/:itemId`, `PUT …/items/order` | preparer | per-language text, `revision` |
| `PUT /committees/meetings/:id/items/:itemId/actions` | preparer | the proposed actions |
| `PUT /committees/meetings/:id/items/:itemId/records` | preparer | `{ records: [{ type, id }], revision }` |
| `GET /committees/discussed?type=&id=` | reader of the record | the signed minutes that name it, of committees the caller reads |
| `POST /committees/meetings/:id/send` | preparer | `{ chairId, revision }` |
| `POST /committees/meetings/:id/return` | preparer, chair | back to draft |
| `POST /committees/meetings/:id/sign` | the chair it was sent to | `{ password, contentHash }` |
| `POST /committees/meetings/:id/cancel` | preparer | `{ reason, revision }` |
| `POST /committees/meetings/:id/items/:itemId/actions` | manager of the committee | after signing; through the engine |
| `GET /committees/meetings/:id/minutes.pdf` | reader | `locale?` |

## Data outline

- **`committee_meetings`:**
  - `reference`, `committee_id`, `meeting_on`, `starts_at_time` (optional: a time with no zone, on the client's clock), `place`, `pack_id`, `status`;
  - `chair_id` (sent to), `content_hash`, `content_salt`, `sent_at`, `sent_by`;
  - `signature_id`, `signed_at`, `signed_content` (what was signed, with matters arising);
  - `cancelled_reason`, `revision`, `created_by`, the times.
- **`committee_meeting_attendees`:** `meeting_id`, `user_id`, `status` (`present`, `apologies`).
- **`committee_minute_items`:** `meeting_id`, `position`, `title`, `discussion`, `decision`.
- **`committee_item_records`:** `meeting_id`, `item_id`, `position`, `record_type`, one of `incident_id`, `investigation_id`, `risk_id`, and the `reference` when named.
- **`committee_proposed_actions`:** `item_id`, `position`, `title`, `description`, `owner_id`, `due_on`, `org_unit_id`, and `action_id` (set at signing).
- **On `actions`:** `committee_meeting_id` and `committee_item_id`, as an assessment's action names its row (the engine's change).

Every table has `tenant_id` and the tenant isolation policy. Once a meeting is signed, a trigger refuses changes to its attendees, items and proposed actions, and to the signed columns.

## Built (1 December 2026)

- **As specified, with these differences:**
  - Committees are created and edited under `/committees` (`POST /committees`, `PATCH /committees/:id`, `committees.manage`). The risk settings' routes still work, and both follow the same rule: naming a member or chair role needs `committees.manage`, and never a role the caller holds (security review 27, M1).
  - "Matters arising" on the committee page is the same list as its open actions.
- **Quality review 6 (1 December 2026):**
  - **C1, minutes that stall.**
    - Minutes not sent `minutes_due_days` after the meeting (14 by default) are reminded to whoever planned the meeting, or to those who keep committees if that person has left (`committee_minutes_not_sent`).
    - Minutes not signed `signature_due_days` after sending (7 by default) are reminded to the chair (`committee_minutes_signature_due`).
    - Each reminder is sent once per meeting and day.
    - Sending back needs a comment. It is kept on the meeting, shown to those who prepare and to the chair, and never written to the audit trail. Whoever sent the minutes is told (`committee_minutes_returned`).
  - **C2, attendance.**
    - Members are `present`, `apologies` or `absent`.
    - "In attendance" lists staff who are not members, or people from outside by name.
    - A committee may set a quorum. The meeting shows the members present against it, and the quorum asked when the minutes were sent is kept with them and signed.
    - "Prepared by" is whoever sent the minutes (before that, whoever planned the meeting).
  - **C3, names as signed.**
    - The signed content holds the names of the committee and of everyone the minutes name. The meeting keeps what was signed (`signed_content`, without the salt), and signed minutes show and print those names.
    - The PDF says how many actions were added after signing, and uses the screen's status words ("Effectiveness checked").
  - **C4:** the committee page lists `allActions`, every action it decided, whatever its status. The tracker filters by `committeeId`.
  - **C5:**
    - A committee may meet `monthly`, `bimonthly`, `quarterly`, `half_yearly` or `yearly`.
    - Its page shows the last meeting, the day the next was due by, and `notMet` once that day has passed.
    - Those who keep committees, and its chairs, are told once per day it fell due (`committee_not_met`).
- **Migrations:**
  - 0104: the tables, the freeze triggers, the notification kinds and the grants for the built-in roles;
  - 0107: a signature's subject may be `committee_meeting`;
  - 0109: security review 27's database guards;
  - 0113: quality review 6;
  - `drizzle/pending/committee_item_records.sql`: the records an item discussed (quality review 8, should-fix 2), to be numbered.
- **The actions engine:**
  - source `committee`, module `core`, so a source rule's `module` may now be `core`;
  - the meeting is the source record, with the item as `rowId`.
- **Tests:**
  - `apps/api/test/committees.e2e-spec.ts`;
  - `committees-keeping`, `committees-security-27`, `committees-screens`, `committees-quality-6`, `committees-records`;
  - `src/committees/minutes-pdf.spec.ts`.
