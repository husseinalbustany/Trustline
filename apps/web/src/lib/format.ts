import { usableZone, type TimeZone } from "./time-zone";

/**
 * Dates and numbers in the reader's language, always with Western digits
 * (0-9), which is what clinical staff here read in every language.
 */
const withWesternDigits = (lang: string) =>
  new Intl.Locale(lang, { numberingSystem: "latn" }).toString();

/**
 * Dates and times in the reader's language, on the clock of `timeZone`: the
 * hospital's for everything its staff see, `deviceTime` for the pages that
 * belong to no hospital's staff. It is asked for every time, so that no
 * screen falls back to the browser's zone by forgetting it.
 */
export const dateTimeFormat = (
  lang: string,
  timeZone: TimeZone,
  options: Intl.DateTimeFormatOptions = {
    dateStyle: "medium",
    timeStyle: "short",
  },
) =>
  new Intl.DateTimeFormat(withWesternDigits(lang), {
    ...options,
    timeZone: usableZone(timeZone),
  });

/**
 * A moment the API sent, as a date, or null when there is none or it cannot
 * be read: a missing deadline is shown as nothing, never "Invalid Date".
 */
export function momentFrom(iso: string | null | undefined): Date | null {
  if (!iso) return null;
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? null : date;
}

export const numberFormat = (lang: string) =>
  new Intl.NumberFormat(withWesternDigits(lang));

/**
 * A counted length of time, with its unit in the reader's language and
 * its plural form: "1 day", "36 months", «7 أيام», «36 شهرًا», « 36 mois ».
 * The dictionary writes its sentence around the whole phrase.
 */
export function durationFormat(lang: string) {
  const formats = {
    minute: new Intl.NumberFormat(withWesternDigits(lang), {
      style: "unit",
      unit: "minute",
      unitDisplay: "long",
    }),
    hour: new Intl.NumberFormat(withWesternDigits(lang), {
      style: "unit",
      unit: "hour",
      unitDisplay: "long",
    }),
    day: new Intl.NumberFormat(withWesternDigits(lang), {
      style: "unit",
      unit: "day",
      unitDisplay: "long",
    }),
    month: new Intl.NumberFormat(withWesternDigits(lang), {
      style: "unit",
      unit: "month",
      unitDisplay: "long",
    }),
  };
  return (count: number, unit: keyof typeof formats) =>
    formats[unit].format(count);
}

/**
 * A language's name as the reader's language writes it inside a sentence:
 * "Arabic", « anglais », «الفرنسية». The buttons that choose a language
 * keep each language's own name (`localeNames`).
 */
export function languageNameIn(lang: string) {
  let names: Intl.DisplayNames | null = null;
  try {
    names = new Intl.DisplayNames([lang], { type: "language" });
  } catch {
    names = null;
  }
  return (locale: string) => {
    try {
      return names?.of(locale) ?? locale;
    } catch {
      return locale;
    }
  };
}

/**
 * Several languages named in one phrase, in the reader's language:
 * "English and Arabic", «الإنجليزية والعربية», « anglais et arabe ».
 */
export function languageListIn(lang: string) {
  const name = languageNameIn(lang);
  const list = new Intl.ListFormat(lang, { type: "conjunction" });
  return (locales: string[]) => list.format(locales.map(name));
}

/**
 * How long ago a moment was, in the reader's words: "3 days ago". Counted in
 * days for the first three months, because that is how a waiting report is
 * talked about; then in months and years. Null for less than a minute ago:
 * the dictionary has its own words for "just now".
 */
export function timeAgoFormat(lang: string) {
  const counted = new Intl.RelativeTimeFormat(withWesternDigits(lang), {
    numeric: "always",
  });
  return (then: Date, now: Date) => {
    const minutes = Math.floor((now.getTime() - then.getTime()) / 60_000);
    if (minutes < 1) return null;
    if (minutes < 60) return counted.format(-minutes, "minute");
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return counted.format(-hours, "hour");
    const days = Math.floor(hours / 24);
    if (days < 90) return counted.format(-days, "day");
    return days < 730
      ? counted.format(-Math.floor(days / 30), "month")
      : counted.format(-Math.floor(days / 365), "year");
  };
}

/**
 * How far away a deadline is, in the reader's words, either side of it:
 * "in 5 hours", "2 days ago". The whole phrase comes from `Intl`, which
 * knows each language's plural forms (Arabic has six); the dictionary
 * writes its sentence around the phrase. Counted in minutes for the first
 * hour, in hours for the first two days, then in days, and always rounded
 * towards the deadline: "in 5 hours" means at least five.
 */
export function deadlineFormat(lang: string) {
  const counted = new Intl.RelativeTimeFormat(withWesternDigits(lang), {
    numeric: "always",
  });
  return (due: Date, now: Date) => {
    const late = due.getTime() < now.getTime();
    const sign = late ? -1 : 1;
    // Never "in 0 minutes": the last minute is still a minute.
    const minutes = Math.max(
      1,
      Math.floor(Math.abs(due.getTime() - now.getTime()) / 60_000),
    );
    if (minutes < 60) return counted.format(sign * minutes, "minute");
    const hours = Math.floor(minutes / 60);
    if (hours < 48) return counted.format(sign * hours, "hour");
    return counted.format(sign * Math.floor(hours / 24), "day");
  };
}

/**
 * How long until a deadline, or since it, in as few signs as the reader's
 * language allows: "5h", "3d", «5 س», « 3j », and months once days no longer
 * say anything: "29 mths". For the middle of a ring,
 * with a word under it that says which of the two it is.
 */
export function shortSpanFormat(lang: string) {
  const format = (count: number, unit: "minute" | "hour" | "day") =>
    new Intl.NumberFormat(withWesternDigits(lang), { style: "unit", unit, unitDisplay: "narrow" }).format(count);
  return (due: Date, now: Date) => {
    const minutes = Math.max(1, Math.floor(Math.abs(due.getTime() - now.getTime()) / 60_000));
    if (minutes < 60) return format(minutes, "minute");
    const hours = Math.floor(minutes / 60);
    const days = Math.floor(hours / 24);
    if (hours < 48) return format(hours, "hour");
    // A narrow month is written like a minute: the longer form says which.
    return days < 100
      ? format(days, "day")
      : new Intl.NumberFormat(withWesternDigits(lang), { style: "unit", unit: "month", unitDisplay: "short" }).format(Math.floor(days / 30.44));
  };
}

/** A whole percentage as the reader's language writes it: "83%", "83 %". */
export const percentFormat = (lang: string) => {
  const percent = new Intl.NumberFormat(withWesternDigits(lang), {
    style: "percent",
    maximumFractionDigits: 0,
  });
  return (wholePercentage: number) => percent.format(wholePercentage / 100);
};

/** A measured share as the API gives it, to one decimal: "94.6%". Rounded further, a share just under its target would read as the target. */
export const shareFormat = (lang: string) => {
  const share = new Intl.NumberFormat(withWesternDigits(lang), { style: "percent", maximumFractionDigits: 1 });
  return (outOf100: number) => share.format(outOf100 / 100);
};

/**
 * The time on the clock a number of seconds from now, as the reader's
 * language writes it: "14:32", "2:32 PM". Rounded up to the minute, so
 * "after 14:32" is never too early. A clock time and not "in 12 minutes":
 * it needs no plural form, and cannot be read as "during".
 *
 * On the clock of `timeZone`, asked for every time as `dateTimeFormat`
 * asks for it: the organization's whenever the page knows it, so the time
 * agrees with the page's note on which clock its times are on, and
 * `deviceTime` on a page that does not know it yet (and says nothing
 * about clocks).
 *
 * `withDay` is for a wait that can run past midnight (a limit counted over
 * a day): the time is then given with its day of the week when it is not
 * today on that clock, "Thursday 14:32", so "after 14:32" is not read as
 * this afternoon.
 */
export function clockTimeIn(
  lang: string,
  timeZone: TimeZone,
  options: { withDay?: boolean } = {},
) {
  const at = clockTimeAt(lang, timeZone, options);
  return (seconds: number) => at(new Date(Date.now() + seconds * 1000));
}

/**
 * The same, for a moment already worked out: one kept on a page that is
 * drawn again later, which must not move forward each time it is.
 */
export function clockTimeAt(
  lang: string,
  timeZone: TimeZone,
  { withDay = false } = {},
) {
  const hour = { hour: "numeric", minute: "2-digit" } as const;
  const clock = dateTimeFormat(lang, timeZone, hour);
  const dayAndClock = dateTimeFormat(lang, timeZone, {
    weekday: "long",
    ...hour,
  });
  const day = dateTimeFormat("en", timeZone, { dateStyle: "short" });
  return (moment: Date) => {
    const then = new Date(Math.ceil(moment.getTime() / 60_000) * 60_000);
    const today = day.format(then) === day.format(new Date());
    return (withDay && !today ? dayAndClock : clock).format(then);
  };
}

/**
 * A length of time as a clock figure, the same in every language: 96 seconds
 * is `1:36` in minutes, and from an hour up `1:05` in hours. The dictionary
 * names the unit beside it ("1:36 min").
 */
export function clockOf(totalSeconds: number): {
  unit: "minutes" | "hours";
  time: string;
} {
  const total = Math.max(0, Math.round(totalSeconds));
  const two = (n: number) => String(n).padStart(2, "0");
  return total < 3600
    ? { unit: "minutes", time: `${Math.floor(total / 60)}:${two(total % 60)}` }
    : {
        unit: "hours",
        time: `${Math.floor(total / 3600)}:${two(Math.floor((total % 3600) / 60))}`,
      };
}

/**
 * Puts values into a sentence from the dictionary: "Page {page} of {pages}".
 * Each value is wrapped in a bidi isolate (U+2068 … U+2069), so a name or a
 * date written in the other direction cannot reorder the text around it.
 */
export const fill = (text: string, values: Record<string, string | number>) =>
  text.replace(/\{(\w+)\}/g, (whole, key: string) =>
    key in values ? `\u2068${unbroken(values[key])}\u2069` : whole,
  );

/** A record's reference: INC-2026-00005, CMT-2026-00012. */
const REFERENCE = /^[A-Z]{2,4}-\d{4}-\d{3,6}$/;

/**
 * A reference is one piece: a line never breaks at its hyphens ("INC-2026-"
 * at the end of one line and "00005" on the next). In running text that is
 * done with a word joiner (U+2060) after each hyphen: nothing is seen, the
 * hyphens stay the ones typed, and the browser has no place to break.
 * Anything else is returned as it is. `typedText` takes the joiners out of
 * what someone pastes back into a box.
 */
export const unbroken = (value: string | number): string | number =>
  typeof value === "string" && REFERENCE.test(value) ? value.replace(/-/g, "-\u2060") : value;

/**
 * What someone typed or pasted, without the marks this app puts around
 * values in its sentences (isolates, word joiners, direction marks): a
 * reference copied from a sentence then finds its record.
 */
export const typedText = (text: string) => text.replace(/[\u2060\u2066-\u2069\u200e\u200f\u202a-\u202e]/g, "").trim();

/**
 * A calendar day the API sent as "2026-11-27", in the reader's words. A
 * day is not a moment: it is shown as it is, on no clock.
 */
export function dayFormat(lang: string) {
  const days = dateTimeFormat(lang, "UTC", { dateStyle: "medium" });
  return (day: string | null | undefined): string | null => {
    if (!day || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
    const date = new Date(`${day}T00:00:00Z`);
    return Number.isNaN(date.getTime()) ? null : days.format(date);
  };
}

/**
 * The dictionary's form of a sentence for a count, chosen by the reader's
 * language's plural rules: English uses "one" and "other", Arabic also
 * "two", "few" (3 to 10) and "many" (11 to 99). Every dictionary writes
 * the five forms, so no screen asks which language it is in.
 */
export const pluralFormat = (lang: string) => {
  const rules = new Intl.PluralRules(lang);
  return (
    forms: Record<"one" | "two" | "few" | "many" | "other", string>,
    count: number,
  ) => forms[rules.select(count) as keyof typeof forms] ?? forms.other;
};
