"use client";

import { Hint } from "@/components/ui/hint";
import { Check, ChevronDown, LogOut, UserCog } from "lucide-react";
import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";
import { localeNames, locales, type Locale } from "@/i18n/config";
import { ThemeControl, type ThemeWords } from "./theme";

export type UserMenuLabels = {
  userMenu: string;
  language: string;
  myPreferences: string;
  signOut: string;
  theme: ThemeWords;
};

/** The same page in another language: the address after the language is kept. */
export function languageHref(pathname: string, other: string, query = "") {
  return `/${other}/${pathname.split("/").slice(2).join("/")}${query}`;
}

/** The languages, each a link to this page in it; the current one marked. */
export function LanguageList({ lang, pathname, label, onPick }: { lang: Locale; pathname: string; label: string; onPick?: () => void }) {
  return (
    <nav aria-label={label}>
      <p className="mb-1 text-meta text-muted">{label}</p>
      <ul className="flex flex-col">
        {locales.map((other) => (
          <li key={other}>
            <Link
              href={languageHref(pathname, other)}
              // Not fetched ahead: a page with an id answered 404 to the
              // prefetch in the other languages.
              prefetch={false}
              lang={other}
              onClick={onPick}
              aria-current={other === lang ? "true" : undefined}
              className="flex min-h-9 items-center gap-2 rounded-control px-2 text-sm hover:bg-hover"
            >
              <span className="min-w-0 flex-1">{localeNames[other]}</span>
              {other === lang && <Check className="size-4 text-accent-text" aria-hidden />}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/**
 * The person's own menu in the top bar (ui-refresh 5.1): who is signed in,
 * the theme, the language, their preferences and signing out, each with
 * its words.
 */
export function UserMenu({
  lang,
  pathname,
  name,
  email,
  labels,
  onSignOut,
  hint,
}: {
  lang: Locale;
  pathname: string;
  name: string;
  email: string;
  labels: UserMenuLabels;
  onSignOut: () => void;
  /** Hover help on the button: what the menu holds. */
  hint?: string;
}) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const panel = useId();

  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        button.current?.focus();
      }
    };
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("mousedown", away);
      document.removeEventListener("keydown", key);
    };
  }, [open]);

  const initial = [...name.trim()][0] ?? "?";
  return (
    <div
      ref={box}
      className="relative"
      // Tabbed out of it: it closes, and does not stay over the page.
      onBlur={(e) => {
        if (open && e.relatedTarget instanceof Node && !e.currentTarget.contains(e.relatedTarget)) setOpen(false);
      }}
    >
      <Hint text={hint ?? ""} title={labels.userMenu} side="below" className="flex">
      <button
        ref={button}
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        aria-controls={open ? panel : undefined}
        className="flex min-h-9 items-center gap-2 rounded-control px-1.5 text-sm text-foreground hover:bg-hover"
      >
        <span className="flex size-7 items-center justify-center rounded-full bg-accent-soft text-sm font-semibold text-accent-text" aria-hidden>
          {initial}
        </span>
        {/* Named by what it shows, the person's name, then what it is. */}
        <span className="max-w-40 truncate max-lg:hidden">{name}</span>
        <span className="sr-only">{labels.userMenu}</span>
        <ChevronDown className="size-4 text-muted" aria-hidden />
      </button>
      </Hint>
      {open && (
        <div id={panel} className="absolute end-0 top-full z-50 mt-2 flex w-72 flex-col gap-3 rounded-panel border border-line bg-raised p-3 shadow-e2">
          <div className="min-w-0 px-1">
            <p className="truncate font-medium">{name}</p>
            <p className="truncate text-meta text-muted">
              <bdi dir="ltr">{email}</bdi>
            </p>
          </div>
          <div className="border-t border-line pt-3">
            <ThemeControl t={labels.theme} compact />
          </div>
          <div className="border-t border-line pt-3">
            <LanguageList lang={lang} pathname={pathname} label={labels.language} onPick={() => setOpen(false)} />
          </div>
          <div className="flex flex-col border-t border-line pt-2">
            <Link
              href={`/${lang}/notifications/preferences`}
              onClick={() => setOpen(false)}
              className="flex min-h-9 items-center gap-2 rounded-control px-2 text-sm hover:bg-hover"
            >
              <UserCog className="size-4 text-muted" aria-hidden />
              {labels.myPreferences}
            </Link>
            <button
              type="button"
              onClick={onSignOut}
              className="flex min-h-9 items-center gap-2 rounded-control px-2 text-start text-sm hover:bg-hover"
            >
              <LogOut className="size-4 text-muted rtl:-scale-x-100" aria-hidden />
              {labels.signOut}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
