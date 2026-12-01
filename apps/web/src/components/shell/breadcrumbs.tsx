import { ChevronLeft, ChevronRight } from "lucide-react";
import Link from "next/link";
import type { NavGroupKey, NavItem, NavItemKey } from "@/config/navigation";
import { activeItem } from "./sidebar";
import { useExtras } from "./trail";

type Section = { key: NavGroupKey; items: NavItem[] };

/**
 * Where the page sits, above its title (ui-refresh 5.1): the module, then
 * the part of it the page is under, each a link back. Only below a
 * module's first level. A record page adds what it sits under and its own
 * reference, the last step, which is not a link. A part named as its
 * module ("Incidents" under "Incidents") is said once. On a phone, one
 * link back to the nearest.
 */
export function Breadcrumbs({
  lang,
  pathname,
  sections,
  label,
  groups,
  items,
}: {
  lang: string;
  pathname: string;
  sections: Section[];
  label: string;
  groups: Record<NavGroupKey, string>;
  items: Record<NavItemKey, string>;
}) {
  const extra = useExtras(pathname);
  const current = activeItem(lang, pathname, sections.flatMap((s) => s.items));
  const section = sections.find((s) => current && s.items.includes(current));
  if (!current || !section) return null;
  const first = section.items[0];
  const deeper = pathname !== `/${lang}${current.href}`;
  const crumbs: { href?: string; text: string }[] = [];
  if (current !== first || deeper) crumbs.push({ href: first.href, text: groups[section.key] });
  if (
    deeper &&
    (current !== first || section.items.length > 1) &&
    items[current.key] !== groups[section.key]
  )
    crumbs.push({ href: current.href, text: items[current.key] });
  if (deeper) crumbs.push(...extra.crumbs);
  if (crumbs.length === 0) return null;
  const last = [...crumbs].reverse().find((c) => c.href && `/${lang}${c.href}` !== pathname);
  return (
    <nav aria-label={label} className="mb-3 text-meta print:hidden">
      <ol className="flex flex-wrap items-center gap-1 text-muted max-sm:hidden">
        {crumbs.map((c, i) => (
          <li key={`${c.href ?? ""}${i}`} className="flex min-w-0 items-center gap-1">
            {i > 0 && <ChevronRight className="size-3.5 shrink-0 rtl:-scale-x-100" aria-hidden />}
            {c.href ? (
              <Link href={`/${lang}${c.href}`} className="rounded-sm hover:text-foreground hover:underline">
                <bdi>{c.text}</bdi>
              </Link>
            ) : (
              // The page itself: a reference keeps its own direction.
              <span aria-current="page" className="truncate text-foreground">
                <bdi dir="auto">{c.text}</bdi>
              </span>
            )}
          </li>
        ))}
      </ol>
      {last?.href && (
        <Link href={`/${lang}${last.href}`} className="inline-flex items-center gap-1 text-muted hover:text-foreground sm:hidden">
          <ChevronLeft className="size-4 shrink-0 rtl:-scale-x-100" aria-hidden />
          <bdi>{last.text}</bdi>
        </Link>
      )}
    </nav>
  );
}
