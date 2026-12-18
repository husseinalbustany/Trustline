import { ChevronDown, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { focusBack } from "@/components/ui/focus-back";
import { Badge } from "@/components/ui/badge";
import { Hint } from "@/components/ui/hint";
import type { HospitalLook } from "@/lib/identity";
import { SectionFlyout } from "./section-flyout";
import {
  navigation,
  type NavGroupKey,
  type NavItem,
  type NavItemKey,
} from "@/config/navigation";
import { moduleOn } from "@/config/modules";
import type { Locale } from "@/i18n/config";
import { fill } from "@/lib/format";
import { groupCount, type NavCount } from "@/lib/waiting";

export type SidebarLabels = {
  appName: string;
  navigation: string;
  closeMenu: string;
  phase2: string;
  /** "{count} waiting for you", read beside a menu item's count. */
  waiting: string;
  waitingUrgent: string;
  /** "Open or close {section}", for the chevron beside a section. */
  toggleSection: string;
  groups: Record<NavGroupKey, string>;
  items: Record<NavItemKey, string>;
  /** Hover help: what each section and page holds (hospital-looks.md). */
  hints: { groups: Record<NavGroupKey, string>; items: Record<NavItemKey, string> };
  /** Hover help on the top bar's buttons, and on a section's button. */
  barHints: { search: string; reportIncident: string; notifications: string; account: string; more: string };
};

// Paths that belong to a menu item without being under its own path.
const alsoActive: Partial<Record<NavItemKey, string>> = {
  users: "/admin/roles",
};

const OPEN_KEY = "trustline.nav.open";

/** The sections left open, as the person left them, in this browser. */
function readOpen(): NavGroupKey[] {
  try {
    const raw = JSON.parse(localStorage.getItem(OPEN_KEY) ?? "[]");
    return Array.isArray(raw) ? raw.filter((x): x is NavGroupKey => typeof x === "string") : [];
  } catch {
    return [];
  }
}

/** The sections a person may see, each with the items they may see. */
export function visibleSections({
  permissions,
  modules,
  only,
}: {
  permissions: string[];
  modules: string[];
  only?: string[];
}) {
  return navigation
    .map((group) => ({
      ...group,
      items: group.items.filter(
        (item) =>
          (!only || only.includes(item.key)) &&
          moduleOn(modules, item.module ?? "core") &&
          (!item.permissions || item.permissions.some((p) => permissions.includes(p))),
      ),
    }))
    .filter((group) => group.items.length > 0);
}

/** The menu item a page belongs to: the one with the longest address it is under. */
export function activeItem(lang: string, pathname: string, items: NavItem[]): NavItem | null {
  const under = (href: string) => {
    const full = `/${lang}${href}`;
    return pathname === full || pathname.startsWith(`${full}/`);
  };
  let best: NavItem | null = null;
  for (const item of items) {
    const hit = under(item.href) || (alsoActive[item.key] ? under(alsoActive[item.key]!) : false);
    if (hit && (!best || item.href.length > best.href.length)) best = item;
  }
  return best;
}

/**
 * How many things wait on the person behind a menu item: a small count,
 * red when any of them is late. Its sentence is read, not the bare number.
 */
export function CountPill({ value, labels }: { value: NavCount; labels: SidebarLabels }) {
  const text = value.count > 99 ? "99+" : String(value.count);
  return (
    <span
      className={`inline-flex min-w-5 shrink-0 items-center justify-center rounded-full px-1.5 text-micro font-semibold tabular-nums ${
        value.urgent ? "bg-critical text-critical-fg" : "bg-nav-icon text-nav"
      }`}
    >
      <span aria-hidden dir="ltr">
        {text}
      </span>
      <span className="sr-only">{fill(value.urgent ? labels.waitingUrgent : labels.waiting, { count: text })}</span>
    </span>
  );
}

/**
 * The sidebar (ui-refresh 5.1): six or seven sections, each a module with
 * its parts. Only the section holding the current page is open unless the
 * person opened others; a section's name goes to its first page, the
 * chevron beside it opens or closes it without leaving the page.
 */
export function Sidebar({
  lang,
  pathname,
  labels,
  open,
  onClose,
  organization,
  footer,
  permissions,
  modules,
  only,
  counts = {},
  look = "calm",
}: {
  /**
   * The hospital's look (hospital-looks.md): calm draws this menu down the
   * side; night draws a slim column of icons; bright draws none on a wide
   * screen, its menu runs across the top (top-nav.tsx). Below the desktop
   * width every look opens this one as a drawer.
   */
  look?: HospitalLook;
  lang: Locale;
  pathname: string;
  labels: SidebarLabels;
  /** The signed-in user's hospital, shown under the product name. */
  organization: string;
  permissions: string[];
  /** The modules the client has: the items of the others are left out. */
  modules: string[];
  /** Whether the drawer is open on small screens. Always shown on large ones. */
  open: boolean;
  onClose: () => void;
  /** Under the menu in the drawer: theme, language, preferences, sign-out. */
  footer?: ReactNode;
  /** When set, only these items (the exit window: the data export). */
  only?: string[];
  /** What waits on the person, beside the items that open it. */
  counts?: Partial<Record<NavItemKey, NavCount>>;
}) {
  const sections = visibleSections({ permissions, modules, only });
  const current = activeItem(lang, pathname, sections.flatMap((s) => s.items));
  const currentSection = sections.find((s) => current && s.items.includes(current))?.key ?? null;
  const [opened, setOpened] = useState<NavGroupKey[]>(readOpen);
  const isOpen = (key: NavGroupKey) => key === currentSection || opened.includes(key);
  const toggle = (key: NavGroupKey) => {
    const next = isOpen(key) ? opened.filter((k) => k !== key) : [...opened, key];
    setOpened(next);
    try {
      localStorage.setItem(OPEN_KEY, JSON.stringify(next));
    } catch {
      // Not kept: the sidebar still works for this page.
    }
  };
  // Someone who manages roles but not users starts on Roles.
  const hrefOf = (item: NavItem) =>
    item.key === "users" && !permissions.includes("users.manage") ? "/admin/roles" : item.href;

  // Below the desktop width the menu is a modal drawer: a native <dialog>,
  // so focus goes in and stays in, the page behind cannot be reached, and
  // Escape closes it. Focus starts on Close and goes back to what opened it.
  const drawer = useRef<HTMLDialogElement>(null);
  const closer = useRef<HTMLButtonElement>(null);
  const opener = useRef<Element | null>(null);
  useEffect(() => {
    const d = drawer.current;
    if (!d) return;
    if (open && !d.open) {
      opener.current = document.activeElement;
      d.showModal();
      closer.current?.focus();
    } else if (!open && d.open) {
      d.close();
    }
  }, [open]);
  // Widened to the desktop layout while open: the sidebar is there, the drawer goes.
  useEffect(() => {
    if (!open) return;
    const wide = window.matchMedia("(min-width: 64rem)");
    const leave = () => wide.matches && onClose();
    wide.addEventListener("change", leave);
    return () => wide.removeEventListener("change", leave);
  }, [open, onClose]);

  const content = (inDrawer: boolean) => (
    <>
        <div className="flex h-14 shrink-0 items-center justify-between px-4">
          <Link href={`/${lang}/dashboard`} onClick={onClose} className="flex items-center gap-2 font-semibold tracking-tight text-nav-strong">
            <span className="flex size-7 items-center justify-center rounded-md bg-accent text-sm text-accent-fg" aria-hidden>
              T
            </span>
            {labels.appName}
          </Link>
          <button
            type="button"
            ref={inDrawer ? closer : undefined}
            onClick={onClose}
            aria-label={labels.closeMenu}
            className="rounded-md p-2 text-nav-muted hover:bg-nav-hover hover:text-nav-strong lg:hidden"
          >
            <X className="size-5" aria-hidden />
          </button>
        </div>

        <nav aria-label={labels.navigation} className="flex-1 overflow-y-auto px-3 pb-6">
          <p className="truncate px-2 pt-1 pb-2 text-meta text-nav-muted">{organization}</p>
          <ul className="flex flex-col gap-0.5">
            {sections.map((section) => {
              const Icon = section.icon;
              const first = section.items[0];
              const here = section.key === currentSection;
              const single = section.items.length === 1;
              const expanded = isOpen(section.key);
              const name = labels.groups[section.key];
              return (
                <li key={section.key}>
                  <div className="flex items-center gap-0.5">
                    <Hint
                      text={single ? labels.hints.items[first.key] : labels.hints.groups[section.key]}
                      title={name}
                      side="end"
                      className="flex min-w-0 flex-1"
                    >
                      <Link
                        href={`/${lang}${hrefOf(first)}`}
                        onClick={onClose}
                        aria-current={single && here ? "page" : undefined}
                        className={`flex min-h-10 min-w-0 flex-1 items-center gap-3 rounded-control border-s-[3px] px-2 text-sm ${
                          single && here
                            ? "border-nav-icon bg-nav-active font-semibold text-nav-strong"
                            : here
                              ? "border-transparent font-semibold text-nav-strong hover:bg-nav-hover"
                              : "border-transparent text-nav-fg hover:bg-nav-hover hover:text-nav-strong"
                        }`}
                      >
                        <Icon className={`size-4 shrink-0 ${here ? "text-nav-icon" : "text-nav-muted"}`} aria-hidden />
                        <span className="min-w-0 flex-1 truncate">{name}</span>
                        {single && first.phase === 2 && <Badge>{labels.phase2}</Badge>}
                        {/* One item: its own count. A closed section: the sum of its items'. */}
                        {(() => {
                          const value = single ? (counts[first.key] ?? null) : expanded ? null : groupCount(section.items, counts);
                          return value && <CountPill value={value} labels={labels} />;
                        })()}
                      </Link>
                    </Hint>
                    {!single && (
                      <button
                        type="button"
                        onClick={() => toggle(section.key)}
                        aria-expanded={expanded}
                        aria-label={labels.toggleSection.replace("{section}", name)}
                        className="flex size-10 shrink-0 items-center justify-center rounded-control text-nav-muted hover:bg-nav-hover hover:text-nav-strong"
                      >
                        <ChevronDown
                          className={`size-4 transition-transform duration-[var(--motion-fast)] ${expanded ? "" : "-rotate-90 rtl:rotate-90"}`}
                          aria-hidden
                        />
                      </button>
                    )}
                  </div>
                  {!single && expanded && (
                    <ul className="ms-[1.15rem] mt-0.5 mb-1 flex flex-col gap-0.5 border-s border-nav-line ps-2">
                      {section.items.map((item) => {
                        const active = item === current;
                        return (
                          <li key={item.key}>
                            <Hint text={labels.hints.items[item.key]} title={labels.items[item.key]} side="end" className="flex">
                              <Link
                                href={`/${lang}${hrefOf(item)}`}
                                onClick={onClose}
                                aria-current={active ? "page" : undefined}
                                className={`flex min-h-9 w-full items-center gap-2 rounded-control border-s-[3px] px-2 text-sm ${
                                  active
                                    ? "border-nav-icon bg-nav-active font-medium text-nav-strong"
                                    : "border-transparent text-nav-fg hover:bg-nav-hover hover:text-nav-strong"
                                }`}
                              >
                                <span className="min-w-0 flex-1 truncate">{labels.items[item.key]}</span>
                                {item.phase === 2 && <Badge>{labels.phase2}</Badge>}
                                {counts[item.key] && <CountPill value={counts[item.key]!} labels={labels} />}
                              </Link>
                            </Hint>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </li>
              );
            })}
          </ul>
        </nav>
        {/* The person's own settings, on the page's own colours whatever the menu's. */}
        {footer && <div className="shrink-0 border-t border-line bg-panel px-3 py-3 text-foreground lg:hidden">{footer}</div>}
    </>
  );

  /*
   * The night look's slim column (hospital-looks.md): each section an icon
   * with a short word; one page opens at once, several open their list
   * beside it.
   */
  const rail = (
    <nav aria-label={labels.navigation} className="flex flex-1 flex-col items-center gap-1 overflow-y-auto px-2 pb-4">
      {sections.map((section) => {
        const Icon = section.icon;
        const first = section.items[0];
        const here = section.key === currentSection;
        const single = section.items.length === 1;
        const name = labels.groups[section.key];
        const count = single ? (counts[first.key] ?? null) : groupCount(section.items, counts);
        const cls = `relative flex w-[4.25rem] flex-col items-center gap-1 rounded-control px-1 py-2 text-[0.6875rem] leading-tight font-semibold ${
          here ? "bg-nav-active text-nav-strong" : "text-nav-fg hover:bg-nav-hover hover:text-nav-strong"
        }`;
        const face = (
          <>
            <Icon className="size-5 shrink-0" aria-hidden />
            <span className="w-full truncate text-center">{name}</span>
            {count && (
              <span className="absolute end-1 top-1">
                <CountPill value={count} labels={labels} />
              </span>
            )}
          </>
        );
        if (single) {
          return (
            <Hint key={section.key} text={labels.hints.items[first.key]} title={name} side="end" className="flex">
              <Link href={`/${lang}${hrefOf(first)}`} aria-current={here ? "page" : undefined} className={cls}>
                {face}
              </Link>
            </Hint>
          );
        }
        return (
          <SectionFlyout
            key={section.key}
            label={name}
            hint={labels.hints.groups[section.key]}
            side="end"
            current={here}
            className={cls}
            items={section.items.map((item) => ({
              key: item.key,
              href: `/${lang}${hrefOf(item)}`,
              label: labels.items[item.key],
              hint: labels.hints.items[item.key],
              active: item === current,
              extra: (
                <>
                  {item.phase === 2 && <Badge>{labels.phase2}</Badge>}
                  {counts[item.key] && <CountPill value={counts[item.key]!} labels={labels} />}
                </>
              ),
            }))}
          >
            {face}
          </SectionFlyout>
        );
      })}
    </nav>
  );

  return (
    <>
      {look === "calm" && (
        <aside className="hidden w-64 shrink-0 flex-col border-e border-nav-line bg-nav text-nav-fg lg:sticky lg:top-0 lg:flex lg:h-dvh print:hidden!">{content(false)}</aside>
      )}
      {look === "night" && (
        <aside className="hidden w-[5.25rem] shrink-0 flex-col items-center border-e border-nav-line bg-nav text-nav-fg lg:sticky lg:top-0 lg:flex lg:h-dvh print:hidden!">
          <Link
            href={`/${lang}/dashboard`}
            aria-label={`${labels.appName}, ${organization}`}
            className="mt-3 mb-3 flex size-10 shrink-0 items-center justify-center rounded-control bg-accent text-base font-semibold text-accent-fg"
          >
            <span aria-hidden>T</span>
          </Link>
          {rail}
        </aside>
      )}
      <dialog
        ref={drawer}
        aria-label={labels.navigation}
        onCancel={(e) => {
          e.preventDefault();
          onClose();
        }}
        onClose={() => focusBack(opener.current)}
        onClick={(e) => {
          if (e.target === drawer.current) onClose();
        }}
        className="ms-0 me-auto my-0 h-dvh max-h-dvh w-72 max-w-[85vw] border-e border-nav-line bg-nav p-0 text-nav-fg shadow-e3 backdrop:bg-scrim lg:hidden print:hidden!"
      >
        {open && <div className="flex h-full flex-col">{content(true)}</div>}
      </dialog>
    </>
  );
}
