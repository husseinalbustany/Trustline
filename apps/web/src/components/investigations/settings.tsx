"use client";

import { Plus, Trash2 } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { useExplain, usePeopleOptions } from "@/components/actions/parts";
import { useSession } from "@/components/shell/session";
import { Banner } from "@/components/ui/banner";
import { Button } from "@/components/ui/button";
import { Field, inputClass } from "@/components/ui/field";
import { PageHeader } from "@/components/ui/page-header";
import { Panel } from "@/components/ui/panel";
import { PersonSelect } from "@/components/ui/person-select";
import { ErrorState, Skeleton } from "@/components/ui/states";
import { useToast } from "@/components/ui/toast";
import { api, codeOf, detailsOf, statusOf } from "@/lib/api";
import { fill, numberFormat } from "@/lib/format";
import { isReviewer } from "@/lib/identity";
import type { InvestigationSettings, InvestigationsText, Route } from "@/lib/investigations";
import { pick, type Localized } from "@/lib/localized";

type Role = { id: string; code: string; name: Localized };
type Step = { key: number; kind: "review" | "approve"; by: "role" | "user"; roleId: string; userId: string; dueInDays: number };

/**
 * The investigations' settings (decision 7 and 14): the two deadlines, and
 * the route a submitted report goes through. Read by whoever manages
 * investigations; changed only with that right for the whole organization,
 * as the API enforces.
 */
export function InvestigationSettingsView({ lang, t }: { lang: string; t: InvestigationsText }) {
  const session = useSession();
  const toast = useToast();
  const explainCode = useExplain(t.errors);
  // Above the profile's cap (45 days in healthcare, 90 in information security): said with the cap.
  const explain = (err: unknown) =>
    codeOf(err) === "sentinel_days_above_cap"
      ? fill(t.errors.sentinel_days_above_cap, { cap: numberFormat(lang).format(Number(detailsOf(err).cap ?? 45)) })
      : explainCode(err);
  const s = t.settings;
  const inLang = (text: Localized | null | undefined) => pick(text, lang, session.tenant.defaultLocale);
  const mayChange = session.scope?.["investigations.manage"] === "all" && !isReviewer(session);
  const people = usePeopleOptions();
  const [settings, setSettings] = useState<InvestigationSettings | null>(null);
  const [route, setRoute] = useState<{ loaded: Route } | null>(null);
  const [steps, setSteps] = useState<Step[]>([]);
  const [roles, setRoles] = useState<Role[] | null>(null);
  const [problem, setProblem] = useState<"denied" | "failed" | null>(null);
  const [round, setRound] = useState(0);
  const [busy, setBusy] = useState<"deadlines" | "route" | null>(null);
  const [error, setError] = useState<{ at: "deadlines" | "route"; text: string } | null>(null);


  useEffect(() => {
    let current = true;
    Promise.all([api<InvestigationSettings>("/investigations/settings"), api<Route>("/investigations/settings/route")])
      .then(([loaded, r]) => {
        if (!current) return;
        setSettings(loaded);
        setRoute({ loaded: r });
        setSteps((r?.steps ?? []).map((x, i) => ({ key: i, kind: x.kind, by: x.userId ? "user" : "role", roleId: x.roleId ?? "", userId: x.userId ?? "", dueInDays: x.dueInDays })));
        setProblem(null);
      })
      .catch((err) => current && setProblem(statusOf(err) === 403 ? "denied" : "failed"));
    // The roles a step may name: those that hold investigations.manage.
    api<{ items: Role[] }>("/investigations/settings/route/roles")
      .then((list) => current && setRoles(list.items))
      .catch(() => current && setRoles([]));
    return () => {
      current = false;
    };
  }, [round]);

  if (problem || !settings || !route) {
    return (
      <>
        <PageHeader title={s.title} description={s.description} />
        {problem ? (
          <ErrorState onRetry={problem === "failed" ? () => setRound((r) => r + 1) : undefined}>{problem === "denied" ? t.errors.missing_permission : t.loadErrorOne}</ErrorState>
        ) : (
          <Skeleton label={t.loading} rows={4} />
        )}
      </>
    );
  }

  // Names the route already carries, for a role or person this reader cannot list.
  const roleName = (id: string) => inLang(roles?.find((r) => r.id === id)?.name) || inLang(route.loaded?.steps.find((x) => x.roleId === id)?.roleName) || "";
  const userName = (id: string) => inLang(people.find((p) => p.id === id)?.name) || inLang(route.loaded?.steps.find((x) => x.userId === id)?.userName) || t.someone;
  const canEditRoute = mayChange && !!roles && roles.length > 0;
  const change = (key: number, patch: Partial<Step>) => setSteps((all) => all.map((x) => (x.key === key ? { ...x, ...patch } : x)));

  async function saveDeadlines(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    setBusy("deadlines");
    setError(null);
    try {
      setSettings(
        await api<InvestigationSettings>("/investigations/settings", {
          method: "PATCH",
          body: {
            sentinelDays: Number(data.get("sentinelDays")),
            otherDays: Number(data.get("otherDays")),
            ...(data.get("untrackedAlertDays") ? { untrackedAlertDays: Number(data.get("untrackedAlertDays")) } : {}),
            revision: settings!.revision,
          },
        }),
      );
      toast(s.saved);
    } catch (err) {
      setError({ at: "deadlines", text: explain(err) });
    }
    setBusy(null);
  }

  async function saveRoute(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy("route");
    setError(null);
    try {
      await api("/investigations/settings/route", {
        method: "PUT",
        body: {
          steps: steps.map((x) => ({ kind: x.kind, ...(x.by === "user" ? { userId: x.userId } : { roleId: x.roleId }), dueInDays: x.dueInDays })),
          ...(route!.loaded ? { revision: route!.loaded.revision } : {}),
        },
      });
      toast(s.routeSaved);
      setRound((r) => r + 1);
    } catch (err) {
      setError({ at: "route", text: explain(err) });
    }
    setBusy(null);
  }

  const alert = (at: "deadlines" | "route") =>
    error?.at === at && (
      <p role="alert" className="rounded-control border border-danger/40 bg-danger-soft px-3 py-2 text-sm text-danger">
        {error.text}
      </p>
    );

  return (
    <>
      <PageHeader title={s.title} description={s.description} />
      {!mayChange && (
        <Banner tone="info" className="mt-4">
          {s.readOnly}
        </Banner>
      )}
      <div className="mt-6 flex max-w-3xl flex-col gap-6">
        <Panel title={s.deadlines}>
          <form key={settings.revision} onSubmit={(e) => void saveDeadlines(e)} className="flex flex-col gap-5 p-4 lg:p-5">
            <div className="grid gap-5 sm:grid-cols-2">
              <Field label={s.sentinelDays} help={s.sentinelDaysHelp}>
                <input type="number" name="sentinelDays" required min={1} max={45} defaultValue={settings.sentinelDays} disabled={!mayChange} dir="ltr" className={`${inputClass} max-w-32`} />
              </Field>
              <Field label={s.otherDays} help={s.daysHelp}>
                <input type="number" name="otherDays" required min={1} max={365} defaultValue={settings.otherDays} disabled={!mayChange} dir="ltr" className={`${inputClass} max-w-32`} />
              </Field>
            </div>
            {settings.untrackedAlertDays !== undefined && (
              <Field label={s.untrackedAlertDays} help={s.untrackedHelp}>
                <input type="number" name="untrackedAlertDays" required min={1} max={90} defaultValue={settings.untrackedAlertDays} disabled={!mayChange} dir="ltr" className={`${inputClass} max-w-32`} />
              </Field>
            )}
            {alert("deadlines")}
            {mayChange && (
              <div>
                <Button type="submit" busy={busy === "deadlines"}>
                  {busy === "deadlines" ? t.saving : t.save}
                </Button>
              </div>
            )}
          </form>
        </Panel>

        <Panel title={s.route}>
          <form onSubmit={(e) => void saveRoute(e)} className="flex flex-col gap-5 p-4 lg:p-5">
            <p className="text-meta text-muted">{s.routeHelp}</p>
            {steps.length === 0 && <Banner tone="warn">{s.noRoute}</Banner>}
            {mayChange && !canEditRoute && roles !== null && <Banner tone="info">{s.rolesUnavailable}</Banner>}
            <ol className="flex flex-col gap-4">
              {steps.map((step, i) => (
                <li key={step.key} className="rounded-control border border-line p-3">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold">{fill(s.step, { n: i + 1 })}</h3>
                    {canEditRoute && steps.length > 1 && (
                      <button
                        type="button"
                        onClick={() => setSteps((all) => all.filter((x) => x.key !== step.key))}
                        aria-label={fill(t.labelled, { label: s.removeStep, value: fill(s.step, { n: i + 1 }) })}
                        title={s.removeStep}
                        className="inline-flex size-9 items-center justify-center rounded-control text-muted hover:bg-hover hover:text-foreground [@media(pointer:coarse)]:size-11"
                      >
                        <Trash2 className="size-4" aria-hidden />
                      </button>
                    )}
                  </div>
                  <div className="mt-3 grid gap-4 sm:grid-cols-2">
                    <Field label={s.kind}>
                      <select value={step.kind} onChange={(e) => change(step.key, { kind: e.target.value as Step["kind"] })} disabled={!canEditRoute} className={inputClass}>
                        <option value="review">{t.report.stepKinds.review}</option>
                        <option value="approve">{t.report.stepKinds.approve}</option>
                      </select>
                    </Field>
                    <Field label={s.dueInDays}>
                      <input
                        type="number"
                        required
                        min={1}
                        max={365}
                        value={step.dueInDays}
                        onChange={(e) => change(step.key, { dueInDays: Number(e.target.value) })}
                        disabled={!canEditRoute}
                        dir="ltr"
                        className={`${inputClass} max-w-32`}
                      />
                    </Field>
                    <Field label={s.by}>
                      <select value={step.by} onChange={(e) => change(step.key, { by: e.target.value as Step["by"] })} disabled={!canEditRoute} className={inputClass}>
                        <option value="role">{s.role}</option>
                        <option value="user">{s.person}</option>
                      </select>
                    </Field>
                    {step.by === "role" ? (
                      <Field label={s.whichRole}>
                        <select required value={step.roleId} onChange={(e) => change(step.key, { roleId: e.target.value })} disabled={!canEditRoute} className={inputClass}>
                          <option value="" disabled>
                            {t.choose}
                          </option>
                          {step.roleId && !roles?.some((r) => r.id === step.roleId) && <option value={step.roleId}>{roleName(step.roleId)}</option>}
                          {(roles ?? []).map((r) => (
                            <option key={r.id} value={r.id}>
                              {inLang(r.name) || r.code}
                            </option>
                          ))}
                        </select>
                      </Field>
                    ) : (
                      <Field label={s.whichPerson}>
                        {canEditRoute ? (
                          <PersonSelect
                            name={`user-${step.key}`}
                            purpose="investigation_signer"
                            required
                            known={people}
                            value={step.userId ? { id: step.userId, name: { [lang]: userName(step.userId) } } : null}
                            onChange={(p) => change(step.key, { userId: p?.id ?? "" })}
                          />
                        ) : (
                          <input readOnly disabled value={step.userId ? userName(step.userId) : ""} className={inputClass} />
                        )}
                      </Field>
                    )}
                  </div>
                </li>
              ))}
            </ol>
            {alert("route")}
            {canEditRoute && (
              <div className="flex flex-wrap gap-2">
                <Button type="submit" busy={busy === "route"} disabled={steps.length === 0}>
                  {busy === "route" ? t.saving : s.saveRoute}
                </Button>
                {steps.length < 10 && (
                  <Button
                    variant="secondary"
                    onClick={() => setSteps((all) => [...all, { key: Math.max(-1, ...all.map((x) => x.key)) + 1, kind: "approve", by: "role", roleId: "", userId: "", dueInDays: 7 }])}
                  >
                    <Plus className="size-4" aria-hidden />
                    {s.addStep}
                  </Button>
                )}
              </div>
            )}
          </form>
        </Panel>
      </div>
    </>
  );
}
