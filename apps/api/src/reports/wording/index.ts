import type { Locale } from '../../i18n/locales.js';
import { profiled } from '../../i18n/profiles.js';
import { ar } from './ar.js';
import { en } from './en.js';
import { fr } from './fr.js';
import { infosec } from './infosec.js';
import type { ReportsWording } from './types.js';

/** The base wording: the healthcare profile's. */
export const REPORTS_WORDING: Record<Locale, ReportsWording> = { en, ar, fr };

/** The profiles' overrides (docs/specs/industry-profiles.md, decision 9). */
export const REPORTS_OVERRIDES = { infosec };

/** The reports' wording for a language and a client's profile. */
export const reportsWording = profiled(REPORTS_WORDING, REPORTS_OVERRIDES);
