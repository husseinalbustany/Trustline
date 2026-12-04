/** A client's industry profile (industry profiles, decision 1). */
export const industryProfiles = ["healthcare", "infosec"] as const;
export type IndustryProfile = (typeof industryProfiles)[number];

export const isIndustryProfile = (value: unknown): value is IndustryProfile =>
  typeof value === "string" && (industryProfiles as readonly string[]).includes(value);

/**
 * The cookie that tells the server which wording to use. Set by the app
 * shell from the session; not a secret and not a right: changing it only
 * changes the words this browser is shown.
 */
export const PROFILE_COOKIE = "trustline_profile";
