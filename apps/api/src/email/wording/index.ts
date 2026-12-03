import { SUPPORTED_LOCALES, type Locale } from '../../i18n/locales.js';
import { ar } from './ar.js';
import { en } from './en.js';
import { fr } from './fr.js';
import { infosec } from './infosec.js';
import type { Wording } from './types.js';
import { profiled } from '../../i18n/profiles.js';

export type { Wording } from './types.js';

/** The wording of every language the product has: the base, the healthcare profile's. */
export const WORDING: Record<Locale, Wording> = { en, ar, fr };

/** The profiles' overrides (docs/specs/industry-profiles.md, decision 9). */
export const WORDING_OVERRIDES = { infosec };

/** The emails' wording for a language and a client's profile. */
export const emailWording = profiled(WORDING, WORDING_OVERRIDES);

export const isLocale = (value: unknown): value is Locale =>
  typeof value === 'string' &&
  (SUPPORTED_LOCALES as readonly string[]).includes(value);

/**
 * The language an email to this person is written in: theirs, if the
 * organization works in it; otherwise the organization's default; English
 * if neither is a language the product has.
 */
export function localeFor(
  preferred: string | null | undefined,
  organization: { locales: string[]; defaultLocale: string },
): Locale {
  if (isLocale(preferred) && organization.locales.includes(preferred)) {
    return preferred;
  }
  return isLocale(organization.defaultLocale) ? organization.defaultLocale : 'en';
}

/** A text with its placeholders filled in. */
export function fill(
  text: string,
  values: Record<string, string | number> = {},
): string {
  return text.replace(/\{([a-z]+)\}/g, (whole, name: string) =>
    Object.hasOwn(values, name) ? String(values[name]) : whole,
  );
}
