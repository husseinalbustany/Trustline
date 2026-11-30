# Reports API contract

> **CHANGED by security review 16 and the business's answers** (marked **[S16]** below):
> - **Approving authority:** now holds `reports.view` (migration 0067). It sees the two document measures only, and `GET /settings` gives it `baseline`, `firstMonthsBaseline` and `reportedTarget` as `null`.
> - **Unit queries:** `incidents.reported` has `target: null`, `targetSource: null` and `met: null`, in `months[]`, `current` and the CSV's Target columns. Show no target for it on a unit.
> - **`GET /settings`:**
>   - `baseline`, `firstMonthsBaseline` and `reportedTarget` are `null` unless the caller sees incident figures for the whole organization;
>   - `targets` lists only the measures of modules the client has.
> - **`details.channel`** may now be missing from a unit's month even for someone told reporters: when units moved into or out of that unit since. Show "not available for this month".
> - **History:** `reason` is `null` on a unit's revisions unless the caller reads reports for the whole organization.
> - **Corrections:**
>   - they keep the month's target, boundaries and structure;
>   - new 409 codes: `correction_in_progress` (another correction is being made, or the month is being made final; try again shortly) and `stale_measures` (a revision was added meanwhile; reload).
>   - The reason field should say "Do not include anyone's personal details."
> - **Months:** years before 2000 give 400.
> - **`PATCH /settings`:** two first changes at once give 409 `stale_settings` (previously 500).
> - **Weekly figures** wait (business decision).

All routes are under `/api/v1/reports`.
- **Session:** required; without one the answer is 401.
- **`reports.view`:** checked first on every route. Without it the answer is 403 `{code:'missing_permission', permission:'reports.view'}`.
- **Invalid input:** 400, with no body code unless one is listed below.
- **Suspended subscription:** reads stay open.

### Permission `reports.manage` (new, core)
- **What it covers:** corrections, targets and the baseline, and later the committee packs.
- **Where it counts:** only when given for the whole organization.
- **Who has it:** the built-in Administrator and Quality officer; existing clients got it by migration.
- **Labels needed in the web dictionaries**, under `admin.permissions["reports.manage"]`:
  - en: "Correct report figures, and set targets and the baseline"
  - ar: "تصحيح أرقام التقارير وتحديد الأهداف وخط الأساس"
  - fr: "Corriger les chiffres des rapports et fixer les objectifs et la référence"
- **Suggested hint**, under `permissionHints["reports.manage"]`: the same wording as the `audit.view` hint ("Counts only when given for the whole organization: a grant for one unit opens nothing.").
- **Sidebar:** the Reports item takes `permissions:["reports.view"]`.

### Measures

| code | module | unit | direction | business target |
|---|---|---|---|---|
| incidents.time_to_report | incidents | seconds (median) | below | 120 |
| incidents.reported | incidents | count | above | the baseline |
| incidents.triaged_on_time | incidents | % (whole) | at_least | 95 |
| policies.past_review | policies | % (1 decimal) | below | 5 |
| policies.acknowledged | policies | % (1 decimal) | at_least | 90 |

`actions.overdue` is defined but never returned yet.

Names, as used in the CSV:

| code | en | ar | fr |
|---|---|---|---|
| time_to_report | Time to submit a report (median seconds) | مدة تقديم البلاغ (الوسيط بالثواني) | Durée de déclaration (médiane en secondes) |
| reported | Reports submitted | البلاغات المقدَّمة | Déclarations envoyées |
| triaged_on_time | Triaged on time | الفرز في الموعد | Tri dans les délais |
| past_review | Documents past their review date | وثائق فات موعد مراجعتها | Documents dont la révision est dépassée |
| acknowledged | Acknowledgement completion | نسبة الإقرار بالاطلاع | Taux de prise de connaissance |

**`status`:**
- `provisional`: Provisional / مؤقت / Provisoire
- `final`: Final / نهائي / Définitif

**`method`:**
- `snapshot`: Taken at month end / مسجَّل في نهاية الشهر / Relevé en fin de mois
- `reconstructed`: Reconstructed from records / معاد بناؤه من السجلات / Reconstitué à partir des dossiers
- `corrected`: Corrected / مصحَّح / Corrigé

Rows marked `reconstructed` or `corrected` should be shown with a mark (decision 4).

**`targetSource`:**
- `business`
- `client`
- `baseline`: the figure the client entered
- `first_months`: the average of the first three full months
- `null`: no target yet

### Scope (every route with `unitId`)
- **No `unitId`:** the organization's figures. This needs `reports.view` for the whole organization, else 403 `missing_permission`. A department manager must always pass a unit.
- **A `unitId` the caller cannot use** (out of reach, unknown, or another hospital's): 404.
- **Incident measures** need `incidents.view` or `incidents.triage` over the unit.
- **Document measures** need `policies.manage` or `policies.view_all`.
- **Modules:** a module the client lacks returns none of its measures. Draw whatever comes back; do not hard-code the list.
- **Channel:** `details.channel` on `incidents.reported` appears only with `incidents.see_reporter` over the unit, and **[S16]** not on a unit's month when units moved into or out of it since.
- **Subtree:** a unit's figure counts the unit and everything under it.

### GET /reports/measures
Query (strict):
- `from`, `to`: `YYYY-MM`, in order, fewer than 120 months apart; **[S16]** years from 2000
- `unitId?`: uuid
- `measures?`: comma-separated codes

Response 200:
```
{ unitId, measures: [{ code, module, direction, valueUnit, definitionVersion,
    target, targetSource,               // in force now; [S16] null for incidents.reported on a unit
    months: [{ month:'YYYY-MM', value, numerator, denominator,
      target, targetSource,             // as when the month was taken, kept through corrections [S16]; null for incidents.reported on a unit
      met, status, method, revision, correctedAt, asAt, takenAt, definitionVersion, details }],
    current: { month, value, numerator, denominator, met, provisional, asOf, details } }] }
```
`months` holds only months that were taken, at their latest revision. Missing months are not filled with zeros.

What `details` holds, by measure:
- **`time_to_report`:** `{quickShare, withStartTime, reported}`. The numerator is reports made within 120 s; the denominator is reports with a start time.
- **`reported`:** `{byType, byHarm, byCategory, nearMissShare, channel?:{public, anonymous, named}}`. The denominator is null.
- **`triaged_on_time`:** `{pending}`. While `pending` is above 0 the month is provisional.
- **`policies.*`:** `{}`.

### GET /reports/measures/:code/history
- **Query:** `month` (`YYYY-MM`), `unitId?`.
- **Code unknown or not visible:** 404.
- **200:** `{code, month, unitId, revisions:[{revision, value, numerator, denominator, target, met, status, method, reason, requestedBy:{id, name}|null, asAt, takenAt, definitionVersion, details}]}`, oldest first.
- **[S16]** `reason` is `null` on a unit's revisions unless the caller reads reports for the whole organization.

### GET /reports/exports/measures
- **Query:** the same as `/measures`, plus `locale?`.
  - A locale the client does not work in gives 400 `{code:'language_mismatch'}`.
  - Without one, the file uses the client's default language.
- **File:** a UTF-8 CSV with a BOM, named `measures-<date>.csv`. Each row is one month of one measure.
- **Columns:** Month, Unit, Place in the structure, Measure, Value, Counted, Out of, Target, Target met, Status, How it was taken, Revision, As at, Definition version.
- **Audit:** `measures_exported`.

### POST /reports/measures/corrections
- **Permission:** `reports.manage` for the whole organization, else 403 with `permission:'reports.manage'`.
- **Body (strict):** `{month:'YYYY-MM', measures:[codes, 1 or more], unitId?:uuid, reason:string (1 to 1000)}`.
  - There is no value field: Trustline recomputes the month from the records as at the same month end.
  - Without `unitId`, the organization row and every unit row of the month are recomputed.
- **Answers:**
  - 201 `{month, revisions:[{measure, unitId, revision, from:{value, numerator, denominator}, to:{…}}]}`
  - 409 `{code:'no_snapshot'}` if the month was never taken
  - **[S16]** 409 `{code:'correction_in_progress'}`: another correction is being made for the client, or the month is being made final
  - **[S16]** 409 `{code:'stale_measures'}`: a revision was added meanwhile
- **[S16]** The month keeps its target, boundaries and structure; only the figures are worked out again. The reason field should say "Do not include anyone's personal details."
  - 404 for a measure or unit the caller cannot see
- **Audit:** `measure_correction_requested`.

### GET /reports/settings
- **Permission:** `reports.view` for the whole organization.
- **200:**
  ```
  {revision, targets:[{code, module, direction, business, client, effective}],  // every measure except reported
   baseline:{monthlyAverage, note:{en?, ar?, fr?}}|null, firstMonthsBaseline, reportedTarget:{value, source}|null}
  ```
- **[S16]** `baseline`, `firstMonthsBaseline` and `reportedTarget` are `null` unless the caller sees incident figures for the whole organization; `targets` lists only the measures of modules the client has.

### PATCH /reports/settings
- **Permission:** `reports.manage` for the whole organization.
- **Body (strict):** `{targets?:{[code]:number|null}, baseline?:{monthlyAverage:0 to 1,000,000, note:localized (500 max)}|null, revision}`.
  - At least one of `targets` and `baseline` must be present.
  - A null target goes back to the business target.
- **Target ranges:**
  - `time_to_report`: whole seconds, 1 to 3600
  - the others: 0 to 100
  - `incidents.reported` cannot be set (400); its target is the baseline
- **Answers:**
  - 200: the same body as GET; a body that changes nothing keeps the same revision
  - 409 `{code:'stale_settings'}`, **[S16]** also when two first changes are made at once
  - 400 `{code:'language_mismatch', field:'baseline.note'}`
- **Audit:** `report_settings_changed`, with from and to for each change.
- **New targets** apply to months taken from then on; earlier months keep theirs.

### New audit actions (area `reports`, en/ar/fr)
- `measures_snapshot_taken` (by the system)
- `measure_correction_requested`
- `report_settings_changed`
- `measures_exported`
- `measures_recomputed_by_system` (by a Trustline update)

They show through the audit API's `detailLines`, so the web needs no new strings for them.

## Step 5: incident breakdowns (added 28 November 2026)

`GET /api/v1/reports/incidents?from=YYYY-MM&to=YYYY-MM&by=<by>[&unitId=][&type=][&harmLevel=]`

- `by`: `month | type | harm | category | unit | channel`. `type`: `incident | near_miss | hazard`. `harmLevel`: `none | mild | moderate | severe | death`. Blank values count as unset. Anything else is 400.
- Refusals:
  - 401 without a session;
  - 403 `{ code: 'missing_permission', permission: 'reports.view' }`;
  - 403 `permission: 'incidents.view'` without incident reach over the scope (the Approving authority gets this);
  - 403 `permission: 'incidents.see_reporter'` for `by=channel` without it over the scope;
  - 404 for a unit out of reach, of another client, or a client without the incidents module.
- Answer:
  ```
  { unitId, from, to, by, type, harmLevel, total, median, currentMonth: 'YYYY-MM', asOf,
    rows: [{ key, count, share, runningShare?, partial?, name?, code?, here? }] }
  ```
  - `share` and `runningShare` are percentages with one decimal, or null when `total` is 0.
  - `month`: every month from `from` up to the current month, zeros included. `partial: true` marks the month so far. `median` is the median of the whole months, for the run chart's centre line, else null.
  - `type` and `harm`: every value in the order above, zeros included.
  - `category`: only the categories reported, most first, with `code`, `name` (Localized, show it with `pick()`) and `runningShare`, for the Pareto chart.
  - `unit`: each unit directly beneath the scope (the top units for the organization) with `name`, counting everything under it, most first. With a unit, a last row `{ key: unitId, here: true }` holds the reports made at the unit itself.
  - `channel`: `public` (public link), `anonymous` (in the app, without a name) and `named`. Each report is counted once.
- Counts come from the records as they are now (classification after triage, today's structure), the month so far included.

`GET /api/v1/reports/exports/incidents?…same…[&locale=]`: a CSV file named `incidents-by-<by>-<day>.csv`. It has the same refusals, plus 400 `language_mismatch` for a language the client does not work in.
- Columns: unit, place in the structure, from, to, type shown, harm level shown, the breakdown's own heading, reports, share (%), running share (%), month so far.
- Audit action `incident_figures_exported`, with filters, locale and rows. **Web:** the audit action labels in `apps/web/src/lib/audit.ts` and the three dictionaries need `incident_figures_exported`:
  - en "Incident figures exported (CSV)"
  - ar "تصدير أرقام الحوادث (CSV)"
  - fr "Exportation des chiffres des incidents (CSV)"


## Step 8: committee packs (added 29 November 2026; migrations 0086 and 0087)

All routes are under `/api/v1/reports/packs`. Every route needs a session (401) and `reports.view` (403). A pack the caller may not read answers 404.

- `GET /?page=&pageSize=` returns `{ total, page, pageSize, items: [{ id, number, kind, month, orgUnitId, status, issuedAt, contentHash, revision, chair, awaitingMe }] }`.
  - Status is `draft`, `awaiting_signature` or `issued`.
  - `awaitingMe` is true when the caller is the chair it waits for.
- `POST /` with `{ kind: 'monthly_quality', month: 'YYYY-MM', unitId? }` returns 201 and the pack.
  - 403 `missing_permission` with `reports.manage` when the caller doesn't hold it over the scope;
  - 404 for a unit out of reach;
  - 409 `month_not_ended`;
  - 409 `pack_in_preparation` with `packId`.
- `GET /:id` returns the pack:
  ```
  { id, number, kind, month, unitId, unitName, status, asAt, content, commentary, contentHash,
    preparedBy, submittedBy, submittedAt, chair, issuedAt, signature, revision,
    may: { prepare, sendBack, sign } }
  ```
  - `content.sections` lists the sections present: `measures`, `incidents`, `documents`, `risks`.
  - `content.incidents.byHarm[]` and `topCategories[]` can hold `{ count: null, fewerThanFive: true }`. Show "Fewer than 5".
  - Names (units, categories, titles) are Localized; show them with `pick()`.
- `PATCH /:id` with `{ commentary: { measures?|incidents?|documents?|risks?: Localized | null }, revision }`. Commentary can run to several paragraphs.
  - 400 `language_mismatch` with `field: 'commentary.<section>'`;
  - 400 `section_not_in_pack`;
  - 409 `not_draft`;
  - 409 `stale_pack`.
- `POST /:id/refresh` with `{ revision }`: the figures again.
- `POST /:id/submit` with `{ chairId, revision }`.
  - 409 `chair_is_sender`;
  - 400 `chair_not_eligible` (the chair must be active staff with `reports.view` over the scope).
  - The answer carries `contentHash`. Show it to the chair.
- `POST /:id/send-back` with `{ reason, revision }`, by a preparer or the chair. 409 `not_awaiting_signature`.
- `POST /:id/sign` with `{ password, contentHash }`, by the chair only.
  - 403 `not_the_chair`;
  - 401 `wrong_password` or `password_locked`;
  - 409 `stale_pack` when the fingerprint is not the one sent.
  - It returns the issued pack.
- `GET /:id/pdf?locale=` (issued packs only) returns `application/pdf` with `X-Content-SHA256`.
  - 409 `not_issued`;
  - 400 `language_mismatch`.
- **Audit labels the web needs:**
  - `report_pack_created`: "Committee pack drafted"
  - `report_pack_refreshed`: "Committee pack figures refreshed"
  - `report_pack_commentary_changed`: "Committee pack commentary changed"
  - `report_pack_sent_for_signature`: "Committee pack sent to the chair for signature"
  - `report_pack_sent_back`: "Committee pack sent back to draft"
  - `report_pack_issued`: "Committee pack signed and issued"
  - `report_pack_pdf_made`: "Committee pack printed to PDF"
  - entity `report_pack`: "Committee pack"

  ar and fr are in `apps/api/src/audit/wording/{ar,fr}.ts`.


## Committee packs: additions (29 November 2026, migration 0092, security review 24)

- **New: `GET /api/v1/reports/packs/:id/chairs`** for those who prepare the pack. It returns `{ chairs: [{ id, name }] }`:
  - active staff holding `reports.view` over the pack's scope, the caller left out;
  - `name` is Localized; show it with `pick()`.

  A reader who does not prepare it gets 403 `missing_permission` (`reports.manage`), or 404 when they cannot read the pack.
- **New refusals:**
  - submit: 409 `chair_is_preparer`;
  - submit: 409 `section_out_of_reach` with `sections: [...]` (a Trustline draft holds sections beyond the sender's reach);
  - PATCH: 403 `section_out_of_reach` (commentary on a section the caller cannot see);
  - sign: 403 `chair_not_eligible` (the chair no longer holds `reports.view` over the scope). A chair who lost it gets 404 on the pack.
- **Trustline's draft:** `preparedBy: null`; show "Drafted by Trustline". `content.outOfReach: [...]` lists the sections the caller cannot see; show them as "not shown: outside your access".
- **Hidden form**, for a reader without `incidents.view` over the scope:
  - `content.incidents.serious` is absent. It is replaced by `seriousCount` (a number, or null with `seriousFewerThanFive: true`).
  - `reported` can be null with `reportedFewerThanFive: true`.
  - Any cell of `byType`, `byHarm` or `topCategories` can be `{ count: null, fewerThanFive: true }` (with `share: null`). Show "Fewer than 5".
- **Notifications:**
  - `report_pack_to_sign`, with data `{ packId, number, month }`, links to `/reports/packs/:packId`.
  - `report_pack_drafted`, with data `{ packId, number, month }`, likewise.
  - Both need wording in the three dictionaries (`notifications.kinds`). Suggested en:
    - "Committee pack {number} waits for your signature"
    - "Trustline drafted committee pack {number} for {month}"
- **The salt** is never in any answer: nothing to show.


## Committee packs: a named committee and meeting (quality review 4, P1; migration 0099)

- **`POST /reports/packs/:id/submit`** now takes `{ committeeId, meetingOn: 'YYYY-MM-DD', chairId?, revision }`.
  - 400 `unknown_committee` (unknown or inactive);
  - 409 `committee_has_no_chair` (the committee has no chair role);
  - 400 `meeting_before_month_end` (the meeting must come after the pack's month);
  - 400 `chair_required` with `candidates: n`, when the chair role has no single holder in reach;
  - 400 `chair_not_eligible`: the chair must hold the committee's chair role and `reports.view` over the scope.
  - `chair_is_sender` and `chair_is_preparer` are unchanged.
- **New: `GET /reports/packs/:id/committees`**, for preparers. It returns `{ committees: [{ id, code, name }] }`: the active committees with a chair role.
- **`GET /reports/packs/:id/chairs?committeeId=`** lists the holders of that committee's chair role who are in reach. The caller and the preparer are left out.
- **Pack view:** it adds `committee: { id, code, name } | null`, `meetingOn`, and `noFigures: boolean`.
- **Sign:** `noFiguresConfirmed?: boolean`. Without it, a month with no figures answers 409 `no_figures`; ask "No figures were taken for this month. Sign anyway?".
- **What signing means:** the signature's meaning is `pack_reviewed_by_committee`. Suggested statement: "Presented to and reviewed by {committee} on {date}." The PDF cover shows the committee, the meeting, the statement, and "Not judged" where a target cannot be judged.
- **List title:** the high and extreme list is titled "Risks in the two highest bands" in the PDF, as on the screen.
- **Audit:** `report_pack_sent_for_signature` adds `committeeId` and `meetingOn` (field label "Meeting").

**For Karim and Hadi:** `risk_committees` is renamed `committees` (0099, constraints and indexes `committees_*`).
- The Drizzle export `riskCommittees` stays as an alias of `committees`, so code using it is unchanged.
- Raw SQL must say `committees`.
- The archive path is now `organization/committees`.
- **S1, new content** (sections now include `training`; the commentary key `training` is accepted):
  - `content.training`:
    ```
    { byUnit: [{ unitId | null, due, completed, share | null, overdue }],
      total: { due, completed, share, overdue },
      expiringNextMonth: [{ code, count }],
      units: { [id]: Localized } }
    ```
  - `content.beforeCommittees` (with the risks section):
    ```
    { risks: [{ reference, committeeId, escalatedAt | null, lastReviewedOn | null }],
      committees: { [id]: Localized } }
    ```
    Show `lastReviewedOn: null` as "Not yet".
