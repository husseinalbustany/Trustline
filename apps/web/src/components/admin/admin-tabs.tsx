import { Tabs } from "@/components/ui/tabs";
import { can, useSession } from "@/components/shell/session";
import type { AdminProps } from "./types";

/** Switches between the Users and Roles pages. */
export function AdminTabs({
  lang,
  t,
  current,
}: AdminProps & { current: "users" | "roles" | "external" }) {
  const session = useSession();
  const tabs = [
    {
      key: "users" as const,
      label: t.users.title,
      show: can(session, "users.manage"),
    },
    {
      key: "roles" as const,
      label: t.roles.title,
      show: can(session, "roles.manage"),
    },
    {
      key: "external" as const,
      label: t.external.tab,
      show: session.scope?.["users.manage"] === "all",
    },
  ].filter((tab) => tab.show);

  return (
    <Tabs
      label={t.tabsLabel}
      current={current}
      tabs={tabs.map((tab) => ({
        key: tab.key,
        label: tab.label,
        href: `/${lang}/admin/${tab.key === "external" ? "users/external" : tab.key}`,
      }))}
    />
  );
}
