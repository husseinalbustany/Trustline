# Language review 14: AI screens and committee packs

## Decisions

All findings accepted. M3: on screen the notice shows once at panel level; each card keeps it only where it leaves the panel (export or print). M8: "addendum" / الملحق / avenant everywhere. M10: accepted as given. Low 1: neutral «رئاسة اللجنة» and "Présidence du comité". Assigned to the API engineer (Karim), web keys included.

I found 24 problems. The worst is that the assistant's list of sources shows English text on Arabic and French screens. The Arabic also uses three different words for "sentinel event" and two different names for a permission. Key parity is clean: `en`, `ar` and `fr` have the same keys and the same `{placeholders}`. There are no left/right classes in any of the changed files.

I did not run the apps or open any screen in a browser. I only read the code, the dictionaries and the API wording, and looked at your screenshots: `flow-chat-proposal-en-1280`, `s2-chat-ar-390`, `flow-chat-ar-1280`, `flow-insights-ar-1280`, `pack-ar-1280`, `list-ar-390`, `k4-sign`, `pack-fr-390`.

## High

**H1. The assistant's sources show English text on Arabic and French screens.**
- `apps/api/src/assistant/prompts.ts:94-106`: `figureLines()` writes fixed English sentences. `assistant.service.ts:259` sends them to the screen as `s.text`, and `assistant.tsx:339` shows them as they are.
- You can see it in `flow-chat-proposal-en-1280`: "Open incidents you see in full, by status: new 2, triaged 0…". Every user would get this English, and the type and category lines also show raw keys (`${k} ${v}`).
- Fix: have the API return the numbers as well as `{ kind: "figure", key }`, and have the screen build the line from new dictionary keys under `assistant.figures.*`:
  - en `open_by_status`: "Open incidents you can see: new {new}, triaged {triaged}, in progress {inProgress}, awaiting sign-off {awaitingSignOff}"
  - ar: "الحوادث المفتوحة التي يمكنك الاطلاع عليها: جديدة {new}، تم فرزها {triaged}، قيد المعالجة {inProgress}، بانتظار اعتماد الإغلاق {awaitingSignOff}"
  - fr: "Incidents ouverts que vous pouvez consulter : nouveaux {new}, triés {triaged}, en cours {inProgress}, en attente de validation {awaitingSignOff}"
  - The other six figures need keys built the same way. Type and category names must come from the dictionary or `pick()`, not raw keys.

**H2. "Sentinel event" has three different Arabic terms.** The web uses حدث جسيم everywhere (`incidents.sentinel`, `packs.sentinel`). The pack PDF uses حدث جسيم حرج, and calls *serious* events الأحداث الجسيمة. So a printed pack contradicts the screen. In `apps/api/src/reports/packs/wording.ts`:
- line 166 `serious`: "الحوادث الخطيرة والأحداث الجسيمة في الشهر"
- line 167 `seriousCount`: "الحوادث الخطيرة والأحداث الجسيمة في الشهر: {count}"
- line 176 `sentinel`: "حدث جسيم"

**H3. Gendered verbs before a person's name.** Use the noun pattern already in place (`policies.review.preparedBy` = "الإعداد", `policies.document.preparedBy` = "الإعداد: {name}، {date}"). The screenshot `pack-ar-1280` shows «أعدّه / منى المديرة».

| Where | Now | Use instead |
|---|---|---|
| `ar.json` `packs.preparedBy` | أعدّه | الإعداد |
| `wording.ts:157` `cover.preparedBy` | أعدّه | الإعداد |
| `wording.ts:158` `signedBy` | وقّعه {name} بتاريخ {date}. | التوقيع: {name}، {date}. |
| `ar.json` `insights.specialistWas` | راجعه المختص: {name} | المراجعة: {name} |
| `ar.json` `aiSettings.insights.signedBy` | وقّعه: {name}، {date} (الإصدار {version}) | التوقيع: {name}، {date} (الإصدار {version}) |
| `audit/wording/ar.ts:320` `specialistId` | راجعه المختص | المراجعة |
| `ar.json` `notifications.kinds.ai_specialist_named` | (uses masculine سُمّيتَ) | الحادث {reference}: أُدرج اسمك مختصًا راجع اقتراحًا من المساعد الذكي. |

For French, `notifications.kinds.ai_specialist_named` uses the masculine "désigné". Use: "Votre nom a été indiqué comme spécialiste ayant examiné une suggestion de l’IA sur {reference}."

**H4. The Arabic permission name is quoted wrongly.** The real name in `admin.permissions.assistant.use` is «استخدام المحادثة مع المساعد الذكي». The help text quotes «استخدام المساعد الذكي في المحادثة», so the user cannot find it in the roles screen.
- `ar.json` `assistant.noAccess`: "المحادثة مع المساعد الذكي لمن مُنح صلاحية «استخدام المحادثة مع المساعد الذكي»."
- `ar.json` `aiSettings.assistant.whoUses`: "لا يستخدمها إلا من مُنح صلاحية «استخدام المحادثة مع المساعد الذكي»، ولا يحملها أي دور مدمج."

## Medium

**M1. The AI notices point the wrong way.** `assistant.tsx:367` shows the answer notice under the sources, yet it says "linked below". The options notice (`SUGGESTION_NOTICE`, reused at `assistant.service.ts:652`) says "listed below", but the sources are above the options.
- `apps/api/src/assistant/prompts.ts:175-177`:
  - en: "Answered by the AI assistant from the records it links to. It can be wrong or incomplete: check it against those records before you rely on it."
  - ar: "إجابة من المساعد الذكي مستندة إلى السجلات المرتبطة بها. قد تكون خاطئة أو ناقصة، فتحقّق منها في تلك السجلات قبل الاعتماد عليها."
  - fr: "Réponse de l’assistant d’IA, fondée sur les dossiers qui y sont liés. Elle peut être fausse ou incomplète : vérifiez-la dans ces dossiers avant de vous y fier."
- `apps/api/src/insights/notices.ts:12-14`: change "listed below" to "it names" / «التي يذكرها» / « qu’elle cite ».
  - The French should say "dossiers", not "enregistrements", to match the screen ("À partir de ces dossiers").
  - The Arabic «وتقصَّ أكثر» is stiff. Use: "هذا اقتراح من المساعد الذكي، مبني على السجلات التي يذكرها. قد يكون خاطئًا أو ناقصًا، فتحقّق منه واستكمل التقصّي قبل أن تتخذ قرارك."

The tone is fine: none of the notices is alarming.

**M2. `MEDICAL_NOTICE` uses حادثة instead of the house word حادث** (`notices.ts:20`). Use: "يحتاج هذا الحادث إلى قرار طبي. هذا الاقتراح مسودة فقط، ويجب أن يراجعه مختص قبل استخدامه." The audit wording has the same slip in `apps/api/src/audit/wording/ar.ts`:
- line 319 → "على حادث يحتاج إلى قرار طبي"
- line 316 → "يحتاج إلى قرار طبي"

**M3. The notice is repeated on every card.** In `flow-insights-ar-1280` the panel notice appears once at the top and again on each of the four cards. That reads as nagging and pushes the content down. In `insights-panel.tsx:324`, show `s.notice` only where the card leaves the panel (exported or printed), or keep only the panel-level notice at line 189. This is a layout choice for the engineer; the spec requires the notice to stay visible.

**M4. "Extreme" band differs.** The PDF uses مرتفع جدًا; the register and email use بالغ الخطورة (`risks.bands.extreme`, email `bands`). In `wording.ts`:
- line 217 → `extreme: 'بالغ الخطورة'`
- line 198 → "المخاطر المرتفعة والبالغة الخطورة"
- line 211 → "الإجراءات المتأخرة على المخاطر المرتفعة والبالغة الخطورة"

**M5. French PDF uses "signalement"; the web uses "déclaration" (124 times, 0 for signalement).** In `wording.ts`:
- line 237 → "Déclarations envoyées dans le mois : {count}"
- line 240 → "Déclarations"
- line 258 `closed` → "Clôturé" (matches `incidents.status.closed`)

Also `audit/wording/fr.ts:603,605` → "À l’arrivée de la déclaration" / "À l’arrivée d’une déclaration".

**M6. "Dismiss" uses different words.** The screen says صرف النظر / Écarter; the audit says رفض / Rejet.
- `audit/wording/ar.ts:190` → "صرف النظر عن اقتراح المساعد الذكي"
- `fr.ts` `ai_suggestion_dismissed` → "Mise à l’écart d’une suggestion de l’IA"

**M7. The suggestion types have different names in the audit.** The screen and platform settings say "Category and harm / Similar reports / Closure summary / Possible causes". The audit says "Triage help / Possible duplicates / Draft closure summary / Possible causes to test". In `audit/wording/{en,fr,ar}.ts` around lines 609-612, use the screen's `insights.kinds.*` wording in all three languages.

**M8. "Addendum" and "agreement" both name the same document.** In en, ar and fr, the settings say addendum / الملحق / avenant, while permissions and audit say agreement / اتفاقية / accord. Pick one. "Addendum" / الملحق / avenant is the word on the signing screen, so change:
- `admin.permissions.ai.medical_agreement`
- `audit.actions.ai_medical_agreement_signed`
- `audit.actions.ai_medical_agreement_confirmed`
- `values.ai_medical_agreement`
- `fields.agreementId`

**M9. "None this month." sits under headings that are not about this month.** It appears under "Top categories over 12 months" and "Due for review next month" (visible in `k4-sign`, `pack-ar-1280`, `pack-fr-390`). Add `packs.noneTopCategories` and `packs.noneDueNextMonth`:
- en: "No incidents in these 12 months." / "Nothing is due for review next month."
- ar: "لا حوادث خلال هذه الأشهر الاثني عشر." / "لا شيء مستحق للمراجعة في الشهر القادم."
- fr: "Aucun incident sur ces 12 mois." / "Rien à réviser le mois prochain."

Then use them at `packs.tsx:723-724` and `:745`.

**M10. A committee pack is called تقرير in Arabic, which collides with "Reports" (التقارير).** This makes «إعداد التقرير» and «يرأس هذا التقرير» ambiguous. At minimum:
- `packs.chairHelp` → "شخص آخر نشط يمكنه الاطلاع على التقارير في هذا النطاق."
- `packs.errors.chair_not_eligible` → "لا يمكن اختيار هذا الشخص رئيسًا للجنة لهذا التقرير: يجب أن يكون نشطًا ويطّلع على التقارير في نطاقه."
- `packs.new` → "تقرير لجنة جديد"

## Low

1. **Chair title is masculine for a woman.** The screenshots show «رئيس اللجنة: دينا…» and «Président du comité : Dina…».
   - fr `packs.chair` and PDF `cover.chair` → "Présidence du comité".
   - ar: "رئاسة اللجنة" is the neutral option if you want it.
   - Email `report_pack_to_sign` body:
     - ar: "أُرسل إليك تقرير اللجنة {number} للتوقيع بصفتك رئاسة اللجنة. افتحه في Trustline لقراءته وتوقيعه أو إعادته إلى المسودة."
     - fr: "…vous a été envoyé pour signature, au titre de la présidence du comité…"
2. **`packs.errors.chair_is_sender`** should be in the present tense:
   - en: "Choose someone else as the chair: you cannot sign a pack you send."
   - ar: "اختر شخصًا آخر رئيسًا للجنة: لا يمكنك توقيع تقرير ترسله بنفسك."
   - fr: "Choisissez une autre personne comme président : vous ne pouvez pas signer un dossier que vous envoyez."
3. **`packs.chairHelp` English** → "Another active person who can read reports for this scope." French → "Une autre personne active qui peut consulter les rapports de ce périmètre."
4. **`aiSettings.insights.outcomeLine` Arabic** has a bare «صُرف النظر» and the English "none {empty}" is unclear.
   - en: "shown {shown}, used {used}, dismissed {dismissed}, nothing to suggest {empty}"
   - ar: "عُرض: {shown}، استُخدم: {used}، صُرف النظر عنه: {dismissed}، بلا اقتراح: {empty}"
   - fr: "… aucune suggestion possible {empty}"
5. **Awkward Arabic:**
   - `insights.confirmIf` → "يثبت إذا:"
   - `insights.usedOther` → "سُجّل الاقتراح مستخدَمًا. لم يُحفظ شيء في الحادث."
   - `insights.empty` → "المعطيات غير كافية لتقديم اقتراح."
   - `aiSettings.insights.medicalHelp` → "لا يُفعَّل إلا بملحق موقّع يؤكّده Trustline، ويُسمّى مختص لكل اقتراح يُستخدم."
   - `packs.dueNextMonth` → "المستحقة للمراجعة في الشهر القادم"
   - PDF `wording.ts:188` → "المستحق مراجعته في الشهر القادم"
6. **`insights.clinicalCategory`** is unclear in all three languages.
   - en: "This incident's category always needs a medical decision, whether or not this box is ticked."
   - ar: "فئة هذا الحادث تتطلب قرارًا طبيًا دائمًا، سواء حُدِّد هذا الخيار أم لا."
   - fr: "La catégorie de cet incident demande toujours une décision médicale, que cette case soit cochée ou non."
7. **Retention label wording differs** between screen and audit (أيام vs بالأيام). `aiSettings.assistant.retention` ar → "مدة الاحتفاظ بالمحادثات (بالأيام)", and make `audit/wording/ar.ts` `retentionDays` say the same.
8. **"Figures as at" wording differs** between screen (الأرقام حتى) and PDF (الأرقام كما كانت في). `wording.ts:155,157` → "الأرقام حتى {asAt}" / "الأرقام حتى". Also `sections.commentary` → "التعليق".
9. **`assistant.refused.missing_permission`** doesn't match the house error. Use:
   - en: "You do not have permission to do this."
   - fr: "Vous n’avez pas l’autorisation de faire cela."
10. **`assistant.mark` says "AI suggestion" on the whole chat**, even before anything is written (`flow-chat-ar-1280`). Use:
    - en: "AI assistant"
    - ar: "المساعد الذكي"
    - fr: "Assistant d’IA"
11. **`packs.description` French** → "Les chiffres d’un mois pour un périmètre, avec commentaire, signés par le président du comité puis diffusés aux personnes qui consultent les rapports."
12. **Overdue rows have no label before the date** (`packs.tsx:720`): they show "Triage · date". Add `packs.overdueRow` = "{kind} was due {date}" / "{kind}: كان موعده {date}" / "{kind} : échéance {date}". Also use `momentFrom(o.dueAt)`, not `new Date(...)`, like the rest of the file.

## Not wording, but seen in the screenshots

- In `flow-chat-proposal-en-1280`, the conversation list shows only the date, not the first message. `h.first` looks empty; the query reads `m.seq = 1` (`assistant.service.ts:172`).
- Quoted passages in the insight cards stop mid-word ("…level 2 caus", "…again, n").
- Nothing is written in components: everything in the changed files comes from the dictionaries, apart from "—" and "·" separators.
- Numbers use Latin digits (`numberingSystem: "latn"`), so the "15" and "10" typed into the wording are consistent.

## Files reviewed
- `/home/user/Trustline/apps/web/src/components/ai/insights-panel.tsx`
- `/home/user/Trustline/apps/web/src/components/ai/assistant.tsx`
- `/home/user/Trustline/apps/web/src/components/ai/feature-settings.tsx`
- `/home/user/Trustline/apps/web/src/components/reports/packs.tsx`
- `/home/user/Trustline/apps/web/src/app/[lang]/(app)/assistant/page.tsx`
- `/home/user/Trustline/apps/web/src/app/[lang]/(app)/reports/packs/page.tsx`
- `/home/user/Trustline/apps/web/src/app/[lang]/(app)/reports/packs/[id]/page.tsx`
- `/home/user/Trustline/apps/web/src/i18n/dictionaries/{en,ar,fr}.json`
- `/home/user/Trustline/apps/api/src/audit/wording/{en,ar,fr}.ts`
- `/home/user/Trustline/apps/api/src/email/wording/{en,ar,fr}.ts`
- `/home/user/Trustline/apps/api/src/reports/packs/wording.ts`
- `/home/user/Trustline/apps/api/src/insights/notices.ts`
- `/home/user/Trustline/apps/api/src/assistant/prompts.ts`