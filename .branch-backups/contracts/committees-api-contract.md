# Committees API contract (built, 1 December 2026, Ziad)

The spec is `docs/specs/committees.md`. The routes are built and tested (`apps/api/test/committees.e2e-spec.ts`).

All routes are under `/api/v1/committees`, are core, and need a session:
- no session: 401;
- a committee or meeting the caller does not read, including another client's: 404;
- an unknown body key, or a value that is not valid: 400.

Text a client writes is `Localized` (`{ en?, ar?, fr? }`). Text in a language the client does not use, or a title without the client's default language, is 400 `language_mismatch`.

## Who may do what

- **`committees.view`** (new): read every committee. Built in for the External reviewer.
- **`committees.manage`** (new): prepare any committee's meetings. Built in for the Quality officer and the Administrator.
- **A member** (holds the committee's member role or chair role, for the whole organization) reads their committee.
- **A chair** (holds its chair role) also prepares its meetings, is the one minutes are sent to, and signs them.

**Keeping the committees themselves** (code, name, roles) is still `POST/PATCH /api/v1/risks/settings/committees`, with `risks.manage`. The `/committees` routes to create and edit committees from the draft contract are not built.

## Reading

### `GET /committees`

```
{ items: [{ id, code, name, active, role: 'chair'|'member'|'reader', openActions, overdueActions, nextMeeting: { id, meetingOn } | null }] }
```

### `GET /committees/:id`

```
{ committee: { id, code, name, active, revision },
  members: { chairs: [{ id, name }], members: [{ id, name }] },     // name is Localized
  you: { reads: true, prepares, chairs },
  packs: [{ id, number, month, status: 'issued', meetingOn }],       // issued packs presented to it, newest first
  escalatedRisks: [{ id, reference, title, band, escalatedAt, lastReviewedOn }] | null,  // null: no risks module, or the caller is neither a member nor holds risks.view for the whole organization
  meetings: [{ id, reference, meetingOn, status }],                  // newest first
  openActions: [ActionArising],                                      // open, from signed minutes, overdue first, then by due day
  mattersArising: [ActionArising] }                                  // the same list
```

### `ActionArising`

```
{ id, reference, title, owner: { id, name }, dueOn, status: 'open'|'in_progress'|'completed'|'verified'|'cancelled', overdue, completedAt,
  meeting: { id, reference, meetingOn }, item: { id, title } | null, addedAfterSigning }
```
Each action is an action of the shared engine (source `committee`). Open it through the actions screens as usual.

## Meetings

### `POST /committees/:id/meetings { meetingOn, place?, packId? }`

- Answers 201 with a Meeting.
- **Who:** a preparer. A reader who is not one gets 403.
- **Refusals:**
  - an inactive committee: 409 `committee_inactive`;
  - `packId` that is not an issued pack of this committee: 400 `unknown_pack`.
- **Effect:** the members are told (`committee_meeting_scheduled`).

`GET /committees/:id/meetings` answers `{ items: [{ id, reference, meetingOn, status }] }`.

### `GET /committees/meetings/:id`: a Meeting

```
{ id, reference /* CMT-2026-00004 */, committee: { id, code, name }, meetingOn, place,
  status: 'planned'|'draft'|'awaiting_signature'|'signed'|'cancelled',
  pack: { id, number, month /* YYYY-MM */, contentHash } | null,
  attendees: [{ id, name, status: 'present'|'apologies' }],
  items: [{ id, position, title, discussion, decision,
            proposedActions: [{ id, title, description, owner: { id, name }, dueOn, orgUnitId, strength, action: { id, reference } | null }],
            actions: [ActionArising] }],          // once signed: this item's actions, including ones added later
  mattersArising: [ActionArising],                // open actions of earlier signed meetings; kept as they stood once sent
  chair: { id, name } | null, contentHash, sentAt,
  signedBy: { id, name } | null, signedAt, signatureId,
  cancelled: { at, reason } | null,
  you: { prepares, signs, addsActions },
  revision }
```

### Changing a meeting

Each change below takes `revision` and answers with the Meeting:
- a stale revision: 409 `stale_meeting`;
- a meeting that is no longer `planned` or `draft`: 409 `minutes_frozen`;
- a reader who does not prepare: 403.

The first change to the minutes moves a `planned` meeting to `draft`.

- `PATCH /committees/meetings/:id { meetingOn?, place?, packId?, revision }`. A new day tells the members again.
- `PUT /committees/meetings/:id/attendees { attendees: [{ userId, status }], revision }` replaces the list.
  - 400 `not_a_member` (with `userIds`);
  - 400 `duplicate_attendee`.
- `POST /committees/meetings/:id/items { title, discussion?, decision?, revision }` answers 201.
- `PATCH /committees/meetings/:id/items/:itemId { title?, discussion?, decision?, revision }`. Setting `decision: null` also removes that item's proposed actions.
- `DELETE /committees/meetings/:id/items/:itemId?revision=N`.
- `PUT /committees/meetings/:id/items/order { itemIds, revision }`. The list must name every item: 400 `items_mismatch`.
- `PUT /committees/meetings/:id/items/:itemId/actions { actions: [{ title, description?, ownerId, dueOn, orgUnitId?, strength? }], revision }` replaces that item's proposed actions.
  - `strength` is `stronger`, `intermediate` (the default) or `weaker`.
  - **Refusals:** 400 `no_decision`, `due_in_past`, `unknown_owner`, `unknown_unit`.

Limits:
- titles: 300 characters;
- discussion: 8000;
- decision: 4000;
- an action's description: 4000;
- place: 200.

### Signing

- `POST /committees/meetings/:id/send { chairId, revision }` answers 200 with the Meeting, now `awaiting_signature`, with `contentHash`. The matters arising are kept as they stand.
  - **Refusals:**
    - 409 `meeting_not_held` (the day is in the future);
    - 400 `chair_not_eligible` (not active staff holding the chair role);
    - 409 `no_items`;
    - 409 `no_attendees` (nobody present).
  - The chair is told (`committee_minutes_to_sign`, which is also emailed).
- `POST /committees/meetings/:id/return { revision }` answers 200 and puts the meeting back to `draft`. A preparer, or the chair it was sent to, may do it. If the meeting is not awaiting a signature: 409 `not_awaiting_signature`.
- `POST /committees/meetings/:id/sign { password, contentHash }` answers 200. Only the chair it was sent to may sign.
  - **Refusals:**
    - another user: 403 `not_the_chair`;
    - a wrong password: 401;
    - a hash that no longer matches: 409 `content_changed`;
    - a chair who has lost the chair role: 403 `chair_not_eligible`;
    - a due day that has passed since sending: 400 `due_in_past` (send it back and change the day).
  - **Effects:**
    - every proposed action is created through the engine, and its owner is told (`action_assigned`);
    - those present are told (`committee_minutes_signed`);
    - after this, nothing of the meeting changes.
- `POST /committees/meetings/:id/cancel { reason, revision }` answers 200. It works before signing only; otherwise 409 `minutes_frozen`.
- `POST /committees/meetings/:id/items/:itemId/actions { title, description?, ownerId, dueOn, orgUnitId?, strength? }` answers 201 with an ActionArising (`addedAfterSigning: true`).
  - The minutes must be signed: 409 `not_signed`.
  - A preparer only.
- `GET /committees/meetings/:id/minutes.pdf?locale=` answers `application/pdf`, with `Content-Disposition: attachment; filename="<reference>-<locale>.pdf"`, `Cache-Control: no-store` and `X-Content-SHA256`.
  - **Refusals:** 409 `not_signed`; 400 `language_mismatch` (field `locale`); 503 `pdf_*`, as other PDFs.
  - **Audit:** `committee_minutes_printed`.

## The pack's section

When a pack is sent to its chair, its `content.committeeActions` is set for the committee named. It is part of what the chair signs:
```
{ asAt, open, overdue, completedInMonth, overdueList: [{ reference, title /* Localized */, owner /* Localized | null */, dueOn, meeting /* CMT reference */ }] }
```
It is absent on packs sent before this was built, and removed when a pack is sent back to draft. The PDF prints it under "Actions from the committee".

## Notifications (in-app; `data` always has `committeeId, meetingId, reference, meetingOn`)

| Kind | To | Extra data | Link |
| --- | --- | --- | --- |
| `committee_meeting_scheduled` | the members (chair-role and member-role holders), except whoever did it | | `/committees/meetings/:meetingId` |
| `committee_meeting_tomorrow` | the members, the day before | `mattersArising` (a count) | the same |
| `committee_minutes_to_sign` | the chair it was sent to (also emailed) | | the same |
| `committee_minutes_signed` | those present, except the chair | | the same |

## Wording for the three dictionaries

Audit labels (actions, fields, the entity `committee_meeting`), the minutes PDF, the pack section and the email are already in the API.

### Permissions

| Key | en | ar | fr |
| --- | --- | --- | --- |
| `committees.view` | Read every committee, its meetings, minutes and actions | الاطلاع على جميع اللجان واجتماعاتها ومحاضرها وإجراءاتها | Consulter tous les comités, leurs réunions, procès-verbaux et actions |
| `committees.manage` | Prepare the meetings and minutes of every committee | إعداد اجتماعات جميع اللجان ومحاضرها | Préparer les réunions et procès-verbaux de tous les comités |

### Notifications

`{reference}` is the meeting's reference, `{date}` its day, `{count}` the number of matters arising.

| Kind | en | ar | fr |
| --- | --- | --- | --- |
| `committee_meeting_scheduled` | Committee meeting {reference} is planned for {date}. | اجتماع اللجنة {reference} مقرر بتاريخ {date}. | La réunion de comité {reference} est prévue le {date}. |
| `committee_meeting_tomorrow` | Committee meeting {reference} is tomorrow, with {count} matters arising. | اجتماع اللجنة {reference} غدًا، وفيه {count} من المسائل الناشئة. | La réunion de comité {reference} a lieu demain, avec {count} actions à suivre. |
| `committee_minutes_to_sign` | The minutes of committee meeting {reference} are waiting for your signature. | محضر اجتماع اللجنة {reference} بانتظار توقيعك. | Le procès-verbal de la réunion de comité {reference} attend votre signature. |
| `committee_minutes_signed` | The minutes of committee meeting {reference} have been signed. | تم توقيع محضر اجتماع اللجنة {reference}. | Le procès-verbal de la réunion de comité {reference} a été signé. |

### Meeting statuses

| Status | en | ar | fr |
| --- | --- | --- | --- |
| `planned` | Planned | مخطط له | Planifiée |
| `draft` | Minutes being written | المحضر قيد الإعداد | Procès-verbal en rédaction |
| `awaiting_signature` | Waiting for the chair's signature | بانتظار توقيع الرئيس | En attente de la signature du président |
| `signed` | Minutes signed | المحضر موقّع | Procès-verbal signé |
| `cancelled` | Cancelled | ملغى | Annulée |

### Attendance

| Value | en | ar | fr |
| --- | --- | --- | --- |
| `present` | Present | حاضر | Présent |
| `apologies` | Apologies | اعتذر | Excusé |

### Terms

| Term | en | ar | fr |
| --- | --- | --- | --- |
| Matters arising | Matters arising | المسائل الناشئة | Suivi des actions |
| Actions arising | Actions arising | الإجراءات الناشئة | Actions décidées |
| Added after signing | Added after the minutes were signed | أُضيف بعد توقيع المحضر | Ajoutée après la signature du procès-verbal |

### Errors

| Code | en | ar | fr |
| --- | --- | --- | --- |
| `not_a_member` | Only members of the committee can be recorded as attending. | لا يُسجَّل حضور إلا لأعضاء اللجنة. | Seuls les membres du comité peuvent être inscrits aux présences. |
| `duplicate_attendee` | A person is listed twice. | ورد اسم شخص مرتين. | Une personne figure deux fois. |
| `no_decision` | Record a decision before proposing actions. | سجّل قرارًا قبل اقتراح إجراءات. | Consignez une décision avant de proposer des actions. |
| `due_in_past` | The due date has passed. Choose a later date. | تاريخ الاستحقاق قد مضى. اختر تاريخًا لاحقًا. | L’échéance est passée. Choisissez une date ultérieure. |
| `unknown_owner` | The owner is not an active member of staff. | المسؤول ليس موظفًا نشطًا. | Le responsable n’est pas un membre actif du personnel. |
| `unknown_unit` | That unit does not exist. | هذه الوحدة غير موجودة. | Cette unité n’existe pas. |
| `items_mismatch` | The list of items has changed. Reload and try again. | تغيّرت قائمة البنود. أعد التحميل وحاول مجددًا. | La liste des points a changé. Rechargez et réessayez. |
| `unknown_pack` | Choose an issued pack presented to this committee. | اختر حزمة صادرة معروضة على هذه اللجنة. | Choisissez un dossier émis présenté à ce comité. |
| `committee_inactive` | This committee is switched off. | هذه اللجنة معطّلة. | Ce comité est désactivé. |
| `stale_meeting` | Someone else changed this meeting. Reload it. | عدّل شخص آخر هذا الاجتماع. أعد تحميله. | Quelqu’un d’autre a modifié cette réunion. Rechargez-la. |
| `minutes_frozen` | The minutes can no longer be changed. | لم يعد بالإمكان تعديل المحضر. | Le procès-verbal ne peut plus être modifié. |
| `meeting_not_held` | The meeting has not taken place yet. | لم يُعقد الاجتماع بعد. | La réunion n’a pas encore eu lieu. |
| `chair_not_eligible` | This person does not hold the committee's chair role. | لا يشغل هذا الشخص دور رئيس اللجنة. | Cette personne n’a pas le rôle de président du comité. |
| `no_items` | Add at least one item to the minutes. | أضف بندًا واحدًا على الأقل إلى المحضر. | Ajoutez au moins un point au procès-verbal. |
| `no_attendees` | Record at least one person present. | سجّل حضور شخص واحد على الأقل. | Inscrivez au moins une personne présente. |
| `not_awaiting_signature` | These minutes are not waiting for a signature. | هذا المحضر ليس بانتظار التوقيع. | Ce procès-verbal n’attend pas de signature. |
| `not_the_chair` | Only the chair the minutes were sent to can sign them. | لا يوقّع المحضر إلا الرئيس الذي أُرسل إليه. | Seul le président à qui il a été envoyé peut signer ce procès-verbal. |
| `content_changed` | The minutes changed after you opened them. Reload and read them again. | تغيّر المحضر بعد فتحك له. أعد التحميل واقرأه مجددًا. | Le procès-verbal a changé depuis son ouverture. Rechargez-le et relisez-le. |
| `not_signed` | Available once the minutes are signed. | يتاح بعد توقيع المحضر. | Disponible une fois le procès-verbal signé. |

## Changes from security review 27 (1 December 2026)

- **Keeping committees** (`POST/PATCH /committees`, `POST/PATCH /risks/settings/committees`):
  - Setting or clearing `memberRoleId` or `chairRoleId` needs `committees.manage`: 403 `missing_permission` with `permission: 'committees.manage'`, on the risk routes too.
  - A role the caller holds is refused: 403 `cannot_change_self`.
- **`POST /committees/meetings/:id/send`:** sending to yourself is 409 `chair_is_preparer`. The person who sends the minutes cannot be the chair who signs them.
- **`POST /committees/meetings/:id/sign`:** a proposed due day that has passed is 409 `action_due_passed` with `itemIds`. This is checked before the password; send the minutes back and change the day.
- **`GET /committees/meetings/:id`:** a reader who is neither a member nor a preparer (`committees.view` only) gets minutes that are not yet signed as a header only:
  - `headerOnly: true`;
  - `items`, `attendees` and `mattersArising` empty;
  - `pack`, `chair`, `contentHash` and the signing fields `null`;
  - `place: null`, and `cancelled.reason: null`.

  Show "The minutes are not signed yet."
- **Pack section:** `content.committeeActions` is present only in the organization's pack, not in a unit's.
- **Audit details:**
  - `committee_item_updated` and `committee_meeting_updated` carry `changed: [field names]`;
  - `committee_meeting_cancelled` carries `reasonGiven: true`;
  - none of them carries text.

### Wording for the new codes

| Code | en | ar | fr |
| --- | --- | --- | --- |
| `cannot_change_self` | You cannot name a role you hold yourself. | لا يمكنك تعيين دور تشغله أنت. | Vous ne pouvez pas désigner un rôle que vous détenez vous-même. |
| `chair_is_preparer` | Send the minutes to another chair: whoever sends them cannot sign them. | أرسل المحضر إلى رئيس آخر: من يرسله لا يوقّعه. | Envoyez le procès-verbal à un autre président : celui qui l’envoie ne peut pas le signer. |
| `action_due_passed` | A proposed action's due date has passed. Send the minutes back and choose a later date. | مضى تاريخ استحقاق إجراء مقترح. أعد المحضر واختر تاريخًا لاحقًا. | L’échéance d’une action proposée est passée. Renvoyez le procès-verbal et choisissez une date ultérieure. |
| headerOnly | The minutes are not signed yet. | لم يُوقَّع المحضر بعد. | Le procès-verbal n’est pas encore signé. |

## For the screens (Ziad, 1 December 2026)

- **Roles, for holders of `committees.manage` only:**
  - Each item of `GET /committees`, and `committee` in `GET /committees/:id`, also carry `memberRoleId`, `chairRoleId`, `memberRole: { id, name } | null` and `chairRole: { id, name } | null`.
  - Anyone else gets none of these keys.
- **`GET /committees/roles`** (`committees.manage`; 403 otherwise) returns `{ items: [{ id, name }] }`: the client's roles for the form.
- **`you`** on a meeting gains two flags. A view-only reader's header-only meeting has every flag `false`.
  - `maySendBack`: the meeting is awaiting signature, and the caller prepares or is the chair it was sent to.
  - `mayCancel`: the caller prepares, and the meeting is neither signed nor cancelled.
- **`GET /committees/meetings?reference=CMT-2026-00004`** is for the command palette. It never answers 404.
  - The answer is `{ items: [{ id, reference, meetingOn, status, committee: { id, code, name } }] }`: the one meeting if the caller reads its committee.
  - Otherwise the list is empty: unknown, another client's, or not readable.
  - Case does not matter. A missing `reference` is 400.
- **Matters arising** now include the open actions of a meeting signed the same day as the meeting being viewed, never the meeting's own. This applies on the meeting page, when minutes are sent, and in the day-before reminder.
- **People picker for attendees, owners and chairs:** `GET /people?for=committee` (see the actions contract).
- **Action notifications** carry `data.sourceType` (`committee` for these), with `data.sourceReference` = the meeting's `CMT-` reference.

## Quality review 6 (C1–C5) and language review 16 (Ziad, 1 December 2026)

All of this is on main with migration 0113.

### A committee's settings

`POST /committees` and `PATCH /committees/:id` take these, all optional:
- `frequency`: `'monthly' | 'bimonthly' | 'quarterly' | 'half_yearly' | 'yearly' | null` (null means as needed);
- `quorum`: 1–200 or `null`;
- `minutesDueDays`: 1–90, default 14;
- `signatureDueDays`: 1–90, default 7.

Any other value gets 400.

`GET /committees/:id` now returns:
- in `committee`: `quorum`, `minutesDueDays`, `signatureDueDays`;
- `cadence: { frequency, lastMetOn, dueBy, notMet }`:
  - `lastMetOn` is the last meeting held: not cancelled, on or before today;
  - `dueBy` is that meeting's day (or the committee's creation day) plus the frequency;
  - `notMet` is true once today is past `dueBy`;
  - without a frequency, `dueBy` is null and `notMet` is false;
- `allActions: [ActionArising]`: every action the committee decided, whatever its status, newest meeting first.

Each item of `GET /committees` also carries `notMet`.

### Attendance (C2)

`PUT /committees/meetings/:id/attendees { attendees: [{ userId, status }], inAttendance?, revision }`:
- `status` is `present`, `apologies` or `absent`.
- `inAttendance` lists `{ userId }` (staff who are not members) and `{ name }` (someone from outside, 1–200 characters). When it is sent, it replaces the list; when it is left out, the list is unchanged.
- **Errors:**
  - 400 `member_in_attendance` (a member: put them in `attendees`);
  - 400 `unknown_person`;
  - 400 `duplicate_attendee`.

The Meeting gains:
- `inAttendance: [{ userId, name }]`: for an outsider, `userId` is null and `name` is a string; for staff, `name` is a localized name;
- `quorum: { required, present, met }`: `required` is null when the committee has no quorum, and then `met` is null. It counts members present. Before sending, `required` is the committee's current quorum; from sending, it is the one kept with the minutes;
- `preparedBy: { id, name }`: whoever sent the minutes, and before that whoever planned the meeting;
- `addedAfterSigning`: a count;
- `returned: { at, by: { id, name }, comment } | null`: the last sending back. It is shown to those who prepare, the chair, and whoever sent it back; it is null for anyone else.

A header-only meeting (a view-only reader) has these empty or null.

### Sending back (C1)

`POST /committees/meetings/:id/return { comment, revision }` requires a comment (1–2000 characters); without one, 400. Whoever sent the minutes is told.

### Signed minutes (C3)

- They show and print names as they were signed: the committee, the attendees, those in attendance, the owners of the actions in the minutes, the chair, and who prepared them.
- The PDF adds rows for absent members, those in attendance, the quorum line and "Prepared by". It also adds the line "Actions added after the minutes were signed, not part of them: N".

### Tracker (C4)

`GET /actions?committeeId=<uuid>` (also on `/actions/counts` and `/actions/export`) returns that committee's actions, from every meeting. An id that is not a UUID gets 400.

### New notifications (all in-app; none carries text)

| Kind | To | `data` | en | ar | fr |
| --- | --- | --- | --- | --- | --- |
| `committee_minutes_not_sent` | whoever planned the meeting (else those who keep committees) | `committeeId, meetingId, reference, meetingOn, days` | The minutes of committee meeting {reference} have not been sent {days} days after the meeting. | لم يُرسَل محضر اجتماع اللجنة {reference} بعد مرور {days} يومًا على الاجتماع. | Le procès-verbal de la réunion de comité {reference} n’a pas été envoyé {days} jours après la réunion. |
| `committee_minutes_signature_due` | the chair it was sent to | the same | The minutes of committee meeting {reference} have been waiting for your signature for {days} days. | محضر اجتماع اللجنة {reference} بانتظار توقيعك منذ {days} يومًا. | Le procès-verbal de la réunion de comité {reference} attend votre signature depuis {days} jours. |
| `committee_minutes_returned` | whoever sent the minutes | `committeeId, meetingId, reference, meetingOn` | The minutes of committee meeting {reference} were sent back to draft, with a comment. | أُعيد محضر اجتماع اللجنة {reference} إلى المسودة مع تعليق. | Le procès-verbal de la réunion de comité {reference} a été renvoyé en brouillon, avec un commentaire. |
| `committee_not_met` | those who keep committees, and its chairs | `committeeId, code, frequency, lastMetOn ('' if never), dueBy` | Committee {code} has not met since {lastMetOn}: a meeting was due by {dueBy}. | لم تجتمع اللجنة {code} منذ {lastMetOn}، وكان موعد اجتماعها التالي {dueBy}. | Le comité {code} ne s’est pas réuni depuis le {lastMetOn} : une réunion était attendue au plus tard le {dueBy}. |

For `committee_not_met` with `lastMetOn` empty, use the never-met wording:
- en: "Committee {code} has not met: a meeting was due by {dueBy}."
- ar: «لم تجتمع اللجنة {code} بعد، وكان موعد اجتماعها {dueBy}.»
- fr: « Le comité {code} ne s’est pas encore réuni : une réunion était attendue au plus tard le {dueBy}. »

### Wording for the screens

| Key | en | ar | fr |
| --- | --- | --- | --- |
| frequency `monthly` | Monthly | شهريًا | Mensuelle |
| frequency `bimonthly` | Every two months | كل شهرين | Bimestrielle |
| frequency `quarterly` | Quarterly | كل ثلاثة أشهر | Trimestrielle |
| frequency `half_yearly` | Every six months | كل ستة أشهر | Semestrielle |
| frequency `yearly` | Yearly | سنويًا | Annuelle |
| frequency none | As needed | عند الحاجة | Selon les besoins |
| not met | Has not met in its frequency: a meeting was due by {date} | لم تجتمع اللجنة في دوريتها: كان موعد الاجتماع {date} | Ne s’est pas réuni selon sa fréquence : une réunion était attendue au plus tard le {date} |
| attendance `absent` | Absent | لم يُسجَّل | Non renseigné |
| in attendance | In attendance | المدعوون من غير الأعضاء | Assistent également |
| quorum met | {present} of the {required} members required present: quorum met | حضر {present} من {required} عضوًا مطلوبًا: النصاب مكتمل | {present} membres présents sur {required} requis : quorum atteint |
| quorum not met | … quorum not met | … النصاب غير مكتمل | … quorum non atteint |
| prepared by | Prepared by | إعداد | Rédaction |
| send-back comment | Why are you sending it back? | سبب إعادة المحضر | Motif du renvoi |
| all actions | All actions decided | كل الإجراءات المترتبة على قرارات اللجنة | Toutes les actions décidées |
| error `member_in_attendance` | A member is recorded under attendance, not "in attendance". | يُسجَّل حضور الأعضاء في قائمة الحضور، لا مع المدعوين. | Un membre s’inscrit dans les présences, non parmi les personnes qui assistent également. |

In French, the colon in the quorum line is preceded by a no-break space.

### Language review 16, done in the API

- The minutes PDF:
  - «تقرير اللجنة» for the pack;
  - the pack's month in words;
  - `noPack`;
  - the signature line as a noun («التوقيع: …، رئاسة اللجنة» / « présidence du comité »);
  - «موعد الاستحقاق»;
  - «متابعة الإجراءات السابقة» and «الإجراءات المترتبة على القرار»;
  - "Date";
  - one "Noted; no decision.";
  - "Effectiveness checked" in all three languages;
  - lists of names joined by `Intl.ListFormat`.
- The chair's email: «رئاسة اللجنة» / « présidence du comité ».
- The packs' Arabic due words.
- The audit labels named in the review, including the French committee labels as nouns.
- The two Arabic `fieldsFor` keys, now present in en and fr too.
