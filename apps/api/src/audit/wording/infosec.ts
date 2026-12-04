import { INFOSEC_TERMS } from '../../i18n/infosec-terms.js';
import type { ProfileOverrides } from '../../i18n/profiles.js';
import type { AuditWording } from './types.js';

const { en, ar, fr } = INFOSEC_TERMS;

/**
 * The audit trail's wording for the information security profile: only
 * what changes (docs/specs/industry-profiles.md, decisions 2, 3 and 9).
 * The severity scale's labels, and a major incident for a sentinel event.
 */
export const infosec: ProfileOverrides<AuditWording> = {
  en: {
    actions: { incident_sentinel_released: 'Major incident requirement released after the flag was taken off' },
    details: {
      fields: {
        sentinel: en.major,
        sentinelDays: 'Major incident: days from the report',
        sentinelDueOn: 'Major incident deadline',
        untrackedAlertDays: 'Major incident with no investigation: days after it is reported before those who manage investigations are told',
        harmLevel: en.severity,
        isSentinel: en.major,
        death: en.levels.death,
        mild: en.levels.mild,
        moderate: en.levels.moderate,
        severe: en.levels.severe,
      },
      values: { ...en.levels, triage: 'Category and severity' },
    },
  },
  ar: {
    actions: { incident_sentinel_released: 'الإعفاء من اشتراط التحقيق بعد إزالة تصنيف الحادث الكبير' },
    details: {
      fields: {
        sentinel: ar.major,
        sentinelDays: 'حادث كبير: الأيام من تاريخ الإبلاغ',
        sentinelDueOn: 'الموعد النهائي للحادث الكبير',
        untrackedAlertDays: 'حادث كبير بلا تحقيق: عدد الأيام من الإبلاغ حتى تنبيه من يدير التحقيقات',
        harmLevel: ar.severity,
        isSentinel: ar.major,
        death: ar.levels.death,
        mild: ar.levels.mild,
        moderate: ar.levels.moderate,
        severe: ar.levels.severe,
      },
      values: { ...ar.levels, triage: 'الفئة ودرجة الخطورة' },
    },
  },
  fr: {
    actions: { incident_sentinel_released: 'Obligation liée à l’incident majeur levée après le retrait de la qualification' },
    details: {
      fields: {
        sentinel: fr.major,
        sentinelDays: 'Incident majeur : jours à compter de la déclaration',
        sentinelDueOn: 'Date limite (incident majeur)',
        untrackedAlertDays: 'Incident majeur sans enquête : jours après la déclaration avant d’alerter les personnes qui gèrent les enquêtes',
        harmLevel: fr.severity,
        isSentinel: fr.major,
        death: fr.levels.death,
        mild: fr.levels.mild,
        moderate: fr.levels.moderate,
        severe: fr.levels.severe,
      },
      values: { ...fr.levels, triage: 'Catégorie et gravité' },
    },
  },
};
