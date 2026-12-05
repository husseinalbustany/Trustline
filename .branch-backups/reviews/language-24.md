# Language review 24: wording since 1ca9e0b, plus maya/two-factor

Read-only review, saved by the lead. Key parity: en, ar and fr have the same keys on HEAD and on maya/two-factor. The changed components use no left/right classes.

## MUST

**M1. `policies.*.reacknowledgeEvery`: «كل شهران» is ungrammatical, and "Every 1 month" reads badly.**
Make it a plural object filled by `pluralFormat(lang)(forms, n)` with `{count}`, like `everyFew`/`everyMany` (document-page.tsx, about lines 641 and 810).
- en: `{"one":"Every month","two":"Every {count} months","few":"Every {count} months","many":"Every {count} months","other":"Every {count} months"}`
- ar: `{"one":"كل شهر","two":"كل شهرين","few":"كل {count} أشهر","many":"كل {count} شهرًا","other":"كل {count} شهر"}`
- fr: `{"one":"Tous les mois","two":"Tous les {count} mois","few":"Tous les {count} mois","many":"Tous les {count} mois","other":"Tous les {count} mois"}`

Note: the dictionary check requires the same placeholders as English per form. If English `one` without `{count}` conflicts with that, follow the convention the redacted-count key uses.

**M2. `notifications.*.audit_entry_redacted`.**
- ar: `"بطلب من منشأتك، حجب Trustline حقلًا في القيد {seq} من سجل التدقيق لأنه يحتوي على بيانات لا يجوز الاحتفاظ بها. وسُجّل هذا الحجب في قيد مستقل، ويظل السجل ناجحًا في عمليات التحقق."`
- en: `"At your organization's request, Trustline masked a field in audit trail entry {seq} because it held data that must not be kept. The masking is recorded as a separate entry, and the trail still passes its checks."`
- fr: `"À la demande de votre établissement, Trustline a masqué un champ de l’entrée {seq} du journal d’audit, car il contenait des données à ne pas conserver. Ce masquage est enregistré dans une entrée à part, et le journal reste conforme à ses vérifications."`

**M3. French uses "masquage" only, never "caviardage".**
- `admin.audit.description` fr: `"Chaque connexion, modification et exportation, telle qu’elle a été enregistrée. Les entrées ne peuvent être ni modifiées ni supprimées. Dans les rares cas où un champ doit être masqué selon la procédure de masquage, ce masquage est lui-même enregistré et affiché ici."`
- `admin.audit.status.redacted` fr: `{"one":"Une entrée comporte un champ masqué selon la procédure de masquage.","two":"{count} entrées comportent un champ masqué selon la procédure de masquage.","few":"{count} entrées comportent un champ masqué selon la procédure de masquage.","many":"{count} entrées comportent un champ masqué selon la procédure de masquage.","other":"{count} entrées comportent un champ masqué selon la procédure de masquage."}`

**M4. apps/api/src/evidence/wording.ts `incident.notices` must match the page.**
- line 75, en: `"External notifications: sent {sent}, to send {pending}, not required {notRequired}"`
- line 170, ar: `"الإخطارات الخارجية: مُرسلة: {sent}، بانتظار الإرسال: {pending}، غير مطلوبة: {notRequired}"`
- line 265, fr: `"Notifications externes : envoyées : {sent}, à envoyer : {pending}, non requises : {notRequired}"`

**M5. maya/two-factor, Arabic: use «تسجيل الدخول بخطوتين» everywhere, not «التحقق بخطوتين».**
- `auth.twoFactor.errors.two_factor_enabled`: `"تسجيل الدخول بخطوتين مفعّل مسبقًا لحسابك."`
- `two_factor_not_enabled`: `"تسجيل الدخول بخطوتين غير مفعّل لهذا الحساب."`
- `no_enrolment`: `"لم يبدأ إعداد تسجيل الدخول بخطوتين أو انقضى الوقت المسموح. ابدأ الإعداد من جديد."`
- `own_two_factor` (both auth and admin): `"لا يمكنك إعادة تعيين تسجيل الدخول بخطوتين لحسابك أنت. اطلب ذلك من مسؤول آخر."`
- `two_factor_unavailable`: `"تسجيل الدخول بخطوتين غير متاح حاليًا. حاول لاحقًا، أو تواصل مع دعم Trustline."`
- Audit, in the dictionary and in apps/api/src/audit/wording/ar.ts:
  - `two_factor_enrolled`: `"إعداد تسجيل الدخول بخطوتين"`
  - `two_factor_reset`: `"إعادة تعيين تسجيل الدخول بخطوتين بإجراء من مسؤول"`

**M6. maya/two-factor, French: always "connexion en deux étapes" and "codes de récupération".**
- `two_factor_enabled`: `"La connexion en deux étapes est déjà activée pour votre compte."`
- `two_factor_not_enabled`: `"La connexion en deux étapes n’est pas activée pour ce compte."`
- `no_enrolment`: `"La configuration n’a pas commencé ou le délai est dépassé. Recommencez la configuration de la connexion en deux étapes."`
- `own_two_factor`: `"Vous ne pouvez pas réinitialiser votre propre connexion en deux étapes. Demandez à un autre administrateur."`
- `two_factor_unavailable`: `"La connexion en deux étapes n’est pas disponible pour le moment. Réessayez plus tard ou contactez l’assistance Trustline."`
- Audit, in the dictionary and in apps/api/src/audit/wording/fr.ts:
  - `two_factor_enrolled`: `"Connexion en deux étapes activée"`
  - `two_factor_reset`: `"Connexion en deux étapes réinitialisée par un administrateur"`
  - `two_factor_recovery_code_used`: `"Code de récupération utilisé pour se connecter"`
  - `two_factor_recovery_codes_renewed`: `"Nouveaux codes de récupération créés"`
  - `codesLeft`: `"Codes de récupération restants"`

**M7. French says «établissement», not «organisation».**
- `auth.forgot.intro` fr: `"Indiquez l’identifiant de votre établissement et l’adresse e-⁠mail avec laquelle vous vous connectez. Si ce compte peut réinitialiser son mot de passe, nous lui enverrons un lien par e-⁠mail."`
- `auth.forgot.invalid` fr: `"Vérifiez l’identifiant de l’établissement et l’adresse e-⁠mail, puis réessayez."`

## SHOULD

**Forgot password**
- `auth.forgot.intro`
  - en: `"Enter your organization ID and the email address you sign in with. If that account can reset its password, we will email it a link."`
  - ar: `"أدخل معرّف منشأتك وعنوان البريد الإلكتروني الذي تسجّل الدخول به. إذا كان الحساب يسمح بإعادة تعيين كلمة المرور، فسنرسل إليه رابطًا بالبريد الإلكتروني."`
- `auth.forgot.sent`
  - en: `"If an account with this address can reset its password, we have sent it a link. The link works once, within 30 minutes."`
  - ar: `"إذا كان هناك حساب بهذا العنوان يسمح بإعادة تعيين كلمة المرور، فقد أُرسل إليه رابط. يعمل الرابط مرة واحدة خلال 30 دقيقة."`
  - fr: `"Si un compte avec cette adresse peut réinitialiser son mot de passe, un lien lui a été envoyé. Il fonctionne une fois, dans les 30 minutes."`
- `auth.forgot.sentTo`: en `"Address you entered:"`; fr `"Adresse saisie :"`
- `auth.forgot.submit` ar: `"إرسال الرابط"`
- `auth.forgot.notSent` ar: `"لا يمكن إرسال روابط كلمة المرور حاليًا. تواصل مع مسؤول النظام."`

**Re-acknowledgement**
- `policies.*.reacknowledge`: en `"Acknowledge again"`; ar `"طلب الإقرار من جديد"`
- `reacknowledgeMonthsHelp`
  - en: `"Leave empty to ask only once, when a version is published. Or enter 1 to 60: for versions that need acknowledgement, everyone they apply to is asked again that many months after the version takes effect, and again each time that period passes. Earlier acknowledgements are kept."`
  - ar: `"اتركه فارغًا ليُطلب الإقرار مرة واحدة فقط عند نشر الإصدار. أو أدخل عددًا من 1 إلى 60: في الإصدارات التي تتطلب الإقرار، يُطلب من جميع المعنيين الإقرار من جديد بعد مرور هذه المدة على سريان الإصدار، ثم كلما انقضت المدة نفسها. وتبقى الإقرارات السابقة محفوظة."`
- `policies.*.round` en: `"Acknowledgement round {round}. The figures below are for this round only."`
- `personAcknowledgements.state.missed` ar: `"لم يتم الإقرار في تلك الجولة"`
- Audit `acknowledgementRound` en (apps/api/src/audit/wording/en.ts): `"Acknowledgement round"`

**Redaction**
- English uses "masking procedure", never "redaction procedure".
- `admin.audit.description` en: `"Every sign-in, change and export, as it was recorded. Entries cannot be changed or deleted. In the rare case a field must be masked under the masking procedure, the masking is itself recorded and shown here."`
- In en `status.redacted`, replace "redaction procedure" with "masking procedure" in all five forms.
- Audit action `audit_entry_redacted` en: `"Audit entry field masked"`
- `admin.audit.status.redacted` ar: `{"one":"قيد واحد حُجب فيه حقل وفق إجراء الحجب.","two":"قيدان حُجب في كل منهما حقل وفق إجراء الحجب.","few":"{count} قيود حُجب في كل منها حقل وفق إجراء الحجب.","many":"{count} قيدًا حُجب في كل منها حقل وفق إجراء الحجب.","other":"{count} قيد حُجب في كل منها حقل وفق إجراء الحجب."}`

**PCI evidence file (apps/api/src/evidence/wording.ts)**
- `reader` ar (line 113): `"صدّره"`
- `scope`
  - en: `"Lists only the records that the person who exported this file can open."`
  - ar: `"لا تُدرج إلا السجلات التي يستطيع فتحها من صدّر هذا الملف."`
  - fr: `"Seuls figurent les enregistrements que la personne ayant exporté ce fichier peut ouvrir."`
- `pci_evidence_exported` fr (apps/api/src/audit/wording/fr.ts): `"Exportation des preuves PCI DSS"`

**French «courriel» in apps/api/src/audit/wording/fr.ts**
- line 467, `byEmail`: `"Envoyé à la personne par e-⁠mail"`
- line 868, `password_reset_by_email`: `"Nouveau mot de passe, par un lien envoyé à la personne par e-⁠mail"`

**maya/two-factor**
- Arabic six digits:
  - `settings.codeInvalid`: `"الرمز من ستة أرقام."`
  - `setup.stepCode`: `"أدخل الرمز المكوّن من ستة أرقام الذي يعرضه التطبيق بعد ذلك."`
  - `login.help`: `"افتح تطبيق المصادقة وأدخل الرمز المكوّن من ستة أرقام الذي يعرضه لحساب Trustline."`
- Arabic tanween: spell «مسبقًا / حاليًا / لاحقًا», not «مسبقاً / حالياً / لاحقاً».
- `recovery.fileHeading` ar: `"رموز الاسترداد لتسجيل الدخول بخطوتين في {app}. يعمل كل رمز مرة واحدة."`
- `login.recoveryInvalid` ar: isolate the Latin example, `"يبدو رمز الاسترداد بهذا الشكل: ⁦abcd-efgh-ijkl⁩"`, or render it in a `<bdi dir="ltr">`.
- `admin.twoFactor.reason` en: `"Reason"`
- `admin.twoFactor.confirmBody`
  - en: `"Their authenticator app link and recovery codes are removed, and they are signed out everywhere. Confirm who is asking before you reset: attackers use this request to take over accounts."`
  - ar: `"يُلغى ربط تطبيق المصادقة وتُحذف رموز الاسترداد الخاصة بهذا الشخص، ويُسجَّل خروجه من جميع الأجهزة. تحقّق أولًا من هوية مقدّم الطلب، فهذا الطلب من أشهر طرق الاستيلاء على الحسابات."`
- `admin.twoFactor.reasonHelp` ar: `"مثلًا: فقد هاتفه، وتم التحقق من هويته حضوريًا."`
- `admin.twoFactor.errors.cannot_manage_higher_access` fr: `"Cette personne dispose de plus d’accès que vous ne pouvez en accorder : vous ne pouvez pas réinitialiser sa connexion en deux étapes."`
- `auth.twoFactor.errors.no_enrolment` en: `"Setup was not started or took too long. Start setting up two-factor sign-in again."`
- `login.fewLeftTitle`: en `"Only a few recovery codes left"`; fr `"Il ne reste que quelques codes de récupération"`

## COULD
- check-page.tsx lines 258 and 295: isolate `c.reference` with ⁦…⁩ in the perform and sign titles.
- `pciEvidence.hiddenText` ar: «غير معروضة: {kinds}.»
- Email `passwordResetSelf.expires` ar: plural forms if the minutes can change.
- `auth.forgot.sending` fr: `"Envoi en cours…"`
- Two-factor counts (login-form.tsx line 278, two-factor-settings.tsx line 125): use `pluralFormat`.
- `pciEvidence.noAccess` fr: «le journal d’audit»
- `settings.wrongPassword` en: `"That password is wrong."`

## Decision
Apply every MUST and SHOULD. Apply the COULD items when they are cheap.
