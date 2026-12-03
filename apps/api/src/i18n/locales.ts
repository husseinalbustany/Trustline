import { noCardNumber } from '../security/card-guard.js';
import { z } from 'zod';
import { hasControlCharacter, hasControlOrLineBreak } from './text.js';

/**
 * The languages the product can be used in. Adding one means adding it here
 * and adding its dictionary file in the web app; no table changes.
 */
export const SUPPORTED_LOCALES = ['en', 'ar', 'fr'] as const;

export type Locale = (typeof SUPPORTED_LOCALES)[number];

export const localeSchema = z.enum(SUPPORTED_LOCALES);

/** Each language's writing direction: the one place it is said. */
export const LOCALE_DIRECTIONS: Record<Locale, 'ltr' | 'rtl'> = { en: 'ltr', ar: 'rtl', fr: 'ltr' };

/** A language's direction; one not supported is written left to right. */
export const directionOf = (locale: string): 'ltr' | 'rtl' =>
  (SUPPORTED_LOCALES as readonly string[]).includes(locale) ? LOCALE_DIRECTIONS[locale as Locale] : 'ltr';

/**
 * Text kept once per language, for example `{ en: "Pharmacy", fr: "Pharmacie" }`.
 * Every name and description a client can write is stored this way.
 */
export type Localized = Partial<Record<Locale, string>>;

/**
 * Validates a localized name: known languages only, blanks dropped, not
 * empty. A name is one line in each language, free of control characters
 * (see text.ts); joiners, direction marks and non-breaking spaces pass.
 */
export const localizedText = (max: number) =>
  z
    .partialRecord(
      localeSchema,
      z
        .string()
        .trim()
        .max(max)
        .refine((v) => !hasControlOrLineBreak(v))
        // No card number, for a client whose profile refuses them (security review 34).
        .refine(noCardNumber),
    )
    .transform((text) => {
      const kept: Localized = {};
      for (const locale of SUPPORTED_LOCALES) {
        if (text[locale]) kept[locale] = text[locale];
      }
      return kept;
    })
    .refine((text) => Object.keys(text).length > 0);

/**
 * A localized description: the whole value may be left out or empty, and it
 * may run over several lines. Free of control characters other than the tab
 * and line breaks.
 */
export const optionalLocalizedText = (max: number) =>
  z
    .partialRecord(
      localeSchema,
      z
        .string()
        .trim()
        .max(max)
        .refine((v) => !hasControlCharacter(v))
        .refine(noCardNumber),
    )
    .nullish()
    .transform((text) => {
      const kept: Localized = {};
      for (const locale of SUPPORTED_LOCALES) {
        if (text?.[locale]) kept[locale] = text[locale];
      }
      return Object.keys(kept).length > 0 ? kept : null;
    });

/** Whether two localized texts say the same in every language. */
export const sameText = (
  a: Localized | null | undefined,
  b: Localized | null | undefined,
) =>
  SUPPORTED_LOCALES.every(
    (locale) => (a?.[locale] ?? '') === (b?.[locale] ?? ''),
  );

export type LanguageSettings = { locales: string[]; defaultLocale: string };

/**
 * Whether a client's text fits its language settings: written in its default
 * language, and in no language the client has not switched on.
 */
export function fitsLanguages(
  text: Localized | null | undefined,
  { locales, defaultLocale }: LanguageSettings,
  { required = true } = {},
): boolean {
  if (!text) return !required;
  const used = Object.keys(text);
  return (
    used.every((locale) => locales.includes(locale)) &&
    (!required || used.includes(defaultLocale))
  );
}

/**
 * A client's text in one language: that language, else the client's
 * default, else whichever it has. For what the API writes out itself (a
 * file); screens choose with `pick()` in the web app.
 */
export function pickText(
  text: Localized | null | undefined,
  locale: string,
  defaultLocale: string,
): string {
  if (!text) return '';
  const own = text as Record<string, string | undefined>;
  return (
    own[locale] ??
    own[defaultLocale] ??
    Object.values(own).find((v) => !!v) ??
    ''
  );
}
