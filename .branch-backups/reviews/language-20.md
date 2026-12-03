# Decisions: all recommendations taken (2 Dec)

# Language review 20: wording added since review 19 (EN / AR / FR)

**Screens:** I opened none and took no screenshots, as you asked me not to start servers. All findings below come from reading the code at HEAD.

**What I read:**
- The diff `2e2f6b8..HEAD` (2e2f6b8 is "Language review 19: findings and decisions") in the three dictionaries, `email/wording/*`, `email/render.ts`, `digest.service.ts` and `audit/wording/*`.
- The new incident PDF, `apps/api/src/incidents/record-pdf.ts`, in full.
- `apps/web/src/components/admin/incident-categories.tsx` in full, and its page.
- The diffs of `notifications-view.tsx`, `lib/notifications.ts`, `risk-form.tsx`, `localized-field.tsx`, `required-messages.tsx`, `recommendations.tsx`, `incidents-list.tsx`, `risk-sections.tsx` and `settings-tabs.tsx`.
- To check the review 19 fixes: `action-pdf.ts` and `staff-import.tsx`.

## What is clean
- **Keys:** all 6,397 keys are in `en`, `ar` and `fr`. None is empty, and every placeholder matches across the three files.
- **Layout and code:** no left/right classes, no code that branches on a particular language, and no text written into the changed markup. The only gap is the empty column heading in L5.
- **Review 19 fixes all held:**
  - H1, M1, M2 (the Arabic counts), M3 ("not effective"), M4, M5 and M6 (« date limite », «بلا تحقيق»).
  - M7: three subjects for the weekly investigations email, and the overdue line only when above 0.
  - M8: `<p dir="auto">`, `<bdi>` and `listSeparator` in the action PDF.
  - M9: «جهة الإضافة» and «جهة الإنجاز».
  - The Lows, the relabelled audit fields, `lineNumber`, and the email and employee number on the import screen.
- **The rules you named:**
  - Label-then-count holds in every new Arabic count: `exportTooMany`, `too_many_categories`, `report_pack_unsent`, `risk_proposal_waiting`, `usedBy` and the training digest.
  - English says "not effective" everywhere.
  - Names and references are isolated: `fill()` everywhere, `<bdi>` for category names, `<code dir="ltr">` for codes, and LRI in the PDF.

## High

**H1. The training digest's "revised" line is ambiguous in Arabic and uses the wrong term in every language.**
- Where: `apps/api/src/email/wording/ar.ts:235`, `en.ts:235`, `fr.ts:237`.
- In Arabic, «دورات عُدّل إجراؤها» reads as "courses whose action was changed". Throughout the product, الإجراء means a corrective action.
- What the query actually finds is a linked *document* that published a newer version (`assignments.service.ts:328`). The existing reason key already says "A document it covers was revised" / «عُدِّلت وثيقة تتناولها الدورة».
- Fix:
  - en: "Courses with a linked document revised since their current version: {count}"
  - ar: «دورات عُدّلت وثيقة مرتبطة بها بعد إصدارها الحالي: {count}»
  - fr: « Formations dont un document lié a été révisé depuis leur version en vigueur : {count} »

**H2. The incident PDF's timeline columns have the wrong headings.**
- Where: `record-pdf.ts:332-333`, which uses `[w.reported, w.staff, w.timeline]`.
- The columns hold the time of the step, who did it (which can be "The reporter"), and the step itself. They are headed "Reported / Staff / Timeline" in every language, on a record that goes to committees and surveyors.
- Fix: add three keys and use them as the headings:
  - `when`: "When" / «الوقت» / « Date »
  - `by`: "By" / «بواسطة» / « Par »
  - `event`: "Step" / «الإجراء المتّخذ» / « Étape »
- Or, to avoid الإجراء altogether, use «الخطوة» for `event` in Arabic.

## Medium

**M1. The incident PDF does not isolate typed text, against review 19 decision 5.**
- `record-pdf.ts:305`: `paragraphs()` writes a bare `<p>`. → `<p dir="auto">`, as `action-pdf.ts:238` does.
- This covers the description, immediate action, closure summary, reason for not taking forward, and every comment.
- `record-pdf.ts:342`: the comment's meta line joins time · name · "Internal" with no isolation. A Latin name in an Arabic PDF reorders around the "·". → wrap the name in FSI/PDI (U+2068/U+2069).

**M2. The month in committee pack notices is printed in Arabic-Indic digits.**
- Where: `notifications-view.tsx:392`, which uses `new Intl.DateTimeFormat(lang, …)`.
- With `ar`, it prints «نوفمبر ٢٠٢٦», while every other date and number uses Western digits (`lib/format.ts:7`).
- Fix: use `withWesternDigits(lang)`, or `dateTimeFormat(lang, "UTC", { month: "long", year: "numeric" })`.

**M3. A French sentinel deadline is called « échéance » again, against decision 4.**
- `fr.json:224` `dashboard.sentinelUntrackedHelp`: « Échéance passée : {past}. » → « Date limite passée : {past}. »
- `fr.json:225` (smaller fix): « la date limite sentinelle » → « la date limite de l’événement sentinelle ».

**M4. The incident PDF uses different terms from the incident screens** (`record-pdf.ts`).
- ar `statuses` (line ~162):
  - triaged «مفروز» → «تم الفرز»
  - in_progress «قيد المتابعة» → «قيد المعالجة»
  - awaiting_sign_off «بانتظار الاعتماد» → «بانتظار اعتماد الإغلاق»
- ar `events`: sign_off_requested «طلب الاعتماد» → «طلب اعتماد الإغلاق»; signed_off «الاعتماد» → «اعتماد الإغلاق».
- en `events`: "Sign-off asked for" → "Sign-off requested for closure"; "Signed off" → "Signed off and closed".
- fr:
  - `harm` « Niveau de dommage » → « Niveau de préjudice »
  - `reported` « Signalé le » → « Déclaré le »
  - `events.reported` « Signalement » → « Déclaration »
  - `place` « Lieu » → « Lieu de l’événement »
  - `sign_off_requested` → « Demande de validation de la clôture »
  - `signed_off` → « Validation de la clôture »
- ar `staff: 'الموظفون'` (:144) labels a single actor → «أحد الموظفين». fr `staff: 'Personnel'` (:204) → « Un membre du personnel ».

**M5. Incident categories: "switch on/off" and "report" do not match the rest of the product.**
- ar `switchOn` «إعادة التشغيل» (ar.json:2239) means restarting a machine. The rest of the admin uses «تفعيل» / «إلغاء التفعيل». Fix:
  - `switchOn` → «إعادة التفعيل»
  - `switchedOn` (ar.json:2260) → «أُعيد تفعيل الفئة.»
  - `last_category` → «… فعّل فئة أخرى أولًا.»
  - `switchOffBody` ending → «يمكنك إعادة تفعيلها.»
- Keep «إيقاف الاستخدام» and «خارج الاستخدام»; policies and committees already say «خارج الاستخدام».
- fr « hors service » reads as "broken". The org screens use « Désactiver / Réactiver ». Fix:
  - `switchOff` → « Désactiver »
  - `switchOn` → « Réactiver »
  - `off` → « Désactivée »
  - `inUse` → « Active »
  - `categoryOff` → « {name} (désactivée) »
  - `switchedOff` → « Catégorie désactivée. »
  - `switchedOn` → « Catégorie réactivée. »
  - `switchOffTitle` → « Désactiver : {name} »
  - `code_taken` / `name_taken` / `last_category` / `too_many_categories`: « hors service » → « désactivée(s) », « en service » → « active ».
- fr uses « signalement » for a report in `description`, `switchOffBody` and `last_category` (fr.json:2229, 2241, 2269). Everywhere else it is « déclaration », about 90 times. → « une déclaration est classée », « les nouvelles déclarations », « une déclaration en a besoin ».

**M6. `too_many_categories` is unclear in all three languages** (en/ar/fr.json:2275).
- "Rename or switch on one you no longer use instead" does not say what to do.
- en: "There can be at most {limit} categories, switched-off ones included. Instead of adding one, rename a switched-off category and switch it on again."
- ar: «الحد الأقصى لعدد الفئات، بما فيها الفئات خارج الاستخدام: {limit}. بدلًا من إضافة فئة، أعد تسمية فئة خارج الاستخدام ثم أعد تفعيلها.»
- fr: « Il peut y avoir au plus {limit} catégories, désactivées comprises. Plutôt que d’en ajouter une, renommez une catégorie désactivée et réactivez-la. »
- Code: `explain()` in `incident-categories.tsx:82` should fill `{limit}` from the error details (the API sends `limit`), instead of the hard-coded 200.

**M7. The new risk form message uses the wrong word for the organization** (`ui.anyLanguageRequired`, line 6576 in each file).
- ar «لغات المؤسسة» → «لغات المنشأة». المنشأة is used 132 times; this is the only «المؤسسة».
- fr « l’organisation » → « l’établissement », which is used 124 times.

**M8. `risk_proposal_waiting` is unclear** (line 879 in each file).
- "The proposal of {reference}" does not say a risk is proposed for the register.
- en: "Risk {reference}, proposed for the register, is still waiting for a decision. Days it has waited, at least: {days}."
- ar: «الخطر {reference} مقترح للإدراج في السجل ولا يزال بانتظار القرار. أيام الانتظار، على الأقل: {days}.»
- fr: « Le risque {reference}, proposé au registre, attend toujours une décision. Jours d’attente, au moins : {days}. »

## Low

- **ar `dashboard.cards.sentinelUntracked`** (ar.json:139): «دون تحقيق معتمد» → «بلا تحقيق معتمد», per the single phrasing of decision 4.
- **Training digest, `trainingOutOfAttempts`:**
  - en.ts:234 → "Courses where someone has used every quiz attempt: {count}"
  - ar.ts:234 «متدربون» implies three or more → «دورات استنفد فيها متدرب أو أكثر محاولات الاختبار: {count}»
  - fr.ts:236 → « Formations dont des personnes ont épuisé leurs tentatives de quiz : {count} »
- **ar `trainingExpiring`** (ar.ts:231): «تدريبات … صلاحيتها» → «تدريب تنتهي صلاحيته خلال 60 يومًا: {count}», to match the dashboard card.
- **fr `committee_minutes_signed`** (fr.ts:123): « vous étiez présent(e) » → « vous avez assisté à la réunion ». No (e) forms, as in review 19's « modifié(e) » fix.
- **ar incident categories code wording:** `codeHelp` (ar.json:2232) says «تبدأ بحرف», but the subject is الرمز → «يبدأ بحرف», as `errors.invalid` already has it.
- **fr `clinicalNote`** (fr.json:2235): « Modifiez-le » has no clear antecedent → « Vous pouvez changer ce réglage dans les paramètres de l’IA. »
- **`incident-categories.tsx`:**
  - `:216`: the Rename / Switch off column has `header: ""`, which gives an empty table heading for screen readers. → add a key `col.changes` ("Changes" / «التعديلات» / « Modifications »), shown as sr-only if needed.
  - `:256`: the `pattern` mismatch message is the browser's own, in the browser's language. → `title={w.codeHelp}`, or `setCustomValidity(w.errors.invalid)` on `patternMismatch`. The same gap exists in `training/job-roles.tsx:91`, so it is not new.
- **Risk form, `required="any"`** (`localized-field.tsx`): nothing says before sending that one language is needed. The label just loses its "(optional)" mark. → show `anyLanguageRequired` as help text when `required === "any"` and there are two or more languages.
- **Incident CSV and PDF, `excerpt`:** "Description (start)" / «الوصف (البداية)» / « Description (début) » → "Description (first words)" / «الوصف (مقتطف)» / « Description (extrait) ».
- **Incident PDF, status changes** print only "Status changed", with no from/to as on screen. Consider reusing the screen's «تغيير الحالة من «{from}» إلى «{to}»» wording.

## Decisions (proposed)
1. Training wording calls a policy or procedure a **document** (en "document", ar «وثيقة», fr « document »). In Arabic, «إجراء» is kept for actions only.
2. Every new PDF follows decision 5 from review 19, and the incident PDF is no exception: typed text in `<p dir="auto">`, and names isolated inside joined lines.
3. Each PDF uses the exact status and event words of its screen dictionary. It does not get its own variants.
4. Switching an item off or on is ar «إلغاء التفعيل / إعادة التفعيل» (state «خارج الاستخدام»), fr « Désactiver / Réactiver » (state « Désactivée »). « Hors service » and «إعادة التشغيل» are retired.
5. fr: a report is always « déclaration », never « signalement ». ar: the client is always «المنشأة»; fr: always « l’établissement ».
6. Every date or month built with `Intl` on screen goes through `withWesternDigits`.
7. A limit the API sends (`limit`) is filled into the message, not written into the dictionary.