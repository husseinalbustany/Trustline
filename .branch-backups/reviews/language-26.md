# Language review 26: wording added on 8 December

Read-only review of HEAD (b3ff001) against acbbef9. Nothing was rendered: every screen and audit label was read in code only. Changes that review 25 asked for were skipped.

Key parity holds: en/ar/fr have 7,917 leaves each, with identical keys and placeholders. The two new audit actions read the same in the dictionaries and in `apps/api/src/audit/wording/*`.

In the French replacements below, the space before every `:` and `;` is U+00A0, and « e-⁠mail » carries U+2060 after the hyphen. If your copy loses them, re-insert at those positions.

## MUST

**M1. The two new `admin.users.form` keys call the client « المؤسسة » / « organisation ».**
Arabic uses «المنشأة» 294 times and «المؤسسة» only in these two keys. French « organisation » for the client was settled as « établissement » (review 24 M7, review 25 M5). Files: `/home/user/Trustline/apps/web/src/i18n/dictionaries/ar.json` lines 2318 and 2322, `/home/user/Trustline/apps/web/src/i18n/dictionaries/fr.json` lines 2321 and 2323.

- `admin.users.form.linkLimit`
  - ar now: «أُرسلت روابط كثيرة بالبريد الإلكتروني خلال الساعة الأخيرة: 3 على الأكثر للشخص الواحد و30 في المؤسسة. لم يُرسل رابط جديد، وآخر رابط أُرسل ما زال صالحًا. حاول لاحقًا.»
  - ar → "أُرسلت روابط كثيرة جدًا بالبريد الإلكتروني خلال الساعة الأخيرة: 3 روابط على الأكثر للشخص الواحد و30 رابطًا في المنشأة. لم يُرسل رابط جديد، وآخر رابط أُرسل ما زال صالحًا. حاول لاحقًا."
  - Why: «المنشأة» is the must. The counted nouns (3 روابط, 30 رابطًا) and «كثيرة جدًا» follow the neighbour `platform.mail.errors.tooManyChecks` («10 اختبارات على الأكثر»).
  - fr now: "Trop de liens ont été envoyés par e-⁠mail dans la dernière heure : 3 au plus à une même personne et 30 dans l’organisation. Aucun nouveau lien n’a été envoyé ; le dernier envoyé fonctionne toujours. Réessayez plus tard."
  - fr → "Trop de liens ont été envoyés par e-⁠mail au cours de la dernière heure : 3 au plus à une même personne et 30 dans l’établissement. Aucun nouveau lien n’a été envoyé ; le dernier envoyé fonctionne toujours. Réessayez plus tard."
  - Why: « établissement » is the must. It also fixes the ordinary spaces before `:` and `;`, and « dans la dernière heure » is a calque.

- `admin.users.form.emailHelp`
  - en now: "Where your organization's email is sent, the link always goes only to their address and is not shown here. A link is shown here only while email cannot be sent."
  - en → "When your organization's email can be sent, the link always goes only to their address and is not shown here. A link is shown here only while email cannot be sent."
  - Why (should): "Where … is sent" reads as a place. The new opening mirrors the second sentence.
  - ar now: «عندما يُرسَل بريد مؤسستك الإلكتروني، لا يُرسَل الرابط إلا إلى عنوان هذا الشخص دائمًا، ولا يظهر هنا. لا يظهر الرابط هنا إلا ما دام إرسال البريد الإلكتروني متعذّرًا.»
  - ar → "ما دام إرسال بريد منشأتك الإلكتروني ممكنًا، يُرسَل الرابط دائمًا إلى عنوان هذا الشخص وحده، ولا يظهر هنا. ولا يظهر الرابط هنا إلا إذا تعذّر إرسال البريد الإلكتروني."
  - Why: «منشأتك» is the must. The current opening is a literal translation, and «دائمًا» sits where it reads as an afterthought.
  - fr now: "Lorsque les e-⁠mails de votre organisation sont envoyés, le lien ne va toujours qu’à son adresse et n’est pas affiché ici. Un lien n’est affiché ici que tant que les e-⁠mails ne peuvent pas être envoyés."
  - fr → "Tant que les e-⁠mails de votre établissement peuvent être envoyés, le lien est toujours envoyé à sa seule adresse et n’est pas affiché ici. Un lien n’est affiché ici que lorsque les e-⁠mails ne peuvent pas être envoyés."
  - Why: « établissement » is the must. « ne va toujours qu’à » can also be read as "still only goes to".

## SHOULD

**S1. English says "sign-in attempts"; Arabic and French say only "attempts".**
Keys: `auth.login.tooMany` and `auth.twoFactor.errors.too_many_requests`.
- en now: "Too many sign-in attempts from this network. Wait a few minutes, then try again."
- en → "Too many attempts from this network. Wait a few minutes, then try again."
- Why: the same ceiling covers setting a password from an invitation link and two-factor setup (`/home/user/Trustline/apps/api/src/identity/sign-in-limits.ts`, `/home/user/Trustline/apps/web/src/components/auth/invite-form.tsx:95`), where nobody is signing in. Aligning English to ar/fr is one change instead of four and matches `auth.forgot.tooMany`.

**S2. French: ordinary space before `:` in new keys (the review 25 S9 rule).**
The `linkLimit` case is fixed in M1; `login_required` and `client_deleted` are fixed by S3 and S4.
- `audit.actions.two_factor_required_sessions_ended` (fr.json line 4144) and `/home/user/Trustline/apps/api/src/audit/wording/fr.ts:19`
  - now: "Sessions fermées : connexion en deux étapes désormais exigée"
  - → "Sessions fermées : connexion en deux étapes désormais exigée" (U+00A0 before the colon)
- `committees.meeting.timeHelp` (fr.json line 7721)
  - now: "À l’heure de l’établissement : {zone}. Laissez vide si l’heure n’est pas encore fixée."
  - → "À l’heure de l’établissement : {zone}. Laissez vide si l’heure n’est pas encore fixée." (U+00A0 before the colon, as in `hospitalDays`, `hospitalTime` and `timeNote`)

**S3. `platform.mail.errors.login_required` (fr): « identifiant » is the wrong word for "login".**
- fr now: "Sur ce serveur, une connexion doit avoir un identifiant : indiquez son nom d’utilisateur et la variable qui contient son secret. Une connexion sans identifiant pourrait envoyer les e-⁠mails d’un client à n’importe quel serveur."
- fr → "Sur ce serveur, une connexion doit s’authentifier : indiquez son nom d’utilisateur et sa variable de secret. Une connexion sans authentification pourrait envoyer les e-⁠mails d’un client à n’importe quel serveur."
- Why: neighbours say « authentification » (`form.usernameHelp`, `noCredential`) and « variable de secret ». « Identifiant » is already the establishment ID and, in the plural, the mail credentials.

**S4. `platform.mail.errors.client_deleted`: terms differ from the screen it appears on.**
- en now: "This client is deleted: its mail settings cannot change and no test message is sent."
- en → "This client is deleted: its mail settings cannot be changed and no test email is sent."
- Why: neighbours say "cannot be changed" (`fixed_by_kind`) and "test email" (`client.test.title`, `tooManyTests`).
- ar now: «حُذف هذا العميل: لا يمكن تغيير إعدادات بريده ولا يُرسل أي بريد اختبار.»
- ar → "حُذف هذا العميل: لا يمكن تغيير إعدادات بريده ولا تُرسَل أي رسالة تجريبية."
- Why: «رسالة تجريبية» is the term in seven neighbours; «بريد اختبار» appears only here.
- fr now: "Ce client est supprimé : ses paramètres de messagerie ne peuvent plus changer et aucun message de test n’est envoyé."
- fr → "Ce client est supprimé : ses réglages de messagerie ne peuvent plus être modifiés et aucun e-⁠mail de test n’est envoyé."
- Why: « réglages » is the term elsewhere, including `audit.actions.mail_settings_changed`, and the button says « e-⁠mail de test ».

**S5. `auth.twoFactor.errors.two_factor_locked` (ar): «تم تسجيل خروجك».**
- ar now: «رموز خاطئة كثيرة. تم تسجيل خروجك، ولا يمكن إنشاء رموز استرداد جديدة لمدة 15 دقيقة. سجّل الدخول مرة أخرى وحاول لاحقًا. إن لم تكن أنت من أدخلها فأبلغ مسؤول النظام.»
- ar → "رموز خاطئة كثيرة جدًا. سُجّل خروجك، ولا يمكن إنشاء رموز استرداد جديدة لمدة 15 دقيقة. سجّل الدخول مرة أخرى وحاول لاحقًا. وإن لم تكن أنت من أدخلها، فأبلغ مسؤول النظام."
- Why: «سُجّل خروجك» is used seven times (`auth.login.signedOut.*`); «تم تسجيل» appears only here. «كثيرة جدًا» and «وإن …، فأبلغ» follow the neighbours.

**S6. `audit.actions.two_factor_locked` (ar): literal "after wrong codes".**
Files: ar.json line 4143 and `/home/user/Trustline/apps/api/src/audit/wording/ar.ts:18`.
- ar now: «قفل رموز تسجيل الدخول بخطوتين بعد رموز خاطئة»
- ar → "قفل رموز تسجيل الدخول بخطوتين بعد إدخال رموز خاطئة"
- Why: Arabic needs the verbal noun, as in `auth.login.signedOut.pinLocked` («بعد إدخال رموز توقيع خاطئة»).

## COULD

**C1. `platform.mail.errors.login_required` (ar): use the field's own name.**
- ar now: «على هذا الخادم يجب أن يكون للاتصال تسجيل دخول: أدخل اسم المستخدم والمتغير الذي يحمل بيانات اعتماده. الاتصال بلا تسجيل دخول قد يرسل بريد العميل إلى أي خادم.»
- ar → "على هذا الخادم يجب أن يكون للاتصال تسجيل دخول: أدخل اسم المستخدم ومتغير بيانات الاعتماد. الاتصال بلا تسجيل دخول قد يرسل بريد أحد العملاء إلى أي خادم."
- Why: «متغير بيانات الاعتماد» is the field label, and «بريد العميل» reads as one particular client where English says "a client's".

**C2. `audit.actions.two_factor_required_sessions_ended` (fr): « fermées » against the product's « déconnectées ».**
Files: fr.json line 4144 and `/home/user/Trustline/apps/api/src/audit/wording/fr.ts:19`.
- fr → "Sessions déconnectées : connexion en deux étapes désormais exigée"
- Why: the two-factor reset email and notification say « toutes vos sessions ont été déconnectées ». This replaces the S2 text for this key if accepted.

**C3. `committees.meeting.timeHelp` (ar): `{zone}` is a Latin token without isolates.**
- ar → "بتوقيت المنشأة: ⁦{zone}⁩. اتركه فارغًا إذا لم يُحدَّد الوقت بعد." (U+2066 before and U+2069 after `{zone}`)
- Why: `{zone}` is filled with `session.tenant.timeZone` in `/home/user/Trustline/apps/web/src/components/committees/meeting-page.tsx:583`. The four existing neighbours (`hospitalDays`, `hospitalTime`, `timeNote` twice) are also unisolated, so change all five together or none.

## Sound

- **Meeting time:** `committees.meeting.time` and the audit label `startsAtTime` match in all three languages (Start time / وقت البدء / Heure de début). `timeHelp` follows the existing "organization's time" wording.
- **Port help:** `platform.mail.form.portHelp` matches the server's list (25, 465, 587, 2525) in all three, and French has its no-break space.
- **Numbers against the server:** 3 and 30 links an hour, a 15-minute lock after five wrong codes, and "a few minutes" for a 10-minute window all agree with the code.
- **Two-factor terms:** «تسجيل الدخول بخطوتين», « connexion en deux étapes », « codes de récupération » and «رموز الاسترداد» are used throughout the new keys.
- **Audit labels:** `two_factor_recovery_codes` (New recovery codes / رموز استرداد جديدة / Nouveaux codes de récupération) agrees with `two_factor_recovery_codes_renewed`. Arabic labels are nominal like their neighbours.
- **French `two_factor_locked` message:** « Vous avez été déconnecté » and « prévenez votre administrateur » match the neighbours.
- **Arabic agreement:** «15 دقيقة» and «بضع دقائق» are correct. No Latin token in the new Arabic strings needs an isolate beyond C3.

Not verified: that `two_factor_locked` and `login_required` reach the screen. Both are looked up by error code at run time; I did not trace the lookup or render it.

## Decisions (lead, 8 December 2026)

All M and S items applied the same evening, with C1 and C2 (C2's text replaces S2's for that key). C3 left: the four older neighbours are unisolated too, so all five change together in a later pass. Not checked on screen.
