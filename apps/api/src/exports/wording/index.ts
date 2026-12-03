import type { Locale } from '../../i18n/locales.js';
import { profiled } from '../../i18n/profiles.js';
import { ar } from './ar.js';
import { en } from './en.js';
import { fr } from './fr.js';
import { infosec } from './infosec.js';
import type { ExportWording } from './types.js';

export type { ExportWording } from './types.js';

/** The base wording: the healthcare profile's. */
export const EXPORT_WORDING: Record<Locale, ExportWording> = { en, ar, fr };

/** The profiles' overrides (docs/specs/industry-profiles.md, decision 9). */
export const EXPORT_OVERRIDES = { infosec };

/** A data export's wording for a language and a client's profile. */
export const exportWording = profiled(EXPORT_WORDING, EXPORT_OVERRIDES);
