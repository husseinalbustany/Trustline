# Language review 13: risk screens

## Decisions

All findings accepted. Item 11: French uses «niveau» for a rating; Arabic keeps «التقييم» for both (acceptable). Assigned to the web engineer (Maya).

## Bilingual review: risk screens (EN / AR / FR), branch claude/wonderful-mendel-bb1urc

I changed no files. Overall the screens are in good shape. The three dictionaries have the same keys, I found no wording written into `components/risks/*` or `app/[lang]/(app)/risks/**`, and no code branches on a particular language. Every number and date goes through `numberFormat`/`durationFormat`/`moments` with Western digits. References are wrapped in `<bdi dir="ltr">` and free text uses `dir="auto"`. The problems are almost all in the wording.

**What I looked at:** I did not run the app myself; I read your screenshots in `/tmp/claude-0/-home-user-Trustline/27e57dce-c135-50c8-8f6c-7e38b18410e5/scratchpad/work/shots-risk/`:
- Arabic: heat-mona-ar-1280, heat-mona-ar-390, risk-mona-ar-1280, risk-mona-ar-390, riskprint-mona-ar-1280, print-mona-ar-1280, matrix-mona-ar-390, assess-mona-ar-1280, mine-mona-ar-390
- French: heat-mona-fr-390, register-mona-fr-390
- English: f2-rate-form

All other screens I only read in code and dictionary. That includes acceptance and closure signing, routes, forms, committees and reviews.

Line numbers below are in `apps/web/src/i18n/dictionaries/{en,ar,fr}.json`. The same line number holds in all three files.

### High

1. **Arabic verb gender is wrong when the person is a woman (visible on screen).** The strings start with a masculine verb, so they read wrongly for women. The print view shows «راجعه منى المديرة في 2026/11/29», which should use the feminine form. The documents module, already reviewed, avoids this with a noun followed by the name («المراجعة: {name}، {date}», ar.json:1991–1993). Use the same pattern:
   - ar.json:4276 `risks.reviews.byOn` «راجعه {name} في {day}» → «المراجعة: {name}، {day}»
   - ar.json:4410 `risks.closure.closedByOn` «أغلقه {name}، {date}» → «الإغلاق: {name}، {date}»
   - ar.json:4545 `risks.actions.completedByOn` «أنجزه {name}، {date}» → «الإنجاز: {name}، {date}»
   - ar.json:4546 `risks.actions.verifiedByOn` «تحقّق منه {name}، {date}» → «التحقق من الفعالية: {name}، {date}»
   - ar.json:4016 `risks.review.byCommittee` «راجعته {committee} في {day}» assumes the committee name is feminine. It breaks for names like «مجلس الإدارة». → «مراجعة {committee} في {day}»

2. **Arabic name for the top band is not the one users see.** The dictionary says «حرج», but the matrix in use, and so every heat map, legend and pill, shows «بالغ الخطورة». The dictionary value appears as a fallback and in the route names, so two different words end up on screen for the same band.
   - ar.json:3962 `risks.bands.extreme` → «بالغ الخطورة»
   - ar.json:4638 `risks.settings.routes.variant.extreme` → «بالغ الخطورة فوق حدّ التحمّل»

3. **Arabic assessment wording says "cell" where it means "row".** In ar.json:4821 `risks.assessments.description`, «تُقيَّم كل خانة» uses خانة, which is the word used everywhere else for a matrix cell. Rows are «بند» throughout the module. → «تقييمات المناطق وتحديد مصادر الخطر في كل وحدة: يُقيَّم كل بند وفق المصفوفة قيد الاستخدام، ويُدرج الجسيم منها في السجل أو يُربط به.»

4. **Arabic answer pill contradicts the row's rating.** ar.json:4851 `risks.assessments.answer.risk` «خطر يلزم تقييمه» means "a risk that still needs rating". In assess-mona-ar-1280 it sits right next to «التقييم بالغ الخطورة · 16», so it contradicts the rating shown. The English is just "A risk". → «يمثّل خطرًا»

### Medium

5. **Arabic due-date wording is awkward.**
   - ar.json:4486 `risks.actions.ownerDue` «{name}، يُستحق في {date}» → «{name}، موعد الاستحقاق {date}»
   - ar.json:4485 `risks.actions.dueMoved` «تغيّر موعد الاستحقاق؛ كان أولًا {day}» → «نُقل موعد الاستحقاق؛ الموعد الأصلي {day}»

6. **Arabic "Return with comments" field label.** ar.json:4359 `risks.steps.returnComment` «سبب الإعادة مع ملاحظات» reads as a run-on. The English is "Your comments". → «ملاحظاتك». The documents module uses «ما الذي يجب تغييره؟» (ar.json:2194) and would also fit.

7. **Arabic labels and buttons whose pronoun has nothing to refer to.**
   - ar.json:4510 `risks.actions.moves.complete` «تعليمه منجزًا» → «تسجيل الإجراء منجزًا»
   - ar.json:4603 `risks.settings.matrix.putInUse` «وضعه قيد الاستخدام» → «وضع الإصدار قيد الاستخدام»
   - ar.json:4594 `risks.settings.matrix.signature` «قبوله فوق…» → «يحتاج قبول الخطر فوق حدّ التحمّل إلى توقيع (دائمًا في المستويين الأعليين)»

8. **"Due day" in the English risk strings, where every other module says "due date".** Other modules (en.json:101, 2317, 2882, 3212, 3430) all say "due date". Replace "due day" with "due date" in:
   - en.json:4485 `dueMoved` → "Due date moved; first due {day}"
   - en.json:4518 `events.due_changed` → "Due date moved from {from} to {to}"
   - en.json:4530 `fields.dueOn` → "Due date"
   - en.json:4535 `dueReason` → "Why the due date moves"
   - en.json:4536 `dueReasonHelp` → "Required when the due date changes. The first due date is kept."
   - en.json:4548 `late` → "Completed after its due date"
   - `errors.due_in_past` (en.json:4708) → "The due date cannot be in the past."

9. **English pill "Rate again" looks like a button.** en.json:3949 `risks.rateAgain` is shown as a status pill (bits.tsx:322) next to real buttons. → "Needs rating again". The Arabic «يلزم تقييمه من جديد» and French «À réévaluer» are already written as statuses.

10. **French due date changes the meaning.** fr.json:4376 `risks.steps.due` «à faire avant le {date}» means "before", but the date given is the due day itself. → «échéance le {date}», which matches `actions.ownerDue`.

11. **French uses two words for "rating".** A rating is «niveau» in most places (`ratingKind.*`, `heatMap.rating.*`, `form.*`). It is «évaluation» in `sections.ratings` "Évaluations", `rating.save` "Enregistrer l’évaluation", `rating.which` "Quelle évaluation", `rating.history`, `heatMap.ratingLabel`, `assessments.rating` and `assessments.expected`. «Évaluation» is also the word for an assessment. Use «niveau» for ratings:
    - "Niveaux de risque"
    - "Enregistrer le niveau"
    - "Quel niveau"
    - "Tous les niveaux ({count})"
    - "Niveau attendu ensuite"

    Arabic has the same overlap: «التقييم» means both rating and assessment, and a risk page carries both «التقييمات» and «التقييمات التي يستند إليها هذا الخطر». It is acceptable, but worth a decision.

12. **French sort option cut off at 390.** fr.json:4148 `risks.list.sort.score` «Score le plus élevé d’abord» is truncated in the select (register-mona-fr-390). → «Score décroissant»

### Low

13. **Heat-map cell label has two colons.** `risks.heatMap.cell` (ar.json:4794 and the English and French equivalents):
    - en → "{band}, {count} risks, likelihood {likelihood}, impact {impact}"
    - ar → «{band}، عدد المخاطر {count}، الاحتمالية {likelihood}، الأثر {impact}»
    - fr → «{band}, {count} risques, vraisemblance {likelihood}, impact {impact}»

14. **Arabic phrasing breaks with some counts.**
    - ar.json:4698 `errors.too_many_domains` → «الحد الأقصى لمجالات الأثر {max}، بما فيها المتوقفة.»
    - ar.json:4814 `print.truncated` → «أول {shown} من أصل {total}»

15. **Arabic "Here" is wrong on hazard-identification (HIRA) forms.** ar.json:4877 `risks.assessments.answerLabel` «في هذه المنطقة» only fits area forms. → «الوضع»

16. **Arabic "no actions" message doesn't match its section title.** ar.json:4450 `risks.mine.noActions` «لا تملك أي إجراء مفتوح» sits under the title «الإجراءات المسندة إليّ». → «لا إجراءات مفتوحة مسندة إليك.»

17. **English "place" for a matrix cell.** The French already uses «case».
    - en.json:4172 `list.clearCell` → "Every cell of the matrix"
    - en.json:4595 `settings.matrix.cells` → "The band of each cell"
    - `heatMap.description` → "…each cell of the matrix… Open a cell…"
    - `errors.matrix_incomplete` and `errors.bands_out_of_order`: "place" → "cell"

18. **French register description says «gravité» but the axis is «Impact».** fr.json:3927 → «…leur vraisemblance, leur impact et ce qui est fait pour les maîtriser.»

19. **Layout notes.** None of these use left/right classes.
    - Settings tabs at 390 run off the start edge with no sign they scroll (settings.tsx:82, `overflow-x-auto`). «مسارات القبو…» is cut off and the forms tab can't be seen. Add a fade at the end edge, or wrap the tabs.
    - In the register list (bits.tsx:336–345) the "· " separator starts the wrapped line, so lines begin with «· المالك…» or "· Propriétaire…". Better to end the line with the separator, or use a `gap` list with no separators.
    - The small matrix on the risk page puts the impact numbers above the grid; the heat map puts them below. Pick one.
    - Heat-map axes in RTL are fine: impact rises toward the end edge, likelihood is at the top, and the vertical label uses `rtl:rotate-90`. The print register's table in Arabic is correct.

20. **Possible data issue in the single-risk print (riskprint-mona-ar-1280).** It shows «مغلق» (closed) together with «فوق حدّ التحمّل، دون معالجة» (above tolerance, not treated). A closed risk probably should not show its tolerance standing; please check print-view.tsx.

I found nothing to change for: key parity, physical left/right classes, Latin product and standard names (Trustline, JCI IPSG.6 stay in Latin letters), digits, or bidirectional reference text.