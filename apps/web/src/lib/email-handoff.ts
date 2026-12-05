/**
 * An email address carried from one sign-in page to the next without
 * putting it in the address (security review 40, M1): URLs end up in server
 * logs, Referer headers, browser history and autocomplete on shared
 * workstations. Kept in this tab's sessionStorage, read once, then cleared.
 */
const KEY = "trustline.email-handoff";

export function handOffEmail(email: string | null | undefined) {
  try {
    if (email) window.sessionStorage.setItem(KEY, email);
    else window.sessionStorage.removeItem(KEY);
  } catch {}
}

/** The address handed over, if any; gone once read. */
export function takeHandedEmail(): string | null {
  try {
    const email = window.sessionStorage.getItem(KEY);
    window.sessionStorage.removeItem(KEY);
    return email;
  } catch {
    return null;
  }
}
