"use client";

import { useParams } from "next/navigation";
import { useState } from "react";
import { flushSync } from "react-dom";
import { direction, hasLocale, localeNames } from "@/i18n/config";
import type { Localized } from "@/lib/localized";
import { Field, inputClass } from "./field";
import { OptionalMark } from "./optional-mark";
import { fill } from "@/lib/format";
import { useUiWords } from "./words";

const areaClass =
  "w-full rounded-control border border-line-strong bg-panel px-3 py-2 text-sm font-normal read-only:bg-sunken read-only:text-muted";

/**
 * A text in each language the client works in (ui-refresh 5.4): one field
 * with a tab per language. The reader's language is open; each tab says
 * whether it is filled. "Show all languages" stacks them for someone
 * translating. Every box stays in the form, so what is sent does not
 * change (`name.en`, `name.fr`, …); a problem in a hidden tab opens it.
 */
export function LocalizedField({
  label,
  name,
  locales,
  required,
  value,
  maxLength = 200,
  readOnly = false,
  multiline = false,
  help,
}: {
  label: string;
  name: string;
  /** The client's languages, in its own order. */
  locales: string[];
  /**
   * The language that must be filled in: the client's default; `true` for
   * every one of them; `"any"` for at least one, whichever it is.
   */
  required?: string | true | "any";
  value?: Localized | null;
  maxLength?: number;
  /** Shown and sent as it is, but not editable. */
  readOnly?: boolean;
  /** Several lines each: a note rather than a name. */
  multiline?: boolean;
  help?: string;
}) {
  const w = useUiWords();
  const { lang } = useParams<{ lang?: string }>();
  const [active, setActive] = useState(() => (lang && locales.includes(lang) ? lang : locales[0]));
  const [all, setAll] = useState(false);
  const [filled, setFilled] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(locales.map((l) => [l, !!value?.[l]?.trim()])),
  );
  const nameOf = (l: string) => (hasLocale(l) ? localeNames[l] : l);
  const inLanguage = (l: string) => (w ? fill(w.inLanguage, { label, language: nameOf(l) }) : label);
  const isRequired = (l: string) => required === true || l === required || (required === "any" && locales.length === 1);
  const anyRequired = required !== undefined;
  // "At least one language": while every box is empty, the reader's box
  // carries the message, so the browser stops the form there and says why.
  const reader = lang && locales.includes(lang) ? lang : locales[0];
  const checkAny = (root: HTMLElement | null) => {
    if (required !== "any" || locales.length < 2 || !w || !root) return;
    const boxes = [...root.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(`[name^="${name}."]`)];
    const some = boxes.some((b) => b.value.trim());
    for (const b of boxes) b.setCustomValidity(!some && b.lang === reader ? w.anyLanguageRequired : "");
  };

  // The value is read while the event still names its box: by the time
  // React runs an updater, `currentTarget` may be null.
  const noteFilled = (locale: string, text: string, box: HTMLElement) => {
    checkAny(box.closest<HTMLElement>("[data-localized]"));
    const now = !!text.trim();
    setFilled((f) => (f[locale] === now ? f : { ...f, [locale]: now }));
  };

  const control = (locale: string) =>
    multiline ? (
      <textarea
        name={`${name}.${locale}`}
        required={isRequired(locale)}
        maxLength={maxLength}
        lang={locale}
        dir={direction(locale)}
        rows={3}
        defaultValue={value?.[locale] ?? ""}
        readOnly={readOnly}
        onInput={(e) => noteFilled(locale, e.currentTarget.value, e.currentTarget)}
        className={areaClass}
      />
    ) : (
      <input
        name={`${name}.${locale}`}
        required={isRequired(locale)}
        maxLength={maxLength}
        lang={locale}
        dir={direction(locale)}
        defaultValue={value?.[locale] ?? ""}
        readOnly={readOnly}
        onInput={(e) => noteFilled(locale, e.currentTarget.value, e.currentTarget)}
        className={`${inputClass} read-only:bg-sunken read-only:text-muted`}
      />
    );

  // One language, or no words for the tabs: the plain fields, as before.
  if (locales.length < 2 || !w) {
    return (
      <div className="grid gap-5 sm:grid-cols-2">
        {locales.map((locale) => (
          <Field key={locale} label={locales.length > 1 ? inLanguage(locale) : label} help={help} optional={!anyRequired}>
            {control(locale)}
          </Field>
        ))}
      </div>
    );
  }

  return (
    <div
      data-localized
      ref={checkAny}
      className="flex flex-col gap-1.5 text-sm"
      // A required box left empty in a hidden tab: open that tab before the
      // browser points at it.
      onInvalidCapture={(e) => {
        const box = e.target as HTMLElement;
        // Only for this field's first refused box: the browser points at the first one, so its tab must be the one open.
        if (box !== e.currentTarget.querySelector(":invalid")) return;
        const l = box.getAttribute("lang");
        if (l && !all && l !== active) flushSync(() => setActive(l));
        // The browser checked it while it was hidden and may not have focused it: focus it now it shows.
        requestAnimationFrame(() => {
          if (document.activeElement !== box && box.closest("form")?.querySelector(":invalid") === box) box.focus();
        });
      }}
    >
      <div className="flex flex-wrap items-end justify-between gap-2">
        <span className="font-medium">
          {label}
          {!anyRequired && <OptionalMark />}
        </span>
        <label className="flex items-center gap-2 text-meta text-muted">
          <input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} className="size-4 accent-accent" />
          {w.allLanguages}
        </label>
      </div>
      {help && <span className="text-meta text-muted">{help}</span>}
      {/* Said before sending, not only when the browser refuses it. */}
      {required === "any" && <span className="text-meta text-muted">{w.anyLanguageRequired}</span>}
      {!all && (
        <div role="tablist" aria-label={label} className="flex flex-wrap gap-1">
          {locales.map((locale) => (
            <button
              key={locale}
              type="button"
              role="tab"
              aria-selected={locale === active}
              onClick={() => setActive(locale)}
              className={`inline-flex min-h-8 items-center gap-1.5 rounded-control border px-2.5 text-meta ${
                locale === active ? "border-accent bg-accent-soft font-medium text-accent-text" : "border-line text-muted hover:bg-hover"
              }`}
            >
              <span
                aria-hidden
                className={`size-2 rounded-full ${filled[locale] ? "bg-good" : "border border-line-strong"}`}
              />
              <span lang={locale}>{nameOf(locale)}</span>
              <span className="sr-only">{filled[locale] ? w.filled : w.empty}</span>
            </button>
          ))}
        </div>
      )}
      <div className={all ? "grid gap-4 sm:grid-cols-2" : ""}>
        {locales.map((locale) => (
          <label key={locale} hidden={!all && locale !== active} className="flex flex-col gap-1.5">
            <span className={all ? "text-meta font-medium" : "sr-only"}>{inLanguage(locale)}</span>
            {control(locale)}
          </label>
        ))}
      </div>
    </div>
  );
}
