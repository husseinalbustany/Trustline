import type { Locale } from '../../i18n/locales.js';
import { profiled } from '../../i18n/profiles.js';
import { ar } from './ar.js';
import { en } from './en.js';
import { fr } from './fr.js';
import { infosec } from './infosec.js';
import type { AuditWording } from './types.js';

/** The base wording: the healthcare profile's. */
export const AUDIT_WORDING: Record<Locale, AuditWording> = { en, ar, fr };

/** The profiles' overrides (docs/specs/industry-profiles.md, decision 9). */
export const AUDIT_OVERRIDES = { infosec };

/** The audit trail's wording for a language and a client's profile. */
export const auditWording = profiled(AUDIT_WORDING, AUDIT_OVERRIDES);
