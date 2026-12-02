# Decisions: all recommendations taken (2 Dec)

# Language review 18: Committees, Investigations and Actions after quality review 6 (EN / AR / FR)

I changed no files and did not run the app. Nothing was running on :3000 or :3001 and Docker is not available. Starting the apps would have meant migrating a development database I don't own. No screenshots newer than review 17 exist under `.branch-backups/`. Everything below comes from reading the code at `9cbe6e0`. I diffed the three dictionaries against `7d00e6e` (language review 17): 79 keys changed or were added. I also read every changed component and the API wording since then. Line numbers are as of `9cbe6e0`.

## Clean

- **Keys and placeholders:** all 6,200 keys and every `{placeholder}` match across `en`, `ar` and `fr`.
- **Layout classes:** no left/right classes in `components/{committees,actions,investigations}` or `incident-detail.tsx`.
- **No language special-cased:** no code branches on a language.
- **No words written into the changed markup.**
- **Text isolation:** new references are `<bdi dir="ltr">` and guest names are `<bdi>`. Typed fields are `dir="auto"`.
- **Review 16 and 17 fixes applied to the API:** the French committee audit labels as nouns, «جهة القرار», «قيادة التحقيق», «مشاهدة مباشرة», «تسلسل الضوابط», the PDF list separator, `<p dir="auto">`, `noCategory`, and «البصمة الرقمية» in the investigation PDF.

## High

**H1. The Arabic number after a count is wrong for 3 to 10, and the defaults land there.** «{days} يومًا» / «{required} عضوًا» print «منذ 7 يومًا» and «من 6 عضوًا»; Arabic needs «7 أيام» and «6 أعضاء». The signature reminder defaults to 7 days (`schema.ts:4188`), and most quorums fall between 3 and 10. The PDF case is in signed minutes. Use the label-then-count pattern (review 16, M7), which also puts the reference first:
- `notifications.kinds.committee_minutes_signature_due` → «محضر اجتماع اللجنة {reference}: بانتظار توقيعك. الأيام المنقضية منذ الإرسال: {days}.»
- `committee_minutes_not_sent` → «محضر اجتماع اللجنة {reference}: لم يُرسَل بعد. الأيام المنقضية منذ الاجتماع: {days}.»
- `sentinel_without_investigation` («بعد {days} من الأيام» is awkward) → «الحدث الجسيم {reference}: لا تحقيق بعد. الأيام المنقضية منذ الإبلاغ: {days}.»
- `apps/api/src/committees/minutes-pdf.ts:100-101`: see H2.

**H2. The quorum line can read "5 of 4 present".** `{required}` is the quorum, not the number of members (`meetings.service.ts:214`, `meeting-page.tsx:468`). With 5 present and a quorum of 4, the screen shows "Quorum: 5 of 4 present". The PDF prints "5 of the 4 members required present", with the H1 fault in Arabic. Separate the two numbers:
- `committees.attendees.quorum`:
  - en "Members present: {present}. Quorum: {required}."
  - ar «الأعضاء الحاضرون: {present}. النصاب: {required}.»
  - fr « Membres présents : {present}. Quorum : {required}. »
  - This also fixes « 1 présents ».
- `minutes-pdf.ts:63-64`: "Members present: {present}; quorum: {required}. Quorum met." / "… Quorum not met."
- `:100-101`: «الأعضاء الحاضرون: {present}، والنصاب: {required}. النصاب مكتمل.» / «… النصاب غير مكتمل.»
- `:137-138`: « Membres présents : {present} ; quorum : {required}. Quorum atteint. » / « … Quorum non atteint. »

**H3. The "committee has not met" notification shows the committee's internal code.** `committee-check.service.ts:193` stores `code` (lower-case with underscores, per `committees.form.codeHelp`), and `notifications-view.tsx:369` shows it as is. The result is «لم تجتمع اللجنة quality_council بعد…».
- Store `name: Localized` in `data` and show it with `pick()`.
- Rename the placeholder to `{name}` in `notifications.kinds.committee_not_met.since` and `.other`.
- Arabic should also lead with the subject:
  - `.since` → «اللجنة {name}: لا اجتماع منذ {lastMetOn}، وكان الاجتماع التالي مستحقًا في موعد أقصاه {dueBy}.»
  - `.other` → «اللجنة {name}: لم تجتمع بعد، وكان أول اجتماع مستحقًا في موعد أقصاه {dueBy}.»

**H4. The attendance intro now contradicts the screen below it.** `committees.attendees.intro` (en.json:6768) says "Only members of the committee can be recorded.", but the same dialog now records staff and others in attendance.
- en "Record each member as present, with apologies or absent. Add anyone else who attended below."
- ar «سجّل حضور كل عضو أو اعتذاره أو غيابه، ثم أضف من حضر من غير الأعضاء.»
- fr « Inscrivez la présence, l’excuse ou l’absence de chaque membre, puis ajoutez les autres personnes présentes. »

## Medium

**M1. Due date wording slipped back into the new PDF and email lines** (review 16 M2, review 17 M2).
- `investigations/report-pdf.ts`:
  - `:138` "Due day" → "Due date"; `:139` "First due day" → "First due date"; `:149` "Due" → "Due date"
  - `:221` and `:232` «تاريخ الاستحقاق» → «موعد الاستحقاق»
  - `:222` «تاريخ الاستحقاق الأول» → «موعد الاستحقاق الأصلي» (as in `tracker/wording.ts` and `facts.originalDue`)
- `email/wording/ar.ts:161` «تجاوزت تاريخ استحقاقها» → «تجاوزت موعد استحقاقها».
- `email/wording/en.ts:161` "well past their due day" → "well past their due date".

**M2. Sentinel deadline has three names in each of Arabic and French.**
- **Arabic:** screen «مهلة الحدث الجسيم», PDF «الموعد النهائي للحدث الجسيم», reports «الموعد النهائي». «مهلة» is a period, and the settings use it correctly for day counts. For a date, use «الموعد النهائي». Change:
  - `investigations.facts.sentinelDueOn` → «الموعد النهائي للحدث الجسيم»
  - `facts.sentinelDue` → «الموعد النهائي للحدث الجسيم: {day}، ولا يمكن تغييره.»
  - `untracked.deadline` → «الموعد النهائي للتحقيق: {date}»
  - `untracked.past` → «انقضى الموعد النهائي»
- **French:** screen « Échéance sentinelle » (a calque), PDF « Délai de l’événement sentinelle », reports « Date limite » (review 17 L4). Use « Date limite (événement sentinelle) » in `facts.sentinelDueOn` and `report-pdf.ts:306`. `facts.sentinelDue` → « Date limite (événement sentinelle) : {day}. Elle ne peut pas être déplacée. »
- **English:** `facts.sentinelDue` "It does not move." → "It cannot be moved."

**M3. "Managers" again** (review 17 L8). The sentinel alert goes to holders of `investigations.manage` over the unit (`investigation-check.service.ts:287`), not to hospital management. The label also omits that the days count from the report.
- `investigations.settings.untrackedAlertDays`:
  - en "Sentinel event with no investigation: days after it is reported before those who manage investigations are told"
  - ar «حدث جسيم بلا تحقيق: عدد الأيام من الإبلاغ حتى تنبيه من يدير التحقيقات»
  - fr « Événement sentinelle sans enquête : jours après la déclaration avant d’alerter les personnes qui gèrent les enquêtes »
- Apply the same in `audit/wording/{en,ar,fr}.ts:357`.

**M4. "Others in attendance" has two names in Arabic and French.**
- **Arabic:** the screen (`committees.attendees.guests`) says «حضور من غير الأعضاء»; the PDF (`minutes-pdf.ts:97`) and audit (`audit/wording/ar.ts:668`) say «المدعوون من غير الأعضاء». Use «الحاضرون من غير الأعضاء» in all three.
- **French:** the screen says « Invités présents »; the PDF and audit say « Assistent également », the usual minutes term. Use the latter on screen. `committees.errors.member_in_attendance` → « …pas parmi les personnes qui assistent également. »
- **English:** `audit/wording/en.ts:667` "Others from outside" → "Others in attendance (not staff)".

**M5. Error codes with no wording, which fall back to the generic message.**
- `actions.errors.note_required`. A note of spaces passes the browser's `required`; the page then drops it (`action-page.tsx` trims) and the API refuses.
  - en "Say what was found: a note is required when the action was not effective."
  - ar «اذكر ما تبيّن: الملاحظة مطلوبة إذا لم يكن الإجراء فعّالًا.»
  - fr « Indiquez ce qui a été constaté : une note est obligatoire si l’action n’a pas été efficace. »
- `committees.errors.committee_in_use` (`committees.service.ts:220`, raised when switching a committee off):
  - en "This committee still has a meeting planned, in draft or awaiting signature, or risks are before it. Deal with those first."
  - ar «لا يمكن إخراج اللجنة من الاستخدام: لها اجتماع مقرَّر أو محضر مسودة أو بانتظار التوقيع، أو مخاطر معروضة عليها. عالج ذلك أولًا.»
  - fr « Ce comité ne peut pas être désactivé : une réunion est prévue, un procès-verbal est en brouillon ou attend sa signature, ou des risques lui sont soumis. Réglez cela d’abord. »
- `committees.errors.unknown_person` (`meetings.service.ts:528`, raised for staff in attendance): "Choose staff from the list." / «اختر الموظفين من القائمة.» / « Choisissez des membres du personnel dans la liste. »

**M6. Investigation PDF labels.**
- `report-pdf.ts:225` «لم يحن بعد» beside "Approved on" reads as "its time has not come" → «لم يُعتمد بعد».
- `:226` → «أسئلة «لماذا» الخمسة», as decided in review 17.
- `:147` "Causes answered" → "Causes addressed".

**M7. Evidence reference: typed text in a sentence, using a filter template.** `action-page.tsx:243` fills `t.filters.chip` with `action.evidenceReference`, unisolated. An English value ending in a full stop flips on an Arabic page (review 17 M9). Render the value in `<bdi>`, and use a labelled template rather than the filter chip's. Also align the CSV with the screen:
- `tracker/wording.ts:53` → "Where the evidence is kept"
- `:81` → «مكان حفظ الدليل»
- `:109` and `actions.evidenceReference` (fr) → « Lieu de conservation de la preuve »

**M8. The effectiveness check due date has two names.** The screen says "Effectiveness check due" / «موعد التحقق من الفعالية». The audit and CSV say "Check due date" / «موعد استحقاق التحقق». Use "Effectiveness check due date" / «موعد التحقق من الفعالية» / « Échéance de la vérification de l’efficacité » in `audit/wording/*:522-523` and `tracker/wording.ts:55,83,111`.

**M9. Arabic notification that does not lead with the reference** (review 16 M7): `committee_minutes_returned` → «محضر اجتماع اللجنة {reference}: أُعيد إلى المسودة مع تعليق.»

## Low

- **L1. Arabic:**
  - `tracker/wording.ts:84` `checkedBy` «تحقّق منه» is a masculine verb before a name → «جهة التحقق».
  - `audit/wording/ar.ts:526` «متابعة لـ» ends in a dangling لـ → «يتابع الإجراء».
  - `committees.form.minutesDueDays` → «مهلة إرسال المحضر بعد الاجتماع (بالأيام)».
  - `committees.form.signatureDueDays` → «مهلة توقيع المحضر بعد إرساله (بالأيام)».
  - `committees.page.neverMet` «كان موعد أول اجتماع لا يتجاوز» → «لم تجتمع بعد، وكان أول اجتماع مستحقًا في موعد أقصاه {dueBy}.»
  - `committees.page.notMet` → «لا اجتماع منذ {date}، وكان الاجتماع التالي مستحقًا في موعد أقصاه {dueBy}.»
  - `investigations.errors.weak_only_unacknowledged` → «أكّد الإقرار الخاص بالتوصيات الأضعف قبل التقديم.»
  - `email/wording/ar.ts:163` → «حدّ التأخر المحتسب (بالأيام): أكثر من {count}».
  - `actions.settings.checkDueDays` → «عدد الأيام بين الإنجاز وموعد التحقق من الفعالية».
- **L2. English:**
  - `actions.settings.checkDueDays` → "Days from completion to the effectiveness check".
  - `committees.form.signatureDueDays` → "Days to sign the minutes once sent".
  - `investigations.report.missing.strong_action` → "A sentinel event needs at least one stronger or intermediate action created from the investigation, or a reason why there is none."
  - `report.noAssignee.none_eligible` "Nobody holds what a step of the route names." → "Nobody holds the role a step of the route names." (ar «لا يوجد من يشغل الدور المحدد في إحدى خطوات المسار.»)
  - `audit/wording/en.ts:524` `next` "Then" → "Next step".
  - `:805` → "Follow-up action created".
  - `email/wording/en.ts:163` → "Counted when overdue by more than {count} days."
- **L3. French:**
  - `committees.page.cadence` « Se réunit » with the value « Mensuelle » does not agree → « Fréquence des réunions », as the form.
  - `investigations.incident.notTracked` « n’a pas le module » → « ne dispose pas du module Enquêtes ».
  - `audit/wording/fr.ts:527-528` « Suite de » → « Fait suite à ».
  - `committees.form.minutesDueDays` and `signatureDueDays` → « Délai d’envoi du procès-verbal après la réunion (jours) » / « Délai de signature après l’envoi (jours) », as the audit labels.
- **L4. Still open from review 16 (L3):** `committees.meeting.fingerprint` «البصمة», and now also `minutes-pdf.ts:118` «البصمة (SHA-256)». Change both to «البصمة الرقمية».
- **L5. Names in sentences:** `meeting-page.tsx:274` (`returnedBy`) and `:491` (`preparedBy`) fill names into a sentence without `<bdi>`.

## Not language, but seen

`sentinel_without_investigation` calls `mail.enqueue` (`investigations/notifier.ts`). The kind is not in `IMMEDIATE` and has no digest line, so it never reaches email. If email was intended, it needs both.

## What I opened and what I only read

- **Screens opened:** none. No screenshots exist for these screens, and the apps were not running.
- **Read:**
  - the dictionary diff since `7d00e6e` (all 79 keys) and related sections;
  - `components/actions/{action-page,settings,tracker}.tsx`;
  - `components/committees/{committee-form,committee-page,committees-list,meeting-page}.tsx`;
  - `components/investigations/{list,report,settings,investigation-page}.tsx`, `incident-detail.tsx` and `notifications-view.tsx` (the changed parts);
  - `minutes-pdf.ts` in full;
  - the changes to `report-pdf.ts`, `audit/wording/*`, `email/wording/*`, `tracker/wording.ts`, `reports/wording/*` and `packs/wording.ts`;
  - the error codes in the changed services, and `investigation-check.service.ts` and `committee-check.service.ts` for who gets notified and what is stored.

My dictionary diff is at `/tmp/claude-0/-home-user-Trustline/27e57dce-c135-50c8-8f6c-7e38b18410e5/scratchpad/dictdiff.txt`.

## Decisions

1. Use label-then-count for any count of days or members in Arabic (H1). Make it the rule for new keys.
2. Show the quorum as two separate numbers, present and required, on screen and in the PDF (H2).
3. Committee notifications carry the committee name, never its code (H3). This needs `name` in the notification data.
4. Arabic for a deadline date is «الموعد النهائي»; «مهلة» stays for periods in days (M2). French for the sentinel deadline is « Date limite (événement sentinelle) ».
5. "Others in attendance": «الحاضرون من غير الأعضاء» / « Assistent également » / "In attendance" everywhere (M4).
6. The effectiveness check date is «موعد التحقق من الفعالية» on screen, in the audit log and in the CSV (M8).
7. Who to change:
   - **Omar** (web keys and components): H2 screen, H3 keys, H4, M2 to M5 keys, M7 component, L1 to L3 keys, L5.
   - **Ziad** (minutes PDF and committee wording): H1 PDF, H2 PDF, M4 PDF and audit, L4.
   - **Hadi** (investigation PDF, notifier and audit): M1 PDF, M2 PDF, M3 audit, M6.
   - **Karim** (tracker and action audit and email): M1 email, M7 CSV, M8, L1 and L2 audit and email lines.
   - H3's data change is in `committee-check.service.ts`: Ziad, or whoever owns committees on the API.