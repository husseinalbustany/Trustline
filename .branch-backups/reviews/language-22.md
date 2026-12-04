# Decisions: all recommendations taken (2 Dec)

Bilingual review of the PCI DSS / infosec wording and layout on branch claude/wonderful-mendel-bb1urc, compared with 1f51efe~20.

**What I checked:** I read the dictionary changes and the new components in `apps/web/src/components/compliance/*`, `apps/web/src/components/reports/pci-evidence.tsx`, `apps/web/src/components/incidents/notices.tsx`, `apps/web/src/components/admin/incident-notice-defaults.tsx` and `apps/web/src/components/starter/starter-content.tsx`. I did not run the app, so no screen was opened or screenshotted.

**What passed:**
- en, ar and fr have the same keys, in the main files and in `profiles/infosec/`.
- None of the new components use `ml-`/`pr-`/`left`/`right`, `text-left` or direction icons.
- No component branches on a specific language, and no text is written directly in the markup.
- References, dates, numbers and the password field are `dir="ltr"`. Free-text fields are `dir="auto"`.
- The severity labels are feminine (منخفضة/متوسطة/مرتفعة/حرجة) and "Major incident" is حادث كبير everywhere.

## High

1. **Frequency is ungrammatical in English and Arabic.** `compliance.every` ("{months} months" / "{months} شهرًا") is used without a 1-month case in `apps/web/src/components/compliance/calendar.tsx:154` and `apps/web/src/components/compliance/check-page.tsx:118`. That gives "1 months". `compliance.everyMany` "كل {months} شهرًا" gives «كل 3 شهرًا» and «كل 6 شهرًا», which should be «3 أشهر», «شهران» and so on.
   - Fix: build the number of months with `durationFormat(lang)(n, "month")`, as `starter-content.tsx:117` already does. Then `every` = "{months}" and `everyMany` = "Every {months}" / "كل {months}" / "Tous les {months}". `calendar.tsx:154` should call `everyText()`.
2. **Acquirer has two different Arabic terms.** `admin.incidentNotices.types.acquirer`, `incidents.notices.types.acquirer`, `admin.incidentNotices.starting` and `incidents.notices.nameHelp` use «المصرف المستحوذ». That is a takeover (mergers and acquisitions) term. The profile's `incidents.harmHelp.death` uses «المصرف المحصِّل».
   - Fix: use «المصرف المحصِّل» everywhere.
3. **"Bank customer" says the opposite of what is meant.** The intended meaning is a bank that is your customer; French «Banque cliente» has it right.
   - `*.types.customer_bank`: en "Bank customer" → "Customer bank"; ar «عميل مصرفي» → «مصرف عميل».
   - `admin.incidentNotices.intro`: en "bank customers are added there" → "customer banks are added there"; ar «ويُضاف العملاء المصرفيون هناك» → «وتُضاف المصارف العميلة هناك».
   - `incidents.notices.nameHelp`: "or a bank customer" → "or a customer bank"; ar «أو عميل مصرفي» → «أو أحد المصارف العميلة».
4. **`providers.reviews.newAoc` (ar) has the wrong meaning.** «اطُّلع على شهادة جديدة» means "a new certificate was viewed".
   - Fix: «استُلمت شهادة امتثال (AOC) جديدة».
   - Related: the Arabic AOC keys (`providers.pill.aoc*`, `providers.fields.aocExpiresOn`, `providers.errors.aoc_expires_before`) drop "AOC" and just say «الشهادة», which is unclear. Use «شهادة الامتثال (AOC)». For `aoc_expires_before`: «يجب أن يكون تاريخ انتهاء شهادة الامتثال (AOC) بعد تاريخ إصدارها».

## Medium

5. **"Control check" has three names in each language.**
   - en: "Control check" vs "Compliance check" (`pciEvidence.kind.check`, `pciEvidence.kinds.check`, `pciEvidence.how`).
   - ar: «فحص رقابي» (audit, notifications) vs «فحص ضوابط» (`compliance.empty`, `compliance.new.title`, `compliance.description` «فحوص الضوابط الدورية») vs «فحص امتثال» (`pciEvidence.*`).
   - fr: «Contrôle périodique» (`audit.actions.control_check_*`) vs «Contrôle» vs «Contrôle de conformité» (`pciEvidence.*`).
   - Fix: one term per language: "Control check" / «فحص رقابي» («الفحوص الرقابية الدورية») / «Contrôle périodique».
6. **"Notification" has two Arabic terms.** `audit.actions.incident_notice_*` and `incident_notices_suggested` use «إبلاغ خارجي», while the screens use «إخطار خارجي».
   - Fix: «إضافة إخطار خارجي», «تعديل إخطار خارجي», «تعديل الإخطارات الخارجية الافتراضية», «اقتراح إخطارات خارجية».
   - `notifications.kinds.incident_notice_overdue`: ar «تأخر إبلاغ جهة خارجية يستلزمه» → «الحادث {reference}: تأخّر إخطار خارجي مطلوب»; en "An external notification that {reference} requires is overdue." → "Incident {reference}: an external notification is overdue."; fr → «Incident {reference} : une notification externe est en retard.»
7. **"Card brand" has two terms in each language.** The main dictionary has "Card brand" / «شبكة بطاقات» / «Réseau de cartes». The profile's `harmHelp.death` has "payment brand" / «شركات بطاقات الدفع» / «marque de paiement».
   - Fix: "Card brand" / «شبكة البطاقات» / «Réseau de cartes» in both.
8. **Organization is named two ways.** `pciEvidence.hiddenText`, `noAccess`, `notAvailable` and `starter.description`, `noAccess`, `none`, `errors.no_starter_content` use «المؤسسة» / «organisation». The rest of the app uses «المنشأة» (137 times) / «établissement» (131 times).
   - Fix: switch these keys to «المنشأة» / «établissement».
9. **Severity wording in Arabic.** `admin.incidentNotices.intro` «متى صار حرجًا أو كبيرًا» and `admin.incidentNotices.saved` «التي تصبح حرجة أو كبيرة» put the severity on the incident rather than quoting the feminine label.
   - Fix: «متى صُنّفت خطورته «حرجة» أو عُدّ حادثًا كبيرًا», and «الحوادث التي تُصنَّف خطورتها «حرجة» أو تُعدّ حوادث كبيرة».
10. **French «Réalisateur» means film director.** It appears in `compliance.col.people`, `errors.not_performer`, `errors.reviewer_is_performer`, `errors.unknown_person` and `fields.reviewerHelp`.
    - Fix: «exécutant» (for example «Exécutant · réviseur», «Seul l’exécutant du contrôle…»).
11. **French "due" wording is inconsistent.**
    - `incidents.notices.dueAt` «Dû avant le» (wrong gender) → «À envoyer avant le».
    - `incidents.notices.dueHours` «Dû dans (heures après le soupçon)» → «Délai (heures après le soupçon)».
    - `admin.incidentNotices.hours` «Sous (heures)» → «Délai (heures)».
    - `compliance.filters.due` «Dus sous 14 jours» → «Échéance sous 14 jours».
12. **The profile changes the meaning.** `profiles/infosec/ar.json` `admin.external.form.organizationHelp` adds «ISO 27001», which en/fr do not have.
    - Fix: «مثلًا: شركة التقييم المؤهَّلة (QSA) أو جهة منح الشهادات.»
13. **`compliance.errors.locked` (ar) is clumsy.** «محاولات خاطئة كثيرة لكلمة المرور: التوقيع مقفل لبعض الوقت.»
    - Fix: «تجاوزت عدد المحاولات المسموح بها لكلمة المرور، فأُوقف التوقيع مؤقتًا. حاول لاحقًا.»

## Low

14. **French:**
    - `incidents.notices.intro` «avant quand» → «dans quel délai».
    - `admin.incidentNotices.noAccess` «par qui trie» → «par la personne chargée du tri des incidents».
    - `compliance.fields.frequency` «Tous les combien de mois» → «Fréquence (en mois)».
    - `notifications.kinds.control_check_review_due` «votre vérification» → «votre revue».
    - `starter.codeTaken` «Non ajoutées» → «Non ajoutée».
15. **Column header `compliance.col.every`** "Every" / «كل» / «Tous les» → "Frequency" / «التكرار» / «Fréquence».
16. **Arabic:**
    - `admin.incidentNotices.noAccess` «يحفظ هذه القائمة المسؤول» → «يتولى إعداد هذه القائمة المسؤول، أو من يفرز الحوادث على مستوى المنشأة كلها».
    - `admin.incidentNotices.full` «{max} جهة على الأكثر» → «الحد الأقصى للجهات: {max}».
    - `compliance.results.done_with_issues` «تم، مع ملاحظات» is weaker than "issues"/«écarts» → «تم، مع وجود قصور».
    - `compliance.perform.note` «ما الذي تبيّن» → «النتائج».
    - `pciEvidence.description` «سجلاتكم» (plural "you") vs singular «لك» elsewhere → «سجلاتك».
    - `starter.due` «تُؤخذ أول مرة:» → «الموعد الأول:».
17. **Mixed-direction example.** `compliance.fields.requirementsHelp` (ar) «مثل 12.4.2، A3.2.1» should wrap the example in LTR isolates, as `audit.filters.referenceHelp` does: «مثل ⁦12.4.2, A3.2.1⁩».
18. **English:**
    - `compliance.errors.stale_check` and `incidents.notices.errors.stale_notice` "It has been read again: check, then save once more." → "It has been reloaded: check it, then save again."
    - `providers.filters.allRelations` "Either" is much vaguer than ar/fr «يتعامل معها أو قد يؤثر فيها» / «Les traite ou pourrait les affecter» → "Handles it or could affect it".
19. **Hard-coded list separator.** `", "` is used in `compliance/calendar.tsx:153`, `compliance/check-page.tsx:119` and `starter/starter-content.tsx:131`. It is acceptable inside `dir="ltr"` lists of requirement numbers. For consistency, use `t.listSeparator` as `pci-evidence.tsx` does.
## Decision (4 Dec)
All findings fixed as proposed (items 1-19), including the API wording that carries the same terms (emails, audit, PDFs).
