# Decisions: all recommendations taken (2 Dec)

# Language review 19: wording added on 2 December (EN / AR / FR)

I changed no files and started no servers, so I opened no screens and took no screenshots. Every finding comes from reading the code at HEAD (`9cf8e9a`). I read:
- the wording diff `e5c287e..HEAD` for the three dictionaries, `email/wording/*`, `audit/wording/*`, `action-pdf.ts` (in full), `report-pdf.ts`, `minutes-pdf.ts` and `tracker/wording.ts`;
- the screens that use the new keys: `admin/staff-import.tsx` (in full) and `admin/users/import/page.tsx`, `shell/sidebar.tsx`, `app-shell.tsx`, `lib/waiting.ts`, `actions/action-page.tsx`, `dashboard/action-tasks.tsx`, `investigations/{investigation-page,recommendations,report,analysis,settings}.tsx`, `notifications-view.tsx` and `lib/notifications.ts`, and `ui/filled.tsx`;
- the API code for the error codes and the email render for the invitation.

## What is clean

- **Keys:** all 6,346 keys are in `en`, `ar` and `fr`, and none is empty.
- **Layout classes:** no left/right classes or styles anywhere in `apps/web/src/components` or `src/app`.
- **No language special-cased:** no code branches on a particular language.
- **No text written into the changed markup.**
- **Text isolation:** `fill()` wraps every value in U+2068/U+2069 (`lib/format.ts:230`), so names and references in sentences are isolated. Bare references are `<bdi dir="ltr">` and names are `<bdi>`. Typed text is `dir="auto"`. The CSV file picker is worded in the page's language.
- **Every new error code reaches the screen:** `next_required`, `too_many_invitations`, `list_changed`, `employee_number_taken` (in the user form and in the import), `code_reserved` (`org-unit-form.tsx:142`), `signer_not_organization_wide` (through `useExplain(t.errors)`), and the sentinel days label and help.
- **Review 18 fixes all stuck, none undone by the merges:**
  - H1 to H4 in the notifications and the minutes PDF.
  - M1, M2, M3 and M6 in the investigation PDF, email and settings.
  - M4: «الحاضرون من غير الأعضاء» / « Assistent également » on screen, in the PDF and in the audit log.
  - M5 error keys; M7 (`Filled` and the CSV); M8 in the audit log and CSV; M9.
  - L1 to L4, including «جهة التحقق», «يتابع الإجراء», «البصمة الرقمية» and « Fait suite à ».
  - L5: `meeting-page.tsx:275,492` now use `<Filled>`.
- **The label-then-count rule holds** in every Arabic day or member count added today. The three exceptions are in M1 below.

## High

**H1. The French sidebar count for screen readers is not a sentence.** `common…waitingUrgent` (fr.json:72) reads « {count} en attente de votre part, dont en retard »: "dont" has no subject.
→ « {count} en attente de votre part, dont certains en retard »

**H2. The Arabic invitation email gets gender and meaning wrong** (`email/wording/ar.ts:141-142`).
- The body «منحتك {organization} إمكانية الوصول…» puts a feminine verb before a hospital name that is usually masculine (مستشفى…).
- The subject «مُنحت إمكانية الوصول إلى Trustline» has no subject. Without vowel marks it can also be read as «مَنحتُ» ("I granted").
- Fix:
  - subject → «دعوة إلى Trustline: عيّن كلمة مرورك»
  - body → «أضافتك منشأتك، {organization}، إلى Trustline. عيّن كلمة مرورك بهذا الرابط لتسجيل الدخول أول مرة.» (the verb now agrees with منشأة)

## Medium

**M1. The label-then-count rule is broken for people in the import (ar).**
- `admin.users.import.errors.too_many_invitations` (ar.json:1855) → «الحد الأقصى لمن تُرسل إليهم الروابط بالبريد في الاستيراد الواحد: {limit}. ألغِ تحديد خيار البريد للاستيراد دون إرسالها، أو قسّم الملف.»
- `import.tooManyInvites` (ar.json:1859) → «الحد الأقصى لمن تُرسل إليهم الروابط بالبريد في الاستيراد الواحد: {limit}، وعدد الأشخاص في هذا الملف: {count}. سيُضافون دون إرسال الروابط: أنشئ لكل منهم رابطًا من صفحته، أو قسّم الملف لإرسالها.»
- `import.errors.csv_too_long` (ar.json:1847), for consistency → «الملف طويل جدًا. الحد الأقصى لعدد الصفوف في المرة الواحدة: {limit}.»

**M2. The Arabic sidebar count starts with a bare number** (ar.json:72-73). «3 بانتظارك» has no noun after the number.
- `waiting` → «بانتظارك: {count}»
- `waitingUrgent` → «بانتظارك: {count}، وبعضها متأخر»

**M3. English says "did not work" where every screen says "Not effective".** The state pill, the CSV and the PDF all say "Not effective"; a quality department reports effectiveness.
- `notifications.kinds.action_not_effective` (en.json:861) → "Action {reference} was found not effective, and no further action was chosen."
- `email/wording/en.ts:136-137`:
  - subject → "Action {reference} was not effective"
  - body → "The effectiveness check of action {reference} found it not effective, and no further action was chosen. …"
- `actions.errors.next_not_allowed` (en.json:6736) → "Only an action found not effective can be reopened or followed up here."
- fr, same error → « Seule une action jugée inefficace peut être rouverte ou faire l’objet d’une action de suivi ici. »

**M4. `actions.errors.next_required` does not say what went wrong** (en.json:6735). "This action’s check was required" is unclear, and the Arabic and French copy it.
- en → "This action's effectiveness check is required, so a result of not effective needs a next step: reopen it or add a follow-up action."
- ar → «التحقق من فعالية هذا الإجراء إلزامي، فإذا لم يكن فعّالًا تلزم خطوة تالية: أعد فتحه أو أضف إجراء متابعة.»
- fr → « La vérification de l’efficacité de cette action est obligatoire : si elle n’a pas été efficace, rouvrez-la ou ajoutez une action de suivi. »

**M5. "A manager" again** (reviews 17 L8 and 18 M3). `actions.dueMoveUsed` and `dueMoveOverdue` mean whoever manages the action, as `errors.due_move_overdue` already says.
- en:
  - "You have moved the due date once. Whoever manages the action can move it again."
  - "This action is overdue: only whoever manages it can move its due date now."
- ar:
  - «نقلتَ موعد الاستحقاق مرة واحدة. يمكن لمن يدير الإجراء نقله مرة أخرى.»
  - «هذا الإجراء متأخر: لا ينقل موعد استحقاقه الآن إلا من يدير الإجراء.»
- fr:
  - « … La personne qui gère l’action peut la déplacer à nouveau. »
  - « Cette action est en retard : seule la personne qui gère l’action peut désormais déplacer son échéance. »

**M6. The French sentinel deadline is called « échéance » again** (review 18, decision 4). `notifications.kinds.investigations_overdue_digest_untracked` and `_both` (fr.json:859-860) say « dont l’échéance est passée, sans enquête ». The French email already says « date limite ».
→ « Événements sentinelles de votre périmètre dont la date limite est passée sans enquête : {untracked}. »
Use the same words in the second sentence of `_both`.

**M7. The weekly investigations email has no variant for sentinel events alone.** The app chooses among three sentences (`lib/notifications.ts:256`). The email (`email/render.ts:287-290`) always shows the subject "Investigations overdue", the investigations body, and "Investigations overdue: 0". It is sent with zero overdue investigations (`investigation-check.service.ts:353`).
- Print the overdue line only when it is above 0.
- Widen `weeklyInvestigations.body`:
  - en "This is the weekly count, in your reach, of investigations past their due date and of sentinel events past their deadline with no investigation."
  - ar «هذا هو العدد الأسبوعي، ضمن نطاقك، للتحقيقات التي تجاوزت موعد استحقاقها وللأحداث الجسيمة التي انقضى موعدها النهائي بلا تحقيق.»
  - fr « Voici le décompte hebdomadaire, dans votre périmètre, des enquêtes dont l’échéance est passée et des événements sentinelles dont la date limite est passée sans enquête. »

**M8. Action PDF: typed text is not isolated** (`apps/api/src/actions/action-pdf.ts`).
- `paragraphs()` (:230) writes `<p>` with no `dir`. The investigation PDF uses `<p dir="auto">` (review 16/17). An English note in an Arabic PDF gets its final full stop moved to the wrong end. → `<p dir="auto">`
- The evidence reference sits in a bare `<td>` (:276, :300). → `<td><bdi>…</bdi></td>`, or `dir="auto"` on the cell.
- The list of changed fields is joined with `', '` (:263). Arabic needs «، ». Add a `listSeparator` to `ActionPdfWording`, as `report-pdf.ts` has.

**M9. Action PDF (ar): masculine verbs before a name**, against review 18 L1 («تحقّق منه» → «جهة التحقق»).
- `createdBy: 'أضافه'` (:78) → «جهة الإضافة»
- `completedBy: 'أنجزه'` (:85) → «جهة الإنجاز»

## Low

- **Arabic agreement on "corrected":** `actions.noteCorrected` «مصحَّح» (ar.json) is also shown under an earlier cycle (`action-page.tsx:466`), and الدورة is feminine. The PDF has the same problem (`action-pdf.ts:94`, used at :297).
  - Use a neutral verb in both: «(صُحِّح)».
  - fr « Corrigé » after a note (fem.) has the same problem → « (correction apportée) ».
- **fr `actions.changedField`** « {field} modifié(e) » → « Modification : {field} ».
- **fr `admin.users.import.importing`** « Import… » → « Import en cours… »
- **fr `action-pdf.ts:133`** « Modifié : {fields} » → « Champs modifiés : {fields} ».
- **fr PDF:** the completion block mixes « Réalisée par » (:122) with the tracker's « Terminée le ». → « Réalisée le » in the PDF only, or « Terminée par ».
- **en `actions.correct`** "Correct" reads as an adjective on a button → "Correct wording". en `action-pdf.ts:51` "Not yet made." → "Not done yet."
- **en `admin.organization.errors.code_reserved`** → "ALL is reserved: in imports it means the whole organization. Enter a different code."
- **en `import.errors.too_many_invitations`** "Untick the email box" → "Untick the email option".
- **ar, mixed phrasing:**
  - «دون تحقيق» in `investigations_overdue_digest_untracked` and `_both` vs «بلا تحقيق» in `sentinel_untracked_past_deadline`, the email and the settings. → «بلا تحقيق».
  - `import.summary` «وفيها مشكلات: {problems}» → «الصفوف التي فيها مشكلات: {problems}».
  - `import.errors.csv_headings` «وهي اختيارية: {optional}» → «والعناوين الاختيارية: {optional}».
- **The audit labels did not follow today's sentinel days relabel** ("days from the report"):
  - `audit/wording/en.ts` `sentinelDays` "Days for a sentinel event" → "Sentinel event: days from the report"
  - ar «الأيام للحدث الجسيم» → «حدث جسيم: الأيام من تاريخ الإبلاغ»
  - fr → « Événement sentinelle : jours à compter de la déclaration »
  - ar audit `originalDueOn` «موعد الاستحقاق الأول» → «موعد الاستحقاق الأصلي», as in the tracker and the PDFs.
- **RTL on the import screen:** email and employee number are block spans with `dir="ltr"` (`staff-import.tsx:322-327`, and `:373` with `text-start`). On an Arabic page they sit flush left while the name above sits right. → `<span className="block"><bdi dir="ltr">…</bdi></span>`. `users-list.tsx` already has this pattern, so it is not new.
- **Text built in markup:** `staff-import.tsx:369` writes `{w.col.line} {number}`. → a key `lineNumber`: "Line {line}" / «السطر {line}» / « Ligne {line} ».
- **Email values:** `render.ts:205` isolates every value with LRI, including the organization name now placed in the invitation body. An FSI would suit a name better. The pattern predates today.

## Seen, not in scope

These are older Arabic number-after-count cases (count then noun), not added today:
- `ar.json:2191` `access_too_long` «{days} يومًا»
- `ar.json:2311` `reissueDue` «خلال {days} يومًا»

Both print «7 يومًا» for 3 to 10 days. → «… الحد الأقصى للمدة (بالأيام): {days}» and «إعادة الإصدار مستحقة خلال المهلة (بالأيام): {days}، أو فات موعدها».

## Screens

None opened, because I was told not to start servers. Everything listed above was only read.

## Decisions

1. Extend the label-then-count rule to every Arabic count of people, rows or waiting items, not only days and members (M1, M2).
2. Effectiveness is "effective / not effective" in every English string. "Did not work" is retired (M3).
3. "Whoever manages the action" replaces "a manager" in the action wording, as for investigations (M5).
4. « Date limite » is the only French term for the sentinel deadline, in the notifications too (M6). «بلا تحقيق» is the only Arabic phrasing.
5. Typed text in PDFs is always `dir="auto"` or `<bdi>`, and every PDF wording has its own list separator (M8).
6. Arabic labels before a name use a noun («جهة …»), never a masculine past-tense verb (M9).
7. The weekly investigations email gets the same three variants as the in-app notice (M7).