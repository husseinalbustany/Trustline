# Language review 15: training screens and assistant figures

## Decisions

All accepted. H3: تكليف everywhere in Arabic. H4: «Inscription» in French. H2 includes the 12 missing AI and assistant audit labels. M1 and M3 (certificate wording) go to Ziad with the certificate PDF; the rest to Maya.

## Training and `assistant.figures`: language review (en / ar / fr)

I found 4 high, 11 medium and 8 low findings. The worst are a wrong Arabic plural in the training matrix, a training audit entry that shows as a raw code, and three different Arabic words (and two French ones) for the same "assignment".

**What I could check and what I couldn't:**
- **Screens:** I couldn't open any. Nothing was running on :3000 or :3001, and I didn't start the database or dev servers because engineers are editing at the same time. All screen findings come from the code and your existing screenshots.
- **Screenshots:** I looked at the Arabic ones (catalogue 1280, course 1280, matrix 1280, assignments 390, mine 390, mine-completed 390, records 1280 and 390, publish-v2 390, ended 390, job roles 390, notification 390, and shots-training/my-training-ar-390) and the French records and user screens at 390.
- **Screenshots are slightly out of date:** they were taken a few minutes before the last commits to the training components.
  - t12 shows a raw `manager` reason. Current code (`work.tsx:80-81`) filters unknown reasons, so that is already fixed.
  - t26 shows older notification wording.
  - The orange "1 Insight" badge in every shot is the Next.js developer overlay, not app text.

**Checks that passed:**
- The en, ar and fr dictionaries have the same keys and the same `{placeholders}`.
- The training components and `assistant.tsx` use no left/right, `ml-`/`pr-` style classes.
- Course codes, certificate numbers, date inputs and number inputs are `dir="ltr"` or `<bdi dir="ltr">`.
- `fill()` isolates every inserted value, and digits are Western (0-9).

The three dictionaries are line-aligned, so each line number below (all in `apps/web/src/i18n/dictionaries/`) is the same in `en.json`, `ar.json` and `fr.json`.

---

### High

**H1. Wrong plural for days in the matrix, in all three languages.**
- Where: `training.requirements.within` (line 5553), used at `apps/web/src/components/training/work.tsx:277`.
- Problem: Arabic «خلال {days} يومًا» gives «خلال 7 يومًا», which is wrong for 3–10 days (should be أيام), and for 1 and 2 days. English shows "within 1 days" and French "sous 1 jours".
- Fix: change the value to en `"within {days}"`, ar `"خلال {days}"`, fr `"sous {days}"`. In `work.tsx:277` use `fill(r.within, { days: durationFormat(lang)(x.dueDays, "day") })`, which already gives «7 أيام» and «14 يومًا».

**H2. A training audit action has no label on the web.**
- Where: `training_certificate_printed` exists in `apps/api/src/audit/actions.ts:313` and in the API wording files, but not in `audit.actions` (around lines 3309-3322) of any web dictionary.
- Problem: `audit-viewer.tsx:266` and `:545` fall back to the raw code, in Arabic too.
- Fix: add after `training_record_voided`:
  - en: "Training certificate printed to PDF"
  - ar: «إعداد ملف PDF لشهادة تدريب»
  - fr: «Impression d'une attestation de formation en PDF»
- Outside training, 12 AI and assistant actions are missing the same way, for example `ai_suggestion_made` and `assistant_draft_started`.

**H3. Arabic uses three words for one "assignment" (إسناد, تكليف, and «موعد إتمامه» vs «موعد الاستحقاق» for the due date).**
- Where they differ:
  - The screens and the nav (line 61) say إسناد/إسنادات.
  - The audit log (3316-3319), the entity name (3361), the permission text (1827) and the API audit wording (`apps/api/src/audit/wording/ar.ts:209-212`, plus the field labels `reopened` and `assigned`) say تكليف.
  - The incident screens also say تكليف.
- Fix: use تكليف everywhere. «إسنادات» is also an awkward plural.
  - line 61 `trainingAssignments`: «تكليفات التدريب»
  - 5560 `assignments.title`: «التكليفات»
  - 5561 `assignments.description`: «من عليه إتمام أي دورة، وموعد استحقاقها.»
  - 5562 `assign`: «تكليف بدورة»
  - 5563 `assigned`: «كُلِّف {made} من أصل {asked}.»
  - 5577 `empty`: «لا تكليفات.»
  - 5581 `withdraw`: «سحب التكليف»
  - 5583 `withdrawn`: «سُحب التكليف.»
  - 5554 `requirements.open`: «التكليفات المفتوحة: {count}»
  - 5538 `requirements.added`: «أُضيف. عدد من يشملهم الآن: {covers}. يُكلَّفون بالدورة خلال 15 دقيقة.»
  - 5530 `reasons.manager`: «بتكليف من أحد المسؤولين»
  - 5495 `retrain.yes`: «نعم: تكليفهم بها من جديد»
  - 5516 `mine.empty`: «لا شيء مطلوب منك.»
  - 5616 `errors.unknown_person`: «لا يمكن تكليف أحد الأشخاص المختارين بهذه الدورة.»
  - 5618 `errors.not_open`: «لم يعد هذا التكليف مفتوحًا. أعد تحميل الصفحة.»
  - 696 `notifications.training_assigned`: «التدريب {code}: كُلِّفت به، وموعد استحقاقه {date}.»
  - 697: «التدريب {code}: موعد استحقاقه {date}.»
  - 698: «التدريب {code}: كان موعد استحقاقه {date}.» (this matches `action_due_soon` and `action_overdue`)
  - 3318 `audit.actions.training_due_changed` and `apps/api/src/audit/wording/ar.ts:211`: «تغيير موعد استحقاق التدريب»

**H4. French uses "Affectation" on screens and "Inscription" in the audit log and permissions.**
- Problem: in a hospital, «affectation» means posting staff to a unit, so it is misleading here.
- Fix: use "Inscription" throughout.
  - 61: «Inscriptions aux formations»
  - 5560: «Inscriptions»
  - 5562: «Inscrire à une formation»
  - 5563: «Inscriptions faites : {made} sur {asked}.»
  - 5577: «Aucune inscription.»
  - 5581: «Retirer l'inscription»
  - 5583: «Inscription retirée.»
  - 5554: «Inscriptions ouvertes : {count}»
  - 5538: «Ajoutée. Personnes concernées à ce jour : {covers}. Elles y sont inscrites sous 15 minutes.»
  - 5530: «Inscription par un responsable»
  - 5495: «Oui : les réinscrire»
  - 5516: «Aucune formation ne vous est demandée.»
  - 5616: «L'une des personnes choisies ne peut pas être inscrite à cette formation.»
  - 5618: «Cette inscription n'est plus ouverte. Rechargez la page.»

### Medium

**M1. Arabic certificate uses a gendered verb after the name.**
- Where: `apps/api/src/training/certificate/wording.ts:61-62` produces «يُشهد بأن {name} أتمّ», which is wrong for a woman.
- Fix (noun pattern): `certifies: 'يُشهد بإتمام'`, `completed: 'الدورةَ التدريبية'`, which reads «يُشهد بإتمام [name] الدورةَ التدريبية …».

**M2. Same card, two genders, plus a verb before the date.**
- Problem: the state pill says «مستحق» (masculine) while the line beside it says «مستحقة في» (feminine). It shows on the assignments-ar-390 and mine-ar-390 screenshots.
- Fix: use the noun pattern for the dates.
  - 5518 `mine.dueOn`: ar «موعد الاستحقاق: {date}», en "Due: {date}", fr «Échéance : {date}». The French also fixes «avant le», which wrongly excludes the due day itself.
  - 5517 `mine.completedOn`: ar «تاريخ الإتمام: {date}»
  - 5640 `records.line`: ar «تاريخ الإتمام: {date}، الإصدار {version}، {how}»

**M3. Arabic delivery pills mix genders.**
- Where: lines 5449-5452 give «حضوري» (masculine) next to «إلكترونية» and «مدمجة» (feminine).
- Fix: `classroom` «حضورية», so all agree with دورة.
- The certificate (`certificate/wording.ts:68`) says «دورة عبر الإنترنت», but the spec glossary (`docs/specs/training.md:1208`) says «دورة إلكترونية». Use «دورة إلكترونية», and `external` «تدريب خارج المنشأة».

**M4. French conflates the training record with the certificate.**
- Problem: the spec glossary (training.md:1215-1216) has record = «attestation de suivi» and certificate = «attestation de formation». The screens use «attestation de formation» for the records list, then label the certificate number just «Attestation», so the user page reads «Attestations de formation … Attestation CRT-…».
- Fix:
  - 5631: «Mes attestations de suivi»
  - 5632: «Attestations de suivi»
  - 5633: «Aucune attestation de suivi pour l'instant.»
  - 5650: «Annuler l'attestation de suivi»
  - 5653: «L'attestation de suivi est annulée.»
  - 5625: «Cette attestation de suivi est déjà annulée. Rechargez la page.»
  - 5649 `certificate`: «Attestation de formation»
  - 5663: «Numéro d'attestation de formation»
  - `voidIntro` (5651): use «attestation de suivi»
  - 1826 `training.view`: «Consulter les attestations de suivi et la conformité des personnes»

**M5. French "Fonction" means two different things on the same user page.**
- Problem: `admin.users.form.jobTitle` (fr line 1519) is «Fonction», the free-text job title. The «Fonctions» panel next to it is the training job roles.
- Fix: line 1519 «Intitulé de poste», which matches line 3837 «Intitulés de poste».

**M6. Hard-coded Latin comma in a component.**
- Where: `apps/web/src/components/training/work.tsx:81` uses `.join(", ")` to join reasons, so Arabic gets "," instead of «، ».
- Fix: add a key `training.separator` with en ", ", ar "، ", fr ", ", the same as `assistant.figures.separator`, or use `Intl.ListFormat(lang)`.

**M7. An unknown job role shows as "Someone".**
- Where: `work.tsx:156` falls back to `t.someone` («شخص ما»).
- Fix: add `training.someJobRole`: en "A job role", ar «فئة وظيفية», fr «Une fonction».

**M8. Course details label carries a unit.**
- Problem: `courses.renewal` (5464) «التجديد كل (أشهر)» / "Renew every (months)" is reused as the details label at `catalogue.tsx:460`, over the value «12 شهرًا». As a form label, «(أشهر)» is also awkward.
- Fix:
  - Form label: ar «مدة التجديد (بالأشهر)», which matches `duration` «المدة (بالدقائق)» and the API field `renewalMonths`. en "Renewal period (months)". fr «Périodicité de renouvellement (mois)».
  - Details: add `courses.renewalLabel`: en "Renewal", ar «التجديد», fr «Renouvellement».

**M9. "Documents it teaches" is a literal translation and doesn't match the audit wording.**
- Where: 5501 «الوثائق التي تعلّمها» and 5532 «تغيّرت وثيقة تعلّمها». The audit field label says «الوثائق التي تتناولها».
- Fix:
  - 5501: ar «الوثائق التي تتناولها», en "Documents it covers", fr «Documents traités»
  - 5532: ar «عُدِّلت وثيقة تتناولها الدورة», en "A document it covers was revised", fr «Un document traité a été révisé»

**M10. "Improvement action" is not the app's term.**
- Where: 5531 `reasons.action`. The app calls these corrective actions.
- Fix: en "From a corrective action", ar «من إجراء تصحيحي», fr «Issue d'une action corrective».

**M11. Unclear error messages (en, ar, fr).**
- 5621 `same_person`:
  - en "You cannot do this for your own training. Ask another manager."
  - ar «لا يمكنك القيام بهذا لتدريبك أنت. اطلبه من مسؤول آخر.»
  - fr «Vous ne pouvez pas le faire pour votre propre formation. Demandez-le à un autre responsable.»
- 5624 `expires_before_completed`:
  - en "The "Valid until" date cannot be before the completion date."
  - ar «لا يمكن أن يسبق تاريخ «صالح حتى» تاريخَ الإتمام.»
  - fr «La date « Valable jusqu'au » ne peut pas précéder la date de suivi.»
- 5619 `nothing_to_complete`:
  - en "This course is not assigned to you now. Reload the page."
  - ar «هذه الدورة غير مطلوبة منك حاليًا. أعد تحميل الصفحة.»
  - fr «Cette formation ne vous est pas demandée actuellement. Rechargez la page.»

### Low

**L1. Arabic wording that reads as a literal translation.**
- 5536: «الدورات المطلوبة من كل وحدة وفئة وظيفية، ومهلة إتمامها.»
- 5429: «المهن التي يزاولها الموظفون، مثل ممرض أو عامل نظافة. تُحدَّد متطلبات التدريب بحسب الوحدة والفئة الوظيفية.»
- 5461: «الوحدة المسؤولة»
- 5508 (course `superseded`): «حلّ محله إصدار أحدث», the same as documents (line 1933)
- 5527: «مطلوبة لفئتك الوظيفية» (en "Required for your job role", fr already says «fonction»)
- 5568 `filter` «العرض»: change to «الحالة» (en "State", fr «État»)
- 5645 `how.imported` «مستورد»: change to «بالاستيراد», parallel to «إلكترونيًا» and «في جلسة»

**L2. "Empty:" help texts.**
- Lines 5465, 5550 and 5661 should follow the pattern already reviewed at ar line 2324:
  - 5465: ar «اتركه فارغًا إن كانت تُؤخذ مرة واحدة.», en "Leave empty if it is taken once.", fr «Laissez vide si elle se suit une seule fois.»
  - 5550: ar «اتركه فارغًا لاستخدام المدة الافتراضية للمنشأة.», en "Leave empty to use the organization's default."
  - 5661: ar «اتركه فارغًا لاستخدام مدة تجديد الدورة.», en "Leave empty to use the course's renewal period."
- French 5433/5434/5475 «En service / Hors service» means "out of order". Use «Active» / «Inactive».

**L3. Module overview wording (line 842).**
- "by role … by department" should name the training terms: en "Required training by job role, and compliance by unit", ar «التدريب المطلوب حسب الفئة الوظيفية، ونسب الالتزام حسب الوحدة», fr «Formations requises par fonction, et conformité par unité».

**L4. Digest line counts courses but says "training".**
- Where: `apps/api/src/email/wording/ar.ts:156` and `en.ts:156`.
- Fix: ar «دورات تدريبية مستحقة: {count}», en "Courses due: {count}", which matches «إجراءات مستحقة».

**L5. Course option text is not isolated like the other two lists.**
- Where: `records.tsx:278` builds the course option without the FSI/PDI isolation used at `work.tsx:208` and `:443`.
- Fix: use `` {`${c.code} · ⁨${inLang(c.name)}⁩`} ``.

**L6. The outside issuer's name and number run together.**
- Where: `records.tsx:142-150`. It reads "Regional training centre BLS-77812" with no label, and wraps badly at 390px in the older screenshot.
- Fix: add `records.issuedBy`: en "Given by {issuer}, no. {number}", ar «الجهة المانحة: {issuer}، رقم {number}», fr «Délivrée par {issuer}, n° {number}».

**L7. Job roles tab is off-screen at 390px.**
- Where: `apps/web/src/components/admin/settings-tabs.tsx:38`. On the job roles screen at 390px, the current tab is scrolled out of view, in RTL as well.
- Fix: scroll the `aria-current` tab into view on mount.

**L8. Date inputs show the browser's "mm/dd/yyyy" on Arabic pages.**
- This is the native control and can't be fixed in a dictionary. I mention it in case it matters.

### `assistant.figures.*` (lines 5170-5181) and `apps/web/src/components/ai/assistant.tsx`

The keys match across all three files, and the status words match the incident statuses (lines 140-143). Problems:

- **F1 (Medium), French reads heavily:**
  - 5172: «Incidents visibles pour vous dont le délai de tri est dépassé : {count}»
  - 5173: «Incidents visibles pour vous encore ouverts après le délai de clôture : {count}»
  - 5175: «Incidents visibles pour vous, déclarés depuis le {from}, par type : {list}»
  - 5176 and 5177: the same pattern with «en {month}»
- **F2 (Low), Arabic:**
  - 5180 `none` «لا شيء»: use «لا حوادث».
  - 5174: «الحوادث المفتوحة التي كُلِّفت بمعالجتها: {count}», which matches the incident wording «ما كُلِّفتُ به».
- **F3 (Low), numbers are formatted unevenly:** `assistant.tsx:315` and `:319` pass raw counts to `fill`, while list items use `numberFormat(lang)`. Format `new`, `triaged`, `inProgress`, `awaitingSignOff` and `count` the same way so large numbers get the same grouping.
- **F4 (Low), item format:** 5178 `item` "{name} {count}" is ambiguous when a category falls back to its code or ends in a digit. Use "{name} ({count})" in all three.
- **F5 (Low), unclear text when a figure has no values:** 5181 `earlier` is shown when the API stored no values, and doesn't say why no number appears. Use en "Figures counted at the time of this answer, not kept", ar «أرقام حُسبت وقت الإجابة ولم تُحفظ», fr «Chiffres calculés au moment de la réponse, non conservés».

### Files reviewed
- `/home/user/Trustline/apps/web/src/components/training/{catalogue,common,job-roles,records,work}.tsx`
- `/home/user/Trustline/apps/web/src/app/[lang]/(app)/training/**`
- `/home/user/Trustline/apps/web/src/app/[lang]/(app)/admin/settings/job-roles/page.tsx`
- `/home/user/Trustline/apps/web/src/components/admin/user-form.tsx` (training panels)
- `/home/user/Trustline/apps/web/src/components/ai/assistant.tsx`
- `/home/user/Trustline/apps/web/src/i18n/dictionaries/{en,ar,fr}.json`
- `/home/user/Trustline/apps/api/src/audit/wording/{en,ar,fr}.ts`
- `/home/user/Trustline/apps/api/src/email/wording/{en,ar,fr}.ts`
- `/home/user/Trustline/apps/api/src/email/digest.service.ts`
- `/home/user/Trustline/apps/api/src/training/certificate/wording.ts`
- `/home/user/Trustline/docs/specs/training.md` (terminology table)

I modified no files.