# Language review 21 (infosec wording) — decisions all taken; pills show dates (item 4); item 31 later

## Language review 21: information security (PCI DSS) wording

I read every file in scope. I opened no screens: the brief said no servers, so there are no Playwright screenshots.

**Files read:**
- `/home/user/Trustline/docs/specs/industry-profiles.md`
- `/home/user/Trustline/apps/web/src/i18n/dictionaries/profiles/infosec/{en,ar,fr}.json`
- `providers.*` in the three base dictionaries
- `/home/user/Trustline/apps/api/src/i18n/{profiles,infosec-terms}.ts`
- `/home/user/Trustline/apps/api/src/{email,audit,exports,reports}/wording/infosec.ts`, plus the provider keys in the en/ar/fr email and audit files
- `/home/user/Trustline/apps/api/src/reports/packs/wording.ts`
- The overrides in `/home/user/Trustline/apps/api/src/incidents/record-pdf.ts` and `/home/user/Trustline/apps/api/src/investigations/report-pdf.ts`
- `/home/user/Trustline/apps/api/src/identity/infosec-content.ts`
- `/home/user/Trustline/apps/web/src/components/providers/*.tsx` and `app/[lang]/(app)/providers/**`

**Mechanical checks, all clean:**
- The three override files have identical keys, and every key exists in the base dictionaries.
- The base en/ar/fr dictionaries have identical keys.
- No harm, sentinel, patient or clinical text from the base is left without an override, apart from the items under High and Medium below.
- The provider screens have no literal text and no `left`/`right` classes. Dates and references are `dir="ltr"` or wrapped in `<bdi>`.
- Emails isolate inserted values (`render.ts`).

### High

1. **Arabic and French severity labels disagree between web and API.**
   - The web overrides use masculine forms: `incidents.harm.*`, `reports.incidents.harm.*`, `packs.harms.*` and `insights.harmLevels.*` (ar.json lines 3–9, 145–151, 162–168, 180–186) read منخفض/متوسط/مرتفع/حرج.
   - The API uses feminine forms: `infosec-terms.ts:27` reads منخفضة/متوسطة/مرتفعة/حرجة. These go into the audit trail, exports, reports, packs and the incident PDF.
   - French has the same split: the web files have Moyen/Élevé (fr.json same lines) and the API has Moyenne/Élevée.
   - Fix: make the web match the API, with labels agreeing with the column heading درجة الخطورة / Gravité.
     - Arabic: بلا أثر / منخفضة / متوسطة / مرتفعة / حرجة
     - French: Aucun impact / Faible / Moyenne / Élevée / Critique

2. **Arabic plural of "major incident" is mixed.**
   - The web uses حوادث كبيرة / الحوادث الكبيرة everywhere.
   - The API uses الحوادث الكبرى / حوادث كبرى in these places:
     - `infosec-terms.ts:29` (`majors`)
     - `email/wording/infosec.ts:67-70, 73`
     - `reports/wording/infosec.ts:16`
     - `reports/packs/wording.ts:372, 375, 376`
   - Fix: use one form everywhere. Change the API to حوادث كبيرة.
     - `majors: 'الحوادث الكبيرة'`
     - Email subject: «حوادث كبيرة بلا تحقيق»
     - Report measure: «حوادث كبيرة حُقّق فيها في الموعد» (as on the web)

3. **Arabic count is not label-then-count.** `profiles/infosec/ar.json:80` `notifications.kinds.sentinel_without_investigation` reads «الحادث الكبير {reference} بلا تحقيق بعد {days} يومًا». That is wrong for 3–10 days (it needs أيام), and it drops the base pattern.
   - Fix: «الحادث الكبير {reference}: لا تحقيق بعد. الأيام المنقضية منذ الإبلاغ: {days}.»

4. **Provider pills break when one day is left.** In `providers.pill.aocExpiring` and `providers.pill.reviewDue` (en/ar/fr), `parts.tsx:52,58` fills `{days}` with 1. The result is "AOC expires in 1 days" and «تنتهي الشهادة خلال 1 يومًا». The Arabic is also not label-then-count.
   - Fix, label-then-count:
     - Arabic: «الأيام المتبقية على انتهاء شهادة الامتثال: {days}» and «الأيام المتبقية على المراجعة: {days}»
     - English: "AOC: days left {days}" style, or drop the count and use the date ("AOC expires {date}" / "Review due {date}"), which avoids plurals in all three languages.
     - French: «L’AOC expire le {date}»

5. **The pack title still says "quality" for an information security client.**
   - The API `PACK_WORDING.title` ('Monthly quality report' / 'التقرير الشهري للجودة' / 'Rapport qualité mensuel', `reports/packs/wording.ts:96,183,270`) has no infosec override.
   - Neither does the web key `packs.kinds.monthly_quality`.
   - A QSA would receive a "quality report". Add to both overrides:
     - English: "Monthly information security report"
     - Arabic: «التقرير الشهري لأمن المعلومات»
     - French: «Rapport mensuel de sécurité de l’information»

### Medium

6. **French uses "échéance" for the major-incident deadline.** The product separates *due date* (échéance) from *deadline* (date limite); the base, the API audit (`audit/wording/infosec.ts:56`), `report-pdf.ts:355` and the email use date limite. The web override switches to échéance in:
   - `dashboard.sentinelUntrackedHelp`
   - `dashboard.overdueInvestigationsHelp`
   - `notifications.kinds.sentinel_untracked_past_deadline` / `investigations_overdue_digest_untracked` / `investigations_overdue_digest_both` (the major-incident part)
   - `investigations.facts.sentinelDueOn` / `sentinelDue`
   
   Fix:
   - `investigations.facts.sentinelDueOn`: «Date limite (incident majeur)»
   - `investigations.facts.sentinelDue`: «Date limite (incident majeur) : {day}. Elle ne peut pas être déplacée.»
   - `dashboard.sentinelUntrackedHelp`: «… Date limite passée : {past}.»
   - `dashboard.overdueInvestigationsHelp`: «… dépassé leur échéance ou la date limite de l’incident majeur.»

7. **Arabic word for due diligence comes in three versions.**
   - Web: الفحص النافي للجهالة (`providers.fields.dueDiligence*`, `sections.agreement`)
   - Audit: العناية الواجبة (`audit/wording/ar.ts:787`)
   - Content: التحقق المسبق (`infosec-content.ts:546, 1256`)
   
   Use one, recommended العناية الواجبة. Audit `onboarding` would then read «قيد العناية الواجبة».

8. **"Onboarding" status has different names in the screen and the audit trail.**
   - English: web "Onboarding", audit "Due diligence under way"
   - Arabic: web «قيد الإلحاق» (unidiomatic), audit «العناية الواجبة جارية»
   - French: web «En intégration», audit «Vérification préalable en cours»
   
   Pick one per language:
   - English: "Onboarding"
   - Arabic: «قيد التأهيل»
   - French: «En cours de référencement»
   
   Use the same word in `audit/wording/*.ts:787-788`.

9. **Arabic word for "account data" is mixed.** `infosec-content.ts` uses بيانات الحساب (lines 49, 264, 291, 404, 681, 850, 968, 1228). The provider register and audit use بيانات الحسابات. Use one, recommended بيانات الحسابات.

10. **Arabic word for "organization" is mixed.** The content uses المؤسسة at lines 284, 567 and 1216. Every screen uses المنشأة. Change those three to المنشأة.

11. **Arabic "bank customer" means the wrong thing.** «عميل مصرفي» (`infosec-content.ts:255, 303, 343, 344, 391`) means "a customer of a bank". The English means "a customer that is a bank".
    - Fix: «مصرف من عملائنا»
      - «تصعيد من مصرف من عملائنا»
      - «إنهاء مصرف من عملائنا لعقده»
      - «تراجع ثقة المصارف من عملائنا»
    - French «banque cliente» is correct.

12. **"Card brand" is not the PCI DSS term.** It appears in English `harmHelp.death` (en.json:15, `infosec-content.ts:125`) and in "card-brand assessments" (`:263, :330, :606`).
    - English: use "payment brand", and include the acquirer. For example: "…starts a deadline for notifying a payment brand, an acquirer or a customer." Also "payment brand fines".
    - Arabic: شبكات البطاقات → «شركات بطاقات الدفع».
    - French: réseau de cartes → «marque de paiement».

13. **"Card data" is mixed with "account data" in English.**
    - Category 2 (`:51`), playbook b (`:976`) and courses (`:1159, :1185`) say "card data".
    - Use "card numbers (PAN)" where a stored PAN is meant (12.10.7): "Card numbers found outside the cardholder data environment". Use "account data" elsewhere.

14. **"PCI DSS v4.0" is out of date.** `platform.form.standards.PCI_DSS_4` (en/ar/fr) should read "PCI DSS v4.0.1" (or "PCI DSS v4.x"). v4.0 was retired on 31 December 2024.

15. **"A qualified compliance status" is not PCI language.** It appears at `infosec-content.ts:254, 325`. Use "a Non-Compliant result, or Compliant with a legal exception, on the AOC".
    - Arabic: «نتيجة "غير ممتثل" أو "ممتثل مع استثناء قانوني" في شهادة الامتثال»
    - French: «un statut non conforme, ou conforme avec exception légale, dans l’AOC»

16. **Arabic public form description is wrong.** `profiles/infosec/ar.json:125` `publicReport.description`:
    - «وقع خطأً» means "happened by mistake".
    - «لا يستغرق … أكثر من دقيقتين تقريبًا» is redundant.
    - Fix: «أبلِغ {organization} عن خلل وقع أو كاد يقع، أو عن أمر قد يعرّض الأنظمة أو البيانات أو العملاء للخطر. يستغرق ذلك نحو دقيقتين.»

17. **French "Contractors" collides with the provider term.** `INFOSEC_GROUPS.contractors` (`:654`) is «Prestataires externes», but prestataire is the register's word for a TPSP. Use «Personnel externe et intérimaires».

18. **Audit action for a released requirement says the wrong thing in Arabic and French.** `audit.actions.incident_sentinel_released` (`profiles/infosec/ar.json:253`) reads «رُفع تصنيف الحادث الكبير بعد إزالته», which says the flag was lifted. What is released is the requirement, and the verb form also breaks the noun style of the other audit actions.
    - Arabic: «الإعفاء من اشتراط التحقيق بعد إزالة تصنيف الحادث الكبير», as the API has.
    - English (`en.json:253`): "Major-incident requirement released after the flag was taken off", to match the API.
    - French (web and API): «Obligation liée à l’incident majeur levée après le retrait de la qualification».

19. **Assistant permission hint not overridden.** `admin.permissionHints.assistant.use` ("For managers and quality staff") has no infosec override. Use "For managers and the security team." / «للمديرين وفريق الأمن.» / «Pour les responsables et l’équipe sécurité.»

### Low

20. **Same review sentence used for different document genders.** `AFTER_EACH_USE` (`infosec-content.ts:719`) uses «تُراجَع» and «revu». It serves playbooks (دليل, masculine) and the plan (خطة / Plan), and French «revu» does not agree with Politique. Use noun phrases that need no agreement:
    - English: "Also reviewed after each use of the plan."
    - Arabic: «مراجعة إضافية بعد كل تفعيل للخطة.»
    - French: «Revue supplémentaire après chaque déclenchement du plan.»
    
    Same at `:792` and `:1077`.

21. **Course text: "take it again" is ambiguous.** Course phishing (`:1172`) "Those who fail a simulation take it again." should read "…take the course again." French «la suivent de nouveau» refers to the simulation; use «suivent de nouveau la formation».

22. **French spelling of "cardholder data" varies.** The files mix «titulaire de carte», «titulaires de carte» and «titulaires de cartes». Standardise on «données de titulaires de carte» and «environnement des données de titulaires de carte (CDE)».

23. **Provider wording (English and French).**
    - `providers.errors.provider_ended`: English should read "The relationship with this provider has ended: it can no longer be changed or reviewed." French should read «La relation avec ce prestataire est terminée…».
    - English `aoc_expires_before`: "The expiry date must be after the AOC date."
    - English `reviews.newAoc`: "A new AOC was received". French: «Une nouvelle AOC a été reçue».
    - French `pill.*` lacks the article: «L’AOC expire…». French `fields.aocExpiresOn` should be «Expiration de l’AOC».
    - French «due diligence» should be «vérifications préalables (due diligence)».

24. **English provider filter and audit labels.**
    - `filters.allRelations` "Handles it or could affect it" should be "Either".
    - Audit `provider_ended` "Third-party provider ended" should be "Relationship with a third-party provider ended". Arabic and French are already right.

25. **Email digest line for providers.**
    - English `providers` line (`email/wording/en.ts:245`): "Providers whose AOC expires or whose yearly review is due within 30 days, or has passed: {count}".
    - Arabic (`ar.ts:245`): «مزوّدون تنتهي شهادة امتثالهم أو تستحق مراجعتهم السنوية خلال 30 يومًا أو فات موعدها: {count}». An AOC expires; it does not become due.

26. **Arabic phrasing for high and critical incidents.** «حادث مرتفع أو حرج الخطورة» and «الحوادث المرتفعة والحرجة الخطورة» are grammatical but heavy. They appear in `email/wording/infosec.ts:51-56, 73` and `packs/wording.ts:375-376`. Use «حادث بدرجة خطورة مرتفعة أو حرجة» and «الحوادث ذات الخطورة المرتفعة أو الحرجة والحوادث الكبيرة».

27. **Arabic note has no subject.** `topLevelNote` (`ar.json:101`, `infosec-content.ts:159`) «يُحتوى في اليوم نفسه» should be «يُحتوى الحادث في اليوم نفسه».

28. **Arabic organization help for external access.** `admin.external.form.organizationHelp`: جهة الاعتماد should be «شركة التقييم المؤهَّلة (QSA) أو جهة منح شهادة ISO 27001». In English, "the QSA company" is the PCI term, not "the QSA firm".

29. **English spelling is mixed.** `infosec-content.ts` has "programme" (lines 420, 776, 1085), "enrolment" (504) and "practised" (1215), while the product uses "organization". Use "program", "enrollment" and "practiced". The base `authorised` in en.json is the same issue.

30. **French "Contrôle de sécurité critique" collides with the "Critique" level.** It is the PCI 10.7.2 term, so keep it. Arabic «ضابط أمني أساسي» avoids the clash and is good.

31. **Profile branching instead of a capability flag (wording-adjacent).** Components test `industryProfile === "infosec"` directly: `incident-categories.tsx:278`, `ai-settings.tsx:272`, `insights-panel.tsx:75`, `feature-settings.tsx:73`, `card-notice.tsx:16`, `public-report.tsx:75`, `follow-up.tsx:109`. This branches on the profile, not the language, so it is not a language special-case. A per-profile capability (`medicalOption`, `cardNotice`) would scale better to a third profile.

### Decisions
- **Severity labels in Arabic and French are feminine**, agreeing with درجة الخطورة / Gravité.
  - Arabic: بلا أثر / منخفضة / متوسطة / مرتفعة / حرجة
  - French: Aucun impact / Faible / Moyenne / Élevée / Critique
  
  English stays No impact / Low / Medium / High / Critical.
- **Major incident:**
  - English: "Major incident" / "Major incidents"
  - Arabic: «حادث كبير» / «حوادث كبيرة», never «كبرى»
  - French: «Incident majeur»
- **Deadline versus due date:**
  - Arabic: الموعد النهائي versus موعد الاستحقاق
  - French: date limite versus échéance
- **Information security officer:** «مسؤول أمن المعلومات» / «Responsable de la sécurité de l’information». The group label "(CISO)" is only a hint.
- **Auditor:** «المدقق» / «auditeur». **QSA:** «مقيّم أمني مؤهَّل (QSA)» / «QSA», and the PCI term is "QSA company".
- **PCI terms:**
  - Account data: «بيانات الحسابات» / «données de compte»
  - Cardholder data environment: «بيئة بيانات حاملي البطاقات» / «environnement des données de titulaires de carte (CDE)»
  - Attestation of Compliance: «شهادة الامتثال (AOC)» / «attestation de conformité (AOC)»
  - Targeted risk analysis: «تحليل المخاطر الموجَّه» / «analyse de risques ciblée»
  - TPSP: «مزوّدو الخدمات الخارجيون» / «prestataires de services tiers»
  - Payment brand: «شركات بطاقات الدفع» / «marque de paiement»
- **Due diligence:** «العناية الواجبة» / «vérifications préalables».
- **Onboarding:** «قيد التأهيل» / «En cours de référencement».
- **Organization:** «المنشأة» in Arabic everywhere. In French, keep «établissement» (it also fits «établissement de paiement»).
- **Arabic counts** are always label-then-count; where a number would need a plural, show a date instead.
- **PCI DSS version label:** "PCI DSS v4.0.1".