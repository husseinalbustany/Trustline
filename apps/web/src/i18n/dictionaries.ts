import "server-only";
import { cookies } from "next/headers";
import type { Locale } from "./config";
import { PROFILE_COOKIE, isIndustryProfile, type IndustryProfile } from "./profile";

const dictionaries = {
  en: () => import("./dictionaries/en.json").then((m) => m.default),
  ar: () => import("./dictionaries/ar.json").then((m) => m.default),
  fr: () => import("./dictionaries/fr.json").then((m) => m.default),
};

/**
 * A profile's wording (industry profiles, decision 9): only the keys that
 * change, merged over the base. The three languages hold the same keys.
 * Healthcare is the base itself.
 */
const overrides: Record<Exclude<IndustryProfile, "healthcare">, Record<Locale, () => Promise<Overrides>>> = {
  infosec: {
    en: () => import("./dictionaries/profiles/infosec/en.json").then((m) => m.default),
    ar: () => import("./dictionaries/profiles/infosec/ar.json").then((m) => m.default),
    fr: () => import("./dictionaries/profiles/infosec/fr.json").then((m) => m.default),
  },
};

export type Dictionary = Awaited<ReturnType<(typeof dictionaries)["en"]>>;
type Overrides = { [key: string]: string | Overrides };

/** `over` laid on `base`, key by key; a key `over` lacks keeps the base's words. */
function merged<T>(base: T, over: Overrides): T {
  const out: Record<string, unknown> = { ...(base as Record<string, unknown>) };
  for (const [key, value] of Object.entries(over)) {
    const under = out[key];
    out[key] = typeof value === "object" && under && typeof under === "object" ? merged(under, value) : value;
  }
  return out as T;
}

/**
 * The base wording, the same for every client: for pages shown before
 * anyone has signed in (sign-in, the public report form takes its profile
 * from the client it reports to).
 */
export const getDictionary = (locale: Locale): Promise<Dictionary> => dictionaries[locale]();

/** The base wording with a profile's overrides laid over it. */
export async function getProfileDictionary(locale: Locale, profile: IndustryProfile): Promise<Dictionary> {
  const base = await dictionaries[locale]();
  if (profile === "healthcare") return base;
  return merged(base, await overrides[profile][locale]());
}

/**
 * The wording for the signed-in reader's client: its industry profile is
 * kept in a cookie the app shell sets from the session (it only chooses
 * words; every rule is the API's). Request-time, so only inside a
 * `<Suspense>`: the app's pages are, under its layout.
 */
export async function getSessionDictionary(locale: Locale): Promise<Dictionary> {
  const value = (await cookies()).get(PROFILE_COOKIE)?.value;
  return getProfileDictionary(locale, isIndustryProfile(value) ? value : "healthcare");
}
