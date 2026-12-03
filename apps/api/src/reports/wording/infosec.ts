import { INFOSEC_TERMS } from '../../i18n/infosec-terms.js';
import type { ProfileOverrides } from '../../i18n/profiles.js';
import type { ReportsWording } from './types.js';

const { en, ar, fr } = INFOSEC_TERMS;

/** The reports' wording for the information security profile: only what changes (decision 9). */
export const infosec: ProfileOverrides<ReportsWording> = {
  en: {
    measures: { 'investigations.sentinel_on_time': 'Major incidents investigated in time' },
    csv: { harmFilter: 'Severity shown' },
    by: { harm: en.severity },
    harm: en.levels,
  },
  ar: {
    measures: { 'investigations.sentinel_on_time': 'الحوادث الكبرى المحقَّق فيها في الموعد' },
    csv: { harmFilter: 'درجة الخطورة المعروضة' },
    by: { harm: ar.severity },
    harm: ar.levels,
  },
  fr: {
    measures: { 'investigations.sentinel_on_time': 'Incidents majeurs ayant fait l’objet d’une enquête dans les délais' },
    csv: { harmFilter: 'Gravité affichée' },
    by: { harm: fr.severity },
    harm: fr.levels,
  },
};
