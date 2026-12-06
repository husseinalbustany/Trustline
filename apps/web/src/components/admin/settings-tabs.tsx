"use client";

import { Tabs } from "@/components/ui/tabs";
import { useSession } from "@/components/shell/session";
import { hasModule } from "@/components/shell/subscription";
import type { Dictionary } from "@/i18n/dictionaries";

type Tab = "general" | "profile" | "ai" | "jobRoles" | "incidentCategories" | "incidentNotices" | "sentEmail";

/**
 * The organization's settings, in parts: the general ones, its profile
 * (for whole-organization administrators) and AI (when it has the module),
 * and the email sent to its people (for whoever may read that log).
 */

export function SettingsTabs({
  lang,
  t,
  current,
}: {
  lang: string;
  t: Dictionary["admin"]["settings"]["tabs"];
  current: Tab;
}) {
  const session = useSession();
  const whole = session.scope?.["settings.manage"] === "all";
  const tabs: { key: Tab; href: string; show: boolean }[] = [
    { key: "general", href: `/${lang}/admin/settings`, show: true },
    { key: "profile", href: `/${lang}/admin/settings/profile`, show: whole },
    { key: "ai", href: `/${lang}/admin/settings/ai`, show: hasModule(session, "ai_assistant") },
    {
      key: "incidentCategories",
      href: `/${lang}/admin/settings/incident-categories`,
      show: whole && hasModule(session, "incidents"),
    },
    {
      // External notifications' defaults: the administrator, or whoever triages for the whole organization.
      key: "incidentNotices",
      href: `/${lang}/admin/settings/incident-notices`,
      show: hasModule(session, "incidents") && (whole || session.scope?.["incidents.triage"] === "all"),
    },
    {
      key: "jobRoles",
      href: `/${lang}/admin/settings/job-roles`,
      show: session.scope?.["organization.manage"] === "all",
    },
    {
      // The log is everyone's: only a grant for the whole organization opens it.
      key: "sentEmail",
      href: `/${lang}/admin/settings/sent-email`,
      show: session.scope?.["email.log.view"] === "all",
    },
  ];
  const shown = tabs.filter((x) => x.show);
  if (shown.length < 2) return null;
  return (
    <Tabs label={t.label} current={current} tabs={shown.map((x) => ({ key: x.key, href: x.href, label: t[x.key] }))} />
  );
}
