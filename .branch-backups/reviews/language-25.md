# Language review 25: calendar and 6 December work

Read-only review of HEAD (acbbef9). Screens and emails were read in code only, not rendered. Key parity: en/ar/fr have identical keys (7,908 leaves each) and placeholders. No hard-coded text in scope apart from the items under C. No physical left/right classes in scope.

## MUST

M1. The day panel says "un en retard" in French when nothing is overdue. apps/web/src/components/calendar/calendar-view.tsx:392-394: the overdue count is always shown, including 0; French plural rules give `one` for 0. Fix, as dayLabel does at line 195:
{panelItems.length ? fill(plural(t.itemsCount, panelItems.length), { count: numbers.format(panelItems.length) }) : t.noItems}
{panelLate > 0 && <>{" · "}{fill(plural(t.overdueCount, panelLate), { count: numbers.format(panelLate) })}</>}

M2. The dashboard card joins a number and a word, which breaks Arabic agreement. apps/web/src/components/dashboard/calendar-card.tsx:78: `{numbers.format(row.overdue)} {kinds.overdue}` → `{fill(plural(kinds.overdueCount, row.overdue), { count: numbers.format(row.overdue) })}` with `const plural = pluralFormat(lang)` and `fill, pluralFormat` from `@/lib/format`. The five forms exist in `calendar.overdueCount`.

M3. Three calendar kinds use terms the rest of the product does not.
- calendar.kinds.control_check: ar «فحوصات الضوابط» → "الفحوص الرقابية"; fr « Contrôles » → "Contrôles périodiques"
- calendar.kinds.provider_review: ar → "مراجعات المزوّدين"
- calendar.kinds.provider_aoc: ar → "انتهاء شهادات الامتثال (AOC) للمزوّدين"

M4. Two-factor reset wording goes against review 24 (M5, M6).
- sentEmail.kinds.two_factor_reset: ar → "إعادة تعيين تسجيل الدخول بخطوتين"; fr → "Connexion en deux étapes réinitialisée"
- notifications.kinds.two_factor_reset: ar → "أعاد مسؤول النظام تعيين تسجيل الدخول بخطوتين لحسابك، وسُجّل الخروج من كل جلساتك. أعد إعداده عند تسجيل الدخول التالي. وإن لم تطلب ذلك، فأبلغ مسؤول النظام فورًا."; fr → "Un administrateur a réinitialisé votre connexion en deux étapes, et toutes vos sessions ont été déconnectées. Réactivez-la à votre prochaine connexion. Si vous ne l’avez pas demandé, prévenez tout de suite votre administrateur."
- apps/api/src/email/wording/ar.ts (two_factor_reset): subject → 'أُعيد تعيين تسجيل الدخول بخطوتين لحسابك'; body → 'أعاد مسؤول النظام تعيين تسجيل الدخول بخطوتين لحسابك في Trustline: لم يعد تطبيق المصادقة ولا رموز الاسترداد صالحة، وسُجّل الخروج من كل جلساتك. إن كنت طلبت ذلك، فأعد إعداده عند تسجيل الدخول التالي. وإن لم تطلبه، فأبلغ مسؤول النظام فورًا.'
- apps/api/src/email/wording/fr.ts: subject → 'Votre connexion en deux étapes a été réinitialisée'; body → 'Un administrateur a réinitialisé la connexion en deux étapes de votre compte Trustline : votre application d’authentification et vos codes de récupération ne fonctionnent plus, et toutes vos sessions ont été déconnectées. Si vous l’avez demandé, réactivez-la à votre prochaine connexion. Sinon, prévenez tout de suite votre administrateur.' (keep the file's no-break space before the colon)

M5. French says « organisation » in two new keys, against review 24 (M7).
- compliance.errors.due_after_start fr → "Cette occurrence était due après le début du calendrier dans votre établissement ({startedOn}) : enregistrez-la comme réalisée maintenant."
- compliance.recordLater.intro fr → "Pour un contrôle effectué avant que votre établissement n’utilise le calendrier, et consigné ailleurs. Il apparaît partout comme enregistré plus tard, avec les deux dates."

## SHOULD

S1. calendar.resetFilters: en → "Clear filters"; ar → "مسح عوامل التصفية"; fr → "Effacer les filtres"
S2. calendar.scope.label ar → "نطاق المواعيد"
S3. calendar.summary.overdueHelp ar → "تحتاج إلى متابعة الآن"
S4. calendar.kinds.investigation_deadline ar → "المواعيد النهائية للتحقيقات"
S5. The printed month does not say which month it is. calendar-view.tsx: before `{gridView()}` add `<p className="hidden text-base font-semibold print:block">{period}</p>`.
S6. French « piste d’audit » → « journal d’audit »: platform.demonstration.confirmMarkBody and confirmUnmarkBody, last sentence → "Consigné dans le journal de Trustline et dans le journal d’audit du client."
S7. platform.mail.client.saved: en → "Saved. The change is also in the client's own audit trail."; ar → "حُفظ. والتغيير مسجّل أيضًا في سجل التدقيق الخاص بالعميل."; fr → "Enregistré. La modification figure aussi dans le journal d’audit du client."
S8. French « e-mail » with the word joiner U+2060 after the hyphen ("e-⁠mails"): dictionary audit.actions.mail_settings_changed → "Modification des réglages d’envoi des e-⁠mails par Trustline"; apps/api/src/audit/wording/fr.ts same text; apps/api/src/exports/wording/fr.ts « les e-⁠mails des 30 derniers jours ».
S9. French: an ordinary space before : ; ? ! in new keys → U+00A0, in every platform.mail.* string that has one and in sentEmail.sentMeaning (inside the guillemets as well).
S10. platform.mail.client.test.sentConnection ar → "سُلّمت إلى خدمة البريد الخاصة بالعميل لإرسالها إلى ⁦{to}⁩. تحقّق من صندوق الوارد لهذا العنوان ومن مجلد الرسائل غير المرغوب فيها."; sentDeployment ar → "سُلّمت إلى خدمة البريد في Trustline لإرسالها إلى ⁦{to}⁩. تحقّق من صندوق الوارد لهذا العنوان ومن مجلد الرسائل غير المرغوب فيها."
S11. compliance.measures ar: onTime → "نُفِّذت في الموعد"; late → "متأخرة"; notPerformed → "لم تُنفَّذ"
S12. platform.demonstration.mark ar → "وسم البيانات بأنها للعرض التوضيحي"
S13. apps/api/src/email/render.ts: the organization's name is isolated two ways in the same Arabic email (header uses FSI; body/footer go through say(), which forces LRI). Add `const name = (v: string) => (rtl ? `${FSI}${v}${PDI}` : v);` and use `fill(<text>, { organization: name(oneLine(envelope.organization)) })` at each body/footer use of the organization name.
S14. apps/api/src/i18n/demonstration.ts: watermark letter-spacing opens Arabic joins → `letter-spacing:${directionOf(l) === 'rtl' ? '0' : '0.05em'}`.

## COULD

C1. Week start and weekend follow the reader's language, not the hospital's country (apps/web/src/lib/calendar.ts:113, calendar-view.tsx:181-188). If the client record gets a country, pass `new Intl.Locale(lang, { region })`.
C2. calendar.truncated ar → "تحتوي هذه الفترة على أكثر من 1,000 عنصر: تُعرض أول 1,000 فقط. قلّل الأنواع المعروضة أو اختر عرضًا أقصر."
C3. parts.tsx:78: screen-reader text hard-codes ": " after the kind; use two sibling sr-only spans without punctuation.
C4. parts.tsx:72: chip tooltip joins reference, title and time unisolated; wrap the reference and time in U+2066…U+2069.
C5. dashboard.calendarCard.help is in all three files but never shown: show it or delete it in all three.
C6. apps/web/src/components/compliance/record-later.tsx drawer title: wrap check.reference in U+2066…U+2069.
C7. Plain-text emails in Arabic (render.ts:458): put the link on its own line: `${p.text}${w.colon.trimEnd()}\n${p.href}`.
C8. apps/web/src/components/platform/mail-overview.tsx:545: placeholder="MAIL_CREDENTIAL_" is a technical token written in the component.
C9. Invitation email subject differs in kind across languages: en → "Invitation to Trustline: set your password"; fr → "Invitation à Trustline : définissez votre mot de passe" (ar unchanged).

## Sound

Calendar layout mirrors correctly (chevrons, arrow keys, logical borders, bdi on references/times). Western digits everywhere; Arabic ranges and plural forms correct. Navigation term distinct from the compliance calendar. Sent-email log and mail settings screens isolate addresses/hosts. Demonstration notice identical across web and API. Recorded-later wording consistent. Emailed-link wording matches the 72 hours on the server. Email HTML carries lang/dir, alignment computed from dir, plain-text alternative for every email.

## Decisions

All M and S items accepted. C2, C5 (delete the unused key in all three files), C6, C7, C9 accepted. C1 left until the client record carries a country. C8 left (technical token). M1, S5, C3, C4 are applied separately after the calendar-polish branch merges.
