"use client";

import { DataList } from "@/components/ui/data-list";
import { FileUp, Plus } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { ButtonLink } from "@/components/ui/button-link";
import { PageHeader } from "@/components/ui/page-header";
import { Panel } from "@/components/ui/panel";
import { Pill } from "@/components/ui/pill";
import { api, statusOf } from "@/lib/api";
import { fill } from "@/lib/format";
import type { User } from "@/lib/identity";
import { pick, type Localized } from "@/lib/localized";
import { useSession } from "@/components/shell/session";
import { useReadOnly } from "@/components/shell/subscription";
import { AdminTabs } from "./admin-tabs";
import type { AdminProps } from "./types";

export const statusTone = {
  active: "good",
  invited: "info",
  disabled: "danger",
} as const;

export function UsersList({ lang, t }: AdminProps) {
  const [users, setUsers] = useState<User[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const session = useSession();
  // No one can be added while the organization's account is read-only.
  const readOnly = useReadOnly();
  const inLang = (text: Localized | null) =>
    pick(text, lang, session.tenant.defaultLocale);
  const roleList = new Intl.ListFormat(lang, { style: "short", type: "unit" });

  useEffect(() => {
    api<User[]>("/users")
      .then((u) => {
        setUsers(u);
        setProblem(null);
      })
      .catch((err) =>
        setProblem(statusOf(err) === 403 ? t.noAccess : t.loadError),
      );
  }, [t]);

  // Each user comes with the name of their unit, so one switched off since
  // is still named, and marked, for everyone who may see this list.
  // A name a client wrote keeps its own direction: in <bdi>, or isolated
  // by `fill` inside the sentence that marks it.
  const unitName = ({ orgUnit }: User) => {
    if (!orgUnit) return null;
    const name = inLang(orgUnit.name);
    return orgUnit.active ? (
      <bdi>{name}</bdi>
    ) : (
      fill(t.users.form.inactiveDepartment, { name })
    );
  };
  const c = t.users.columns;
  const roles = (user: User) => roleList.format([...new Set(user.roles.map((r) => inLang(r.name)))]);

  return (
    <>
      <PageHeader
        title={t.title}
        description={t.description}
        actions={
          !readOnly && (
            <div className="flex flex-wrap gap-2">
              {/* Importing is for those who manage users for the whole organization. */}
              {session.scope?.["users.manage"] === "all" && (
                <ButtonLink variant="secondary" href={`/${lang}/admin/users/import`}>
                  <FileUp className="size-4" aria-hidden />
                  {t.users.import.open}
                </ButtonLink>
              )}
              <ButtonLink href={`/${lang}/admin/users/new`}>
                <Plus className="size-4" aria-hidden />
                {t.users.add}
              </ButtonLink>
            </div>
          )
        }
      />
      <AdminTabs lang={lang} t={t} current="users" />
      <div className="mt-6">
        <Panel>
          <DataList
            caption={t.title}
            rows={users ?? []}
            rowKey={(user) => user.id}
            rowHref={(user) => `/${lang}/admin/users/${user.id}`}
            state={problem ? "error" : !users ? "loading" : "ready"}
            loadingLabel={t.loading}
            error={problem}
            empty={null}
            columns={[
              {
                key: "name",
                header: c.name,
                cell: (user) => (
                  <span>
                    <bdi className="font-medium">{inLang(user.name)}</bdi>
                    <span className="block text-meta text-muted" dir="ltr">
                      {user.email}
                    </span>
                  </span>
                ),
              },
              { key: "unit", header: c.department, cell: (user) => unitName(user) },
              { key: "roles", header: c.roles, cell: (user) => roles(user) },
              {
                key: "status",
                header: c.status,
                cell: (user) => <Pill tone={statusTone[user.status]}>{t.users.status[user.status]}</Pill>,
              },
            ]}
            card={(user) => (
              <div className="flex flex-col gap-1 px-4 py-3 text-sm">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                  <Link href={`/${lang}/admin/users/${user.id}`} className="font-medium text-accent-text hover:underline">
                    <bdi>{inLang(user.name)}</bdi>
                  </Link>
                  <Pill tone={statusTone[user.status]}>{t.users.status[user.status]}</Pill>
                </div>
                <p className="text-meta text-muted" dir="ltr">
                  {user.email}
                </p>
                <p className="text-muted">
                  {unitName(user)}
                  {user.roles.length > 0 && <> · {roles(user)}</>}
                </p>
              </div>
            )}
          />
        </Panel>
      </div>
    </>
  );
}
