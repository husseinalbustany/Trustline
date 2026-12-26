"use client";

import { ErrorState, Skeleton } from "@/components/ui/states";
import Link from "next/link";
import { useEffect, useLayoutEffect, useState, type FormEvent } from "react";
import { useSession } from "@/components/shell/session";
import { Settings } from "lucide-react";
import { LightHead } from "@/components/now/light-head";
import { DueLine } from "@/components/now/lines";
import { useRings } from "@/components/now/use-ring";
import { ButtonLink } from "@/components/ui/button-link";
import { useMinute } from "@/lib/use-minute";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/dialog";
import { Field, inputClass } from "@/components/ui/field";
import { PageHeader } from "@/components/ui/page-header";
import { EmptyState, Panel } from "@/components/ui/panel";
import { Pill } from "@/components/ui/pill";
import { useToast } from "@/components/ui/toast";
import { api } from "@/lib/api";
import { dayFormat, durationFormat, fill, numberFormat } from "@/lib/format";
import { isReviewer, type OrgUnit } from "@/lib/identity";
import { pick, type Localized } from "@/lib/localized";
import { unitOptions } from "@/lib/org-units";
import { todayIn } from "@/lib/policies";
import { coursePath, type Assignment, type Course, type JobRole, type Requirement } from "@/lib/training";
import { loadProblem, problemText, StatePill, useExplain, type TrainingText } from "./common";
import { PeoplePicker } from "./people-picker";
import { TrainingRecords } from "./records";

const order = { expired: 0, overdue: 1, due: 2, completed: 3, withdrawn: 4 } as const;

/** My training: overdue and due first, then what is done. */
export function MyTraining({ lang, t }: { lang: string; t: TrainingText }) {
  const session = useSession();
  const [items, setItems] = useState<Assignment[] | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const day = dayFormat(lang);
  const inLang = (x: Localized | null | undefined) => pick(x, lang, session.tenant.defaultLocale);
  const m = t.mine;
  const now = useMinute();
  const rings = useRings(lang);

  useEffect(() => {
    let current = true;
    api<{ items: Assignment[] }>("/training/me")
      .then((next) => current && setItems(next.items))
      .catch((err) => current && setFailed(loadProblem(err)));
    return () => {
      current = false;
    };
  }, []);

  const sorted = [...(items ?? [])].sort((a, b) => order[a.state] - order[b.state] || a.dueOn.localeCompare(b.dueOn));
  // One arc for each course asked for; one withdrawn is no longer asked.
  const counted = sorted.filter((a) => a.state !== "withdrawn");
  return (
    <>
      <LightHead ring={rings && items ? rings.count({ items: counted.map((a) => a.state === "completed"), late: counted.some((a) => a.state === "overdue" || a.state === "expired") }) : null}>
        <div className="light-words">
          <h1 className="text-title font-semibold lg:text-3xl ltr:tracking-tight">{m.title}</h1>
          <p className="mt-2 max-w-2xl text-sm text-muted">{m.description}</p>
          {session.scope?.["training.manage"] && !isReviewer(session) && (
<div className="mt-4 print:hidden">
            <ButtonLink variant="secondary" href={`/${lang}/training/settings`}>
              <Settings className="size-4" aria-hidden />
              {t.settingsButton}
            </ButtonLink>
</div>
          )}
        </div>
      </LightHead>
      <div className="mt-6 flex flex-col gap-4">
        <Panel>
          {failed ? (
            <ErrorState>{problemText(t, failed)}</ErrorState>
          ) : !items ? (
            <Skeleton label={t.loading} />
          ) : sorted.length === 0 ? (
            <EmptyState>{m.empty}</EmptyState>
          ) : (
            <ul>
              {sorted.map((a) => (
                <li key={a.id} className="border-b border-line px-4 py-3 last:border-b-0">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                    <Link href={coursePath(lang, a.course.id)} className="font-medium text-accent-text hover:underline">
                      <bdi dir="ltr">{a.course.code}</bdi>
                    </Link>
                    <StatePill t={t} state={a.state} />
                    <Pill tone="neutral">{t.delivery[a.course.delivery]}</Pill>
                  </div>
                  <p className="mt-1 text-sm font-medium">
                    <bdi>{inLang(a.course.name)}</bdi>
                  </p>
                  <p className="mt-0.5 text-sm text-muted">
                    {a.state === "completed" && a.completedAt
                      ? fill(m.completedOn, { date: day(a.completedAt.slice(0, 10)) ?? "" })
                      : fill(m.dueOn, { date: day(a.dueOn) ?? "" })}
                    {a.reasons.some((r) => r in t.reasons) && (
                      <> · {a.reasons.flatMap((r) => (r in t.reasons ? [t.reasons[r as keyof typeof t.reasons]] : [])).join(t.separator)}</>
                    )}
                  </p>
                  {(a.state === "due" || a.state === "overdue") && <DueLine from={a.assignedAt} on={a.dueOn} now={now} late={a.state === "overdue"} />}
                  {(a.state === "due" || a.state === "overdue" || a.state === "expired") && (
                    <p className="mt-0.5 text-meta text-muted">{m.how[a.course.delivery]}</p>
                  )}
                  {(a.state === "due" || a.state === "overdue" || a.state === "expired") &&
                    (a.course.delivery === "online" || a.course.delivery === "blended") && (
                      <p className="mt-2 text-sm">
                        <Link href={`${coursePath(lang, a.course.id)}#complete`} className="font-medium text-accent-text hover:underline">
                          {m.openToComplete}
                        </Link>
                      </p>
                    )}
                </li>
              ))}
            </ul>
          )}
        </Panel>
        <TrainingRecords lang={lang} t={t} userId={session.user.id} title={t.records.mine} />
      </div>
    </>
  );
}

/** The requirements: who must take which course, by unit and job role. A list form of the matrix. */
export function Requirements({ lang, t }: { lang: string; t: TrainingText }) {
  const session = useSession();
  const [items, setItems] = useState<Requirement[] | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [round, setRound] = useState(0);
  const [units, setUnits] = useState<OrgUnit[]>([]);
  const [roles, setRoles] = useState<JobRole[]>([]);
  const [courses, setCourses] = useState<Course[]>([]);
  const [adding, setAdding] = useState(false);
  const [ending, setEnding] = useState<string | null>(null);
  const [said, setSaid] = useState<{ ok: boolean; text: string } | null>(null);
  const explain = useExplain(t);
  const toast = useToast();
  const reach = session.scope?.["training.manage"];
  const manages = !!reach && !isReviewer(session);
  const inLang = (x: Localized | null | undefined) => pick(x, lang, session.tenant.defaultLocale);
  const numbers = numberFormat(lang);
  const r = t.requirements;
  useLayoutEffect(
    () => () => {
      setAdding(false);
      setEnding(null);
      setSaid(null);
    },
    [],
  );

  useEffect(() => {
    let current = true;
    api<{ items: Requirement[] }>("/training/requirements")
      .then((next) => current && setItems(next.items))
      .catch((err) => current && setFailed(loadProblem(err)));
    return () => {
      current = false;
    };
  }, [round]);
  useEffect(() => {
    let current = true;
    api<OrgUnit[]>("/org-units").then((u) => current && setUnits(u), () => {});
    api<{ items: JobRole[] }>("/job-roles").then((x) => current && setRoles(x.items), () => {});
    api<{ items: Course[] }>("/training/courses?pageSize=100").then((x) => current && setCourses(x.items), () => {});
    return () => {
      current = false;
    };
  }, []);

  const unitName = (id: string) => inLang(units.find((u) => u.id === id)?.name) || t.someUnit;
  const roleName = (id: string | null) => (id ? inLang(roles.find((x) => x.id === id)?.name) || t.someJobRole : r.everyone);
  const allowed = units.filter((u) => reach === "all" || (Array.isArray(reach) && reach.includes(u.id)));

  async function add(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const due = Number(data.get("dueDays"));
    const role = String(data.get("jobRoleId") ?? "");
    try {
      const made = await api<Requirement & { covers: number; pending: boolean }>("/training/requirements", {
        method: "POST",
        body: {
          courseId: String(data.get("courseId")),
          orgUnitId: String(data.get("orgUnitId")),
          ...(role ? { jobRoleId: role } : {}),
          kind: String(data.get("kind")),
          ...(due ? { dueDays: due } : {}),
        },
      });
      setAdding(false);
      setSaid(null);
      toast(fill(r.added, { covers: numbers.format(made.covers ?? 0) }));
      setRound((n) => n + 1);
    } catch (err) {
      setSaid({ ok: false, text: explain(err) });
    }
  }

  return (
    <>
      <PageHeader
        title={r.title}
        description={r.description}
        actions={manages && !adding && <Button onClick={() => setAdding(true)}>{r.add}</Button>}
      />
      {said && (
        <p role={said.ok ? "status" : "alert"} className={`mt-4 text-sm ${said.ok ? "text-accent-text" : "text-danger"}`}>
          {said.text}
        </p>
      )}
      {adding && (
        <form onSubmit={add} className="mt-6 flex flex-col gap-4 rounded-panel border border-line bg-sunken p-4">
          <h2 className="text-base font-semibold">{r.add}</h2>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={r.course}>
              <select name="courseId" required defaultValue="" className={inputClass}>
                <option value="" disabled>
                  {t.choose}
                </option>
                {courses
                  .filter((c) => c.publishedVersion)
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {`${c.code} · ⁨${inLang(c.name)}⁩`}
                    </option>
                  ))}
              </select>
            </Field>
            <Field label={r.unit} help={r.unitHelp}>
              <select name="orgUnitId" required defaultValue="" className={inputClass}>
                <option value="" disabled>
                  {t.choose}
                </option>
                {unitOptions(allowed, (u) => inLang(u.name)).map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.label}
                  </option>
                ))}
              </select>
            </Field>
            <Field label={r.jobRole}>
              <select name="jobRoleId" defaultValue="" className={inputClass}>
                <option value="">{r.everyone}</option>
                {roles
                  .filter((x) => x.active)
                  .map((x) => (
                    <option key={x.id} value={x.id}>
                      {inLang(x.name)}
                    </option>
                  ))}
              </select>
            </Field>
            <Field label={r.kind}>
              <select name="kind" defaultValue="mandatory" className={inputClass}>
                <option value="mandatory">{r.kinds.mandatory}</option>
                <option value="recommended">{r.kinds.recommended}</option>
              </select>
            </Field>
            <Field label={r.dueDays} help={r.dueDaysHelp}>
              <input name="dueDays" type="number" min={1} max={365} dir="ltr" className={inputClass} />
            </Field>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="submit">{r.add}</Button>
            <Button variant="secondary" onClick={() => setAdding(false)}>
              {t.cancel}
            </Button>
          </div>
        </form>
      )}
      <div className="mt-6">
        <Panel>
          {failed ? (
            <ErrorState>{problemText(t, failed)}</ErrorState>
          ) : !items ? (
            <Skeleton label={t.loading} />
          ) : items.length === 0 ? (
            <EmptyState>{r.empty}</EmptyState>
          ) : (
            <ul>
              {items.map((x) => (
                <li key={x.id} className="flex flex-col gap-2 border-b border-line px-4 py-3 last:border-b-0">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-sm">
                    <Link href={coursePath(lang, x.courseId)} className="font-medium text-accent-text hover:underline">
                      <bdi dir="ltr">{x.course.code}</bdi>
                    </Link>
                    <bdi>{inLang(x.course.name)}</bdi>
                    <Pill tone={x.kind === "mandatory" ? "warn" : "neutral"}>{r.kinds[x.kind]}</Pill>
                    {x.endedAt && <Pill tone="neutral">{r.ended}</Pill>}
                  </div>
                  <p className="text-sm text-muted">
                    <bdi>{unitName(x.orgUnitId)}</bdi> · <bdi>{roleName(x.jobRoleId)}</bdi>
                    {x.dueDays && <> · {fill(r.within, { days: durationFormat(lang)(x.dueDays, "day") })}</>}
                    {" · "}
                    {fill(r.open, { count: numbers.format(x.openAssignments) })}
                  </p>
                  {x.manages && !x.endedAt && !isReviewer(session) && (
                    <div>
                      <button type="button" onClick={() => setEnding(x.id)} className="text-meta font-medium text-accent-text hover:underline">
                        {r.end}
                      </button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>
      {(() => {
        const x = items?.find((i) => i.id === ending);
        return (
          <ConfirmDialog
            open={!!x}
            onClose={() => setEnding(null)}
            title={r.end}
            confirm={r.end}
            danger
            reason={{ label: r.endReason }}
            explain={explain}
            onConfirm={async (reason) => {
              if (!x) return;
              await api(`/training/requirements/${x.id}/end`, { method: "POST", body: { reason, revision: x.revision } });
              setSaid(null);
              toast(r.endedDone);
              setRound((n) => n + 1);
            }}
          >
            {x && (
              <p>
                <bdi dir="ltr" className="font-medium">{x.course.code}</bdi> <bdi>{inLang(x.course.name)}</bdi>
                <span className="block text-muted">
                  <bdi>{unitName(x.orgUnitId)}</bdi> · <bdi>{roleName(x.jobRoleId)}</bdi>
                </span>
              </p>
            )}
          </ConfirmDialog>
        );
      })()}
    </>
  );
}

/** Assignments: assign a course to people, move a due date, withdraw. */
export function Assignments({ lang, t }: { lang: string; t: TrainingText }) {
  const session = useSession();
  const [state, setState] = useState("");
  const [items, setItems] = useState<Assignment[] | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [round, setRound] = useState(0);
  const [assigning, setAssigning] = useState(false);
  const [open, setOpen] = useState<{ id: string; what: "due" | "withdraw" } | null>(null);
  const toast = useToast();
  const [courses, setCourses] = useState<Course[]>([]);
  const [people, setPeople] = useState<Map<string, Localized>>(new Map());
  const [said, setSaid] = useState<{ ok: boolean; text: string } | null>(null);
  const explain = useExplain(t);
  const manages = !!session.scope?.["training.manage"] && !isReviewer(session);
  const today = todayIn(session.tenant.timeZone);
  const day = dayFormat(lang);
  const numbers = numberFormat(lang);
  const inLang = (x: Localized | null | undefined) => pick(x, lang, session.tenant.defaultLocale);
  const a = t.assignments;
  useLayoutEffect(
    () => () => {
      setAssigning(false);
      setOpen(null);
      setSaid(null);
    },
    [],
  );

  useEffect(() => {
    let current = true;
    api<{ items: Assignment[] }>(`/training/assignments?pageSize=100${state ? `&state=${state}` : ""}`)
      .then((next) => {
        if (!current) return;
        setItems(next.items);
        setFailed(null);
      })
      .catch((err) => current && setFailed(loadProblem(err)));
    return () => {
      current = false;
    };
  }, [state, round]);
  useEffect(() => {
    if (!assigning) return;
    let current = true;
    api<{ items: Course[] }>("/training/courses?pageSize=100").then((x) => current && setCourses(x.items), () => {});
    return () => {
      current = false;
    };
  }, [assigning]);

  async function assign(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const userIds = [...people.keys()];
    try {
      const made = await api<{ asked: number; made: number }>("/training/assignments", {
        method: "POST",
        body: {
          courseId: String(data.get("courseId")),
          userIds,
          dueOn: String(data.get("dueOn")),
          reason: String(data.get("reason") ?? "").trim(),
        },
      });
      setAssigning(false);
      setPeople(new Map());
      setSaid(null);
      toast(fill(a.assigned, { made: numbers.format(made.made), asked: numbers.format(made.asked) }));
      setRound((n) => n + 1);
    } catch (err) {
      setSaid({ ok: false, text: explain(err) });
    }
  }

  async function act(x: Assignment, what: "due" | "withdraw", data: FormData) {
    try {
      await api(`/training/assignments/${x.id}/${what}`, {
        method: "POST",
        body: {
          ...(what === "due" ? { dueOn: String(data.get("dueOn")) } : {}),
          reason: String(data.get("reason") ?? "").trim(),
          revision: x.revision,
        },
      });
      setOpen(null);
      setSaid(null);
      toast(what === "due" ? a.dueMoved : a.withdrawn);
      setRound((n) => n + 1);
    } catch (err) {
      setSaid({ ok: false, text: explain(err) });
    }
  }

  return (
    <>
      <PageHeader
        title={a.title}
        description={a.description}
        actions={manages && !assigning && <Button onClick={() => setAssigning(true)}>{a.assign}</Button>}
      />
      {said && (
        <p role={said.ok ? "status" : "alert"} className={`mt-4 text-sm ${said.ok ? "text-accent-text" : "text-danger"}`}>
          {said.text}
        </p>
      )}
      {assigning && (
        <form onSubmit={assign} className="mt-6 flex flex-col gap-4 rounded-panel border border-line bg-sunken p-4">
          <h2 className="text-base font-semibold">{a.assign}</h2>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={a.course}>
              <select name="courseId" required defaultValue="" className={inputClass}>
                <option value="" disabled>
                  {t.choose}
                </option>
                {courses
                  .filter((c) => c.publishedVersion)
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {`${c.code} · ⁨${inLang(c.name)}⁩`}
                    </option>
                  ))}
              </select>
            </Field>
            <Field label={a.dueOn}>
              <input name="dueOn" type="date" required min={today} dir="ltr" className={inputClass} />
            </Field>
          </div>
          <PeoplePicker lang={lang} t={t} legend={a.people} chosen={people} onChange={setPeople} />
          <Field label={a.reason}>
            <input name="reason" required maxLength={1000} dir="auto" className={inputClass} />
          </Field>
          <div className="flex flex-wrap gap-2">
            <Button type="submit">{a.assign}</Button>
            <Button variant="secondary" onClick={() => setAssigning(false)}>
              {t.cancel}
            </Button>
          </div>
        </form>
      )}
      <div className="mt-6 max-w-xs">
        <Field label={a.filter}>
          <select value={state} onChange={(e) => setState(e.target.value)} className={inputClass}>
            <option value="">{a.all}</option>
            {(["open", "due", "overdue", "expired", "completed", "withdrawn"] as const).map((s) => (
              <option key={s} value={s}>
                {a.states[s]}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <div className="mt-4">
        <Panel>
          {failed ? (
            <ErrorState>{problemText(t, failed)}</ErrorState>
          ) : !items ? (
            <Skeleton label={t.loading} />
          ) : items.length === 0 ? (
            <EmptyState>{a.empty}</EmptyState>
          ) : (
            <ul>
              {items.map((x) => (
                <li key={x.id} className="flex flex-col gap-2 border-b border-line px-4 py-3 last:border-b-0">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-sm">
                    <bdi className="font-medium">{inLang(x.person.name)}</bdi>
                    <StatePill t={t} state={x.state} />
                  </div>
                  <p className="text-sm">
                    <Link href={coursePath(lang, x.course.id)} className="text-accent-text hover:underline">
                      <bdi dir="ltr">{x.course.code}</bdi>
                    </Link>{" "}
                    <bdi>{inLang(x.course.name)}</bdi>
                  </p>
                  <p className="text-meta text-muted">
                    {fill(t.mine.dueOn, { date: day(x.dueOn) ?? "" })}
                    {x.dueOn !== x.originalDueOn && <> · {fill(a.firstDue, { date: day(x.originalDueOn) ?? "" })}</>}
                  </p>
                  {manages && (x.state === "due" || x.state === "overdue" || x.state === "expired") &&
                    (open?.id === x.id && open.what === "due" ? (
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          void act(x, open.what, new FormData(e.currentTarget));
                        }}
                        className="flex flex-col gap-2"
                      >
                        <Field label={a.newDue}>
                          <input name="dueOn" type="date" required min={today} dir="ltr" defaultValue={x.dueOn} className={`${inputClass} sm:max-w-56`} />
                        </Field>
                        <Field label={a.reason}>
                          <input name="reason" required maxLength={1000} dir="auto" className={inputClass} />
                        </Field>
                        <div className="flex flex-wrap gap-2">
                          <Button type="submit" variant="secondary">
                            {a.moveDue}
                          </Button>
                          <Button variant="secondary" onClick={() => setOpen(null)}>
                            {t.cancel}
                          </Button>
                        </div>
                      </form>
                    ) : (
                      <div className="flex flex-wrap gap-x-4">
                        <button type="button" onClick={() => setOpen({ id: x.id, what: "due" })} className="text-meta font-medium text-accent-text hover:underline">
                          {a.moveDue}
                        </button>
                        <button type="button" onClick={() => setOpen({ id: x.id, what: "withdraw" })} className="text-meta font-medium text-accent-text hover:underline">
                          {a.withdraw}
                        </button>
                      </div>
                    ))}
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>
      {(() => {
        const x = open?.what === "withdraw" ? items?.find((i) => i.id === open.id) : undefined;
        return (
          <ConfirmDialog
            open={!!x}
            onClose={() => setOpen(null)}
            title={a.withdraw}
            confirm={a.withdraw}
            danger
            reason={{ label: a.reason }}
            explain={explain}
            onConfirm={async (reason) => {
              if (!x) return;
              await api(`/training/assignments/${x.id}/withdraw`, { method: "POST", body: { reason, revision: x.revision } });
              setSaid(null);
              toast(a.withdrawn);
              setRound((n) => n + 1);
            }}
          >
            {x && (
              <p>
                <bdi className="font-medium">{inLang(x.person.name)}</bdi>
                <span className="block">
                  <bdi dir="ltr">{x.course.code}</bdi> <bdi>{inLang(x.course.name)}</bdi>
                </span>
              </p>
            )}
          </ConfirmDialog>
        );
      })()}
    </>
  );
}
