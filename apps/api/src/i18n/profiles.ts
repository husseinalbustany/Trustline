import { SUPPORTED_LOCALES, type Locale } from './locales.js';

/**
 * Industry profiles (docs/specs/industry-profiles.md): a client is
 * `healthcare` (today's wording, the default) or `infosec` (information
 * security, PCI DSS). The profile changes words, never the rules.
 */
export const INDUSTRY_PROFILES = ['healthcare', 'infosec'] as const;
export type IndustryProfile = (typeof INDUSTRY_PROFILES)[number];
export const DEFAULT_PROFILE: IndustryProfile = 'healthcare';

export const isProfile = (value: unknown): value is IndustryProfile =>
  typeof value === 'string' && (INDUSTRY_PROFILES as readonly string[]).includes(value);

/**
 * A client's profile, from its record as the caller holds it (the signed-in
 * client, a row of `tenants`): `industryProfile`, the default when it is
 * missing or unknown. Read wherever the client's language is read.
 */
export function profileOf(client: object | null | undefined): IndustryProfile {
  const value = client && 'industryProfile' in client ? (client as { industryProfile?: unknown }).industryProfile : undefined;
  return isProfile(value) ? value : DEFAULT_PROFILE;
}

/** Only the keys that change, at any depth. */
export type Overrides<T> = { [K in keyof T]?: T[K] extends string ? string : T[K] extends readonly unknown[] ? T[K] : T[K] extends object ? Overrides<T[K]> : T[K] };

/** The override files of one profile: one per language, with the same keys (wording specs check it). */
export type ProfileOverrides<T> = Record<Locale, Overrides<T>>;

function merge<T>(base: T, over: Overrides<T> | undefined): T {
  if (!over) return base;
  const out: Record<string, unknown> = { ...(base as Record<string, unknown>) };
  for (const [key, value] of Object.entries(over)) {
    const was = out[key];
    out[key] =
      value && typeof value === 'object' && !Array.isArray(value) && was && typeof was === 'object' && !Array.isArray(was)
        ? merge(was, value as Overrides<typeof was>)
        : value;
  }
  return out as T;
}

/**
 * A wording by language and profile (decision 9): the base wording, which
 * is the healthcare profile's, with a profile's overrides merged over it.
 * Merged once per language and profile.
 */
export function profiled<T>(base: Record<Locale, T>, overrides: Partial<Record<IndustryProfile, ProfileOverrides<T>>>) {
  const merged = new Map<string, T>();
  return (locale: Locale, profile: IndustryProfile = DEFAULT_PROFILE): T => {
    const key = `${profile}:${locale}`;
    let words = merged.get(key);
    if (!words) {
      words = merge(base[locale], overrides[profile]?.[locale]);
      merged.set(key, words);
    }
    return words;
  };
}

/** Every key path of a wording object, for the specs that compare override files. */
export function keyPaths(value: unknown, prefix = ''): string[] {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return [prefix];
  return Object.entries(value as Record<string, unknown>).flatMap(([k, v]) => keyPaths(v, prefix ? `${prefix}.${k}` : k));
}

/**
 * The checks every profile's overrides pass (a spec per wording calls it):
 * the same keys in every language, and each one a key of the base wording,
 * so that an override never adds wording the base lacks.
 */
export function overrideProblems<T>(base: Record<Locale, T>, overrides: Partial<Record<IndustryProfile, ProfileOverrides<T>>>): string[] {
  const problems: string[] = [];
  for (const [profile, files] of Object.entries(overrides) as [IndustryProfile, ProfileOverrides<T>][]) {
    const en = keyPaths(files.en).sort();
    for (const locale of SUPPORTED_LOCALES) {
      const mine = keyPaths(files[locale]).sort();
      if (JSON.stringify(mine) !== JSON.stringify(en)) problems.push(`${profile}/${locale}: keys differ from ${profile}/en`);
      const known = new Set(keyPaths(base[locale]));
      for (const k of mine) if (!known.has(k)) problems.push(`${profile}/${locale}: ${k} is not in the base wording`);
    }
  }
  return problems;
}
