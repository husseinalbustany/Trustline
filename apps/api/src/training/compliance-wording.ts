import type { Locale } from '../i18n/locales.js';

/**
 * The words of the compliance CSV files (quality review 5, T1), in the
 * client's languages. A course is named by its code and name, a unit and a
 * job role by their names, as on screen.
 */
type Words = {
  by: Record<'unit' | 'course' | 'job_role', string>;
  counted: string;
  compliant: string;
  share: string;
  overdue: string;
  expired: string;
  expiring: string;
  organization: string;
  noJobRole: string;
  person: string;
  employeeNumber: string;
  unit: string;
  course: string;
  state: string;
  dueOn: string;
  countsUntil: string;
  states: Record<'compliant' | 'expiring' | 'expired' | 'overdue', string>;
};

export const COMPLIANCE_WORDS: Record<Locale, Words> = {
  en: {
    by: { unit: 'Unit (with the units beneath it)', course: 'Course', job_role: 'Job role' },
    counted: 'Due or done',
    compliant: 'Compliant',
    share: 'Compliance (%)',
    overdue: 'Overdue',
    expired: 'Expired',
    expiring: 'Expiring within 60 days',
    organization: 'Whole organization',
    noJobRole: 'No job role',
    person: 'Person',
    employeeNumber: 'Employee number',
    unit: 'Unit',
    course: 'Course',
    state: 'State',
    dueOn: 'Due on',
    countsUntil: 'Valid until',
    states: { compliant: 'Compliant', expiring: 'Expiring', expired: 'Expired', overdue: 'Overdue' },
  },
  ar: {
    by: { unit: 'الوحدة (مع الوحدات التابعة لها)', course: 'الدورة', job_role: 'الفئة الوظيفية' },
    counted: 'مستحقة أو مُنجزة',
    compliant: 'ملتزم',
    share: 'نسبة الالتزام (%)',
    overdue: 'متأخر',
    expired: 'منتهٍ',
    expiring: 'ينتهي خلال 60 يومًا',
    organization: 'المنشأة كلها',
    noJobRole: 'دون فئة وظيفية',
    person: 'الشخص',
    employeeNumber: 'الرقم الوظيفي',
    unit: 'الوحدة',
    course: 'الدورة',
    state: 'الحالة',
    dueOn: 'تاريخ الاستحقاق',
    countsUntil: 'صالح حتى',
    states: { compliant: 'ملتزم', expiring: 'ينتهي قريبًا', expired: 'منتهٍ', overdue: 'متأخر' },
  },
  fr: {
    by: { unit: 'Unité (avec les unités rattachées)', course: 'Formation', job_role: 'Fonction' },
    counted: 'Échues ou suivies',
    compliant: 'Conformes',
    share: 'Conformité (%)',
    overdue: 'En retard',
    expired: 'Expirées',
    expiring: 'Expirent sous 60 jours',
    organization: 'Tout l’établissement',
    noJobRole: 'Sans fonction',
    person: 'Personne',
    employeeNumber: 'Matricule',
    unit: 'Unité',
    course: 'Formation',
    state: 'État',
    dueOn: 'Échéance',
    countsUntil: 'Valable jusqu’au',
    states: { compliant: 'Conforme', expiring: 'Expire bientôt', expired: 'Expirée', overdue: 'En retard' },
  },
};
