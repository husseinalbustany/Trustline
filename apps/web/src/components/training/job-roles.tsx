"use client";

import { useToast } from "@/components/ui/toast";
import { ErrorState, Skeleton } from "@/components/ui/states";
import { useEffect, useLayoutEffect, useState, type FormEvent } from "react";
import { SettingsTabs } from "@/components/admin/settings-tabs";
import { useSession } from "@/components/shell/session";
import { Button } from "@/components/ui/button";
import { Field, inputClass } from "@/components/ui/field";
import { LocalizedField } from "@/components/ui/localized-field";
import { PageHeader } from "@/components/ui/page-header";
import { EmptyState, Panel } from "@/components/ui/panel";
import { Pill } from "@/components/ui/pill";
import type { Dictionary } from "@/i18n/dictionaries";
import { api } from "@/lib/api";
import { dayFormat, fill } from "@/lib/format";
import { isReviewer } from "@/lib/identity";
import { pick, readForm } from "@/lib/localized";
import type { JobRole, PersonJobRole } from "@/lib/training";
import { loadProblem, problemText, useExplain, type TrainingText } from "./common";

/**
 * Settings, "Job roles": what people do (a nurse, a cleaner), which the
 * training matrix sets requirements by. For whoever manages the
 * organization for the whole of it.
 */
export function JobRoleSettings({
  lang,
  t,
  tabs,
}: {
  lang: string;
  t: TrainingText;
  tabs: Dictionary["admin"]["settings"]["tabs"];
}) {
  const session = useSession();
  const writes = session.scope?.["organization.manage"] === "all" && !isReviewer(session);
  const [items, setItems] = useState<JobRole[] | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [round, setRound] = useState(0);
  const [editing, setEditing] = useState<string | "new" | null>(null);
  const [said, setSaid] = useState<{ ok: boolean; text: string } | null>(null);
  const toast = useToast();
  const explain = useExplain(t);
  const inLang = (x: JobRole["name"]) => pick(x, lang, session.tenant.defaultLocale);
  const j = t.jobRoles;
  useLayoutEffect(
    () => () => {
      setEditing(null);
      setSaid(null);
    },
    [],
  );

  useEffect(() => {
    let current = true;
    api<{ items: JobRole[] }>(`/job-roles${writes ? "?includeInactive=true" : ""}`)
      .then((next) => current && setItems(next.items))
      .catch((err) => current && setFailed(loadProblem(err)));
    return () => {
      current = false;
    };
  }, [writes, round]);

  async function save(e: FormEvent<HTMLFormElement>, role: JobRole | null) {
    e.preventDefault();
    const data = readForm(e.currentTarget);
    setSaid(null);
    try {
      if (role) {
        await api(`/job-roles/${role.id}`, {
          method: "PATCH",
          body: { name: data.name, active: data.active === "on", revision: role.revision },
        });
      } else {
        await api("/job-roles", { method: "POST", body: { code: data.code, name: data.name } });
      }
      setEditing(null);
      setSaid(null);
      toast(t.saved);
      setRound((n) => n + 1);
    } catch (err) {
      setSaid({ ok: false, text: explain(err) });
    }
  }

  const form = (role: JobRole | null) => (
    <form onSubmit={(e) => void save(e, role)} className="flex flex-col gap-3 rounded-md border border-line bg-sunken p-3">
      {!role && (
        <Field label={j.code} help={j.codeHelp}>
          <input
            name="code"
            required
            pattern="[a-z][a-z0-9_]{1,39}"
            title={j.codeHelp}
            // The browser's own words for a pattern mismatch are in the
            // browser's language, and say nothing of the format.
            onInvalid={(e) => e.currentTarget.setCustomValidity(e.currentTarget.validity.patternMismatch ? j.codeHelp : "")}
            onInput={(e) => e.currentTarget.setCustomValidity("")}
            maxLength={40}
            dir="ltr"
            className={`${inputClass} sm:max-w-64`}
          />
        </Field>
      )}
      <LocalizedField label={j.name} name="name" locales={session.tenant.locales} required={session.tenant.defaultLocale} value={role?.name} />
      {role && (
        <label className="flex min-h-9 items-center gap-2 text-sm">
          <input type="checkbox" name="active" defaultChecked={role.active} className="size-4 accent-accent" />
          {j.active}
        </label>
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="submit">{t.save}</Button>
        <Button variant="secondary" onClick={() => setEditing(null)}>
          {t.cancel}
        </Button>
      </div>
    </form>
  );

  return (
    <>
      <PageHeader title={j.title} description={j.description} />
      <SettingsTabs lang={lang} t={tabs} current="jobRoles" />
      <div className="mt-6 flex flex-col gap-4">
        {said && (
          <p role={said.ok ? "status" : "alert"} className={`text-sm ${said.ok ? "text-accent-text" : "text-danger"}`}>
            {said.text}
          </p>
        )}
        <Panel title={j.title}>
          {!writes && !isReviewer(session) ? (
            <EmptyState>{t.errors.missing_permission}</EmptyState>
          ) : failed ? (
            <ErrorState>{problemText(t, failed)}</ErrorState>
          ) : !items ? (
            <Skeleton label={t.loading} />
          ) : items.length === 0 ? (
            <EmptyState>{j.empty}</EmptyState>
          ) : (
            <ul>
              {items.map((r) => (
                <li key={r.id} className="flex flex-col gap-2 border-b border-line px-4 py-3 last:border-b-0">
                  <div className="flex flex-wrap items-center gap-2 text-sm">
                    <bdi className="font-medium">{inLang(r.name)}</bdi>
                    <bdi dir="ltr" className="text-meta text-muted">{r.code}</bdi>
                    {!r.active && <Pill tone="neutral">{j.inactive}</Pill>}
                    {writes && editing !== r.id && (
                      <button type="button" onClick={() => setEditing(r.id)} className="ms-auto text-meta font-medium text-accent-text hover:underline">
                        {t.edit}
                      </button>
                    )}
                  </div>
                  {editing === r.id && form(r)}
                </li>
              ))}
            </ul>
          )}
          {writes && (
            <div className="border-t border-line p-4">
              {editing === "new" ? form(null) : (
                <Button variant="secondary" onClick={() => setEditing("new")}>
                  {j.add}
                </Button>
              )}
            </div>
          )}
        </Panel>
      </div>
    </>
  );
}

/** On a person's page: their job roles, for whoever manages their account. */
export function PersonJobRoles({ lang, t, userId }: { lang: string; t: TrainingText; userId: string }) {
  const session = useSession();
  const [mine, setMine] = useState<PersonJobRole[] | null>(null);
  const [all, setAll] = useState<JobRole[]>([]);
  const [failed, setFailed] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [said, setSaid] = useState<{ ok: boolean; text: string } | null>(null);
  const toast = useToast();
  const explain = useExplain(t);
  const day = dayFormat(lang);
  const inLang = (x: JobRole["name"]) => pick(x, lang, session.tenant.defaultLocale);
  const j = t.jobRoles;
  useLayoutEffect(() => () => setSaid(null), []);

  useEffect(() => {
    let current = true;
    api<{ items: PersonJobRole[] }>(`/users/${userId}/job-roles`)
      .then((next) => current && setMine(next.items))
      .catch((err) => current && setFailed(loadProblem(err)));
    api<{ items: JobRole[] }>("/job-roles")
      .then((next) => current && setAll(next.items))
      .catch(() => {});
    return () => {
      current = false;
    };
  }, [userId]);

  if (failed) return null;
  return (
    <Panel title={j.ofPerson}>
      <div className="flex flex-col gap-3 p-4 text-sm">
        {!mine ? (
          <p className="text-muted">{t.loading}</p>
        ) : mine.length === 0 ? (
          <p className="text-muted">{j.none}</p>
        ) : (
          <ul className="flex flex-col gap-1">
            {mine.map((r) => (
              <li key={r.id}>
                <bdi>{inLang(r.name)}</bdi>{" "}
                <span className="text-meta text-muted">{fill(j.since, { date: day(r.since.slice(0, 10)) ?? "" })}</span>
              </li>
            ))}
          </ul>
        )}
        {said && (
          <p role={said.ok ? "status" : "alert"} className={said.ok ? "text-accent-text" : "text-danger"}>
            {said.text}
          </p>
        )}
        {!isReviewer(session) &&
          (editing ? (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                const data = new FormData(e.currentTarget);
                const jobRoleIds = all.filter((r) => data.get(`role-${r.id}`) === "on").map((r) => r.id);
                try {
                  const next = await api<{ items: PersonJobRole[] }>(`/users/${userId}/job-roles`, {
                    method: "PUT",
                    body: { jobRoleIds },
                  });
                  setMine(next.items);
                  setEditing(false);
                  setSaid(null);
                  toast(t.saved);
                } catch (err) {
                  setSaid({ ok: false, text: explain(err) });
                }
              }}
              className="flex flex-col gap-2"
            >
              {all
                .filter((r) => r.active)
                .map((r) => (
                  <label key={r.id} className="flex min-h-9 items-center gap-2">
                    <input
                      type="checkbox"
                      name={`role-${r.id}`}
                      defaultChecked={!!mine?.some((m) => m.id === r.id)}
                      className="size-4 accent-accent"
                    />
                    <bdi>{inLang(r.name)}</bdi>
                  </label>
                ))}
              <div className="flex flex-wrap gap-2">
                <Button type="submit">{t.save}</Button>
                <Button variant="secondary" onClick={() => setEditing(false)}>
                  {t.cancel}
                </Button>
              </div>
            </form>
          ) : (
            <div>
              <Button variant="secondary" onClick={() => setEditing(true)}>
                {j.change}
              </Button>
            </div>
          ))}
      </div>
    </Panel>
  );
}
