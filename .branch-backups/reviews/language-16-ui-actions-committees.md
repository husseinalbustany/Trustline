# Language review 16: UI refresh, Actions, Committees

## Decisions

All accepted. H5: strength reads Stronger / Intermediate / Weaker everywhere (French Forte / Faible). L15: French "Actif" for a committee in use; "Inefficace"; "État". Pill tones as the review lists them. Owners: shell, ui, dashboard, pill tones, M10-M13 and the policies/risks/training/admin tone fixes: Maya. Actions, committees and investigations web keys and components (H4 keys are Maya's): Omar. API wording: minutes PDF, committee audit and email wording, packs wording: Ziad; tracker wording and action audit labels: Karim; investigation PDF and notifications: Hadi.

# Language review 16: UI refresh, Actions, Committees (EN / AR / FR)

I changed no files. I did not run the app; I read the code, the three dictionaries, the API wording, and about 45 of your screenshots.

**The dictionaries are in step, but the wording has four real problems.** The committee pack is called «الحزمة» in the minutes PDF and the audit log, signed minutes use a gendered verb and masculine attendance words beside women's names, "More actions" reads as "other corrective actions" on the new screens, and action strength uses two scales.

**A merge landed while I was reading** (`9777b11`, Investigations screens and action settings). Dictionary lines moved, so I cite dictionary keys, and code lines as of that commit. The 324 new `investigations.*` keys are not reviewed.

**Clean:**
- **Keys:** `en`, `ar` and `fr` have the same 6,085 keys and the same placeholders.
- **Classes and branching:** no left/right classes in the shell, shared components, dashboard, Actions, Committees or `src/app`, and no code branching on a language.
- **Text in markup:** no words written into components. Only separators and dashes are (see L8).
- **RTL in the Arabic screenshots:**
  - the drawer opens from the right;
  - sidebar, breadcrumb and pagination chevrons mirror (checked at pixel level);
  - table columns mirror;
  - references, emails and fingerprints are isolated left to right.
- **Dark mode:** nothing illegible in the screenshots I opened, apart from M12.

## High

**H1. The committee pack has three Arabic names.** Review 14 (M10) settled «تقرير اللجنة».
- `apps/api/src/committees/minutes-pdf.ts:72` «الحزمة المعروضة» → «تقرير اللجنة المعروض»
- `minutes-pdf.ts:73` «حزمة اللجنة {number}، {month}» → «تقرير اللجنة {number}، {month}»
- `apps/api/src/audit/wording/ar.ts:654` `packId` «الحزمة المعروضة» → «تقرير اللجنة المعروض»
- `committees.page.packs` «التقارير المعروضة» → «تقارير اللجنة المعروضة» (it collides with Reports as it stands)
- `committees.page.noPacks` → «لم يصدر لها أي تقرير لجنة بعد.»
- `committees.meeting.pack` → «تقرير اللجنة المعروض»

**H2. Two faults on the same row of the signed minutes PDF.**
- `minutes-pdf.ts:188` passes `m.pack.month` raw, so the PDF prints "2026-11". Use `wordMonth(m.pack.month, o.locale)`.
- The same line uses `w.nobody` when there is no pack, so Arabic prints «لا أحد» for a document. Add `noPack`: en "None", ar «لا يوجد», fr « Aucun ».

**H3. Gendered wording beside names.**
- **Signature line.** `minutes-pdf.ts:90` «وقّعه {name}، رئيس اللجنة، في {time}.» → «التوقيع: {name}، رئاسة اللجنة، {time}.» French `:119` → « Signé par {name}, présidence du comité, le {time}. »
- **Attendance.** `committees.attendance.*` shows «منى العضوة … اعتذر» and « Mona Membre … Excusé » (`meeting-draft-ar-light-1280`, `meeting-signed-fr-light-390`).
  - ar: `present` «حضور», `apologies` «اعتذار», `absent` «لم يُسجَّل»
  - fr: « Présent(e) », « Excusé(e) », « Non renseigné » (« Non inscrit » means "not enrolled")
- **Email.** `apps/api/src/email/wording/ar.ts:113` «بصفتك رئيس اللجنة» → «…لتوقيعه بصفتك رئاسة اللجنة». `fr.ts:115` → « …vous a été envoyé pour signature, au titre de la présidence du comité. » Both follow review 14, Low 1.
- **Labels before a name.**
  - `committees.meeting.chair` and `committees.send.chair` «الرئيس الموقِّع» → «رئاسة اللجنة (للتوقيع)»; fr « Présidence (signature) »
  - `committees.meeting.awaiting` → «بانتظار التوقيع. رئاسة اللجنة: {name}.»; fr « En attente de signature. Présidence : {name}. »

**H4. "More actions" reads as "other corrective actions".** `ui.moreActions` «إجراءات أخرى» sits beside «إجراءات مفتوحة» and «الإجراءات المقترحة» (`committee-ar-light-1280`, `action-open-ar-light-390`). French has the same clash.
- `ui.moreActions` → en "More options", ar «خيارات أخرى», fr « Autres options »
- `shell.palette.actions` (the group holding "New risk") → en "Shortcuts", ar «اختصارات», fr « Raccourcis »
- `shell.palette.placeholder` → "A page, a shortcut, or a reference such as RSK-2026-00001" / «صفحة أو اختصار أو مرجع مثل RSK-2026-00001» / « Une page, un raccourci ou une référence comme RSK-2026-00001 »

**H5. Action strength has two scales, and both show on one page.** The Actions header says «قوي», the details below say «أقوى: يغيّر النظام…» (`action-verified-ar-dark-390`). Risks, the CSV (`apps/api/src/tracker/wording.ts:49,71`) and the investigation PDF say Stronger / Weaker.
- `actions.strengthShort.stronger` → "Stronger" / «أقوى»; `.weaker` → "Weaker" / «أضعف». French stays « Forte / Faible ».
- `actions.allWeakerTitle` → "Only weaker actions" / «إجراءات من النوع الأضعف فقط»
- `actions.allWeaker`:
  - en "Every open action here is of the weaker kind (a reminder or training alone). That rarely stops it happening again: consider a stronger one."
  - ar «كل الإجراءات المفتوحة هنا من النوع الأضعف (تذكير أو تدريب فقط)، وهذا قلّما يمنع تكرار ما حدث. فكّر في إجراء أقوى.»
- `apps/api/src/investigations/report-pdf.ts:222` « Plus forte / Plus faible » → « Forte / Faible »; `:232` → « Toutes les recommandations sont de type faible : … »; `:106` → "Every recommendation is of the weaker kind: …"
- The label «القوة» alone is vague. Use «قوة الإجراء», as the CSV does, in `actions.fields.strength`, `actions.columns.strength` and `actions.filters.strength`.

**H6. "Owner" becomes «مالك» / « propriétaire » in one Actions error.** Review 12 kept «مالك» for risks only.
- `actions.errors.unknown_owner` → «اختر مسؤولًا من الموظفين النشطين.» / « Choisissez un responsable parmi les membres actifs du personnel. »
- `audit/wording/ar.ts` `details.fields.ownerId` is «المسؤول عن الوثيقة», with no override for action events. If a reassignment records `ownerId` (`actions.service.ts:434` suggests it does), it is labelled as a document owner. Add `fieldsFor.action_updated.ownerId`: «المسؤول عن الإجراء».

**H7. Mixed-direction record titles.** With an English title on an Arabic page, the reference lands mid-title: "Fit alarm ACT-2026-00001 covers on the ward's infusion pumps" (`action-verified-ar-dark-390`, `action-complete-ar-dark-390`).
- Where: `apps/web/src/components/ui/record-header.tsx:79-83`, and the slim copy at `:116`.
- Fix: put the reference on its own line (`block`) above the title.
- Related: `apps/web/src/components/actions/tracker.tsx:179` and `:187-188` put `line-clamp` / `block` on the `<bdi>`, so English titles align left under a right-aligned header (`tracker-ar-light-1280`). Put the block class on a wrapping `<span>` and keep `<bdi>` inline.

## Medium

**M1. French « en cours » means both "open" and the status "In progress".** In `action-open-fr-light-390` the pill says « Ouverte », the banner says « en cours », and the button offers « Marquer comme en cours ». Use « ouverte(s) » for open:
- `actions.empty.mine` → « Aucune action ouverte ne vous est confiée. »
- `actions.errors.action_not_open` → « Cette action n’est plus ouverte. Rechargez la page. »
- `actions.allWeaker` → « Seules des actions faibles sont ouvertes ici… »
- `committees.list.openActions` → « Actions ouvertes »
- `committees.page.noMatters` → « Aucune action ouverte. »
- `committees.page.mattersHelp`, `committees.matters.live`, `committees.matters.none`, `dashboard.overdueActionsHelp`: replace « en cours » with « ouvertes » / « ouverte ».

**M2. Due date: «موعد الاستحقاق» on screens, «تاريخ الاستحقاق» elsewhere.** Review 15 settled «موعد الاستحقاق». Change:
- `committees.errors.due_in_past` → «مضى موعد الاستحقاق. اختر موعدًا لاحقًا.»
- `committees.errors.action_due_passed` → «مضى موعد استحقاق إجراء مقترح. أعد المحضر واختر موعدًا لاحقًا.»
- `minutes-pdf.ts:86`; `reports/packs/wording.ts:186` (`due`, and `moved` → «مواعيد استحقاق نُقلت في الشهر: {count}») and `:189`; `tracker/wording.ts` ar `dueOn` and `originalDueOn` («موعد الاستحقاق الأصلي»); `audit/wording/ar.ts:520,586`; `modules.actions.scope[1]` «مواعيد الاستحقاق».
- English says "due day" in three places; the screens say "due date": `packs/wording.ts:101` "Due dates moved in the month: {count}", `audit/wording/en.ts:520` "First due date", `notifications.kinds.investigations_overdue_digest`.

**M3. Literal Arabic for minutes terms, on screen and in the PDF.**
- `committees.page.mattersArising`, `committees.matters.title`, `minutes-pdf.ts:77` «المسائل الناشئة» → «متابعة الإجراءات السابقة»
- `committees.proposed.arising`, `minutes-pdf.ts:83` «الإجراءات الناشئة» → «الإجراءات المترتبة على القرار» (`committees.sign.meaning` already says «المترتبة عليه»)
- `committees.status.planned` «مخطط له» → «مقرَّر» (the list already says «لا اجتماع مقرر»)
- `audit/wording/ar.ts:242` → «تحديد موعد اجتماع لجنة»
- `committees.meeting.day` «اليوم» reads as "today" in the header. Use «تاريخ الاجتماع» / "Date" / « Date », with `minutes-pdf.ts:41,70,99` to match. `committees.meeting.planIntro` → «يُبلَّغ الأعضاء بموعد الاجتماع.»
- "Noted" has two forms: screen «أُحيط به علمًا: لا قرار.» / « Noté : aucune décision. », PDF «…؛ دون قرار.» / « Pris acte ; pas de décision. » Use one: «أُحيط به علمًا؛ دون قرار.» / « Pris acte ; pas de décision. » / "Noted; no decision."

**M4. Status words differ between the screen and the PDF, audit log and CSV.**
- Verified: screen «تُحقّق من فعاليته» / "Effectiveness checked" / « Efficacité vérifiée ». `minutes-pdf.ts:60,89,118` says "Verified" / «تم التحقق منه» / « Vérifiée »; `audit/wording/ar.ts:787` says «تم التحقق من الفعالية». Use the screen's words.
- Completed (French): screen « Terminée ». `audit/wording/fr.ts:113` → « Achèvement d’une action »; `:782` → « Terminée ».
- `audit/wording/fr.ts:112` « Report de l’échéance » → « Déplacement de l’échéance d’une action » (a date can move earlier).
- `actions.events.completed` «عُلّم منجزًا» reads as "was taught" → «سُجّل منجزًا».
- `actions.errors.incident_closed` says "rejected"; the incident status is "Not taken forward" / «مُستبعَد» / « Classé sans suite ».
  - en "You cannot add an action to an incident that is closed or not taken forward."
  - ar «لا تُضاف إجراءات إلى حادث مغلق أو مُستبعَد.»
  - fr « Un incident clôturé ou classé sans suite ne reçoit plus de nouvelle action. »

**M5. Investigation PDF terms differ from the settled ones** (`report-pdf.ts`).
- `:160` «مستوى الضبط» → «تسلسل الضوابط»; `:97` → "Hierarchy of controls"; `:223` → « Hiérarchie des mesures ». The same in `audit/wording/en.ts:464` and `fr.ts:465`.
- `:103/:166/:229` → "Personal protective equipment" / «معدات الوقاية الشخصية» / « Équipements de protection individuelle »; `:225` → « Suppression »; `:228` → « Mesures organisationnelles ».
- `:174` «لم يُبلغ بعد» / «لم يُبلغ» reads as "not notified" → «لم يحن دورها بعد» / «لم تصل إليها المراجعة» (the second matches `policies.review.stepStatus.skipped`).
- `:192` and `audit/wording/fr.ts:353` « Responsable » → « Responsable de l’enquête »; `:238` « Revue » → « Vérification » (review 6, decision 1).

**M6. French audit labels for committees are participles; every other label is a noun.** `audit/wording/fr.ts:240-254`, in file order:
- « Création d’un comité »
- « Modification d’un comité »
- « Planification d’une réunion de comité »
- « Modification d’une réunion de comité »
- « Enregistrement des présences à une réunion de comité »
- « Ajout d’un point au procès-verbal »
- « Modification d’un point du procès-verbal »
- « Retrait d’un point du procès-verbal »
- « Réorganisation des points du procès-verbal »
- « Modification des actions proposées au procès-verbal »
- « Envoi du procès-verbal au président pour signature »
- « Renvoi du procès-verbal en brouillon »
- « Signature du procès-verbal par le président »
- « Annulation d’une réunion de comité »
- « Impression du procès-verbal en PDF »

Also `fr.ts:31` → « Modification du thème »; `:109` → « Modification des paramètres des actions »; `en.ts:240` → "Committee added".

**M7. New notifications break two settled patterns.** Arabic leads with the reference (review 4), and counts follow a label (review 12).
- `investigation_due_soon` → «التحقيق {reference}: يُستحق في {date}.»
- `investigation_overdue` → «التحقيق {reference}: كان مستحقًا في {date}.»
- `investigation_team_added` → «التحقيق {reference}: أُضفت إلى فريقه.»
- `committee_minutes_signed` → «محضر اجتماع اللجنة {reference}: وُقّع.»
- `investigations_overdue_digest` → "Investigations in your reach past their due date: {overdue}." / «تحقيقات ضمن نطاقك تجاوزت موعد استحقاقها: {overdue}.» / « Enquêtes de votre périmètre en retard : {overdue}. »
- `actions_overdue_digest` → "Actions in your units more than {days} days overdue: {count}." / «إجراءات في وحداتك تجاوز تأخرها {days} (بالأيام): {count}.» / « Actions de vos unités en retard de plus de {days} jours : {count}. » («{days} يومًا» is wrong for 3 to 10.)
- `committee_meeting_tomorrow` → "Committee meeting {reference} is tomorrow. Matters arising: {count}." / «اجتماع اللجنة {reference} غدًا. إجراءات سابقة للمتابعة: {count}.» / « La réunion de comité {reference} a lieu demain. Actions à suivre : {count}. »

**M8. A switched-off committee is «معطّلة».** That word means "disabled account" and "out of order"; risks say «لم تعد هذه اللجنة قيد الاستخدام».
- `committees.list.inactive` → «خارج الاستخدام» (as `policies.settings.inactive`)
- `committees.page.inactive` and `committees.errors.committee_inactive` → «لم تعد هذه اللجنة قيد الاستخدام.»
- `committees.form.activeHelp` → «اللجنة الخارجة من الاستخدام تحتفظ باجتماعاتها ولا يُحدَّد لها اجتماع جديد.»

**M9. New action settings and dashboard keys.**
- `actions.settings.checkRequired` hard-codes two band names, and the Arabic ones («العالي أو الشديد») are not the band names («مرتفع», «بالغ الخطورة»). Use:
  - en "…for actions of a sentinel event or of a risk in the two highest bands"
  - ar «اشتراط التحقق من الفعالية لإجراءات الحدث الجسيم أو الخطر في أحد المستويين الأعليين»
  - fr « …ou d’un risque des deux niveaux les plus élevés »
- `actions.mineOnly` «لا تملك متتبّع الإجراءات» → «لا يشمل اشتراك منشأتك سجل متابعة الإجراءات: تعرض هذه القائمة الإجراءات المسندة إليك.»
- `dashboard.triageWaiting` fr « Signalements » → « Déclarations en attente de tri »
- `dashboard.actionTasks.due` → «موعد الاستحقاق: {date}»; `.wasDue` → «كان موعد الاستحقاق: {date}» (as `riskTasks`)
- Targets use two words on one tile (`s4z-dashboard-light-ar-390`: «لم يتحقق المستهدف» over «الهدف: 0 أو أقل»). `dashboard.atMostTarget` → «المستهدف: {target} أو أقل»; `dashboard.trainingTarget` → «المستهدف: {target} أو أكثر».
- `dashboard.attention` «يحتاج إلى انتباهك» → «ما يحتاج إلى متابعتك»; `dashboard.nothingNeedsYou` → «لا شيء يحتاج إلى متابعتك الآن.»

**M10. The palette search is exact.** `apps/web/src/components/shell/command-palette.tsx:174` lower-cases only. «الاجراءات» without the hamza does not find «الإجراءات», and "parametres" does not find « Paramètres ». Fold أ/إ/آ→ا, ة→ه, ى→ي and strip diacritics (NFD) on both sides.

**M11. The product name is cut to "Tr…" at 390** in the portal header (`s4i-client-light-fr-390`): `apps/web/src/components/platform/portal-frame.tsx:95`. Give the name `shrink-0` and let the language links wrap or move into a menu.

**M12. One "dark" screenshot is light.** `shots-ui/s4w-risk-move-drawer-dark-ar-390.png` has a white background. I cannot tell if the drawer ignores the theme or the shot was mislabelled.

**M13. Required-field messages come from the browser.** `s2-language-tabs-ar-1280` shows "Please fill out this field." on an Arabic page. One call to `setCustomValidity` exists in the web app. Suggested wording: «هذا الحقل مطلوب.» / "This field is required." / « Ce champ est obligatoire. »

## Low

- **L1** `committees.pdf.inLanguage` «PDF بـ{language}» renders «بـالإنجليزية» → «PDF باللغة {language}» (the settled pattern).
- **L2** `shell.palette.hint` «وEnter … وEsc» → «↑ ↓ للتنقل، Enter للفتح، Esc للإغلاق».
- **L3** Fingerprint is «البصمة» in `ui.fingerprint` and `committees.meeting.fingerprint`; review 8 settled «البصمة الرقمية».
- **L4** `actions.moves.pause` «تسجيله غير مبدوء» → "Back to open" / «إعادته إلى «مفتوح»» / « Remettre à « Ouverte » »; `actions.moves.start` → «بدء التنفيذ».
- **L5** "Try again" has two Arabic forms. `actions.exportError` → «تعذّر إعداد الملف. حاول مرة أخرى.» (en "The file could not be prepared. Try again."); the same for `committees.errors.items_mismatch` and `content_changed`.
- **L6** Errors with no next step: `actions.errors.stale_action`, `stale_settings`, `committees.errors.stale_committee`. Add "Reload the page." / «أعد تحميل الصفحة.» / « Rechargez la page. »
- **L7** English: `actions.empty.mine` → "You have no open actions."; `committees.errors.cannot_change_self` → "You cannot choose a role that you hold yourself." (ar «لا يمكنك اختيار دور تشغله أنت.»); `committees.list.role` "Your part" → "Your role".
- **L8** Separators and dashes written in components:
  - `actions/tracker.tsx:373`, `actions/action-page.tsx:283` (incidents already have `timeline.byline`), `actions/incident-actions.tsx:110`
  - `committees/committee-page.tsx:101` (a literal "–" where `t.page.nobody` exists) and `:244`
  - `dashboard/dashboard-view.tsx:306`, and its mixed "–" / "—"
  - `shell/theme.tsx:109-110`, `ui/filter-sheet.tsx:79`, `ui/localized-field.tsx:101,156`
  - French needs " : " where these glue with ": ".
- **L9** `apps/web/src/components/committees/committees-list.tsx:96` puts label and value side by side: «الاجتماع القادم لا اجتماع مقرر» (`list-ar-dark-390`). Use `t.labelled`.
- **L10** `minutes-pdf.ts:176` joins names with ", " in Arabic. Use `Intl.ListFormat` or «، ».
- **L11** `ui.range` «{from}–{to} من {total}` shows as «4–1» (`tracker-ar-light-1280`). It reads correctly right to left, but «{from} إلى {to} من {total}» is unambiguous.
- **L12** `actions.filters.any` fr « Tous » sits under feminine labels (Origine, Unité, Force) → « Indifférent ».
- **L13** `modules.actions.scope[2]` «فاعلية … إتمامه» → «التحقق من فعالية الإجراء بعد إنجازه».
- **L14** `audit/wording/ar.ts` has two keys the others lack: `details.fieldsFor.ai_draft_version_created.version` and `ai_draft_handed_over.version`.
- **L15** French: `committees.form.active` « En service » matches risks but not review 15 (« Actif »); pick one. CSV « Non efficace » vs screen « Inefficace »; "Status / Statut" in CSV and PDFs vs "State / État" on the tracker.

## Pill tones (blue waits on a person, amber is time pressure)

Actions and committee pills read correctly: «بانتظار التحقق» and «بانتظار توقيع الرئيس» are blue, «متأخر» is red.

**Amber, but the words say "waiting":** these should be blue.
- `policies/awaiting.tsx:161` "To sign" / «بانتظار توقيعك»
- `policies/person-acknowledgements.tsx:188` «بانتظار الإقرار»
- `admin/data-export.tsx:57` "Waiting for approval"
- `policies/import-confirmation.tsx:38` and `policies/document-page.tsx:298` (awaiting)
- `risks/lists.tsx:81` (closure or acceptance to sign)
- `training/session-page.tsx:27` (`not_yet`)

**One word, two tones:**
- "In progress": amber in `risks/action-page.tsx:98`, blue in `lib/actions.ts:133`.
- "Planned": blue for training sessions (`training/sessions.tsx:26`), neutral for committee meetings.
- "Draft": amber in `risks/assessments.tsx:44`, neutral elsewhere.
- "Expired": red in `training/common.tsx:27`, amber in `records.tsx:21`, `certificate-check.tsx:26` and `person-file.tsx:123`.

**Blue, but the word reads as finished:** `policies.versionStatus.approved` → "Approved, to publish" / «معتمد بانتظار النشر» / « Approuvée, à publier ».

**Amber, but not time pressure:** the cancelled-meeting banner (`committees/meeting-page.tsx:269`) → `info`.

**No amber at all in Actions:** "Due soon" is only a filter. A row due soon shows a neutral «مفتوح».

## What I opened and what I only read

- **Screenshots opened:**
  - `shots-actions`: tracker, filters, open, verified, complete, new action and incident panel in Arabic (light and dark, 1280 and 390); tracker and open action in French at 390.
  - `shots-committees`: list, committee, form, and the draft, awaiting, sign, signed and cancelled meetings in Arabic (light and dark); draft and signed in French at 390.
  - `shots-ui`: drawer, palette, user menu, dashboard (s4z), incidents list and filters, the three s4w Arabic dark shots, language tabs, and all ten French 390 shots.
- **Not opened:** the remaining `shots-ui` screens (risks, policies, training, admin and platform in Arabic), and every English screenshot.
- **Read only:** all code in `components/shell`, `components/ui`, `components/actions`, `components/committees` and the dashboard; the `shell`, `nav`, `ui`, `dashboard`, `actions`, `committees` and new notification keys; `audit/wording/*`, `email/wording/*`, `committees/minutes-pdf.ts`, `reports/packs/wording.ts`, `tracker/wording.ts` and `investigations/report-pdf.ts`.
- **No PDFs rendered:** the only samples in the work folder are English.
