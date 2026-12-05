# Decisions: all recommendations taken (2 Dec)

## Bilingual review of the 4 December wording and layout (branch claude/wonderful-mendel-bb1urc, 9fee774..HEAD)

I did not open any screens or take screenshots. I read the diffs of the three dictionaries, the email and audit wording, `apps/api/src/compliance/starters.ts`, and these changed components: `reports/pci-evidence.tsx`, `compliance/check-page.tsx`, `compliance/parts.tsx`, `compliance/check-dialog.tsx`, `attachments/attachments-panel.tsx` and `starter/starter-content.tsx`.

**What passed:**
- en, ar and fr have exactly the same keys, checked over the whole files.
- No `ml-`/`pr-`/`left`/`right`, `text-left` or direction icons in the changed components. The upload icon in the compact dialog does not need mirroring.
- No text is written directly in the markup, and no code branches on a specific language. The missing-items list is joined with `t.listSeparator`, and the remediation note is shown `dir="auto"`.
- The terms fixed in language review 22 are respected: «فحص رقابي»/«Contrôle périodique», «المنشأة» in Arabic, «إخطار خارجي», «تم، مع وجود قصور».

## High

1. **French uses a second word for "reviewer".** The rest of the app (7 places) uses «réviseur». The new keys use «vérificateur».
   - `compliance.errors.reviewer_not_compliance_manager`: «Le vérificateur doit…» → «Le réviseur doit…».
   - `compliance.errors.reviewer_no_longer_manager`: «…désigner un autre vérificateur» → «…désigner un autre réviseur».
   - `compliance.remediation.noteHelp`: «…ce que signe le vérificateur» → «…ce que signe le réviseur».
2. **The rule in the error and the rule in the panel name the results differently.**
   - ar
     - `errors.remediation_required` quotes the labels and says «إنشاء إجراء».
     - `remediation.intro` says «لم تُنفَّذ أو نُفِّذت مع مشكلات … ورفع إجراء». «رفع إجراء» is a calque of "raise an action".
     - Fix for the intro: «لا تُوقَّع نتيجة «لم يتم» أو «تم، مع وجود قصور» إلا بعد كتابة ما يُتخذ بشأنها هنا وإنشاء إجراء واحد على الأقل منها (PCI DSS‏ 12.4.2.1).»
   - fr
     - `errors.remediation_required` says «« fait, avec des écarts » … action ouverte».
     - `remediation.intro` says «fait avec des problèmes … action lancée».
     - Fix for the intro: «Un résultat « Non fait » ou « Fait, avec des écarts » n’est signé qu’une fois rédigé ici ce qui est fait pour y remédier, et au moins une action ouverte à partir de lui (PCI DSS 12.4.2.1).»
   - en: both keys should quote the labels: "A result of “Not done” or “Done, with issues” is signed only once…"
3. **French says "organisation" where the app says «établissement».** `compliance.errors.reviewer_not_compliance_manager`: «pour toute l’organisation» → «pour tout l’établissement».

## Medium

4. **The Arabic list of what is missing does not read as a sentence.** `compliance.remediation.missingList` «ما زال ينقص: {items}.» with `missing.note` «المعالجة» and `missing.action` «إجراء» gives «ما زال ينقص: المعالجة، إجراء.» The verb ينقص does not agree with المعالجة, and «إجراء» is bare.
   - Fix: `missingList` «ما زال مطلوبًا: {items}.», `missing.note` «كتابة المعالجة», `missing.action` «إجراء واحد على الأقل».
   - English could match: `missing.action` "at least one action" (fr «au moins une action»).
5. **The notification counts in `pciEvidence.incident.notices` use a different word from the status labels.**
   - en "waiting {pending}" does not match the notice status "To send" → "External notifications: sent {sent}, to send {pending}, not required {notRequired}".
   - ar: «أُرسل 3» reads as a verb with a number. Use the status labels with colons: «الإخطارات الخارجية: مُرسلة: {sent}، بانتظار الإرسال: {pending}، غير مطلوبة: {notRequired}».
   - Alternatively, if nested colons look odd: «الإخطارات الخارجية — المُرسلة {sent}، بانتظار الإرسال {pending}، غير المطلوبة {notRequired}».
   - fr: «envoyées : {sent}, à envoyer : {pending}, non requises : {notRequired}».
6. **Starter checks: one PCI term has two Arabic forms.**
   - `ir_team_training` (ar) «تحليل المخاطر المستهدف» → «تحليل المخاطر الموجَّه», as in the existing starter «تحليلات المخاطر الموجَّهة».
   - The same description mixes styles: it is written as an infinitive and ends in an imperative («غيّره»). Use «…(12 شهرًا افتراضيًا هنا، ويُغيَّر إلى ما يحدده التحليل)».
7. **Starter checks: "CDE" is an abbreviation in en and fr only.** In `segmentation_test` and `awareness_review`, en and fr say "CDE" while ar spells it out. Earlier starters spell it out in English.
   - Fix: "the cardholder data environment (CDE)" and «l’environnement des données de titulaires de carte (CDE)».
8. **The inventory emails use a calque in Arabic.** In `inventory_crypto_expiring.body` and `inventory_crypto_expired.body`, «تمسك الجرد» is a calque of "keep the inventory"; the web text says «يتولّون الجرد».
   - Fix: «…لأنك مسؤول عنه أو تتولّى الجرد».

## Low

9. **Arabic plural after `{count}` will break above 10.** `control_check_review_overdue.body` (ar) «منذ أكثر من {count} أيام» is correct for 3 to 10 but wrong from 11 («يومًا»). Either build the duration with `durationFormat`, as decided in review 22, or write «منذ أكثر من المدة المحددة للتوقيع ({count} أيام)» only if the count is fixed at 7.
10. **One email does not say why the reader receives it.** `control_check_review_due.body` lacks the line the other emails have. Add (all three languages):
    - "You receive this because you review it."
    - «تصلك هذه الرسالة لأنك مراجِعه.»
    - «Vous recevez ce message parce que vous le révisez.»
11. **Vague wording in the expired-key email.**
    - en `inventory_crypto_expired.body` "and record it in Trustline" → "and record that in Trustline".
    - fr «et enregistrez-le dans Trustline» → «et indiquez-le dans Trustline».
12. **"that permission" names no permission.** `compliance.errors.reviewer_not_compliance_manager` "give them that permission first" → "give them permission to manage the compliance calendar first". ar: «أو امنحه صلاحية إدارة تقويم الامتثال أولًا»; fr: «ou donnez-lui d’abord l’autorisation de gérer le calendrier de conformité».
13. **"Already" is dropped in Arabic, and the gender differs from the pill next to it.** `starter.inCatalogue` (ar) «موجودة في فهرس الدورات» drops "already", and the neighbouring pill `starter.added` is masculine «مضاف». Use «موجودة مسبقًا في فهرس الدورات» (the item is always a course, so feminine is right).
14. **Starter titles have two patterns in English.**
    - `penetration_tests` "Internal and external penetration tests" is a bare noun phrase; the siblings say "… reviewed" or "… tested".
    - "Incident response team trained" has no hyphen, while the existing "Incident-response plan …" does.
    - Fix: "Internal and external penetration tests performed", and drop the hyphen everywhere ("Incident response plan").
15. **The Arabic audit label does not read like the others.** `audit control_check_remediation_set` (ar, web and API) «كتابة معالجة فحص رقابي». Use «كتابة معالجة لفحص رقابي», which reads more naturally beside «Remédiation d’un contrôle périodique rédigée».

## Files

- `/home/user/Trustline/apps/web/src/i18n/dictionaries/{en,ar,fr}.json`
- `/home/user/Trustline/apps/api/src/email/wording/{en,ar,fr}.ts`
- `/home/user/Trustline/apps/api/src/compliance/starters.ts`
- `/home/user/Trustline/apps/web/src/components/compliance/check-page.tsx`, `parts.tsx`
- `/home/user/Trustline/apps/web/src/components/reports/pci-evidence.tsx`
- `/home/user/Trustline/apps/web/src/components/attachments/attachments-panel.tsx`
- `/home/user/Trustline/apps/web/src/components/starter/starter-content.tsx`
## Decision (5 Dec)
All findings fixed as proposed (1-15); item 9 with durationFormat-style Arabic plural forms; item 5 with the first Arabic option.
