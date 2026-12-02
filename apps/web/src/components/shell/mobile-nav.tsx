import { Bell, Home, Menu, Plus } from "lucide-react";
import Link from "next/link";

export type MobileNavLabels = {
  mobileNav: string;
  home: string;
  report: string;
  notifications: string;
  menu: string;
};

/**
 * The phone's bottom bar (ui-refresh 5.1): Home, Report (the main job of a
 * phone, in the centre), Notifications with the count, and Menu, which
 * opens the full drawer. Each target is at least 44 pixels.
 */
export function MobileNav({
  lang,
  pathname,
  labels,
  unread,
  unreadText,
  bellLabel,
  canReport,
  onMenu,
}: {
  lang: string;
  pathname: string;
  labels: MobileNavLabels;
  unread: number | null;
  unreadText: string;
  bellLabel: string;
  canReport: boolean;
  onMenu: () => void;
}) {
  const item = "flex min-h-14 flex-1 flex-col items-center justify-center gap-0.5 text-micro";
  const here = (path: string) => pathname === `/${lang}${path}`;
  return (
    <nav
      aria-label={labels.mobileNav}
      data-bar="bottom"
      className="fixed inset-x-0 bottom-0 z-30 flex border-t border-line bg-panel pb-[env(safe-area-inset-bottom)] shadow-e2 lg:hidden print:hidden"
    >
      <Link href={`/${lang}/dashboard`} aria-current={here("/dashboard") ? "page" : undefined} className={`${item} ${here("/dashboard") ? "text-accent-text" : "text-muted"}`}>
        <Home className="size-5" aria-hidden />
        {labels.home}
      </Link>
      {canReport && (
        <Link href={`/${lang}/incidents/new`} aria-current={here("/incidents/new") ? "page" : undefined} className={`${item} text-foreground`}>
          <span className="flex size-9 items-center justify-center rounded-full bg-accent text-accent-fg" aria-hidden>
            <Plus className="size-5" />
          </span>
          {labels.report}
        </Link>
      )}
      <Link
        href={`/${lang}/notifications`}
        aria-label={bellLabel}
        aria-current={here("/notifications") ? "page" : undefined}
        className={`${item} relative ${here("/notifications") ? "text-accent-text" : "text-muted"}`}
      >
        <span className="relative">
          <Bell className="size-5" aria-hidden />
          {!!unread && (
            // The count is drawn, not written: the link is named by its
            // label, which already says how many are unread.
            <span
              aria-hidden
              dir="ltr"
              data-count={unreadText}
              className="absolute -end-2 -top-1.5 min-w-4 rounded-full bg-critical px-1 text-center text-micro leading-4 font-semibold text-critical-fg tabular-nums after:content-[attr(data-count)]"
            />
          )}
        </span>
        <span>{labels.notifications}</span>
      </Link>
      <button type="button" onClick={onMenu} className={`${item} text-muted`}>
        <Menu className="size-5" aria-hidden />
        {labels.menu}
      </button>
    </nav>
  );
}
