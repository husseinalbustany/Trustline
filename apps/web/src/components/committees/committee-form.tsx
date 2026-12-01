"use client";

import { useEffect, useState, type FormEvent } from "react";
import { localizedIn, useExplain } from "@/components/actions/parts";
import { can, useSession } from "@/components/shell/session";
import { hasModule } from "@/components/shell/subscription";
import { Banner } from "@/components/ui/banner";
import { Button } from "@/components/ui/button";
import { Drawer } from "@/components/ui/drawer";
import { Field, inputClass } from "@/components/ui/field";
import { LocalizedField } from "@/components/ui/localized-field";
import { Skeleton } from "@/components/ui/states";
import { useToast } from "@/components/ui/toast";
import { useUiWords } from "@/components/ui/words";
import { api, statusOf } from "@/lib/api";
import type { CommitteePage, CommitteesText } from "@/lib/committees";
import { fill } from "@/lib/format";
import { pick, readForm, type Localized } from "@/lib/localized";

type RoleOption = { id: string; name: Localized; code: string };
type Current = { memberRoleId: string | null; chairRoleId: string | null };
const KEEP = "keep";

/**
 * A committee's name, the role whose holders are its members, the role of
 * its chair, and whether it is in use: for whoever holds
 * `committees.manage` for the whole organization. In a drawer, so the list
 * stays where it is.
 *
 * The committees' own routes say neither which roles a committee has nor
 * which roles exist, so both are read where the person's other rights
 * allow; where they do not, the roles are left as they are.
 */
export function CommitteeForm({
  lang,
  t,
  editing,
  open,
  onClose,
  onSaved,
}: {
  lang: string;
  t: CommitteesText;
  /** The committee to edit; none for a new one. */
  editing?: string | null;
  open: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const session = useSession();
  const w = useUiWords();
  const toast = useToast();
  const explain = useExplain(t.errors);
  const f = t.form;
  const [roles, setRoles] = useState<RoleOption[] | null>(null);
  const [loaded, setLoaded] = useState<{ id: string; committee: CommitteePage["committee"]; current: Current | null } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const rolesFrom =
    can(session, "users.manage") || can(session, "roles.manage")
      ? "/roles"
      : hasModule(session, "risks") && can(session, "risks.manage")
        ? "/risks/settings/roles"
        : null;
  // Which roles a committee has now is said only by the risk settings.
  const currentFrom = hasModule(session, "risks")
    ? `/risks/settings/committees${can(session, "risks.manage") ? "?includeInactive=true" : ""}`
    : null;

  useEffect(() => {
    if (!open) return;
    let current = true;
    if (rolesFrom) {
      // The roles' own route answers `{ roles }`; the risk settings', a list.
      api<RoleOption[] | { roles: RoleOption[] }>(rolesFrom)
        .then((list) => current && setRoles(Array.isArray(list) ? list : list.roles))
        .catch(() => current && setRoles([]));
    }
    if (editing) {
      Promise.all([
        api<CommitteePage>(`/committees/${editing}`),
        currentFrom ? api<(Current & { id: string })[]>(currentFrom).catch(() => []) : Promise.resolve([]),
      ])
        .then(([page, all]) => {
          if (!current) return;
          const found = all.find((c) => c.id === editing);
          setLoaded({ id: editing, committee: page.committee, current: found ? { memberRoleId: found.memberRoleId, chairRoleId: found.chairRoleId } : null });
          setProblem(null);
        })
        .catch((err) => current && setProblem(statusOf(err) === 404 ? t.notFound : t.loadErrorOne));
    }
    return () => {
      current = false;
    };
  }, [open, editing, rolesFrom, currentFrom, t]);

  const close = () => {
    setError(null);
    onClose();
  };
  const committee = editing && loaded?.id === editing ? loaded.committee : null;
  const current = editing && loaded?.id === editing ? loaded.current : null;
  const ready = !editing || !!committee;
  const roleList = roles ?? [];
  const noRoles = !rolesFrom || (roles !== null && roles.length === 0);

  async function send(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = readForm(e.currentTarget);
    // A role left as it is is not sent: naming a role is a change of its own.
    const role = (key: "memberRoleId" | "chairRoleId") => {
      const value = data[key];
      if (value === undefined || value === KEEP) return {};
      const next = value === "" ? null : (value as string);
      return current && current[key] === next ? {} : { [key]: next };
    };
    setBusy(true);
    setError(null);
    try {
      if (committee) {
        await api(`/committees/${committee.id}`, {
          method: "PATCH",
          body: { revision: committee.revision, name: localizedIn(data.name) ?? {}, active: data.active === "on", ...role("memberRoleId"), ...role("chairRoleId") },
        });
      } else {
        await api("/committees", { method: "POST", body: { code: data.code, name: localizedIn(data.name) ?? {}, ...role("memberRoleId"), ...role("chairRoleId") } });
      }
      setBusy(false);
      setLoaded(null);
      close();
      toast(committee ? f.saved : f.created);
      onSaved();
    } catch (err) {
      setError(explain(err));
      setBusy(false);
    }
  }

  const roleField = (key: "memberRoleId" | "chairRoleId", label: string, help: string) => (
    <Field label={label} help={help}>
      <select
        name={key}
        // Unknown now: nothing is chosen for it unless the person chooses.
        defaultValue={editing ? (current ? (current[key] ?? "") : KEEP) : ""}
        disabled={noRoles}
        className={inputClass}
      >
        {editing && !current && <option value={KEEP}>{f.unchanged}</option>}
        <option value="">{f.noRole}</option>
        {roleList.map((r) => (
          <option key={r.id} value={r.id}>
            {pick(r.name, lang, session.tenant.defaultLocale) || r.code}
          </option>
        ))}
      </select>
    </Field>
  );

  return (
    <Drawer open={open} onClose={() => !busy && close()} title={editing ? f.editTitle : f.newTitle}>
      {problem && editing ? (
        <p role="alert" className="text-sm text-danger">
          {problem}
        </p>
      ) : !ready ? (
        <Skeleton label={t.loading} rows={4} />
      ) : (
        <form key={committee ? `${committee.id}-${committee.revision}` : "new"} onSubmit={(e) => void send(e)} className="flex flex-col gap-5">
          {committee ? (
            <p className="text-sm text-muted">{fill(t.labelled, { label: f.code, value: committee.code })}</p>
          ) : (
            <Field label={f.code} help={f.codeHelp}>
              <input name="code" required pattern="[a-z][a-z0-9_]{1,39}" maxLength={40} dir="ltr" autoCapitalize="none" spellCheck={false} className={inputClass} />
            </Field>
          )}
          <LocalizedField label={f.name} name="name" locales={session.tenant.locales} required={session.tenant.defaultLocale} maxLength={200} value={committee?.name} />
          {noRoles && <Banner tone="info">{f.rolesUnavailable}</Banner>}
          {roleField("memberRoleId", f.memberRole, f.memberRoleHelp)}
          {roleField("chairRoleId", f.chairRole, f.chairRoleHelp)}
          {committee && (
            <div className="flex flex-col gap-1">
              <label className="flex min-h-11 items-center gap-3 text-sm font-medium">
                <input type="checkbox" name="active" defaultChecked={committee.active} className="size-4 accent-accent" />
                {f.active}
              </label>
              <p className="text-meta text-muted">{f.activeHelp}</p>
            </div>
          )}
          {error && (
            <p role="alert" className="rounded-control border border-danger/40 bg-danger-soft px-3 py-2 text-sm text-danger">
              {error}
            </p>
          )}
          <div className="sticky bottom-0 -mx-5 flex flex-wrap gap-2 border-t border-line bg-raised px-5 py-3">
            <Button type="submit" busy={busy}>
              {busy ? t.saving : committee ? t.save : f.create}
            </Button>
            <Button variant="secondary" onClick={close} disabled={busy}>
              {w?.cancel}
            </Button>
          </div>
        </form>
      )}
    </Drawer>
  );
}
