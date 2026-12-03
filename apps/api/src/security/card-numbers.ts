/**
 * Cardholder data never enters Trustline (docs/specs/industry-profiles.md,
 * decision 10): text that looks like a full card number, 13 to 19 digits
 * that pass the Luhn check, however they were typed or pasted (security
 * review 34, M1):
 *
 * - normalised first: NFKC (fullwidth digits and spaces), any Unicode
 *   decimal digit (Arabic-Indic, Persian, ...) as 0-9, invisible format
 *   characters (zero-width space, direction marks) removed;
 * - groups of digits joined by one or two separators from spaces (any
 *   kind), dots, dashes (hyphen, en dash, em dash), underscores and
 *   slashes;
 * - within a longer run (a card number followed by its CVV or expiry, or
 *   after a reference), every window of 13 to 19 digits that starts and
 *   ends on a group boundary;
 *
 * Bounded: one pass to normalise, then at most 19 windows per group.
 * Nothing here returns, logs or throws the number itself.
 */

/** Any Unicode decimal digit, any invisible format character. */
const DECIMAL = /\p{Nd}/gu;
const FORMAT = /\p{Cf}/gu;
/** A run of digit groups, with one or two separators between groups. */
const DIGIT_RUN = /\d+(?:[\s._/\-–—]{1,2}\d+)*/gu;
const GROUP = /\d+/g;
/** A string shaped like a UUID: an identifier, never typed text (M3). */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The text with every digit as 0-9 and nothing invisible. */
export function normalised(text: string): string {
  return text
    .normalize('NFKC')
    .replace(FORMAT, '')
    .replace(DECIMAL, (d) => {
      // A decimal digit's value: its distance from the zero of its block.
      const code = d.codePointAt(0)!;
      if (code <= 0x39) return d;
      for (let zero = code; zero > code - 10; zero--) {
        if (!/\p{Nd}/u.test(String.fromCodePoint(zero - 1))) return String(code - zero);
      }
      return d;
    });
}

/** Whether these digits pass the Luhn check. */
export function luhnValid(digits: string): boolean {
  let sum = 0;
  let double = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = digits.charCodeAt(i) - 48;
    if (double) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    double = !double;
  }
  return sum % 10 === 0;
}

/** Whether these digits are shaped like a card number: 13 to 19, Luhn-valid, not all one digit. */
export function isCardNumber(digits: string): boolean {
  return digits.length >= 13 && digits.length <= 19 && !/^(\d)\1*$/.test(digits) && luhnValid(digits);
}

/** Whether a run of digit groups holds a card number, on group boundaries. */
function runHolds(run: string): boolean {
  const groups = run.match(GROUP) ?? [];
  // One group or several together, starting and ending on a group
  // boundary: never a window inside a group, which any long reference
  // number would match by chance.
  for (let first = 0; first < groups.length; first++) {
    let digits = '';
    for (let last = first; last < groups.length; last++) {
      digits += groups[last];
      if (digits.length > 19) break;
      if (isCardNumber(digits)) return true;
    }
  }
  return false;
}

/** Whether the text holds something that looks like a full card number. */
export function containsCardNumber(text: string): boolean {
  if (UUID.test(text.trim())) return false;
  for (const match of normalised(text).matchAll(DIGIT_RUN)) {
    if (runHolds(match[0])) return true;
  }
  return false;
}

/** Whether any text in this value (a string, a per-language text, a list, an object), however deep, holds one. Identifiers are skipped. */
export function holdsCardNumber(value: unknown, depth = 0): boolean {
  if (depth > 8 || value === null || value === undefined) return false;
  if (typeof value === 'string') return containsCardNumber(value);
  if (Array.isArray(value)) return value.some((v) => holdsCardNumber(v, depth + 1));
  if (typeof value === 'object') return Object.values(value as Record<string, unknown>).some((v) => holdsCardNumber(v, depth + 1));
  return false;
}
