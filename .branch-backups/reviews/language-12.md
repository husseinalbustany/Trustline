# Language review 12: risk, contract end, breakdowns, PDF (5f21929..700e69b)

## Decisions
- Accept every item in every table.
- The shared actions are called "Actions" everywhere: «الإجراءات» / « Actions » (menu, audit area, screens).
- Who: web dictionaries and components (sections 1, 3 web keys, 4 web keys): the web engineer. Risk API wording (section 2, audit risk labels and values, defaults, risk CSV, risk emails, Approving authority description with a migration): the risk engineer. Contract end, certificate email, export README, PDF template and wording (sections 3 and 4 API): the API engineer.

# Bilingual review 12: risk management, contract end, incident breakdowns, document PDF (5f21929..700e69b)

I changed no project files. My scratch files are in `/tmp/claude-0/-home-user-Trustline/27e57dce-c135-50c8-8f6c-7e38b18410e5/scratchpad/nour12/`: `flat.py`, the dictionary dumps and `new.txt`, which lists the 1,125 new or changed keys in three languages. French proposals below use ordinary spaces, so run them through `frs()` as before (U+00A0 before « : » and inside « », U+202F before « ; ? ! »).

**The biggest problems:**
- **Band and category share one Arabic word.** Arabic uses «فئة» for both the risk category and the band, in about 25 keys. The API's own CSV already says «المستوى».
- **«رفع» is used for both directions.** Taking a risk off a committee's list is «رُفع / رفع / يُرفع», which is also the usual word for escalating. The same verb is used for "raise to you".
- **"Return" reads as "request again".** «إعادة طلب القبول / أُعيد طلب الإغلاق» reads as "asked again", not "sent back".
- **The API says different things from the screens.** Arabic control is «وسيلة الضبط» in the API and «ضابط رقابي» on the screens. Inherent is «الأصلي» vs «الكامن», and French « inhérent » vs « brut ». The audit cause is «السبب الجذري». The audit value map has `corrective`, but the enum value is `mitigating`, so that value prints raw.
- **The settled neutral words are missing** in the starting defaults, the register CSV, the deletion README and the certificate email:
  - Arabic «الجهة» and French « organisation » instead of «المنشأة» and « établissement »;
  - Trustline is feminine in Arabic, with plural address «منشأتكم»;
  - French spacing is missing.
- **Two places choose the direction by testing for Arabic** (`locale === 'ar'`): `certificate-mail.ts:91` and `pdf/template.ts:50`.

## What I opened and what I only read
- **Screens:** none. Docker is not running here, nothing listens on :3000, and Playwright is not installed. I took no screenshots, at 1280 or at 390.
- **Rendered:** nothing. I did not render the emails or the PDF.
- **Read in full:**
  - every new or changed key in `en/ar/fr.json`;
  - `components/risks/*` (scanned for markup text, physical classes, direction and isolation), `client-contract.tsx`, `data-export.tsx`, `pdf-download.tsx`;
  - `risks/defaults.ts`, `risks/export-wording.ts`, the audit wording and details additions, the email wording and `kinds.ts`, the export wording deletion section, `certificate-mail.ts`, `policies/pdf/wording/*` and `template.ts`.

## Already right
- **Same keys in all three dictionaries:** 3,970 keys each, with matching placeholders and no empty values.
- **The new risk, contract and export components** have no text in the markup, no physical classes and no branching on a language.
  - References, SHA-256 values, commands and codes are `dir="ltr"` or `<bdi dir="ltr">`.
  - Free text is `dir="auto"`.
  - The trend arrows are vertical, so they need no mirroring.
  - The switch in `preferences.tsx` has an `rtl:` mirror.
- **French spacing in `fr.json`:** no fault in the new keys, and no straight apostrophes.
- **French spacing in the API's audit, email and PDF wording** is also clean.
- **Web and API audit labels match for every new label.** The exceptions are the review-11 items not yet applied in the API: `organization_profile_updated` in ar/fr (still «للمؤسسة» and « de l’organisation ») and the four `ai_*` labels in ar.
- **Matching ISO 31000 terms:** French « vraisemblance », « niveau brut / actuel / cible », « moyen de maîtrise », « appétence / tolérance », « propriétaire du risque », « revue » and « circuit ». Arabic «الاحتمالية / الأثر» and «الرغبة في المخاطرة / حدّ التحمّل».
- **Review 11's drafting, reports and export items** I spot-checked are applied in the web.

---

## 1. Risk management: web dictionaries (`risks.*`, risk notifications and permissions)

| Key | Lang | Problem | Proposed |
|---|---|---|---|
| **Must fix** | | | |
| Band keys: `risks.list.band`, `reviewForm.nextReviewHelp`, `escalation.deEscalateIntro`, `settings.description`, `settings.putInUseConfirm`, `settings.newVersionNeeded`, `matrix.draftHelp`, `matrix.inUseHelp`, `matrix.bands`, `matrix.bandName`, `matrix.cells`, `matrix.cellsHelp`, `matrix.putInUseDone`, `matrix.signature`, `categories.toleranceHelp`, `routes.description`, `errors.matrix_incomplete`, `bands_out_of_order`, `review_interval_too_long`, `matrix_in_use`, `committee_in_use`, `still_above_threshold`, `events.rebanded` | ar | «فئة» is also the risk category (`fields.category` «الفئة»). «الفئة الحالية للخطر» and «تغيّرت فئة {changing} من المخاطر» are read as a change of category. | Band → «مستوى الخطر» (plural «مستويات الخطر»), as the API CSV already does («المستوى الحالي»). For example: «مستوى الخطر الحالي»، «مستويات الخطر»، «اسم المستوى»، «مستوى كل خانة»، «بحسب ما يسمح به مستوى الخطر»، «سيتغيّر مستوى {changing} من المخاطر»، «أُعيد تحديد مستواه وفق الإصدار {version}»، «يجب أن ترتفع المستويات…». "Banded / banding" → «تحديد المستوى», not «التصنيف». |
| `risks.moves.de_escalate`, `events.de_escalated`, `escalation.deEscalateIntro`, `.deEscalateReason`, `notes.kind.de_escalation_reason`, `notifications.kinds.risk_de_escalated`, `audit.actions.risk_de_escalated` | ar | «رفعه / رُفع / رفع خطر من قائمة لجنة» also reads as "escalated". The audit label «رفع خطر» reads as the opposite event. | «سحبه من قائمة اللجنة»، «سُحب من قائمة {committee}»، «يُسحب من قائمة {committee}»، «سبب سحبه من القائمة»، «سحب خطر من قائمة لجنة» |
| `risks.moves.return_acceptance`, `.return_closure`, `steps.return`, `steps.returnTitle.*`, `steps.returnComment`, `steps.status.returned`, `acceptance.status.returned`, `events.acceptance_returned`, `.closure_returned` | ar | «إعادة طلب القبول» and «أُعيد طلب الإغلاق» read as "the acceptance was requested again". | Follow the policies pattern («إعادة مع ملاحظات»): «إعادة الطلب مع ملاحظات»، «أُعيد طلب القبول مع ملاحظات»، «أُعيد طلب الإغلاق مع ملاحظات»، «سبب الإعادة مع ملاحظات», pill «أُعيد مع ملاحظات». en/fr: "Return with comments" / « Renvoyer avec des remarques », to match the policies too. |
| `incidents.risks.raise`, `risks.newFromIncident`, `form.cannotRaise`, `incidents.kind.raised` | ar | «إثارة خطر» and «أثار الخطر» mean "to provoke a risk". | «تسجيل خطر»، «تسجيل خطر انطلاقًا من حادث»، «كشف عن الخطر» |
| `risks.ratingKind.inherent`, `form.withInherent`, `.inherentRequired`, `settings.inherentRequired*`, `rating.currentAboveInherent`, `errors.inherent_required` | ar | «التقييم الكامن» means "the latent rating". The term of art is the risk that is inherent. | «تقييم الخطر الكامن» (labels); in sentences «تقييم الخطر الكامن، أي قبل أي ضابط رقابي». Keep the mark «ك». |
| `risks.text.fromTo` | ar | «{from} ← {to}»: review 10 settled no arrows in Arabic. | «{field}: من {from} إلى {to}» |
| `risks.settings.routes.dueIn` | ar | «خلال {days} يوم» is wrong for 3 to 10. Review 6 settled counted durations through Intl. | Pass a formatted duration: «خلال {duration}» / "within {duration}" / « sous {duration} ». |
| `admin.permissions.risks.manage` | ar, fr | «الجهة كلها» and « toute l’organisation » | «إدارة المخاطر، وإعدادات المخاطر على مستوى المنشأة كلها» · « Gérer les risques et, pour tout l’établissement, les paramètres des risques » |
| `risks.errors.unknown_owner`, `form.noPersonalDetails` | ar | «العاملين»: the settled word is «الموظفين». «ممن نخدمهم» is first person. | «اختر مالكًا من الموظفين النشطين.» · «…تكشف هوية أحد المستفيدين من خدمات المنشأة أو أحد الموظفين.» |
| `risks.settings.frameworkMissing` | ar | «لديكم» is plural. | «…سياسة إدارة المخاطر أو إطارها في منشأتك.» |
| `risks.errors.subscription_suspended` | all | It says "read-only". Review 5 settled "changes are paused", and nothing says what to do. | en "This was not saved: changes like this are paused for your organization's account. Contact your administrator." · ar and fr: copy `incidents.errors.subscription_suspended` word for word. |
| Arabic risk notifications (`notifications.kinds.risk_*`, `action_*`) | ar | Review 4 settled: lead with the reference. | «الخطر {reference}: عُيّنتَ مالكًا له.» · «الخطر {reference}: تستحق مراجعته في {date}.» · «الخطر {reference}: كانت مراجعته مستحقة في {date}.» · «الخطر {reference}: تجاوز حدّ تحمّل فئته.» · «الخطر {reference}: صُعِّد إلى لجنة.» · «الخطر {reference}: سُحب من قائمة لجنة.» · «الإجراء {reference}: أُسند إليك، وهو متعلق بـ{source}، وموعد استحقاقه {date}.» · «الإجراء {reference}: متأخر، وصُعِّد إليك.» · «الخطر {reference}: خطوة بانتظار توقيعك.» · the others the same way. |
| `notifications.kinds.action_escalated` | ar | «رُفع إليك»: the risk side says «صُعِّد». | «صُعِّد إليك» (in the sentence above) |
| `notifications.kinds.risk_owner_assigned` | fr | « désigné » assumes a man. | « Vous êtes désormais propriétaire de {reference}. » |
| `risks.errors.no_assignee`, `no_assignee_at` | all | They block a signature and say nothing to do. | Add en "Ask whoever manages risks for the whole organization to change the route." · ar «اطلب ممن يدير المخاطر على مستوى المنشأة كلها تعديل المسار.» · fr « Demandez à la personne qui gère les risques pour tout l’établissement de modifier le circuit. » |
| `risks.stale` (it replaces every `stale_*` error) | all | It does not say what to do. | en "…The page now shows it as it is: check it, then make your change again." · ar «…راجعه ثم أعد إجراء التغيير.» · fr « …vérifiez-le, puis refaites votre modification. » |
| `risks.list.actionsOpen`, `.actionsOverdue`, `mine.committeeRisks`, `policies.document.risks`, `settings.matrix.targetAbove`, `reports.incidents.total`, `dashboard.overdueActionsHelp` | all | No plural form: "1 open actions", « 1 risques », «{of} إجراءً» (only right for 11 to 99). | Use the label-and-count pattern: en "Open actions: {open}" / "Open actions: {open}, overdue: {overdue}" / "Risks before it: {count}" / "Used as a control in risks: {count}" / "Reports: {total}" / "{percent} of open actions ({of})" · fr « Actions en cours : {open} » and so on · ar «{percent} من الإجراءات المفتوحة ({of})». |
| **Should fix** | | | |
| `risks.bands.extreme` (and the default band name) | ar | «خطر بالغ الخطورة» says "risk" twice («تصعيد خطر بالغ الخطورة»). | «حرج» (or «مرتفع جدًا») |
| `risks.appetite.averse` | ar | «تجنّب» is also the treatment "Avoid" (`treatment.avoid`). Its siblings mix nouns and adjectives. | Adjectives agreeing with «الرغبة»: «معدومة / ضئيلة / حذرة / منفتحة / عالية». fr, agreeing with « appétence »: « Nulle / Minimale / Prudente / Ouverte / Forte ». |
| `risks.treatment.reduce` vs CSV `treatment.reduce` | ar | The screen says «خفض», the CSV says «تخفيف». | «تخفيف» in both. Consider «مشاركة (نقل)» for share, so it is not read as "participation". |
| `risks.description` | ar | «جسامتها»: defaults.ts avoids «جسيم» because it means sentinel. | «مدى احتمالها، ومدى شدة أثرها، وما يُتخذ حيالها.» |
| `risks.inBrief`, `mine.actions`, `mine.description`, `actions.fields.owner`, `controls.owner`, `controls.ownedBy` | ar | «مالك الإجراء / الإجراءات التي أملكها / مالك الضابط الرقابي». Notifications say «أُسند إليك». Review 6 moved documents off «مالك». | Keep «مالك الخطر» (the ISO 31000 term). For the rest: «المسؤول عن الإجراء»، «الإجراءات المسندة إليّ»، «المسؤول عن الضابط الرقابي»، «أنت مسؤول عن إجراء على هذا الخطر…» |
| `risks.form.ratingsHelpProposed`, `form.ratingsHelp` | ar | «يُرفع الخطر مقترحًا» (same verb again) and «قُيّم تقييمًا حاليًا» | «يُقدَّم الخطر مقترحًا: يقيّمه أحد المديرين ويُدرجه في السجل.» · «إن أعطيته تقييمًا حاليًا أُدرج في السجل، وإلا بقي مقترحًا إلى أن يُدرجه أحد المديرين.» |
| `risks.closure.requestIntro` | all | "It waits for it on the route of closure": in fr « Elle l’attend » has no clear subject. | en "This risk has at some point been rated high enough that closing it needs a second signature. Your request goes to the closure route for that signature." · ar «…ويُحال طلب الإغلاق إلى مسار الإغلاق لاستكمال هذا التوقيع.» · fr « …La demande attend cette signature dans le circuit de clôture. » |
| `risks.controls.assessedOnHelp`, `reviewForm.nextReviewHelp`, `settings.acceptanceMaxMonthsHelp` | all | Cryptic: "Left empty with a new effectiveness: today". | en "If you change the effectiveness and leave this empty, today's date is used." / "If left empty, the longest interval its band allows. You can choose an earlier date, not a later one." / "From 1 to 12. An accepted risk must be looked at again by the end of this period at the latest." (ar and fr to match) |
| `risks.settings.newVersionNeeded` | all | Untrue: review intervals do not decide how risks are banded. | en "Review intervals, escalation and signatures are part of the matrix: change them in a new version." · ar «فترات المراجعة والتصعيد والتوقيعات جزء من المصفوفة: غيّرها في إصدار جديد.» · fr « …font partie de la matrice : modifiez-les dans une nouvelle version. » |
| `risks.form.cannotRaise` | all | It says neither why nor what to do. | en "This incident cannot be opened here, or you may not raise a risk from it. You can add the risk without it and link the incident later." (ar and fr to match) |
| `risks.actions.allWeaker` | all | "is weaker": weaker than what? | en "Every open action for this treatment is of the weaker kind (a reminder or training alone). Consider a stronger one." · ar «كل الإجراءات المفتوحة لهذه المعالجة من النوع الأضعف (تذكير أو تدريب فقط)…» |
| `risks.errors.missing_permission`, `not_a_member`, `closure_in_progress`, `already_escalated`, `not_escalated`, `not_proposed`, `not_on_register`, `not_in_approval`, `not_current_step`, `action_not_open` | all | Nothing says what to do. | Add "Reload the page." to the state errors. Add "Ask your administrator if you need it." to `missing_permission`, "Wait until it is signed." to `closure_in_progress`, and "Ask a member to record it." to `not_a_member`. |
| `risks.source.manual`, `source.ai_suggestion` vs the audit value `manual` "Entered by hand" | all | The two say different things. "Written by a manager" is not always true. The settled assistant name is «المساعد الذكي». | "Entered directly" / «أُدخل مباشرة» / « Saisi directement » · «ناشئ عن اقتراح من المساعد الذكي» / « Issu d’une suggestion de l’assistant d’IA » |
| `risks.control.hierarchy.protective_equipment`, `controls.hierarchyHelp` | all | Without "personal" this is not the term used in the hierarchy of controls. | "Personal protective equipment" / «معدات الوقاية الشخصية» / « Équipements de protection individuelle » |
| `risks.matrixStatus.retired` | fr | « Retiré »: a matrix version is feminine, and `retiredHelp` says « Retirée ». | « Retirée » |
| `risks.settings.matrix.discard`, `.discarded`, `errors.draft_exists` | ar | «تجاهل / تُجوهلت»: the audit says «إلغاء مسودة». | «إلغاء المسودة»، «أُلغيت المسودة»، «أكملها أو ألغها أولًا» |
| `risks.list.committee`, `escalation.before`, `committee.*`, `mine.committeeRisks` | fr | « Devant un comité » | « Soumis à un comité », « Risques soumis au comité » |
| Many `risks.errors.*` («لا يجوز…») | ar | «لا يجوز» reads as a legal or religious ban. | «لا يمكن…» |
| `risks.errors.password_locked`, `signature.pinPaused` | ar | «قُفل حسابك 15 دقيقة» | «…لمدة 15 دقيقة» |
| `admin.permissions.risks.approve` | ar | «عند التسمية في خطوة من مسار» is a calque. | «التوقيع على قبول المخاطر أو إغلاقها لمن يُسمّى في إحدى خطوات مسار الاعتماد» |
| `notifications.preferences.digestItems.risks` | ar | «للمديرين» at the end attaches to "register". | «…وإجراءات مستحقة، وللمديرين: مخاطر مقترحة للإدراج في السجل» |
| `audit.actions.risk_de_escalated`, `action_due_changed`, `action_verified`, `risk_text_corrected`, `action_text_corrected` (web and `audit/wording/en.ts`) | en | They use U+2019. Review 9 settled U+0027. | "committee's", "Action's", "risk's" |
| `audit.actions.action_due_changed` | fr | « Report » implies the date only moves later. | « Modification de l’échéance d’une action » |
| **Low** | | | |
| `risks.incidents.kind.supports` | ar, en | «يؤيد الخطر» / "Supports the risk" | «يدلّ على وجود الخطر» / "Is evidence of the risk" |
| `risks.acceptance.intro`, `errors.signature_required`, `settings.matrix.signature`, `routes.variant.*` | all | They hard-code band names ("High and Extreme") that the client can rename. Mid-sentence capitals in fr (« risques Élevés et Extrêmes »). | Say "the two highest bands" / «المستويين الأعليين» / « les deux niveaux les plus élevés ». |
| `risks.notFound`, `errors.unknown_*` | ar | «ليس لك أن تفتحه» is correct but stiff. | «أو لا تملك صلاحية فتحه» |
| `modules.risks.scope[2]` | fr | « Mesures de maîtrise » vs « Moyens de maîtrise » in the new keys | « Moyens de maîtrise » |
| `audit.areas.actions` «الإجراءات» vs `nav.items.actions` «الإجراءات التصحيحية» | ar, fr | **Needs a decision.** The shared action engine now also holds risk treatment actions, which are not all corrective. | Either "Actions" in every language («الإجراءات» / « Actions »), or keep «التصحيحية» everywhere. |

## 2. Risk management: API (audit wording, details, CSV, emails, defaults)

| File:line or key | Lang | Problem | Proposed |
|---|---|---|---|
| **Must fix** | | | |
| `audit/wording/*.ts:528-530` `values.corrective` | all | The enum is `mitigating` (`schema.ts:3762`), so this value is never worded and prints raw. ar «كاشفة / تصحيحية» are also feminine, while the screens are masculine. | Rename the key to `mitigating`: "Mitigating" / «مخفّف» / « D’atténuation ». ar values «وقائي / كاشف». |
| `audit/wording/ar.ts` details `controlId`, `controls`, `control_reason`, `hierarchy` | ar | «وسيلة الضبط / وسائل الضبط / مستوى الضبط» vs the screens' «ضابط رقابي / الضوابط الرقابية / تسلسل الضوابط» | «الضابط الرقابي»، «الضوابط الرقابية»، «سبب إيقاف ضابط رقابي»، «تسلسل الضوابط» |
| `audit/wording/ar.ts` `inherentRequired`, value `inherent` | ar | «الأصلي» vs «الكامن» on the screens and in the CSV | «تقييم الخطر الكامن مطلوب» / «كامن» |
| `audit/wording/ar.ts` `cause` | ar | «السبب الجذري» is root cause (an investigation term). The risk field is plain "Cause". | «السبب» |
| `audit/wording/ar.ts` `band`, `bands`, `variant`, `risksRebanded`, `assessmentThresholdBand` | ar | «الفئة» again | «مستوى الخطر»، «مستويات الخطر»، «مخاطر تغيّر مستواها»، «المستوى الذي يُدرج منه التقييم في السجل» |
| `audit/wording/fr.ts` `inherentRequired`, `inherent`, `current`, `target`, `likelihoodLevels` | fr | « Évaluation inhérente », « Inhérent », « Évaluation actuelle », « probabilité » vs the screens' « niveau brut / actuel / cible » and « vraisemblance » | « Niveau brut obligatoire », « Brut », « Niveau actuel », « Niveau cible », « Niveaux de vraisemblance » |
| `audit/wording/ar.ts` `raised`, `rating_rationale`, `cells`, `likelihoodLevels` | ar | They do not match the screens. | «كشف عن الخطر»، «مسوّغ تقييم»، «الخانات»، «مستويات الاحتمالية» |
| `risks/export-wording.ts:218`, `:233` `wholeOrganization` | ar, fr | «الجهة كلها» / « Toute l’organisation » | «المنشأة كلها» / « Tout l’établissement » |
| `risks/defaults.ts:74, 137, 146, 247, 253, 257` (ar) and `75, 138, 147, 247, 253, 257` (fr) | ar, fr | «الجهة» ×6, « organisation(s) » ×6. These are the starting data every client gets. | «المنشأة»، «منشآت مماثلة» · « établissement », « établissements comparables » |
| `risks/defaults.ts:47, 75, 111, 138, 461, 472` | fr | Ordinary spaces before « ; » and « : » | U+202F before « ; », U+00A0 before « : » |
| `risks/defaults.ts:468, 471, 461` (HIRA and area assessment) | ar | Hazard and risk are both «خطر», so «كل خطر … أو خطر يُقيَّم» runs them together. The settled word for hazard is «مصدر الخطر». | «تحديد مصادر الخطر وتقييم المخاطر (HIRA)» · «لنشاط أو عملية: صف لكل مصدر خطر…» · «لمنطقة واحدة: يُحدَّد لكل مصدر خطر أنه غير موجود، أو تحت السيطرة، أو خطر يلزم تقييمه.» |
| `risks/defaults.ts:358-359` categories | all | «سلامة من نخدمهم» / "the people we serve" is first person in a picker, and «العاملين» is not the settled word. | "Safety of the people served" / «سلامة المستفيدين من الخدمة» / « Sécurité des personnes accueillies ou servies »; «صحة الموظفين وسلامتهم» |
| **Should fix** | | | |
| `risks/defaults.ts:166-177` safety domain | fr | « Dommage »: the comment says to read these like the incident harm levels, which use « préjudice ». « Dommage … rétabli » is wrong, because people recover, not harm. | « Aucun préjudice, ou premiers soins seulement. » · « Préjudice mineur, dont on se remet en quelques jours. » · « …dont on se remet en quelques semaines. » · « Préjudice durable ou invalidité. » · « Décès, ou préjudice permanent… » |
| `risks/defaults.ts:460` area description | en | "each hazard to consider is not present, controlled, or a risk, rated" | "For one area: mark each hazard as not present, controlled, or a risk to rate." · fr « Pour une zone : chaque danger est marqué absent, maîtrisé, ou risque à évaluer. » |
| `export-wording.ts` `status.rejected`, `title` | fr | « Non inscrit au registre », « Intitulé » vs the screens' « Non retenu », « Titre » | « Non retenu », « Titre » |
| `email/wording/*` `risk_escalated` | all | "…or is a risk you own" is clumsy, the email says nothing to do, and it hard-codes "Extreme". ar «المقيّم بالغ الخطورة». | en "Risk {reference}, in the band {band}, has been escalated to a committee. You receive this because you sit on it or own the risk. Open it in Trustline to see why." · ar «صُعِّد الخطر {reference}، ومستواه {band}، إلى لجنة؛ وصلك هذا لأنك عضو فيها أو مالك الخطر. افتحه في Trustline لمعرفة السبب.» · fr « Le risque {reference}, de niveau {band}, a été remonté à un comité. Vous recevez ce message parce que vous en êtes membre ou propriétaire du risque. Ouvrez-le dans Trustline pour en voir le motif. » |
| `email/wording/*` `risk_step_assigned.subject` | ar, en | «خطوة خطر بانتظار قرارك» / "A risk step to decide" | «الخطر {reference}: خطوة بانتظار قرارك» / "Waiting for your decision: risk {reference}" |
| `permissions.ts` Approving authority description | all | The role now holds `risks.approve`, but the description does not say so. | Add ", and signs the acceptance of risks above tolerance" / «ويوقّع على قبول المخاطر فوق حدّ التحمّل» / « et signe l’acceptation des risques au-delà de la tolérance ». The migration rule from review 11 applies. |
| **Low** | | | |
| `defaults.ts:125` impact level 3 «معتدل» | ar | It reads as "mild or temperate". | «ملحوظ» (still apart from the band «متوسط») |
| `defaults.ts:443` | ar | «العدوانية» | «العنف والاعتداء» |
| `audit/wording/en.ts` `targetOn` "Target day", `export-wording.ts` "Target day" | en | The screen says "Target date". | "Target date" |
| `email/wording/en.ts` | en | Uses U+2019 (it did before this change too). | Align with U+0027 when the file is next touched. |

## 3. Contract end and deletion (portal, client, emails, README)

| Key or file:line | Lang | Problem | Proposed |
|---|---|---|---|
| **Must fix** | | | |
| `platform/certificate-mail.ts:91` | all | `locale === 'ar' ? 'rtl' : 'ltr'` special-cases a language. | Use the locale list's direction. |
| `certificate-mail.ts:84-89` | ar | {identifier}, {sha256}, {keysUrl} and {file} go into Arabic text without isolation, and the HTML `<p>` has no LTR span. | Wrap each value in U+2066…U+2069, as `render.ts` does. |
| `certificate-mail.ts:33-35`, `exports/wording/ar.ts` deletion lines | ar | Trustline is feminine («حذفت / تحتفظ / تحذفها / تسلّمها / تنشره / موظفوها»). Review 11 settled masculine. The address is plural («منشأتكم، احتفظوا، تحقّقوا، تجدون»). | «حذف Trustline…»، «يحتفظ Trustline…ثم يحذفها»، «يسلّمها Trustline»، «موظفوه»; singular «منشأتك، احتفظ به، تحقّق منه» (the email may keep «السيد/السيدة»). |
| `certificate-mail.ts:44-47`, `exports/wording/fr.ts:40-44` | fr | « votre organisation » ×7, « piste d’audit », « export de données », and ordinary spaces before « : » and inside « ». | « votre établissement », « journal d’audit », « exportation des données », with no-break spaces |
| `exports/wording/fr.ts:44` | fr | « la clé d’exportation qu’elle nomme »: "it" is the certificate. | « …qu’il désigne » |
| `platform.activity.actions.exit_window_set`, `platform.contract.errors.exit_window_open` vs `exitOpen`, `datesHelp` | ar | «نافذة الخروج» and «فترة الخروج» on the same page | «فترة الخروج» everywhere. en: the README says "exit period", the screens "exit window": use "exit window". |
| `dataExport.independence.template`, `errors.approver_not_independent` | all | "Another administrator must approve it" is wrong, because the approver must hold the export permission. ar has «مسؤول آخر» in one and «مسؤول نظام آخر» in the other. There is no way out when nobody else can approve. | en "…Another person who holds this permission must approve it. If no one else can, your organization can ask Trustline in writing to approve it." · ar «…يجب أن يعتمده شخص آخر يحمل هذه الصلاحية. وإن لم يوجد، يمكن لمنشأتك أن تطلب كتابةً من Trustline اعتماده.» · fr « …Une autre personne qui détient cette permission doit l’approuver. Si personne d’autre ne le peut, votre établissement peut demander par écrit à Trustline de l’approuver. » |
| `dataExport.errors.approver_not_independent` | fr | « votre compte ou votre permission a été donné » has the wrong agreement and verb. | « votre compte a été créé, ou votre permission accordée, par la personne qui l’a demandée ou il y a moins de 7 jours » |
| `platform.contract.errors.requester_not_independent`, `lapsed`, `deletion_in_progress`, `invalid_dates`, `exit_window_open` | all | They say what went wrong but not what to do. ar «لا يجوز لـTrustline». | Add "Ask another holder at the client to approve it, or wait until the account and password are 7 days old." / "Ask the client to request the export again." / "Wait for it to finish, or cancel it below." / "Choose a retention date after the last day of the exit window." / "Choose a later date." · ar «لا يمكن أن يعتمد Trustline طلب هذا الشخص: …» |
| **Should fix** | | | |
| `platform.contract.*` «موظف آخر» vs «عضو آخر من الفريق» | ar | Mixed words for the same thing | «عضو آخر من فريق Trustline» everywhere |
| `platform.contract.deletionStatus.requested` | fr | « En attente d’un second membre »: membre of what? | « En attente d’un second membre de l’équipe » |
| `platform.contract.approveHelp` | ar | It starts with «فقط إن…». | «لا يُستخدم إلا إذا لم يكن لدى العميل حامل ثانٍ للصلاحية يعتمده. …» |
| `dataExport.independence.role_widened`, `account_by_requester`, `grant_by_requester`, `link_by_requester` | en, fr, ar | "gained data export or reporter names" is unclear. « la personne qui a demandé » has no object. «رابط دخول» is not the settled term. | en "a role you hold was given the export permission, or the right to see who reported, in the last 7 days" · fr « …par la personne qui a demandé l’exportation » · « …a reçu la permission d’exporter les données ou de voir qui a déclaré… » · ar «رابط تسجيل الدخول» |
| `dataExport.request.responsibility` | fr, ar | fr repeats « responsable … en tant que responsable du traitement ». ar «المتحكّم» is not the data-protection term. | « …votre établissement en a la charge en tant que responsable du traitement… » · «بصفتها جهة التحكم في تلك البيانات» |
| `certificate-mail.ts:22`, `:44`, `exports/wording/en.ts:42` | en, fr | "At the end of its contract" and "nothing of the data can be had" | "Your organization's contract with Trustline has ended, and Trustline deleted its data ({identifier}) on {day}." · "…Trustline cannot give you any of it after the deletion." |
| `dataExport.list.lapses` | ar | «يسقط»: the status word is «انقضى». | «ينقضي في {time} إن لم يعتمده أحد.» |
| **Low** | | | |
| `platform.contract.certificateCheck` | ar | Straight quotes around the Latin string | «trustline-deletion-certificate-v1» inside «» |
| `platform.contract.deletable.already_deleted` | all | "It cannot be deleted yet: it is already deleted." | Show `executed` instead of the "not yet" template for this reason. |
| `dataExport.reasons.contract_end` | ar | A verbal noun next to a sentence | «ينتهي العقد» |
| `notifications.kinds.contract_ending` (web) | all | It does not say where to export. The email does. | Add ", from Administration, “Data export”" as in the email. |

## 4. Incident breakdowns and the document PDF

| Key or file:line | Lang | Problem | Proposed |
|---|---|---|---|
| **Must fix** | | | |
| `policies/pdf/template.ts:50` | all | `dirOf` tests `locale === 'ar'`. | Use the locale list's direction. |
| `pdf/template.ts:86-91, 123, 190` (header, h1, "Prepared by {name}") | ar | Values are not isolated. With a Latin title or name, "الإصدار 3 · Title" and "{name}، 24/11/2026" reorder: the digit joins the Latin run, as in review 1 item 3. | Wrap {number} in U+2066…U+2069 and {title} and {name} in U+2068…U+2069, inside `fill`. Margin boxes cannot hold elements, so this must be done with characters. |
| **Should fix** | | | |
| `pdf/wording/{ar,fr}.ts` `notInForce` (and the same web keys `policies.notInForce`) | ar, fr | Mixed gender in one set: ar «أُوقف العمل بها، غير سارية» next to «غير سارٍ / مسحوب»; fr « Retiré » next to « Remplacée / Abandonnée ». The watermark shows them. | ar (about the version) «أُوقف العمل به، غير سارٍ» · fr « Retirée, n’est plus en vigueur » |
| `reports.incidents.channel.anonymous`, `.named` | ar | «دون اسم / باسم». The settled wording is «دون ذكر الاسم». | «داخل التطبيق دون ذكر الاسم» / «داخل التطبيق مع ذكر الاسم» |
| `reports.incidents.title` | ar, fr | Calques («الحوادث وراء الأرقام», « Les incidents derrière les chiffres ») | «تفصيل أرقام الحوادث» / « Détail des incidents » |
| `reports.incidents.running`, `paretoHelp` | ar, fr | «التراكمي {share}» has no noun. « qui font la plupart » | «النسبة التراكمية: {share}» · « cumul : {share} » · « …qui représentent l’essentiel des déclarations… » |
| **Low** | | | |
| `reports.incidents.medianIs` | en | "Median of the whole months" | "Median of complete months: {median}" |
| `pdf/wording/en.ts` `notControlled` | en | "current version" vs "version in force" elsewhere | "Check Trustline for the version in force." |

The PDF footer «طُبعت هذه النسخة في {date}، ولا يُعتدّ بها إلا في ذلك اليوم.» / « Imprimé le {date}, valable ce jour-là uniquement. » is good. So are the AI notice, which matches review 11, and the web button (`policies.pdf.*`, errors with a way out, `{first} و{second}` isolated). The physical `@top-left / @top-right` page boxes come from the page direction; CSS has no logical names for them, so they are acceptable.

## Files
- `/home/user/Trustline/apps/web/src/i18n/dictionaries/{en,ar,fr}.json` (`risks.*`, `notifications.kinds.risk_* / action_* / contract_ending / data_export_*`, `admin.permissions.risks.*`, `platform.contract.*`, `dataExport.*`, `shell.exit*`, `reports.incidents.*`, `policies.pdf.*`, `audit.actions.*`)
- `/home/user/Trustline/apps/api/src/risks/defaults.ts`, `/home/user/Trustline/apps/api/src/risks/export-wording.ts`
- `/home/user/Trustline/apps/api/src/audit/wording/{en,ar,fr}.ts` (lines 85-140, details 240-320, values 515-560), `/home/user/Trustline/apps/api/src/database/schema.ts:3759-3763`
- `/home/user/Trustline/apps/api/src/email/wording/{en,ar,fr}.ts`, `/home/user/Trustline/apps/api/src/platform/certificate-mail.ts`
- `/home/user/Trustline/apps/api/src/exports/wording/{en,ar,fr}.ts` (lines 40-45)
- `/home/user/Trustline/apps/api/src/policies/pdf/template.ts`, `/home/user/Trustline/apps/api/src/policies/pdf/wording/{en,ar,fr}.ts`
- `/home/user/Trustline/apps/api/src/identity/permissions.ts` (Approving authority description)
- Scratch: `/tmp/claude-0/-home-user-Trustline/27e57dce-c135-50c8-8f6c-7e38b18410e5/scratchpad/nour12/new.txt`, `/tmp/claude-0/-home-user-Trustline/27e57dce-c135-50c8-8f6c-7e38b18410e5/scratchpad/nour12/flat.py`