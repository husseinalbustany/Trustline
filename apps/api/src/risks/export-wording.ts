import type { Locale } from '../i18n/locales.js';

/**
 * The words of the risk register's CSV file (docs/specs/risk-management.md,
 * "API"), in every supported language: the file is made by the API, so its
 * headings cannot come from the web app's dictionaries. Worded for any
 * organization, as the screens word the same things. Band names are the
 * client's own (the matrix in use), not here. A new language needs its
 * words here too; the type below fails until it has them.
 */

type Words<K extends string> = Record<Locale, Record<K, string>>;

export type RegisterHeading =
  | 'reference'
  | 'title'
  | 'unit'
  | 'category'
  | 'owner'
  | 'status'
  | 'inherentLikelihood'
  | 'inherentImpact'
  | 'inherentScore'
  | 'inherentBand'
  | 'currentLikelihood'
  | 'currentImpact'
  | 'currentScore'
  | 'currentBand'
  | 'targetLikelihood'
  | 'targetImpact'
  | 'targetScore'
  | 'targetBand'
  | 'tolerance'
  | 'standing'
  | 'treatment'
  | 'targetOn'
  | 'openActions'
  | 'overdueActions'
  | 'lastReviewedOn'
  | 'nextReviewOn'
  | 'committee'
  | 'acceptedUntil'
  | 'linkedIncidents';

/** In the order of the file's columns. */
export const REGISTER_COLUMNS: RegisterHeading[] = [
  'reference',
  'title',
  'unit',
  'category',
  'owner',
  'status',
  'inherentLikelihood',
  'inherentImpact',
  'inherentScore',
  'inherentBand',
  'currentLikelihood',
  'currentImpact',
  'currentScore',
  'currentBand',
  'targetLikelihood',
  'targetImpact',
  'targetScore',
  'targetBand',
  'tolerance',
  'standing',
  'treatment',
  'targetOn',
  'openActions',
  'overdueActions',
  'lastReviewedOn',
  'nextReviewOn',
  'committee',
  'acceptedUntil',
  'linkedIncidents',
];

export const REGISTER_HEADINGS: Words<RegisterHeading> = {
  en: {
    reference: 'Reference',
    title: 'Title',
    unit: 'Unit',
    category: 'Category',
    owner: 'Owner',
    status: 'Status',
    inherentLikelihood: 'Inherent likelihood',
    inherentImpact: 'Inherent impact',
    inherentScore: 'Inherent score',
    inherentBand: 'Inherent band',
    currentLikelihood: 'Current likelihood',
    currentImpact: 'Current impact',
    currentScore: 'Current score',
    currentBand: 'Current band',
    targetLikelihood: 'Target likelihood',
    targetImpact: 'Target impact',
    targetScore: 'Target score',
    targetBand: 'Target band',
    tolerance: 'Tolerance',
    standing: 'Against tolerance',
    treatment: 'Treatment',
    targetOn: 'Target day',
    openActions: 'Open actions',
    overdueActions: 'Overdue actions',
    lastReviewedOn: 'Last review',
    nextReviewOn: 'Next review',
    committee: 'Committee',
    acceptedUntil: 'Accepted until',
    linkedIncidents: 'Linked incidents',
  },
  ar: {
    reference: 'المرجع',
    title: 'العنوان',
    unit: 'الوحدة',
    category: 'الفئة',
    owner: 'مالك الخطر',
    status: 'الحالة',
    inherentLikelihood: 'الاحتمالية الكامنة',
    inherentImpact: 'الأثر الكامن',
    inherentScore: 'الدرجة الكامنة',
    inherentBand: 'المستوى الكامن',
    currentLikelihood: 'الاحتمالية الحالية',
    currentImpact: 'الأثر الحالي',
    currentScore: 'الدرجة الحالية',
    currentBand: 'المستوى الحالي',
    targetLikelihood: 'الاحتمالية المستهدفة',
    targetImpact: 'الأثر المستهدف',
    targetScore: 'الدرجة المستهدفة',
    targetBand: 'المستوى المستهدف',
    tolerance: 'حدّ تحمّل المخاطر',
    standing: 'الموقف من حدّ التحمّل',
    treatment: 'معالجة الخطر',
    targetOn: 'التاريخ المستهدف',
    openActions: 'الإجراءات المفتوحة',
    overdueActions: 'الإجراءات المتأخرة',
    lastReviewedOn: 'آخر مراجعة',
    nextReviewOn: 'المراجعة التالية',
    committee: 'اللجنة',
    acceptedUntil: 'مقبول حتى',
    linkedIncidents: 'الحوادث المرتبطة',
  },
  fr: {
    reference: 'Référence',
    title: 'Intitulé',
    unit: 'Unité',
    category: 'Catégorie',
    owner: 'Propriétaire du risque',
    status: 'Statut',
    inherentLikelihood: 'Vraisemblance brute',
    inherentImpact: 'Impact brut',
    inherentScore: 'Score brut',
    inherentBand: 'Niveau brut',
    currentLikelihood: 'Vraisemblance actuelle',
    currentImpact: 'Impact actuel',
    currentScore: 'Score actuel',
    currentBand: 'Niveau actuel',
    targetLikelihood: 'Vraisemblance cible',
    targetImpact: 'Impact cible',
    targetScore: 'Score cible',
    targetBand: 'Niveau cible',
    tolerance: 'Tolérance au risque',
    standing: 'Par rapport à la tolérance',
    treatment: 'Traitement du risque',
    targetOn: 'Date cible',
    openActions: 'Actions ouvertes',
    overdueActions: 'Actions en retard',
    lastReviewedOn: 'Dernière revue',
    nextReviewOn: 'Prochaine revue',
    committee: 'Comité',
    acceptedUntil: 'Accepté jusqu’au',
    linkedIncidents: 'Incidents liés',
  },
};

export type RegisterValue =
  | 'status.proposed'
  | 'status.open'
  | 'status.rejected'
  | 'status.closed'
  | 'standing.within'
  | 'standing.above_treated'
  | 'standing.above_accepted'
  | 'standing.above_not_addressed'
  | 'treatment.reduce'
  | 'treatment.avoid'
  | 'treatment.share'
  | 'treatment.accept'
  | 'wholeOrganization';

export const REGISTER_VALUES: Words<RegisterValue> = {
  en: {
    'status.proposed': 'Proposed',
    'status.open': 'On the register',
    'status.rejected': 'Not taken onto the register',
    'status.closed': 'Closed',
    'standing.within': 'Within tolerance',
    'standing.above_treated': 'Above tolerance, being treated',
    'standing.above_accepted': 'Above tolerance, accepted',
    'standing.above_not_addressed': 'Above tolerance, not addressed',
    'treatment.reduce': 'Reduce',
    'treatment.avoid': 'Avoid',
    'treatment.share': 'Share',
    'treatment.accept': 'Accept',
    wholeOrganization: 'Whole organization',
  },
  ar: {
    'status.proposed': 'مقترح',
    'status.open': 'مدرج في السجل',
    'status.rejected': 'لم يُدرج في السجل',
    'status.closed': 'مغلق',
    'standing.within': 'ضمن حدّ التحمّل',
    'standing.above_treated': 'فوق حدّ التحمّل، قيد المعالجة',
    'standing.above_accepted': 'فوق حدّ التحمّل، مقبول',
    'standing.above_not_addressed': 'فوق حدّ التحمّل، دون معالجة',
    'treatment.reduce': 'تخفيف',
    'treatment.avoid': 'تجنّب',
    'treatment.share': 'مشاركة',
    'treatment.accept': 'قبول',
    wholeOrganization: 'الجهة كلها',
  },
  fr: {
    'status.proposed': 'Proposé',
    'status.open': 'Inscrit au registre',
    'status.rejected': 'Non inscrit au registre',
    'status.closed': 'Clos',
    'standing.within': 'Dans la tolérance',
    'standing.above_treated': 'Au-delà de la tolérance, en traitement',
    'standing.above_accepted': 'Au-delà de la tolérance, accepté',
    'standing.above_not_addressed': 'Au-delà de la tolérance, non traité',
    'treatment.reduce': 'Réduire',
    'treatment.avoid': 'Éviter',
    'treatment.share': 'Partager',
    'treatment.accept': 'Accepter',
    wholeOrganization: 'Toute l’organisation',
  },
};
