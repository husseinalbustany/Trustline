import { INFOSEC_TERMS } from '../../i18n/infosec-terms.js';
import type { Locale } from '../../i18n/locales.js';
import { profiled, type ProfileOverrides } from '../../i18n/profiles.js';

/**
 * What a committee pack's PDF says, in one language. Every language has
 * exactly these keys (packs.spec.ts). Measure names, incident types and
 * harm levels are the Reports wording's (`reports/wording/`); the standing
 * of a risk is the register's (`risks/export-wording.ts`).
 */
export type PackWording = {
  title: string;
  organization: string;
  /** `{number}` `{month}`: the head of every page. */
  head: string;
  /** The foot of every page: `{number}`, `{hash}`, `{asAt}`. */
  foot: string;
  pageOf: string;
  cover: { scope: string; month: string; preparedBy: string; chair: string; signedOn: string; number: string; contentHash: string; asAt: string; committee: string; meetingOn: string };
  /** What the chair's signature attests: `{committee}`, `{date}` (quality review 4, P1). */
  reviewed: string;
  /** "Target met" with no figure to judge. */
  notJudged: string;
  signedBy: string;
  sections: { measures: string; incidents: string; documents: string; risks: string; training: string; actions: string; investigations: string; commentary: string };
  /** Every source's actions (actions.md). */
  actions: { bySource: string; source: string; open: string; overdue: string; weaker: string; completed: string; effective: string; notEffective: string; total: string; moved: string; checks: string; overdueList: string; reference: string; due: string; more: string; none: string; sources: Record<'risk' | 'assessment' | 'incident' | 'investigation' | 'committee' | 'standalone' | 'control_check', string> };
  /** docs/specs/investigations.md: the pack section. `count` has `{count}`. */
  investigations: { opened: string; approved: string; overdue: string; sentinel: string; reference: string; onTime: string; dueOn: string; deadline: string; investigation: string; sentinelEvent: string; yes: string; no: string; count: string; none: string; listHidden: string };
  /** Quality review 4, S1. */
  training: { byUnit: string; unit: string; noUnit: string; due: string; completed: string; share: string; overdue: string; total: string; expiring: string; course: string; people: string; none: string };
  committees: { title: string; reference: string; committee: string; since: string; lastReviewed: string; never: string };
  committeeActions: { title: string; asAt: string; open: string; overdue: string; completed: string; reference: string; action: string; owner: string; due: string; meeting: string; none: string; recordsDiscussed: string; record: string; heldOn: string };
  measures: { measure: string; latest: string; target: string; met: string; trend: string; noFigure: string };
  incidents: {
    reported: string;
    duplicates: string;
    byType: string;
    byHarm: string;
    count: string;
    serious: string;
    /** The serious events as a count, for a reader not told the list: `{count}`. */
    seriousCount: string;
    none: string;
    reference: string;
    category: string;
    unit: string;
    harm: string;
    status: string;
    triagedOnTime: string;
    closeBy: string;
    sentinel: string;
    overdue: string;
    overdueKind: { triage: string; closure: string };
    due: string;
    topCategories: string;
    share: string;
    fewerThanFive: string;
    statuses: Record<'new' | 'triaged' | 'in_progress' | 'awaiting_sign_off' | 'closed' | 'rejected', string>;
  };
  documents: { published: string; retired: string; dueForReview: string; number: string; titleCol: string; version: string; reviewOn: string; restricted: string; stepsOverdue: string; none: string };
  risks: {
    serious: string;
    reference: string;
    titleCol: string;
    unit: string;
    current: string;
    target: string;
    direction: string;
    standing: string;
    review: string;
    escalated: string;
    deEscalated: string;
    closed: string;
    highest: string;
    basis: string;
    bases: Record<'no_longer_exists' | 'merged' | 'treated', string>;
    acceptancesMade: string;
    acceptancesLapsed: string;
    overdueActions: string;
    action: string;
    risk: string;
    dueOn: string;
    until: string;
    none: string;
    bands: Record<'low' | 'medium' | 'high' | 'extreme', string>;
    directions: Record<'new' | 'up' | 'down' | 'same', string>;
    reviews: Record<'overdue' | 'due', string>;
  };
  yes: string;
  no: string;
  notSet: string;
};

const en: PackWording = {
  title: 'Monthly quality report',
  organization: 'Whole organization',
  head: '{number} · {month}',
  foot: '{number} · Fingerprint {hash} · Figures as at {asAt}',
  pageOf: 'Page {page} of {pages}',
  cover: { scope: 'Scope', month: 'Month', preparedBy: 'Prepared by', chair: 'Committee chair', signedOn: 'Signed and issued', number: 'Number', contentHash: 'Fingerprint (SHA-256)', asAt: 'Figures as at', committee: 'Committee', meetingOn: 'Meeting' },
  reviewed: 'Presented to and reviewed by {committee} on {date}.',
  notJudged: 'Not judged',
  signedBy: 'Signed by {name} on {date}.',
  sections: { measures: 'Measures against targets', incidents: 'Incidents', documents: 'Documents', risks: 'Risks', training: 'Training', actions: 'Actions', investigations: "Investigations", commentary: 'Commentary' },
  actions: { bySource: 'Actions by source', source: 'Source', open: 'Open at the month’s end', overdue: 'Overdue', weaker: 'Open and weaker', completed: 'Completed in the month', effective: 'Checked effective', notEffective: 'Checked not effective', total: 'All sources', moved: 'Due dates moved in the month: {count}', checks: 'Completed actions whose required effectiveness check is still to do: {count}', overdueList: 'Overdue actions, oldest first', reference: 'Action', due: 'Due on', more: 'And {count} more.', none: 'None.', sources: { risk: 'Risk', assessment: 'Risk assessment', incident: 'Incident', investigation: 'Investigation', committee: 'Committee meeting', standalone: 'Improvement idea', control_check: 'Control check' } },
  investigations: { opened: "Opened in the month", approved: "Approved in the month", overdue: "Overdue at the end of the month", sentinel: "Sentinel events without an approved investigation", reference: "Reference", onTime: "By the due date", dueOn: "Due date", deadline: "Deadline", investigation: "Investigation under way", sentinelEvent: "Sentinel event", yes: "Yes", no: "No", count: "Count: {count}", none: "None.", listHidden: "The references are shown to those who read investigations over this scope." },
  training: { byUnit: 'Training due by the end of the month, by unit', unit: 'Unit', noUnit: 'No unit', due: 'Due', completed: 'Completed', share: 'Trained (%)', overdue: 'Still open', total: 'All units', expiring: 'Training records expiring next month', course: 'Course', people: 'People', none: 'None.' },
  committees: { title: 'Risks before a committee', reference: 'Reference', committee: 'Committee', since: 'Before it since', lastReviewed: 'Last reviewed by the committee', never: 'Not yet' },
  committeeActions: { title: 'Actions from the committee', asAt: 'As at {time}', open: 'Open', overdue: 'Overdue', completed: 'Completed in the month', reference: 'Reference', action: 'Action', owner: 'Owner', due: 'Due', meeting: 'Meeting', none: 'No overdue action.', recordsDiscussed: 'Records discussed in the month', record: 'Record', heldOn: 'Held on' },
  measures: { measure: 'Measure', latest: 'This month', target: 'Target', met: 'Target met', trend: 'Last 12 months', noFigure: 'No figure' },
  incidents: {
    reported: 'Reports submitted in the month: {count}',
    duplicates: 'Reports joined to an earlier report of the same event (not counted above): {count}',
    byType: 'By type',
    byHarm: 'By harm level',
    count: 'Reports',
    serious: 'Serious and sentinel events of the month',
    seriousCount: 'Serious and sentinel events of the month: {count}',
    none: 'None.',
    reference: 'Reference',
    category: 'Category',
    unit: 'Unit',
    harm: 'Harm level',
    status: 'Status',
    triagedOnTime: 'Triaged on time',
    closeBy: 'Close by',
    sentinel: 'Sentinel event',
    overdue: 'Overdue at the end of the month',
    overdueKind: { triage: 'Triage', closure: 'Closure' },
    due: 'Was due',
    topCategories: 'Top categories since {from}',
    share: 'Share',
    fewerThanFive: 'Fewer than 5',
    statuses: { new: 'New', triaged: 'Triaged', in_progress: 'In progress', awaiting_sign_off: 'Awaiting sign-off', closed: 'Closed', rejected: 'Not taken forward' },
  },
  documents: {
    published: 'Published in the month',
    retired: 'Retired in the month',
    dueForReview: 'Due for review next month',
    number: 'Number',
    titleCol: 'Title',
    version: 'Version',
    reviewOn: 'Review by',
    restricted: 'Restricted: by number only',
    stepsOverdue: 'Approval steps overdue at the end of the month: {count}',
    none: 'None.',
  },
  risks: {
    serious: 'Risks in the two highest bands',
    reference: 'Reference',
    titleCol: 'Title',
    unit: 'Unit',
    current: 'Current',
    target: 'Target',
    direction: 'Since last month',
    standing: 'Against tolerance',
    review: 'Review',
    escalated: 'Escalated in the month',
    deEscalated: 'Taken off a committee’s list in the month',
    closed: 'Closed in the month (High, Extreme or escalated)',
    highest: 'Highest band reached',
    basis: 'Basis for closing',
    bases: { no_longer_exists: 'No longer exists', merged: 'Merged into another risk', treated: 'Treated to within tolerance' },
    acceptancesMade: 'Accepted above tolerance in the month',
    acceptancesLapsed: 'Acceptances lapsed in the month',
    overdueActions: 'Overdue actions on high and extreme risks',
    action: 'Action',
    risk: 'Risk',
    dueOn: 'Due',
    until: 'Until',
    none: 'None.',
    bands: { low: 'Low', medium: 'Medium', high: 'High', extreme: 'Extreme' },
    directions: { new: 'New', up: 'Up', down: 'Down', same: 'No change' },
    reviews: { overdue: 'Overdue', due: 'Due within 30 days' },
  },
  yes: 'Yes',
  no: 'No',
  notSet: 'Not set',
};

const ar: PackWording = {
  title: 'التقرير الشهري للجودة',
  organization: 'المنشأة كلها',
  head: '{number} · {month}',
  foot: '{number} · البصمة {hash} · الأرقام حتى {asAt}',
  pageOf: 'الصفحة {page} من {pages}',
  cover: { scope: 'النطاق', month: 'الشهر', preparedBy: 'الإعداد', chair: 'رئاسة اللجنة', signedOn: 'وُقّع وأُصدر', number: 'الرقم', contentHash: 'البصمة (SHA-256)', asAt: 'الأرقام حتى', committee: 'اللجنة', meetingOn: 'الاجتماع' },
  reviewed: 'عُرض على {committee} وراجعته في اجتماع {date}.',
  notJudged: 'لم يُقيَّم',
  signedBy: 'التوقيع: {name}، {date}.',
  sections: { measures: 'المؤشرات مقارنةً بالمستهدفات', incidents: 'الحوادث', documents: 'الوثائق', risks: 'المخاطر', training: 'التدريب', actions: 'الإجراءات', investigations: "التحقيقات", commentary: 'التعليق' },
  actions: { bySource: 'الإجراءات حسب المصدر', source: 'المصدر', open: 'المفتوحة في نهاية الشهر', overdue: 'المتأخرة', weaker: 'المفتوحة الأضعف', completed: 'المُنجزة في الشهر', effective: 'تُحقّق من فعاليتها: فعّالة', notEffective: 'تُحقّق من فعاليتها: غير فعّالة', total: 'كل المصادر', moved: 'مواعيد استحقاق نُقلت في الشهر: {count}', checks: 'إجراءات مُنجزة لم يُجرَ بعد التحقق المطلوب من فعاليتها: {count}', overdueList: 'الإجراءات المتأخرة، الأقدم أولًا', reference: 'الإجراء', due: 'موعد الاستحقاق', more: 'وغيرها: {count}.', none: 'لا يوجد.', sources: { risk: 'خطر', assessment: 'تقييم مخاطر', incident: 'حادث', investigation: 'تحقيق', committee: 'اجتماع لجنة', standalone: 'فكرة تحسين', control_check: 'فحص رقابي' } },
  investigations: { opened: "المفتوحة خلال الشهر", approved: "المعتمدة خلال الشهر", overdue: "المتأخرة في نهاية الشهر", sentinel: "أحداث جسيمة دون تحقيق معتمد", reference: "المرجع", onTime: "في موعد الاستحقاق", dueOn: "موعد الاستحقاق", deadline: "الموعد النهائي", investigation: "تحقيق جارٍ", sentinelEvent: "حدث جسيم", yes: "نعم", no: "لا", count: "العدد: {count}", none: "لا يوجد.", listHidden: "تظهر المراجع لمن يطّلع على التحقيقات ضمن هذا النطاق." },
  training: { byUnit: 'التدريب المستحق حتى نهاية الشهر، حسب الوحدة', unit: 'الوحدة', noUnit: 'دون وحدة', due: 'المستحق', completed: 'المُتمّ', share: 'نسبة المتدرّبين (%)', overdue: 'ما زال مفتوحًا', total: 'كل الوحدات', expiring: 'سجلات تدريب تنتهي صلاحيتها في الشهر القادم', course: 'الدورة', people: 'الأشخاص', none: 'لا يوجد.' },
  committees: { title: 'المخاطر المعروضة على لجنة', reference: 'المرجع', committee: 'اللجنة', since: 'معروضة عليها منذ', lastReviewed: 'آخر مراجعة من اللجنة', never: 'لم تُراجع بعد' },
  committeeActions: { title: 'الإجراءات الصادرة عن اللجنة', asAt: 'حتى {time}', open: 'مفتوحة', overdue: 'متأخرة', completed: 'منجزة خلال الشهر', reference: 'المرجع', action: 'الإجراء', owner: 'المسؤول', due: 'موعد الاستحقاق', meeting: 'الاجتماع', none: 'لا توجد إجراءات متأخرة.', recordsDiscussed: 'السجلات التي نوقشت خلال الشهر', record: 'السجل', heldOn: 'تاريخ الانعقاد' },
  measures: { measure: 'المؤشر', latest: 'هذا الشهر', target: 'المستهدف', met: 'تحقّق المستهدف', trend: 'آخر 12 شهرًا', noFigure: 'لا رقم' },
  incidents: {
    reported: 'البلاغات المرسلة في الشهر: {count}',
    duplicates: 'بلاغات ضُمّت إلى بلاغ سابق عن الحدث نفسه (غير محسوبة أعلاه): {count}',
    byType: 'حسب النوع',
    byHarm: 'حسب مستوى الضرر',
    count: 'البلاغات',
    serious: 'الحوادث الخطيرة والأحداث الجسيمة في الشهر',
    seriousCount: 'الحوادث الخطيرة والأحداث الجسيمة في الشهر: {count}',
    none: 'لا يوجد.',
    reference: 'المرجع',
    category: 'الفئة',
    unit: 'الوحدة',
    harm: 'مستوى الضرر',
    status: 'الحالة',
    triagedOnTime: 'فُرز في الوقت المحدد',
    closeBy: 'يُغلق قبل',
    sentinel: 'حدث جسيم',
    overdue: 'المتأخر في نهاية الشهر',
    overdueKind: { triage: 'الفرز', closure: 'الإغلاق' },
    due: 'كان موعده',
    topCategories: 'أكثر الفئات منذ {from}',
    share: 'النسبة',
    fewerThanFive: 'أقل من 5',
    statuses: { new: 'جديد', triaged: 'مفروز', in_progress: 'قيد المعالجة', awaiting_sign_off: 'بانتظار الاعتماد', closed: 'مغلق', rejected: 'مستبعد' },
  },
  documents: {
    published: 'المنشور في الشهر',
    retired: 'ما أُوقف العمل به في الشهر',
    dueForReview: 'المستحق مراجعته في الشهر القادم',
    number: 'الرقم',
    titleCol: 'العنوان',
    version: 'الإصدار',
    reviewOn: 'يُراجع قبل',
    restricted: 'مقيّدة: بالرقم فقط',
    stepsOverdue: 'خطوات الاعتماد المتأخرة في نهاية الشهر: {count}',
    none: 'لا يوجد.',
  },
  risks: {
    serious: 'المخاطر في المستويين الأعليين',
    reference: 'المرجع',
    titleCol: 'العنوان',
    unit: 'الوحدة',
    current: 'الحالي',
    target: 'المستهدف',
    direction: 'منذ الشهر الماضي',
    standing: 'مقارنةً بحدّ التحمّل',
    review: 'المراجعة',
    escalated: 'ما صُعّد في الشهر',
    deEscalated: 'ما أُزيل من قائمة لجنة في الشهر',
    closed: 'ما أُغلق في الشهر (المرتفعة والبالغة الخطورة أو المصعّدة إلى لجنة)',
    highest: 'أعلى مستوى بلغه',
    basis: 'أساس الإغلاق',
    bases: { no_longer_exists: 'لم يعد قائمًا', merged: 'دُمج في خطر آخر', treated: 'عولج حتى أصبح ضمن حدّ التحمّل' },
    acceptancesMade: 'ما قُبل فوق حدّ التحمّل في الشهر',
    acceptancesLapsed: 'القبول المنقضي في الشهر',
    overdueActions: 'الإجراءات المتأخرة على المخاطر المرتفعة والبالغة الخطورة',
    action: 'الإجراء',
    risk: 'الخطر',
    dueOn: 'الموعد',
    until: 'حتى',
    none: 'لا يوجد.',
    bands: { low: 'منخفض', medium: 'متوسط', high: 'مرتفع', extreme: 'بالغ الخطورة' },
    directions: { new: 'جديد', up: 'ارتفع', down: 'انخفض', same: 'دون تغيير' },
    reviews: { overdue: 'متأخرة', due: 'مستحقة خلال 30 يومًا' },
  },
  yes: 'نعم',
  no: 'لا',
  notSet: 'غير محدد',
};

const fr: PackWording = {
  title: 'Rapport qualité mensuel',
  organization: 'Tout l’établissement',
  head: '{number} · {month}',
  foot: '{number} · Empreinte {hash} · Chiffres au {asAt}',
  pageOf: 'Page {page} sur {pages}',
  cover: { scope: 'Périmètre', month: 'Mois', preparedBy: 'Préparé par', chair: 'Présidence du comité', signedOn: 'Signé et publié', number: 'Numéro', contentHash: 'Empreinte (SHA-256)', asAt: 'Chiffres au', committee: 'Comité', meetingOn: 'Réunion' },
  reviewed: 'Présenté au comité {committee} et examiné par lui le {date}.',
  notJudged: 'Non évalué',
  signedBy: 'Signé par {name} le {date}.',
  sections: { measures: 'Indicateurs et objectifs', incidents: 'Incidents', documents: 'Documents', risks: 'Risques', training: 'Formation', actions: 'Actions', investigations: "Enquêtes", commentary: 'Commentaire' },
  actions: { bySource: 'Actions par origine', source: 'Origine', open: 'Ouvertes en fin de mois', overdue: 'En retard', weaker: 'Ouvertes et faibles', completed: 'Terminées dans le mois', effective: 'Vérifiées efficaces', notEffective: 'Vérifiées non efficaces', total: 'Toutes origines', moved: 'Échéances déplacées dans le mois : {count}', checks: 'Actions terminées dont la vérification d’efficacité requise reste à faire : {count}', overdueList: 'Actions en retard, les plus anciennes d’abord', reference: 'Action', due: 'Échéance', more: 'Et {count} de plus.', none: 'Aucune.', sources: { risk: 'Risque', assessment: 'Évaluation des risques', incident: 'Incident', investigation: 'Enquête', committee: 'Réunion de comité', standalone: 'Idée d’amélioration', control_check: 'Contrôle périodique' } },
  investigations: { opened: "Ouvertes dans le mois", approved: "Approuvées dans le mois", overdue: "En retard à la fin du mois", sentinel: "Événements sentinelles sans enquête approuvée", reference: "Référence", onTime: "Dans les délais", dueOn: "Échéance de l’enquête", deadline: "Date limite", investigation: "Enquête en cours", sentinelEvent: "Événement sentinelle", yes: "Oui", no: "Non", count: "Nombre : {count}", none: "Aucune.", listHidden: "Les références sont montrées à qui consulte les enquêtes de ce périmètre." },
  training: { byUnit: 'Formations dues avant la fin du mois, par unité', unit: 'Unité', noUnit: 'Sans unité', due: 'Dues', completed: 'Suivies', share: 'Formés (%)', overdue: 'Encore ouvertes', total: 'Toutes les unités', expiring: 'Attestations de formation expirant le mois prochain', course: 'Formation', people: 'Personnes', none: 'Aucune.' },
  committees: { title: 'Risques soumis à un comité', reference: 'Référence', committee: 'Comité', since: 'Soumis depuis le', lastReviewed: 'Dernier examen par le comité', never: 'Pas encore' },
  committeeActions: { title: 'Actions issues du comité', asAt: 'Au {time}', open: 'Ouvertes', overdue: 'En retard', completed: 'Terminées dans le mois', reference: 'Référence', action: 'Action', owner: 'Responsable', due: 'Échéance', meeting: 'Réunion', none: 'Aucune action en retard.', recordsDiscussed: 'Dossiers examinés dans le mois', record: 'Dossier', heldOn: 'Tenue le' },
  measures: { measure: 'Indicateur', latest: 'Ce mois-ci', target: 'Objectif', met: 'Objectif atteint', trend: '12 derniers mois', noFigure: 'Aucun chiffre' },
  incidents: {
    reported: 'Déclarations envoyées dans le mois : {count}',
    duplicates: 'Déclarations rattachées à une déclaration antérieure du même événement (non comptées ci-dessus) : {count}',
    byType: 'Par type',
    byHarm: 'Par niveau de préjudice',
    count: 'Déclarations',
    serious: 'Événements graves et événements sentinelles du mois',
    seriousCount: 'Événements graves et événements sentinelles du mois\u00a0: {count}',
    none: 'Aucun.',
    reference: 'Référence',
    category: 'Catégorie',
    unit: 'Unité',
    harm: 'Niveau de préjudice',
    status: 'Statut',
    triagedOnTime: 'Trié dans les délais',
    closeBy: 'À clore avant',
    sentinel: 'Événement sentinelle',
    overdue: 'En retard à la fin du mois',
    overdueKind: { triage: 'Tri', closure: 'Clôture' },
    due: 'Échéance',
    topCategories: 'Principales catégories depuis {from}',
    share: 'Part',
    fewerThanFive: 'Moins de 5',
    statuses: { new: 'Nouveau', triaged: 'Trié', in_progress: 'En cours', awaiting_sign_off: 'En attente de validation', closed: 'Clôturé', rejected: 'Classé sans suite' },
  },
  documents: {
    published: 'Publiés dans le mois',
    retired: 'Retirés dans le mois',
    dueForReview: 'À réviser le mois prochain',
    number: 'Numéro',
    titleCol: 'Titre',
    version: 'Version',
    reviewOn: 'À réviser avant',
    restricted: 'Restreint : numéro seulement',
    stepsOverdue: 'Étapes d’approbation en retard à la fin du mois : {count}',
    none: 'Aucun.',
  },
  risks: {
    serious: 'Risques des deux niveaux les plus élevés',
    reference: 'Référence',
    titleCol: 'Titre',
    unit: 'Unité',
    current: 'Actuel',
    target: 'Cible',
    direction: 'Depuis le mois dernier',
    standing: 'Par rapport à la tolérance',
    review: 'Revue',
    escalated: 'Remontés dans le mois',
    deEscalated: 'Retirés de la liste d’un comité dans le mois',
    closed: 'Clôturés dans le mois (élevés, extrêmes ou remontés à un comité)',
    highest: 'Niveau le plus haut atteint',
    basis: 'Motif de clôture',
    bases: { no_longer_exists: 'N’existe plus', merged: 'Fusionné avec un autre risque', treated: 'Traité jusqu’à revenir dans la tolérance' },
    acceptancesMade: 'Acceptés au-delà de la tolérance dans le mois',
    acceptancesLapsed: 'Acceptations échues dans le mois',
    overdueActions: 'Actions en retard sur les risques élevés et extrêmes',
    action: 'Action',
    risk: 'Risque',
    dueOn: 'Échéance',
    until: 'Jusqu’au',
    none: 'Aucun.',
    bands: { low: 'Faible', medium: 'Moyen', high: 'Élevé', extreme: 'Extrême' },
    directions: { new: 'Nouveau', up: 'En hausse', down: 'En baisse', same: 'Inchangé' },
    reviews: { overdue: 'En retard', due: 'Dans les 30 jours' },
  },
  yes: 'Oui',
  no: 'Non',
  notSet: 'Non défini',
};

/** The base wording: the healthcare profile's. */
export const PACK_WORDING: Record<Locale, PackWording> = { en, ar, fr };

/** The information security profile's overrides: only what changes (docs/specs/industry-profiles.md, decision 9). */
const infosec: ProfileOverrides<PackWording> = {
  en: {
    title: 'Monthly information security report',
    investigations: { sentinel: 'Major incidents without an approved investigation', sentinelEvent: INFOSEC_TERMS.en.major },
    incidents: {
      byHarm: 'By severity',
      serious: 'High, critical and major incidents of the month',
      seriousCount: 'High, critical and major incidents of the month: {count}',
      harm: INFOSEC_TERMS.en.severity,
      sentinel: INFOSEC_TERMS.en.major,
    },
  },
  ar: {
    title: 'التقرير الشهري لأمن المعلومات',
    investigations: { sentinel: 'حوادث كبيرة دون تحقيق معتمد', sentinelEvent: INFOSEC_TERMS.ar.major },
    incidents: {
      byHarm: 'حسب درجة الخطورة',
      serious: 'الحوادث ذات الخطورة المرتفعة أو الحرجة والحوادث الكبيرة في الشهر',
      seriousCount: 'الحوادث ذات الخطورة المرتفعة أو الحرجة والحوادث الكبيرة في الشهر: {count}',
      harm: INFOSEC_TERMS.ar.severity,
      sentinel: INFOSEC_TERMS.ar.major,
    },
  },
  fr: {
    title: 'Rapport mensuel de sécurité de l’information',
    investigations: { sentinel: 'Incidents majeurs sans enquête approuvée', sentinelEvent: INFOSEC_TERMS.fr.major },
    incidents: {
      byHarm: 'Par gravité',
      serious: 'Incidents de gravité élevée ou critique et incidents majeurs du mois',
      seriousCount: 'Incidents de gravité élevée ou critique et incidents majeurs du mois\u00a0: {count}',
      harm: INFOSEC_TERMS.fr.severity,
      sentinel: INFOSEC_TERMS.fr.major,
    },
  },
};
export const PACK_OVERRIDES = { infosec };

/** The pack's wording for a language and a client's profile. */
export const packWording = profiled(PACK_WORDING, PACK_OVERRIDES);
