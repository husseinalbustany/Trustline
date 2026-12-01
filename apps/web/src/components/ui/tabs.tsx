"use client";

import Link from "next/link";
import type { KeyboardEvent } from "react";

/** On a narrow screen, the current tab in view, once, when the bar appears. */
function currentInView(nav: HTMLElement | null) {
  nav?.querySelector('[aria-current="page"]')?.scrollIntoView({ block: "nearest", inline: "nearest" });
}

/**
 * One style of tab (ui-refresh A18): an underline under the current one.
 * As links between pages, so each tab has its own address. Arrow keys move
 * between them in the reading direction.
 */
export function Tabs({
  label,
  tabs,
  current,
}: {
  label: string;
  tabs: { key: string; href: string; label: string }[];
  current: string;
}) {
  const move = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    const all = [...e.currentTarget.querySelectorAll<HTMLElement>("a")];
    const at = all.indexOf(document.activeElement as HTMLElement);
    if (at < 0) return;
    const rtl = getComputedStyle(e.currentTarget).direction === "rtl";
    const forward = (e.key === "ArrowRight") !== rtl;
    e.preventDefault();
    all[(at + (forward ? 1 : -1) + all.length) % all.length]?.focus();
  };
  return (
    <nav
      aria-label={label}
      onKeyDown={move}
      ref={currentInView}
      className="mt-4 flex gap-1 overflow-x-auto border-b border-line"
    >
      {tabs.map((tab) => (
        <Link
          key={tab.key}
          href={tab.href}
          aria-current={tab.key === current ? "page" : undefined}
          className={`-mb-px border-b-2 px-3 py-2.5 text-sm whitespace-nowrap ${
            tab.key === current ? "border-accent font-medium text-accent-text" : "border-transparent text-muted hover:text-foreground"
          }`}
        >
          {tab.label}
        </Link>
      ))}
    </nav>
  );
}
