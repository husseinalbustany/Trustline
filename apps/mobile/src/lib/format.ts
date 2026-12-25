import type { Localized } from '../../../web/src/lib/localized';
import type { Lang } from '../words';

/**
 * Dates, times and numbers in the reader's language, on the hospital's own
 * clock, with Western digits in every language (design guidelines, "Type").
 */
const tagOf = (lang: Lang) => ({ en: 'en-GB', ar: 'ar-u-nu-latn', fr: 'fr-FR' })[lang];

/** Text a client wrote, in the reader's language or the nearest it has. */
export function pick(text: Localized | null | undefined, lang: Lang, fallback = 'en'): string {
  if (!text) return '';
  const all = text as Record<string, string | undefined>;
  return all[lang] || all[fallback] || Object.values(all).find(Boolean) || '';
}

const cache = new Map<string, Intl.DateTimeFormat>();
function dateFormat(lang: Lang, options: Intl.DateTimeFormatOptions) {
  const key = lang + JSON.stringify(options);
  let f = cache.get(key);
  if (!f) cache.set(key, (f = new Intl.DateTimeFormat(tagOf(lang), options)));
  return f;
}

/** The day a moment falls on, "2026-12-25", on a clock. */
export function dayOf(at: Date | string, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(at));
  const get = (type: string) => parts.find((p) => p.type === type)!.value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}

export const addDays = (day: string, n: number) => {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
export const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

/** A whole day, in words: "Mon 4 Jan". The year is added when it is not this one's. */
export function dayText(day: string, lang: Lang, today?: string, style: 'short' | 'long' = 'short') {
  const otherYear = today !== undefined && day.slice(0, 4) !== today.slice(0, 4) && Math.abs(daysBetween(today, day)) > 120;
  return dateFormat(lang, {
    timeZone: 'UTC',
    weekday: style === 'long' ? 'long' : 'short',
    day: 'numeric',
    month: style === 'long' ? 'long' : 'short',
    ...(otherYear && { year: 'numeric' as const }),
  }).format(new Date(`${day}T00:00:00Z`));
}

export const timeText = (at: string | Date, lang: Lang, timeZone: string) =>
  dateFormat(lang, { timeZone, hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(at));

export const momentText = (at: string | Date, lang: Lang, timeZone: string) =>
  dateFormat(lang, { timeZone, day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(at));

/** "2026-12" as the month's short name. */
export const monthText = (month: string, lang: Lang, style: 'narrow' | 'short' | 'long' = 'short') =>
  dateFormat(lang, { timeZone: 'UTC', month: style }).format(new Date(`${month}-15T00:00:00Z`));

export const weekdayText = (day: string, lang: Lang) =>
  dateFormat(lang, { timeZone: 'UTC', weekday: 'short' }).format(new Date(`${day}T00:00:00Z`));

export const numberText = (n: number, lang: Lang, digits = 0) =>
  new Intl.NumberFormat(tagOf(lang), { maximumFractionDigits: digits }).format(n);

/** "3 days ago", "in 2 hours": the largest unit that fits. */
export function agoText(at: string | Date, lang: Lang, now = new Date()) {
  const seconds = (new Date(at).getTime() - now.getTime()) / 1000;
  const units: [Intl.RelativeTimeFormatUnit, number][] = [['day', 86_400], ['hour', 3600], ['minute', 60]];
  // Hermes on some phones has no RelativeTimeFormat: the date then says it.
  if (typeof Intl.RelativeTimeFormat !== 'function') return momentText(at, lang, 'UTC');
  const f = new Intl.RelativeTimeFormat(tagOf(lang), { numeric: 'auto' });
  for (const [unit, size] of units) if (Math.abs(seconds) >= size) return f.format(Math.trunc(seconds / size), unit);
  return f.format(0, 'minute');
}

export const addMonths = (month: string, by: number) => {
  const [y, m] = month.split('-').map(Number);
  const total = y * 12 + (m - 1) + by;
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, '0')}`;
};

/** The first letters of a name, for its badge. A title ("Dr") is not a name. */
export const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter((w) => w && !/^(dr|د)\.?$/i.test(w))
    .slice(0, 2)
    .map((w) => [...w][0])
    .join(' ')
    .toUpperCase();
