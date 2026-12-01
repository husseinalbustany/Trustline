import type { Locale } from '../i18n/locales.js';

/**
 * The words of the actions CSV (docs/specs/actions.md, "The actions
 * module"), in the client's languages, as the screens say them.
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
  wholeOrganization: string;
  yes: string;
  no: string;
  sources: Record<'risk' | 'assessment' | 'incident' | 'investigation' | 'committee' | 'standalone', string>;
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
    dueOn: 'Due on',
    originalDueOn: 'First due on',
    strength: 'Strength',
    status: 'Status',
    overdue: 'Overdue',
    effectiveness: 'Effectiveness',
    completedAt: 'Completed on',
    wholeOrganization: 'Whole organization',
    yes: 'Yes',
    no: 'No',
    sources: { risk: 'Risk', assessment: 'Risk assessment', incident: 'Incident', investigation: 'Investigation', committee: 'Committee meeting', standalone: 'Improvement idea' },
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
    dueOn: 'تاريخ الاستحقاق',
    originalDueOn: 'تاريخ الاستحقاق الأول',
    strength: 'قوة الإجراء',
    status: 'الحالة',
    overdue: 'متأخر',
    effectiveness: 'الفعالية',
    completedAt: 'تاريخ الإنجاز',
    wholeOrganization: 'المنشأة كلها',
    yes: 'نعم',
    no: 'لا',
    sources: { risk: 'خطر', assessment: 'تقييم مخاطر', incident: 'حادث', investigation: 'تحقيق', committee: 'اجتماع لجنة', standalone: 'فكرة تحسين' },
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
    status: 'Statut',
    overdue: 'En retard',
    effectiveness: 'Efficacité',
    completedAt: 'Terminée le',
    wholeOrganization: 'Tout l’établissement',
    yes: 'Oui',
    no: 'Non',
    sources: { risk: 'Risque', assessment: 'Évaluation des risques', incident: 'Incident', investigation: 'Enquête', committee: 'Réunion de comité', standalone: 'Idée d’amélioration' },
    strengths: { stronger: 'Forte', intermediate: 'Intermédiaire', weaker: 'Faible' },
    statuses: { open: 'Ouverte', in_progress: 'En cours', completed: 'Terminée', verified: 'Efficacité vérifiée', cancelled: 'Annulée' },
    effectivenesses: { effective: 'Efficace', not_effective: 'Non efficace' },
  },
};
