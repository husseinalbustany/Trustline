"use client";

import { Bell, Eye, LockKeyhole, Menu, Plus, Presentation, RotateCw, Search } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Banner } from "@/components/ui/banner";
import { ButtonLink } from "@/components/ui/button-link";
import { ToastProvider } from "@/components/ui/toast";
import { UiWordsContext, type UiWords } from "@/components/ui/words";
import type { Locale } from "@/i18n/config";
import { api, statusOf } from "@/lib/api";
import { dayFormat, fill, numberFormat } from "@/lib/format";
import { isReviewer, type Session } from "@/lib/identity";
import { pick } from "@/lib/localized";
import { Breadcrumbs } from "./breadcrumbs";
import { useFocusOnNavigation } from "./focus-on-navigation";
import { useExtras } from "./trail";
import { navCounts, type Waiting } from "@/lib/waiting";
import { CommandPalette, type PaletteLabels } from "./command-palette";
import { MobileNav, type MobileNavLabels } from "./mobile-nav";
import { pageWidth } from "./page-width";
import { LanguageList, UserMenu, type UserMenuLabels } from "./user-menu";
import { applyLook, applyTheme, currentTheme, keepThemeOnAccount, ThemeControl } from "./theme";
import { TopNav } from "./top-nav";
import { Hint } from "@/components/ui/hint";
import {
  can,
  SessionContext,
  SessionRefreshContext,
  UnreadContext,
} from "./session";
import { Sidebar, visibleSections, type SidebarLabels } from "./sidebar";
import {
  hasModule,
  NotInSubscription,
  SubscriptionBanner,
  SubscriptionTextContext,
  type SubscriptionText,
} from "./subscription";
import { features } from "@/config/modules";
import { moduleOfPath } from "@/config/navigation";
import { loadPage, signInFor } from "@/lib/navigate";
import { PROFILE_COOKIE } from "@/i18n/profile";

export type ShellLabels = SidebarLabels & {
  ui: UiWords;
  user: UserMenuLabels;
  palette: PaletteLabels;
  bottom: MobileNavLabels;
  search: string;
  searchShortcut: string;
  breadcrumb: string;
  tryAgain: string;
  signIn: string;
  loadingApp: string;
  skipToContent: string;
  openMenu: string;
  reportIncident: string;
  signOut: string;
  signOutFailed: string;
  sessionError: string;
  language: string;
  notifications: string;
  notificationsUnread: string;
  emailPreferences: string;
  unreadMany: string;
  reviewerTitle: string;
  reviewerHelp: string;
  exitTitle: string;
  exitOnly: string;
  exitLink: string;
  /** Said on every page of a client whose records are invented. */
  demonstration: string;
  subscription: SubscriptionText;
};

/**
 * How often the unread count is asked for again while the page is in view.
 * It is also asked for on every change of page, so this only has to catch
 * what arrives while someone stays on one screen.
 */
const UNREAD_EVERY_MS = 60_000;

export function AppShell({
  lang,
  labels,
  children,
}: {
  lang: Locale;
  labels: ShellLabels;
  children: ReactNode;
}) {
  const pathname = usePathname();
  const phoneBar = useExtras(pathname).bar;
  // A move to another page puts focus on its heading.
  useFocusOnNavigation(pathname);
  const [menuOpen, setMenuOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [session, setSession] = useState<Session | null>(null);
  const [problem, setProblem] = useState<"session" | "signOut" | null>(null);
  const loginPath = `/${lang}/login`;

  // Nothing in the app is shown until the session is confirmed.
  useEffect(() => {
    api<Session>("/auth/me")
      .then((s) => {
        // The words follow the client's industry profile, which the server reads from a cookie.
        // Not yet set to it (a first visit, another client): set it and load the page again,
        // once, so nothing is shown in the other profile's words.
        const profile = s.tenant.industryProfile ?? "healthcare";
        const stored = document.cookie.split("; ").find((c) => c.startsWith(`${PROFILE_COOKIE}=`))?.slice(PROFILE_COOKIE.length + 1);
        if (stored !== profile && (stored !== undefined || profile !== "healthcare")) {
          document.cookie = `${PROFILE_COOKIE}=${profile}; path=/; max-age=31536000; samesite=lax`;
          if (sessionStorage.getItem(PROFILE_COOKIE) !== profile) {
            sessionStorage.setItem(PROFILE_COOKIE, profile);
            loadPage(window.location.href);
            return;
          }
        }
        // The account's theme wins over this browser's, and is copied to it.
        if (s.user.theme && s.user.theme !== currentTheme()) applyTheme(s.user.theme, true);
        setSession(s);
        setProblem(null);
      })
      .catch((err) => {
        setSession(null);
        // A full page load, so nothing of the previous session stays mounted.
        // Signed in again, the user comes back to the page they asked for.
        if (statusOf(err) === 401) loadPage(signInFor(loginPath));
        else setProblem("session");
      });
  }, [loginPath]);

  // After a change to something the session carries. A failure leaves the
  // session as it was: the screen that asked has already saved its change.
  // The same session read again is kept as it was, so nothing is drawn
  // again for nothing.
  const refresh = useCallback(
    () =>
      api<Session>("/auth/me")
        .then((s) =>
          setSession((was) =>
            was && JSON.stringify(was) === JSON.stringify(s) ? was : s,
          ),
        )
        .catch(() => {}),
    [],
  );

  // The unread count on the bell. Only the answer to the latest question is
  // kept: one asked before a notification was marked read may arrive after.
  const [unread, setUnread] = useState<number | null>(null);
  const countAsked = useRef(0);
  const refreshUnread = useCallback(() => {
    const mine = ++countAsked.current;
    return (
      api<{ unread: number }>("/notifications/count")
        .then((counted) => {
          if (mine === countAsked.current) setUnread(counted.unread);
        })
        // The bell keeps what it showed; the next try may do better.
        .catch(() => {})
    );
  }, []);
  const signedIn = !!session;

  // What waits on the person, for the menu's counts (GET /me/waiting):
  // asked with the bell's count, so no more often than it. Until the API
  // answers, or if it cannot, the menu shows no counts.
  const [waiting, setWaiting] = useState<Waiting | null>(null);
  const waitingAsked = useRef(0);
  const refreshWaiting = useCallback(() => {
    const mine = ++waitingAsked.current;
    return api<Waiting>("/me/waiting")
      .then((next) => {
        if (mine === waitingAsked.current) setWaiting(next);
      })
      .catch(() => {});
  }, []);
  const counts = useMemo(() => navCounts(waiting), [waiting]);

  // Counted when the app opens and on every change of page.
  useEffect(() => {
    if (!signedIn) return;
    void refreshUnread();
    void refreshWaiting();
  }, [signedIn, pathname, refreshUnread, refreshWaiting]);

  // The modules and the state of the subscription are read again on every
  // change of page, so a module switched off, or an account made read-only,
  // shows without signing in again.
  const firstPage = useRef(true);
  useEffect(() => {
    if (!signedIn) return;
    if (firstPage.current) {
      firstPage.current = false;
      return;
    }
    void refresh();
  }, [signedIn, pathname, refresh]);

  const subscriptionText = useMemo(
    () => ({ lang, t: labels.subscription }),
    [lang, labels.subscription],
  );

  // And at a modest interval while someone is looking: a tab left in the
  // background asks for nothing, and asks once when it is looked at again.
  useEffect(() => {
    if (!signedIn) return;
    const ask = () => {
      if (document.visibilityState !== "visible") return;
      void refreshUnread();
      void refreshWaiting();
    };
    const timer = setInterval(ask, UNREAD_EVERY_MS);
    document.addEventListener("visibilitychange", ask);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", ask);
    };
  }, [signedIn, refreshUnread, refreshWaiting]);

  const unreadValue = useMemo(
    () => ({ unread, refresh: refreshUnread }),
    [unread, refreshUnread],
  );

  async function signOut() {
    try {
      await api("/auth/logout", { method: "POST" });
    } catch (err) {
      // Still signed in on the server: say so instead of pretending.
      if (statusOf(err) !== 401) return setProblem("signOut");
    }
    // A full page load, so nothing of this session stays mounted.
    loadPage(loginPath);
  }

  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (e: KeyboardEvent) =>
      e.key === "Escape" && setMenuOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [menuOpen]);

  // A theme chosen while signed in is kept on the account too. A failure
  // leaves the choice in this browser, which is what the page shows.
  useEffect(() => {
    if (!signedIn) return;
    keepThemeOnAccount((theme) => void api("/me/theme", { method: "PUT", body: { theme } }).catch(() => {}));
    return () => keepThemeOnAccount(null);
  }, [signedIn]);

  // The hospital's look (hospital-looks.md), as the session gives it: put in
  // force at once, and again whenever an administrator changes it and the
  // session is read again.
  const look = session?.tenant.look ?? "calm";
  useEffect(() => {
    if (signedIn) applyLook(look);
  }, [signedIn, look]);

  // Ctrl+K or ⌘K opens the command palette from anywhere.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  if (!session) {
    return problem === "session" ? (
      // The session could not be read: say so, with a way on.
      <div className="flex min-h-dvh flex-col items-center justify-center gap-4 p-6 text-center">
        <span className="flex size-10 items-center justify-center rounded-lg bg-accent text-lg font-semibold text-accent-fg" aria-hidden>
          T
        </span>
        <p role="alert" className="max-w-md text-sm text-danger">
          {labels.sessionError}
        </p>
        <div className="flex flex-wrap justify-center gap-2">
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="inline-flex min-h-9 items-center gap-2 rounded-control bg-accent px-4 text-sm font-medium text-accent-fg hover:bg-accent-hover"
          >
            <RotateCw className="size-4" aria-hidden />
            {labels.tryAgain}
          </button>
          <Link href={loginPath} className="inline-flex min-h-9 items-center rounded-control border border-line-strong bg-panel px-4 text-sm font-medium hover:bg-hover">
            {labels.signIn}
          </Link>
        </div>
      </div>
    ) : (
      // The frame at once, while the session is read: the page never looks broken.
      <div className="flex min-h-dvh" aria-busy="true">
        <span className="sr-only">{labels.loadingApp}</span>
        <div className="hidden w-64 shrink-0 border-e border-line bg-sunken lg:block" aria-hidden />
        <div className="flex min-w-0 flex-1 flex-col" aria-hidden>
          <div className="h-14 border-b border-line bg-panel" />
          <div className={`mx-auto w-full ${pageWidth.calm} px-4 py-6 sm:px-6 lg:px-8`}>
            <div className="h-8 w-64 max-w-full rounded-control bg-sunken motion-safe:animate-pulse" />
            <div className="mt-6 h-40 rounded-panel border border-line bg-panel" />
          </div>
        </div>
      </div>
    );
  }
  const inLang = (text: Session["user"]["name"]) =>
    pick(text, lang, session.tenant.defaultLocale);

  const notificationsPath = `/${lang}/notifications`;
  const preferencesPath = `/${lang}/notifications/preferences`;
  // A page of a module the client does not have says so, and nothing more:
  // the page itself is not drawn, so it asks the API for nothing.
  const pageModule = moduleOfPath(pathname.slice(`/${lang}`.length) || "/");
  const included = hasModule(session, pageModule);
  const exit = session.tenant.exit ?? null;
  // The first screen, with its ring and lines, runs to the edges of the
  // page and keeps its own margins (docs/specs/ring-and-line.md).
  const edge = pathname === `/${lang}/dashboard` && included && !exit && hasModule(session, "incidents");
  const onExportPage = pathname.startsWith(`/${lang}/admin/data-export`);
  const canReport = !exit && hasModule(session, features.reportButton) && can(session, "incidents.report");
  const sections = visibleSections({
    permissions: session.permissions,
    modules: session.tenant.modules,
    only: exit ? ["dataExport"] : undefined,
  });
  const unreadText = unread && unread > 99 ? labels.unreadMany : numberFormat(lang).format(unread ?? 0);
  const bellLabel = unread
    ? fill(labels.notificationsUnread, {
        count: numberFormat(lang).format(unread),
      })
    : labels.notifications;

  return (
    <UiWordsContext.Provider value={labels.ui}>
    <ToastProvider>
    <SessionContext.Provider value={session}>
      <SessionRefreshContext.Provider value={refresh}>
        <SubscriptionTextContext.Provider value={subscriptionText}>
          <UnreadContext.Provider value={unreadValue}>
            <div className="flex min-h-dvh">
              <a
                href="#main"
                className="sr-only print:hidden focus:not-sr-only focus:fixed focus:start-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-accent focus:px-3 focus:py-2 focus:text-sm focus:text-accent-fg"
              >
                {labels.skipToContent}
              </a>

              <Sidebar
                lang={lang}
                pathname={pathname}
                labels={labels}
                open={menuOpen}
                onClose={() => setMenuOpen(false)}
                organization={inLang(session.tenant.name)}
                permissions={session.permissions}
                modules={session.tenant.modules}
                only={exit ? ["dataExport"] : undefined}
                counts={counts}
                look={look}
                footer={
                  // In the drawer: the person's own settings, theme, language and the way out.
                  <div className="flex flex-col gap-3">
                    <ThemeControl t={labels.user.theme} compact />
                    <LanguageList lang={lang} pathname={pathname} label={labels.user.language} onPick={() => setMenuOpen(false)} />
                    <div className="flex flex-col border-t border-line pt-2">
                      <Link
                        href={preferencesPath}
                        onClick={() => setMenuOpen(false)}
                        className="flex min-h-11 items-center rounded-control px-2 text-sm hover:bg-hover"
                      >
                        {labels.user.myPreferences}
                      </Link>
                      <button type="button" onClick={signOut} className="flex min-h-11 items-center rounded-control px-2 text-start text-sm hover:bg-hover">
                        {labels.user.signOut}
                      </button>
                    </div>
                  </div>
                }
              />

              <div className="flex min-w-0 flex-1 flex-col">
                {/* A client whose records are invented for a demonstration:
                    said above everything, on every page, on a phone and on
                    paper too, and it cannot be closed
                    (docs/specs/demonstration-clients.md). */}
                {session.tenant.demonstration && (
                  <div
                    role="note"
                    data-demonstration="notice"
                    className="flex items-start justify-center gap-2 border-b border-warn/40 bg-warn-soft px-3 py-1.5 text-start text-xs font-medium leading-5 sm:items-center sm:px-6 sm:text-sm lg:px-8 print:border print:border-current print:bg-transparent"
                  >
                    <Presentation className="mt-0.5 size-4 shrink-0 text-warn sm:mt-0" aria-hidden />
                    <span className="min-w-0">{labels.demonstration}</span>
                  </div>
                )}
                {/* Paper gets the page, not the menu or the bar above it. */}
                <header data-bar="header" className="sticky top-0 z-20 flex h-14 items-center gap-2 border-b border-line bg-panel px-3 sm:gap-3 sm:px-6 lg:px-8 print:hidden">
                  <button
                    type="button"
                    onClick={() => setMenuOpen(true)}
                    aria-label={labels.openMenu}
                    className="-ms-1 flex size-11 items-center justify-center rounded-control text-muted hover:bg-hover hover:text-foreground lg:hidden"
                  >
                    <Menu className="size-5" aria-hidden />
                  </button>
                  <span className="min-w-0 flex-1 truncate font-semibold tracking-tight lg:hidden">{labels.appName}</span>
                  {/* The bright look has no side menu: its name and the hospital's lead the bar. */}
                  {look === "bright" && (
                    <Link href={`/${lang}/dashboard`} className="me-2 hidden min-w-0 items-center gap-2.5 lg:flex">
                      <span className="flex size-8 shrink-0 items-center justify-center rounded-control bg-accent text-sm font-semibold text-accent-fg" aria-hidden>
                        T
                      </span>
                      <span className="flex min-w-0 flex-col leading-tight">
                        <span className="font-semibold tracking-tight">{labels.appName}</span>
                        <span className="max-w-56 truncate text-micro text-muted">{inLang(session.tenant.name)}</span>
                      </span>
                    </Link>
                  )}
                  {/* Search or jump to…: opens the command palette. */}
                  <Hint text={labels.barHints.search} side="below" className="flex">
                  <button
                    type="button"
                    onClick={() => setPaletteOpen(true)}
                    aria-label={labels.search}
                    aria-keyshortcuts="Control+K Meta+K"
                    className="flex size-11 items-center justify-center rounded-control text-muted hover:bg-hover hover:text-foreground lg:h-9 lg:w-72 lg:justify-start lg:gap-2 lg:border lg:border-line-strong lg:bg-panel lg:px-3 lg:text-sm"
                  >
                    <Search className="size-4 shrink-0" aria-hidden />
                    <span className="min-w-0 flex-1 truncate text-start max-lg:hidden">{labels.search}</span>
                    {/* The shortcut is drawn, not written: the button is named by
                        its words, and the keys are told by aria-keyshortcuts. */}
                    <kbd
                      dir="ltr"
                      aria-hidden
                      data-keys={labels.searchShortcut}
                      className="rounded border border-line px-1.5 font-sans text-micro text-muted after:content-[attr(data-keys)] max-lg:hidden [@media(pointer:coarse)]:hidden"
                    />
                  </button>
                  </Hint>
                  <div className="ms-auto flex shrink-0 items-center gap-1 sm:gap-2">
                    {canReport && (
                      <Hint text={labels.barHints.reportIncident} side="below" className="max-lg:hidden">
                        <ButtonLink href={`/${lang}/incidents/new`}>
                          <Plus className="size-4" aria-hidden />
                          {labels.reportIncident}
                        </ButtonLink>
                      </Hint>
                    )}
                    {/* The count is in the link's name; the figure on the bell
                    is for the eye. */}
                    <Hint text={labels.barHints.notifications} title={bellLabel} side="below" className="flex">
                    <Link
                      href={notificationsPath}
                      aria-label={bellLabel}
                      aria-current={pathname === notificationsPath ? "page" : undefined}
                      className="relative flex size-11 items-center justify-center rounded-control text-muted hover:bg-hover hover:text-foreground aria-[current=page]:bg-accent-soft aria-[current=page]:text-accent-text lg:size-9"
                    >
                      <Bell className="size-4" aria-hidden />
                      {!!unread && (
                        // The offset follows the page's direction; only the
                        // figure inside is set left to right ("99+").
                        <span
                          aria-hidden
                          className="absolute end-0.5 top-0.5 min-w-4 rounded-full bg-critical px-1 text-center text-micro leading-4 font-semibold text-critical-fg tabular-nums"
                        >
                          <span dir="ltr">{unreadText}</span>
                        </span>
                      )}
                    </Link>
                    </Hint>
                    {problem === "signOut" && (
                      <span role="alert" className="text-sm text-danger">
                        {labels.signOutFailed}
                      </span>
                    )}
                    <div className="max-lg:hidden">
                      <UserMenu
                        lang={lang}
                        pathname={pathname}
                        name={inLang(session.user.name)}
                        email={session.user.email}
                        labels={labels.user}
                        onSignOut={signOut}
                        hint={labels.barHints.account}
                      />
                    </div>
                  </div>
                </header>
                {look === "bright" && (
                  <TopNav
                    lang={lang}
                    pathname={pathname}
                    labels={labels}
                    permissions={session.permissions}
                    modules={session.tenant.modules}
                    only={exit ? ["dataExport"] : undefined}
                    counts={counts}
                  />
                )}

                <main
                  id="main"
                  // On a phone the end of a page clears the bottom bar, and the
                  // record's action bar above it when there is one.
                  className={`flex-1 print:p-0 ${edge ? "" : "px-4 sm:px-6"} ${
                    // Roomier in the bright look, tighter in the night one.
                    edge ? "lg:pb-6" : look === "bright" ? "py-6 lg:px-10 lg:py-8" : look === "night" ? "py-4 lg:px-6 lg:pb-4" : "py-6 lg:px-8 lg:pb-6"
                  } ${
                    phoneBar
                      ? "pb-[calc(9rem+env(safe-area-inset-bottom))]"
                      : "pb-[calc(6rem+env(safe-area-inset-bottom))]"
                  }`}
                >
                  <div className={edge ? "w-full" : `mx-auto w-full ${look === "night" ? pageWidth.night : pageWidth.calm}`}>
                    <div className={edge ? "px-4 pt-4 empty:hidden sm:px-6 lg:px-8" : "contents"}>
                    <Breadcrumbs
                      lang={lang}
                      pathname={pathname}
                      sections={sections}
                      label={labels.breadcrumb}
                      groups={labels.groups}
                      items={labels.items}
                    />
                    {/* In the exit window its own notice says what still works. */}
                    {!exit && (
                      <SubscriptionBanner
                        session={session}
                        t={labels.subscription}
                      />
                    )}
                    {/* Someone from outside, for a few days: what they may
                    do, and until when. */}
                    {isReviewer(session) && session.user.access && (
                      <Banner
                        tone="warn"
                        icon={<Eye className="size-4" />}
                        className="mb-6 print:hidden"
                        title={fill(labels.reviewerTitle, {
                          date: dayFormat(lang)(session.user.access.until) ?? "",
                        })}
                      >
                        <p>{labels.reviewerHelp}</p>
                      </Banner>
                    )}
                    {/* The contract has ended: its data can still be exported,
                    and nothing else is open. */}
                    {exit && (
                      <Banner
                        tone="warn"
                        icon={<LockKeyhole className="size-4" />}
                        className="mb-6 print:hidden"
                        title={fill(labels.exitTitle, { day: dayFormat(lang)(exit.until) ?? "" })}
                      />
                    )}
                    </div>
                    {exit && !onExportPage ? (
                      <div className="mx-auto flex max-w-xl flex-col items-center gap-3 py-16 text-center">
                        <p className="text-sm text-muted">{labels.exitOnly}</p>
                        <Link href={`/${lang}/admin/data-export`} className="text-sm text-accent-text hover:underline">
                          {labels.exitLink}
                        </Link>
                      </div>
                    ) : included ? (
                      children
                    ) : (
                      <NotInSubscription lang={lang} t={labels.subscription} />
                    )}
                  </div>
                </main>
              </div>
            </div>
            {!exit && (
              <MobileNav
                lang={lang}
                pathname={pathname}
                labels={labels.bottom}
                unread={unread}
                unreadText={unreadText}
                bellLabel={bellLabel}
                canReport={canReport}
                onMenu={() => setMenuOpen(true)}
              />
            )}
            <CommandPalette
              lang={lang}
              labels={labels.palette}
              itemLabels={labels.items}
              permissions={session.permissions}
              modules={session.tenant.modules}
              canReport={canReport}
              canAddRisk={hasModule(session, "risks") && can(session, "risks.manage") && !isReviewer(session)}
              open={paletteOpen}
              onClose={() => setPaletteOpen(false)}
            />
          </UnreadContext.Provider>
        </SubscriptionTextContext.Provider>
      </SessionRefreshContext.Provider>
    </SessionContext.Provider>
    </ToastProvider>
    </UiWordsContext.Provider>
  );
}
