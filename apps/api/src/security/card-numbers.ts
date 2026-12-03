/**
 * Cardholder data never enters Trustline (docs/specs/industry-profiles.md,
 * decision 10): text that looks like a full card number, a run of 13 to 19
 * digits (spaces or dashes between them allowed) that passes the Luhn
 * check. One pass over the text, bounded: no input can make it slow.
 *
 * Nothing here returns, logs or throws the number itself.
 */

/** A run of digits, with single spaces or dashes between them. */
const DIGIT_RUN = /\d(?:[ -]?\d)*/g;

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

/** Whether the text holds something that looks like a full card number. */
export function containsCardNumber(text: string): boolean {
  for (const match of text.matchAll(DIGIT_RUN)) {
    if (isCardNumber(match[0].replace(/\D/g, ''))) return true;
  }
  return false;
}

/** Whether any text in this value (a string, a per-language text, a list, an object), however deep, holds one. */
export function holdsCardNumber(value: unknown, depth = 0): boolean {
  if (depth > 8 || value === null || value === undefined) return false;
  if (typeof value === 'string') return containsCardNumber(value);
  if (Array.isArray(value)) return value.some((v) => holdsCardNumber(v, depth + 1));
  if (typeof value === 'object') return Object.values(value as Record<string, unknown>).some((v) => holdsCardNumber(v, depth + 1));
  return false;
}
