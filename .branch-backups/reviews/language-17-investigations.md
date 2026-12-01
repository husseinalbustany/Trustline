# Language review 17: Investigations

## Decisions

All accepted. French: « cause profonde », « Diagramme d'Ishikawa », « Responsable de l'enquête ». Arabic: «قيادة التحقيق», «جهة القرار», «مشاهدة مباشرة», «أسئلة «لماذا» الخمسة», «واقعة» for a timeline entry, «الإعفاء من اشتراط التحقيق». Step status words follow policies ("Not open yet" / "To decide"). Web keys and components: Omar. PDF, audit, email, reports and pack wording: Hadi (pack wording lines shared with Ziad's file: Hadi edits only the investigation lines).

# Language review 17: Investigations (EN / AR / FR)

I changed no files and did not run the app. I read the code, the three dictionaries and the API wording at `a70022c`, opened about 40 of the screenshots, and rendered the two-language PDF sample.

**The dictionaries are in step, but the signed PDF and several terms are not ready.** The PDF breaks words mid-letter and misorders fallback text, none of review 16's M5 fixes for `report-pdf.ts` have landed, and core RCA terms differ between the screen, the PDF and the audit log.

**The screenshots are from an older build** (worktree `agent-af3c5b6d24907e7d9`): they still show «قوي / ضعيف» where the dictionary now says «أقوى / أضعف». I cite keys and current code lines.

**Clean:**
- **Keys:** `en`, `ar` and `fr` have the same keys; nothing is missing in `investigations.*` (331 keys), `actions.settings.*`, `ui.person*` or the notification kinds.
- **Classes and branching:** no left/right classes and no branching on a language in `components/investigations/**` or the three route files. The only `rtl:` use is the fishbone's mirrored SVG, which is right.
- **Isolation:** references, dates, numbers and fingerprints are `dir="ltr"`; free text is `dir="auto"` or `<bdi>` (exceptions in M9).
- **Settled wording that holds:** «حدث جسيم» everywhere, «موعد الاستحقاق» in `moves.*` and `recs.*`, "More options", the noun pattern in `report.submittedBy`, `report.decidedBy` and `notes.corrected`.
- **Fishbone in Arabic:** head at the inline end, bones lean towards it, labels readable, nothing overlapping at 1280, list form at 390 (light and dark).
- **Dark mode:** nothing illegible in the Arabic shots I opened.

## High

**H1. The PDF breaks words in the middle.** The sample prints "Categor/y", "Stren/gth", "Strong/er", «القو/ة», «أضع/ف», «المصد/ر».
- Cause: `apps/api/src/investigations/report-pdf.ts:400`, `td { overflow-wrap: anywhere; }`, which lets narrow columns shrink below a word.
- Fix: use `overflow-wrap: break-word` on `td`, and add `th { white-space: nowrap; }` for the column heads.

**H2. Fallback text in the PDF is misordered in the Arabic column.** The summary, findings and conclusions print as ".Two tenfold dosing errors … before harm", with the full stop at the wrong end.
- Cause: `report-pdf.ts:306` writes `<p>` with no direction; the timeline and cause cells use `words()` and are correct.
- Fix: `<p dir="auto">`.

**H3. Review 16's M5 was not applied to `report-pdf.ts`.** The PDF still disagrees with the screen (`actions.fields.*`) on every line it listed:

| Line | Now | Use |
|---|---|---|
| `:97` | "Level of control" | "Hierarchy of controls" |
| `:160` | «مستوى الضبط» | «تسلسل الضوابط» |
| `:223` | « Niveau de maîtrise » | « Hiérarchie des mesures » |
| `:103` | "Protective equipment" | "Personal protective equipment" |
| `:166` | «معدات الوقاية» | «معدات الوقاية الشخصية» |
| `:229` | « Équipements de protection » | « Équipements de protection individuelle » |
| `:225` | « Élimination » | « Suppression » |
| `:228` | « Mesures administratives » | « Mesures organisationnelles » |
| `:222` | « Plus forte / Plus faible » | « Forte / Faible » |
| `:232` | « …sont plus faibles : … » | « Toutes les recommandations sont de type faible : la formation et les rappels seuls empêchent rarement une récidive. » |
| `:106` | "Every recommendation is weaker: …" | "Every recommendation is of the weaker kind: training and reminders alone rarely prevent a repeat." |
| `:174` | «لم يُبلغ بعد» / «لم يُبلغ» (reads "not notified") | «لم يحن دورها بعد» / «لم تصل إليها المراجعة» |
| `:192` | « Responsable » | « Responsable de l’enquête » |
| `:238` | « Revue » | « Vérification » |

The same applies to `audit/wording/en.ts` `hierarchy` ("Level of control") and `fr.ts` `hierarchy` (« Niveau de maîtrise ») and `leadId` (« Responsable »).

**H4. One thing has two or three names across screen, PDF and audit log.**
- **Root cause (fr):** « Cause racine » in 8 web keys; « Cause profonde » in `report-pdf.ts:183,206` and `audit/wording/fr.ts` (`rootCauses`, `root`). I would keep « cause profonde », the usual healthcare term, and change the web keys: `fishbone.classes.root`, `fishbone.counts`, `whys.asRoot`, `whys.asRootDone`, `recs.needCauses`, `report.missing.root_cause`, `report.rootCauses`, `errors.unknown_cause`.
- **Fishbone (fr):** tab « Arêtes de poisson », panel « Diagramme en arêtes de poisson », audit « diagramme d’Ishikawa ». Use « Diagramme d’Ishikawa » for `fishbone.title` and `fishbone.diagram`, and « Ishikawa » for `sections.fishbone`.
- **Lead (ar):** «قائد الفريق» on screen, «قائد التحقيق» in the PDF and audit. See H5 for the replacement.
- **Lead (fr):** « Responsable » in `list.lead`, `facts.lead`, `team.lead` collides with the action owner (« Responsable proposé ») on the same page. Use « Responsable de l’enquête », as `open.lead` does. `facts.noLead` → « Sans responsable d’enquête ».
- **Observation (ar):** «ملاحظة مباشرة» on screen, «ملاحظة ميدانية» in the PDF and audit, and both collide with Notes («الملاحظات»). Use «مشاهدة مباشرة» in `timeline.sources.observation`, `notes.kinds.observation`, `report-pdf.ts:142` and audit `observation`.
- **Timeline sources (fr):** screen « Un témoignage », « Un dossier ou un relevé », « Une observation »; PDF « Déclaration », « Dossier ». Use « Témoignage », « Dossier ou relevé », « Observation » in both. English tags: "Statement", "Record", "Observation", without the article.
- **Person served (fr):** screen « La personne servie » (a calque), PDF « La personne prise en charge ». Use « Personne prise en charge » in both.
- **In review (fr):** screen « Rapport en revue » / « En revue » / « Revue »; PDF « En cours d’approbation ». Review 6 retired « revue ». Use:
  - `status.in_review` → « Rapport en cours d’approbation »
  - `report.submissionStatus.in_review` → « En cours d’approbation »
  - `report.stepKinds.review` → « Vérification »
  - `errors.not_in_review` → « Le rapport n’est plus en cours d’approbation. Rechargez la page. »
- **Skipped step:** screen "Skipped" / «متجاوَزة» / « Passée »; PDF and policies "Not reached" / «لم تصل إليها المراجعة» / « Non atteinte ». Use the policies wording in `report.stepStatus.skipped`.
- **Fingerprint (ar):** `report.fingerprint` and `report-pdf.ts:177` say «البصمة»; settled is «البصمة الرقمية» (`ui.fingerprint`). Also `report.submitBody` → «…يثبّت التقرير وبصمته الرقمية…» and `report.approveMeaning` → «…بهذه البصمة الرقمية…».

**H5. Gendered words before names in Arabic.** The sample PDF prints «قائد التحقيق: ليلى القائدة» and «صاحب القرار: عائشة المعتمِدة».
- **Lead:** follow «رئاسة اللجنة» and use «قيادة التحقيق» in `list.lead`, `open.lead`, `facts.lead`, `team.lead`, `report-pdf.ts:129` and audit `leadId`. `facts.noLead` → «لم تُحدَّد قيادة التحقيق». `list.pageOnly` → «…«حدث جسيم» و«قيادة التحقيق»…».
- **Decided by:** `report-pdf.ts:172` and `settings.by` «صاحب القرار» → «جهة القرار».
- **Audit:** `audit/wording/ar.ts` `clearedBy` «أزال التصنيف» is a verb before a name → «إزالة التصنيف».
- **French:** `notifications.kinds.investigation_team_added` « Vous avez été ajouté » → « Vous faites désormais partie de l’équipe de l’enquête {reference}. »

**H6. A recommendation with only an owner or only a date prints a broken sentence.** `recommendations.tsx:66` fills `recs.ownerDue` with `recs.notProposed`, giving « Mona Membre, échéance le Non proposé », "Mona Member, due Not proposed" and «…، موعد الاستحقاق غير مقترح».
- Add two keys and choose by what is present:
  - `recs.ownerOnly`: "Proposed owner: {name}" / «المسؤول المقترح: {name}» / « Responsable proposé : {name} »
  - `recs.dueOnly`: "Proposed due date: {date}" / «موعد الاستحقاق المقترح: {date}» / « Échéance proposée : {date} »

## Medium

**M1. The weak-recommendation banner uses the retired scale** (review 16, H5).
- `recs.weakOnlyTitle` → "Only weaker recommendations" / «توصيات من النوع الأضعف فقط» (fr stays).
- `recs.weakOnly`:
  - en "Every recommendation and action here is of the weaker kind. Training or a reminder alone rarely prevents a repeat: look for a change to the system or the equipment."
  - ar «كل التوصيات والإجراءات هنا من النوع الأضعف. التدريب أو التذكير وحده قلّما يمنع التكرار: ابحث عن تغيير في النظام أو المعدات.»
- `report-pdf.ts:158` «القوة» → «قوة التوصية»; `:159` «متوسطة» → «متوسط», as on screen.

**M2. Due date wording.**
- Arabic «الاستحقاق» alone in `list.dueOn` and `facts.dueOn` → «موعد الاستحقاق». It shows on the incident panel as «الاستحقاق: 2027/01/15».
- Arabic «تاريخ استحقاق» remains in:
  - `email/wording/ar.ts:155` → «…تجاوزت موعد استحقاقها ضمن نطاقك.»
  - `reports/wording/ar.ts:15` and `reports.measures.investigations.overdue.name` → «التحقيقات المفتوحة المتجاوزة لموعد استحقاقها»
  - `reports.measures.investigations.overdue.help` → «…تجاوزت موعد استحقاقها.»
  - `reports.measures.investigations.on_time.help` → «…قبل موعد استحقاقه أو فيه…»
  - `packs/wording.ts:189` (`moved`, `due`), still open from review 16 M2.
- `packs/wording.ts:190` `dueOn` «كان مستحقًا في» → «موعد الاستحقاق».
- English "due day" → "due date" in `email/wording/en.ts:155`, `reports/wording/en.ts:15`, both `reports.measures.investigations.*` help texts and the `overdue` name, and `packs/wording.ts:104` ("By the due date") and `:103` ("Due dates moved…").

**M3. Arabic notifications that do not lead with the reference** (review 16, M7).
- `investigation_step_assigned` → «تقرير التحقيق {reference}: بانتظار قرارك.»
- `investigation_decided.approved` → «تقرير التحقيق {reference}: اعتُمد.»
- `investigation_decided.returned` → «تقرير التحقيق {reference}: أُعيد مع تعليق.»
- `investigation_decided.other` → «تقرير التحقيق {reference}: صدر قرار بشأنه.»

**M4. "Release" in Arabic reads as "upload" or "raise".** «رفع اشتراط الحدث الجسيم» is ambiguous, and the audit label «رفع أثر تصنيف الحدث الجسيم بعد إزالته» is opaque.
- `incident.release` → «الإعفاء من اشتراط التحقيق»
- `incident.releaseReason` → «سبب الإعفاء»
- `incident.released` → «أُعفي الحادث من اشتراط التحقيق.»
- `incident.releasable` → «…لكن اشتراط التحقيق يبقى قائمًا إلى أن يُعفي منه شخص ثانٍ.»
- `incident.releaseSamePerson` → «أنت من أزال التصنيف، لذا يقرر الإعفاء شخص آخر.»
- `incident.releaseNotNow` → «لا يوجد اشتراط يُعفى منه الآن. أعد تحميل الصفحة.»
- `audit/wording/ar.ts:255` → «الإعفاء من اشتراط التحقيق بعد إزالة تصنيف الحدث الجسيم»
- French `incident.released` « Obligation levée. » drops the subject → « Obligation liée à l’événement sentinelle levée. »
- English `audit/wording/en.ts:255` "Sentinel flag released…" → "Sentinel requirement released after the flag was taken off".

**M5. "Owner" as «مالك» / « propriétaire »** (review 16, H6). `investigations.errors.unknown_owner` → «اختر مسؤولًا من الموظفين النشطين.» / « Choisissez un responsable parmi les membres actifs du personnel. »

**M6. Arabic RCA terms.**
- **5 Whys:** «لماذا خمس مرات» reads as a question ("why five times?") on a tab. I would use «أسئلة «لماذا» الخمسة» in `sections.whys` and `whys.title`. This is a judgement call; the current form is understandable.
- `whys.asRoot` «اعتماد آخر إجابة سببًا جذريًا» uses the approval word → «تصنيف آخر إجابة سببًا جذريًا».
- `whys.whyHelp` «حتى سبع» → «حتى سبعة أسئلة، بالترتيب. اترك الباقي فارغًا.»
- Audit `whys` «عدد الأسئلة (لماذا)» and `why_chain` «سلسلة (لماذا)» use brackets; the screen uses «لماذا».
- `fishbone.categories.tasks` «المهام والإجراءات»: «الإجراءات» means corrective actions in this product, and "Add an action" sits below it. Use «المهام وسير العمل», also in `report-pdf.ts:149`.
- `timeline.add` «إضافة حدث» sits beside the «حدث جسيم» pill. Use «إضافة واقعة», `addTitle` «واقعة جديدة في التسلسل الزمني», `editTitle` «تعديل الواقعة», audit `timeline_entry` «واقعة في التسلسل الزمني».
- `audit/wording/ar.ts:677,847` label a value `severe` as «جسيم»; the incident screen says «ضرر شديد». I did not trace which field uses it; if it is harm level it now collides with «حدث جسيم».

**M7. The PDF's cause tables are headed "What happened".** `report-pdf.ts:313` reuses `lw.what`. Add `cause`: "Cause" / «السبب» / « Cause ». A cause with no category prints an empty cell; print `lw.none`-style "No category" / «بلا فئة» / « Sans catégorie ».

**M8. The bone strikes through "No cause" in French and English at 1280.** In `investigation-fr-light-1280`, « Aucune cause » under Personnes and La personne servie is crossed by the bone. Arabic clears it by a few pixels only because «لا أسباب» is short.
- Fix in `fishbone.tsx:90`: give the empty line the chip's background, `relative inline-block rounded-control bg-panel px-1`.
- The head cuts the French title to « Chute nocturne découverte tardivement au… » (`fishbone.tsx:155,159`). Widen to `w-56` or clamp at four lines.

**M9. Free text placed in a sentence without isolation.**
- `analysis.tsx:188` (evidence place) and `:193` (correction reason) fill a string with typed text. An English value ending in a full stop will flip in Arabic. Render the value in `<bdi>`.
- `notes.corrected` has two colons in Arabic → «التصحيح: {name}، {date}. السبب: {reason}».
- `report.tsx:146` puts label and value side by side («البصمة 61f6b2e1…»). Use `t.labelled`.
- `report-pdf.ts:330,333` join references and names with ", " in Arabic (prints "INC-2026-00002 ,INC-2026-00001"). Use «، » or `Intl.ListFormat`.
- `list.tsx:128,134-135` put `line-clamp-2` / `block` on `<bdi>`, the pattern review 16 H7 flagged: an English title aligns left under a right-aligned column. Put the class on a wrapping `<span>`.

**M10. Step status words differ from policies for the same states.**
- `report.stepStatus.waiting` «لم يحن دورها» → «لم يحن دورها بعد»
- `report.stepStatus.returned` «مُعادة» → «أُعيدت»
- English "Not reached yet" / "Waiting for a decision" against policies "Not open yet" / "To decide". Pick one pair for both modules.

## Low

- **L1. Text in components:** `list.tsx:114` a literal "–" where `t.facts.noLead` exists; `list.tsx:238` literal " · " separators; `report.tsx:106` falls back to the raw code.
- **L2. English:**
  - `moves.unlink` "Take off this investigation" → "Remove from this investigation"
  - `moves.done.unlinked` → "Incident removed from the investigation."
  - `errors.in_future` → "The date and time cannot be in the future."
  - `loadErrorOne` → "The investigation could not be loaded. Try again."
  - `recs.makeAction` "Make an action" → "Create an action", with `makeActionTitle` and `actionMade` ("Action created.")
- **L3. Arabic:** `moves.unlink` «إزالته من هذا التحقيق» has no antecedent in a menu → «إزالة الحادث من هذا التحقيق». `errors.in_future` → «لا يمكن أن يكون التاريخ والوقت في المستقبل.»
- **L4. French:**
  - `list.any` « Tous » under État and Unité → « Indifférent » (review 16, L12).
  - `reports.measures.investigations.sentinel_on_time.name` « analysés » → « Événements sentinelles ayant fait l’objet d’une enquête dans les délais ».
  - `packs/wording.ts:276` `none` « Aucun. » → « Aucune. »; `dueOn` « Échéance » and `deadline` « Délai » need telling apart → « Échéance de l’enquête » / « Date limite ».
- **L5.** `actions.settings.*` and `ui.person*` read well in all three languages. Only `ui.personNone` fr could be shorter: « Personne trouvée » is ambiguous, so keep « Aucune personne trouvée ».
- **L6.** `fishbone.tsx:221` cuts a chain's problem at 80 characters with no ellipsis.
- **L7.** The fingerprint row at the foot of the two-language PDF is in the first language only and sits 2 mm outside the tables.
- **L8.** "Managers" in `notes.help` / `notes.hidden` («المديرون», « gestionnaires ») reads as hospital management. Consider "those who manage investigations" / «من يدير التحقيقات» / « les personnes qui gèrent les enquêtes ».

## Not language, but visible

The list shows **0** in the Incidents column for every investigation, including one covering two incidents (`list-ar-light-1280`). It may be the old build; worth a check of `incidentCount`.

## What I opened and what I only read

- **Screenshots opened:**
  - investigation page: ar light and dark at 1280, ar light at 390, fr light at 1280;
  - approved: ar light at 1280;
  - sign: ar light and dark at 390, ar dark at 1280;
  - in review: ar light at 390;
  - list: ar light at 1280, ar dark at 390, fr at 390;
  - open dialog: ar light and dark, fr, all at 390;
  - settings: ar light and dark, fr, all at 390;
  - incident panel: ar and fr at 390, and both `q6-incident-*` shots;
  - cause dialog: ar light at 1280 (top only).
- **Not opened:** reader, report-draft, every English shot except `q6-incident-release`, and the remaining dark and French variants.
- **PDF:** rendered `INV-2026-00001-en-ar.pdf` (2 pages). No French or Arabic-first sample exists, so the right-to-left running header and footer are unverified.
- **Read only:** all of `components/investigations/**`, the three route files, `actions/settings.tsx`, `report-pdf.ts`, `categories.ts` (codes only; the names live in the dictionaries and the PDF wording), `notifier.ts` (no wording), the investigation entries in `audit/wording/*`, `email/wording/*`, `reports/wording/*` and `reports/packs/wording.ts`.

Crops I made are in `/tmp/claude-0/-home-user-Trustline/27e57dce-c135-50c8-8f6c-7e38b18410e5/scratchpad/crops/`.