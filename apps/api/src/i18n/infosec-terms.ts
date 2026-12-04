import type { Locale } from './locales.js';

/**
 * The information security profile's terms (docs/specs/industry-profiles.md,
 * decisions 2 and 3), written once for every API wording that overrides
 * the healthcare terms: the severity scale's labels for the five internal
 * levels, what the scale is called, and "major incident" for a sentinel
 * event. Arabic and French agree with their word for severity (feminine).
 */
export const INFOSEC_TERMS: Record<
  Locale,
  {
    severity: string;
    levels: { none: string; mild: string; moderate: string; severe: string; death: string };
    major: string;
    majors: string;
  }
> = {
  en: {
    severity: 'Severity',
    levels: { none: 'No impact', mild: 'Low', moderate: 'Medium', severe: 'High', death: 'Critical' },
    major: 'Major incident',
    majors: 'Major incidents',
  },
  ar: {
    severity: 'درجة الخطورة',
    levels: { none: 'بلا أثر', mild: 'منخفضة', moderate: 'متوسطة', severe: 'مرتفعة', death: 'حرجة' },
    major: 'حادث كبير',
    majors: 'الحوادث الكبيرة',
  },
  fr: {
    severity: 'Gravité',
    levels: { none: 'Aucun impact', mild: 'Faible', moderate: 'Moyenne', severe: 'Élevée', death: 'Critique' },
    major: 'Incident majeur',
    majors: 'Incidents majeurs',
  },
};
