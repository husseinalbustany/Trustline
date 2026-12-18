"use client";

import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Hint } from "@/components/ui/hint";
import type { NavItem, NavItemKey } from "@/config/navigation";
import type { Locale } from "@/i18n/config";
import { groupCount, type NavCount } from "@/lib/waiting";
import { SectionFlyout } from "./section-flyout";
import { activeItem, CountPill, visibleSections, type SidebarLabels } from "./sidebar";

/**
 * The bright look's menu (docs/specs/hospital-looks.md): the sections in a
 * row across the top, on a wide screen only. A section of one page is a
 * link; a section of several opens their list below it. The current
 * section is underlined. Below the desktop width the drawer serves, as in
 * every look.
 */
export function TopNav({
  lang,
  pathname,
  labels,
  permissions,
  modules,
  only,
  counts = {},
}: {
  lang: Locale;
  pathname: string;
  labels: SidebarLabels;
  permissions: string[];
  modules: string[];
  only?: string[];
  counts?: Partial<Record<NavItemKey, NavCount>>;
}) {
  const sections = visibleSections({ permissions, modules, only });
  const current = activeItem(lang, pathname, sections.flatMap((s) => s.items));
  const currentSection = sections.find((s) => current && s.items.includes(current))?.key ?? null;
  const hrefOf = (item: NavItem) =>
    item.key === "users" && !permissions.includes("users.manage") ? "/admin/roles" : item.href;

  return (
    <nav
      aria-label={labels.navigation}
      className="hidden min-h-12 items-stretch gap-1 overflow-x-auto border-b border-nav-line bg-nav px-6 lg:flex print:hidden"
    >
      {sections.map((section) => {
        const first = section.items[0];
        const here = section.key === currentSection;
        const single = section.items.length === 1;
        const name = labels.groups[section.key];
        const count = single ? (counts[first.key] ?? null) : groupCount(section.items, counts);
        const cls = `inline-flex min-h-12 items-center gap-2 border-b-[2.5px] px-3 text-sm whitespace-nowrap ${
          here ? "border-nav-icon font-semibold text-nav-strong" : "border-transparent font-medium text-nav-fg hover:text-nav-strong"
        }`;
        const face = (
          <>
            <span>{name}</span>
            {count && <CountPill value={count} labels={labels} />}
          </>
        );
        if (single) {
          return (
            <Hint key={section.key} text={labels.hints.items[first.key]} title={name} side="below" className="flex">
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
            side="below"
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
}
