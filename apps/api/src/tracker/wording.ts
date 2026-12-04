import type { Locale } from '../i18n/locales.js';

/**
 * The words of the actions CSV (docs/specs/actions.md, "The actions
 * module"), in the client's languages, as the screens say them (language
 * review 16: "State" / « État », « Inefficace », «موعد الاستحقاق»).
 */
type Words = {
  reference: string;
  title: string;
  source: string;
  sourceReference: string;
  owner: string;
  unit: string;
  dueOn: string;
  originalDueOn: string;
  strength: string;
  status: string;
  overdue: string;
  effectiveness: string;
  completedAt: string;
  completionNote: string;
  evidenceReference: string;
  checkRequired: string;
  checkDueOn: string;
  checkedBy: string;
  checkedOn: string;
  wholeOrganization: string;
  yes: string;
  no: string;
  sources: Record<'risk' | 'assessment' | 'incident' | 'investigation' | 'committee' | 'standalone' | 'control_check', string>;
  strengths: Record<'stronger' | 'intermediate' | 'weaker', string>;
  statuses: Record<'open' | 'in_progress' | 'completed' | 'verified' | 'cancelled', string>;
  effectivenesses: Record<'effective' | 'not_effective', string>;
};

export const TRACKER_WORDS: Record<Locale, Words> = {
  en: {
    reference: 'Reference',
    title: 'Title',
    source: 'Source',
    sourceReference: 'Source reference',
    owner: 'Owner',
    unit: 'Unit',
    dueOn: 'Due date',
    originalDueOn: 'First due date',
    strength: 'Strength',
    status: 'State',
    overdue: 'Overdue',
    effectiveness: 'Effectiveness',
    completedAt: 'Completed on',
    completionNote: 'What was done',
    evidenceReference: 'Where the evidence is kept',
    checkRequired: 'Effectiveness check required',
    checkDueOn: 'Effectiveness check due date',
    checkedBy: 'Checked by',
    checkedOn: 'Checked on',
    wholeOrganization: 'Whole organization',
    yes: 'Yes',
    no: 'No',
    sources: { risk: 'Risk', assessment: 'Risk assessment', incident: 'Incident', investigation: 'Investigation', committee: 'Committee meeting', standalone: 'Improvement idea', control_check: 'Control check' },
    strengths: { stronger: 'Stronger', intermediate: 'Intermediate', weaker: 'Weaker' },
    statuses: { open: 'Open', in_progress: 'In progress', completed: 'Completed', verified: 'Effectiveness checked', cancelled: 'Cancelled' },
    effectivenesses: { effective: 'Effective', not_effective: 'Not effective' },
  },
  ar: {
    reference: 'المرجع',
    title: 'العنوان',
    source: 'المصدر',
    sourceReference: 'مرجع المصدر',
    owner: 'المسؤول',
    unit: 'الوحدة',
    dueOn: 'موعد الاستحقاق',
    originalDueOn: 'موعد الاستحقاق الأصلي',
    strength: 'قوة الإجراء',
    status: 'الحالة',
    overdue: 'متأخر',
    effectiveness: 'الفعالية',
    completedAt: 'تاريخ الإنجاز',
    completionNote: 'ما أُنجز',
    evidenceReference: 'مكان حفظ الدليل',
    checkRequired: 'التحقق من الفعالية مطلوب',
    checkDueOn: 'موعد التحقق من الفعالية',
    checkedBy: 'جهة التحقق',
    checkedOn: 'تاريخ التحقق',
    wholeOrganization: 'المنشأة كلها',
    yes: 'نعم',
    no: 'لا',
    sources: { risk: 'خطر', assessment: 'تقييم مخاطر', incident: 'حادث', investigation: 'تحقيق', committee: 'اجتماع لجنة', standalone: 'فكرة تحسين', control_check: 'فحص رقابي' },
    strengths: { stronger: 'أقوى', intermediate: 'متوسط', weaker: 'أضعف' },
    statuses: { open: 'مفتوح', in_progress: 'قيد التنفيذ', completed: 'مُنجز', verified: 'تُحقّق من فعاليته', cancelled: 'ملغى' },
    effectivenesses: { effective: 'فعّال', not_effective: 'غير فعّال' },
  },
  fr: {
    reference: 'Référence',
    title: 'Titre',
    source: 'Origine',
    sourceReference: 'Référence de l’origine',
    owner: 'Responsable',
    unit: 'Unité',
    dueOn: 'Échéance',
    originalDueOn: 'Première échéance',
    strength: 'Force',
    status: 'État',
    overdue: 'En retard',
    effectiveness: 'Efficacité',
    completedAt: 'Terminée le',
    completionNote: 'Ce qui a été fait',
    evidenceReference: 'Lieu de conservation de la preuve',
    checkRequired: 'Vérification d’efficacité requise',
    checkDueOn: 'Échéance de la vérification de l’efficacité',
    checkedBy: 'Vérifiée par',
    checkedOn: 'Vérifiée le',
    wholeOrganization: 'Tout l’établissement',
    yes: 'Oui',
    no: 'Non',
    sources: { risk: 'Risque', assessment: 'Évaluation des risques', incident: 'Incident', investigation: 'Enquête', committee: 'Réunion de comité', standalone: 'Idée d’amélioration', control_check: 'Contrôle périodique' },
    strengths: { stronger: 'Forte', intermediate: 'Intermédiaire', weaker: 'Faible' },
    statuses: { open: 'Ouverte', in_progress: 'En cours', completed: 'Terminée', verified: 'Efficacité vérifiée', cancelled: 'Annulée' },
    effectivenesses: { effective: 'Efficace', not_effective: 'Inefficace' },
  },
};
