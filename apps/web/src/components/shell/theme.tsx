"use client";

import { fill } from "@/lib/format";
import { Monitor, Moon, Sun } from "lucide-react";
import { useId, useSyncExternalStore } from "react";
import { THEME_KEY as KEY } from "./theme-script";

/** The three choices: follow the system, or keep one. */
export const themeChoices = ["system", "light", "dark"] as const;
export type ThemeChoice = (typeof themeChoices)[number];

function subscribe(onChange: () => void) {
  const watch = new MutationObserver(onChange);
  watch.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme-choice"] });
  return () => watch.disconnect();
}

const read = (): ThemeChoice => {
  const c = document.documentElement.getAttribute("data-theme-choice");
  return c === "light" || c === "dark" ? c : "system";
};

/**
 * Where a choice is also kept beyond this browser: the signed-in person's
 * account (ui-refresh step 1b), set by the app's frame. The browser copy
 * stays, for a first paint without a flash.
 */
let saveToAccount: ((choice: ThemeChoice) => void) | null = null;
export function keepThemeOnAccount(save: ((choice: ThemeChoice) => void) | null) {
  saveToAccount = save;
}

/** Applies a choice at once, without colours fading one by one, and keeps it. */
export function applyTheme(choice: ThemeChoice, fromAccount = false) {
  const root = document.documentElement;
  try {
    if (choice === "system") localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, choice);
  } catch {
    // Storage refused (a private window): the choice holds for this page.
  }
  root.setAttribute("data-theme-switching", "");
  root.setAttribute("data-theme-choice", choice);
  const dark = choice === "dark" || (choice === "system" && window.matchMedia("(prefers-color-scheme: dark)").matches);
  root.setAttribute("data-theme", dark ? "dark" : "light");
  requestAnimationFrame(() => requestAnimationFrame(() => root.removeAttribute("data-theme-switching")));
  if (!fromAccount) saveToAccount?.(choice);
}

/** The current choice, kept in step with <html>. */
export function useTheme(): [ThemeChoice, (choice: ThemeChoice) => void] {
  const choice = useSyncExternalStore(subscribe, read, () => "system" as ThemeChoice);
  return [choice, (c: ThemeChoice) => applyTheme(c)];
}

/** The choice now in force in this browser. */
export const currentTheme = (): ThemeChoice => read();

export type ThemeWords = { label: string; system: string; light: string; dark: string; current: string };

const icons = { system: Monitor, light: Sun, dark: Moon };

/** System, Light or Dark: a group of three, each with its word. */
export function ThemeControl({ t, compact = false }: { t: ThemeWords; compact?: boolean }) {
  const [choice, choose] = useTheme();
  // A name of its own: the copy in the user menu and the one in the drawer are two groups, not one.
  const group = useId();
  return (
    <fieldset className="flex flex-col gap-1.5">
      <legend className={compact ? "mb-1 text-meta text-muted" : "mb-1.5 text-sm font-medium"}>{t.label}</legend>
      <div className="inline-flex w-fit rounded-control border border-line-strong bg-sunken p-0.5">
        {themeChoices.map((c) => {
          const Icon = icons[c];
          return (
            <label
              key={c}
              className={`inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-md px-3 text-sm whitespace-nowrap has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-focus ${
                choice === c ? "bg-panel font-medium text-foreground shadow-e1" : "text-muted hover:text-foreground"
              }`}
            >
              <input
                type="radio"
                name={group}
                value={c}
                checked={choice === c}
                onChange={() => choose(c)}
                className="sr-only"
              />
              <Icon className="size-4" aria-hidden />
              {t[c]}
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

/**
 * One button for the frames with no menu (sign-in, public pages, the
 * portal): each press moves to the next choice, and its name says which
 * is in force.
 */
export function ThemeQuick({ t }: { t: ThemeWords }) {
  const [choice, choose] = useTheme();
  const Icon = icons[choice];
  const next = themeChoices[(themeChoices.indexOf(choice) + 1) % themeChoices.length];
  return (
    <button
      type="button"
      onClick={() => choose(next)}
      aria-label={fill(t.current, { label: t.label, choice: t[choice] })}
      title={fill(t.current, { label: t.label, choice: t[choice] })}
      className="inline-flex size-9 items-center justify-center rounded-control text-muted hover:bg-hover hover:text-foreground"
    >
      <Icon className="size-4" aria-hidden />
    </button>
  );
}
