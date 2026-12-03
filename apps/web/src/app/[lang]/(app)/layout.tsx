import { Suspense, type ReactNode } from "react";
import { AppShell } from "@/components/shell/app-shell";
import { getSessionDictionary } from "@/i18n/dictionaries";
import { resolveLocale, type LangParams } from "@/i18n/locale";

/**
 * The shell, in the words of the reader's industry profile: read at request
 * time (a cookie), so inside the boundary.
 */
async function Shell({ children, params }: { children: ReactNode; params: LangParams }) {
  const lang = await resolveLocale(params);
  const dict = await getSessionDictionary(lang);
  return (
    <AppShell
      lang={lang}
      labels={{
        appName: dict.app.name,
        ...dict.shell,
        ...dict.nav,
        subscription: dict.subscription,
        ui: dict.ui,
      }}
    >
      {children}
    </AppShell>
  );
}

export default function AppLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: LangParams;
}) {
  // The shell reads the current URL, which pages with an id only know at
  // request time, and the profile's cookie.
  return (
    <Suspense>
      <Shell params={params}>{children}</Shell>
    </Suspense>
  );
}
