import { randomInt } from 'node:crypto';

/**
 * A WhatsApp sender's number as E.164 (`+` and 8 to 15 digits), from what
 * Meta sends (`wa_id`, digits without the plus), or null when it is not one.
 */
export function normalizeNumber(raw: string): string | null {
  const digits = raw.replace(/[\s()+-]/g, '');
  if (!/^[1-9][0-9]{7,14}$/.test(digits)) return null;
  return `+${digits}`;
}

/** The last four digits, the only part of a number a person is shown. */
export const last4 = (number: string) => number.slice(-4);

// No 0, O, 1, I: read aloud or typed from a screen without confusion.
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

const pick = (length: number) => Array.from({ length }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');

/** A report's code, WA-XXXXXX: random, so it says nothing of how many there are. */
export const newReportCode = () => `WA-${pick(6)}`;

/** A code to link a number: eight characters, sent as `LINK <code>`. */
export const newLinkCode = () => pick(8);

/** The code in a `LINK <code>` message, or null when the message is not one. */
export function linkCodeIn(text: string): string | null {
  const match = /^\s*(?:link|ربط|lier)\s+([A-Za-z0-9]{8})\s*$/iu.exec(text);
  return match ? match[1].toUpperCase() : null;
}

/** Whether a message asks to report anonymously (English, Arabic or French). */
export function asksAnonymous(text: string) {
  const t = text.trim().toLowerCase().replace(/[.!؟?]+$/u, '');
  return ['anonymous', 'report anonymously', 'anonyme', 'مجهول', 'بلاغ مجهول', 'بدون اسم'].includes(t);
}
