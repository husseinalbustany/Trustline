import { INFOSEC_TERMS } from '../../i18n/infosec-terms.js';
import type { ProfileOverrides } from '../../i18n/profiles.js';
import type { ExportWording } from './types.js';

const { en, ar, fr } = INFOSEC_TERMS;

/**
 * A full data export's wording for the information security profile: only
 * what changes (docs/specs/industry-profiles.md, decision 9). The values
 * of severity are the audit trail's, which have their own overrides.
 */
export const infosec: ProfileOverrides<ExportWording> = {
  en: { csv: { incidents: { harm_level: en.severity, is_sentinel: en.major }, investigations: { sentinel: en.major } } },
  ar: { csv: { incidents: { harm_level: ar.severity, is_sentinel: ar.major }, investigations: { sentinel: ar.major } } },
  fr: { csv: { incidents: { harm_level: fr.severity, is_sentinel: fr.major }, investigations: { sentinel: fr.major } } },
};
