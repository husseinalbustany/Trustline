"use client";

import Link from "next/link";
import { useEffect, useLayoutEffect, useState, type FormEvent } from "react";
import { useSession } from "@/components/shell/session";
import { Button } from "@/components/ui/button";
import { Field, inputClass } from "@/components/ui/field";
import { PageHeader } from "@/components/ui/page-header";
import { EmptyState, Panel } from "@/components/ui/panel";
import { Pill } from "@/components/ui/pill";
import { api } from "@/lib/api";
import { dayFormat, durationFormat, fill, numberFormat } from "@/lib/format";
import { isReviewer, type OrgUnit } from "@/lib/identity";
import { pick, type Localized } from "@/lib/localized";
import { unitOptions } from "@/lib/org-units";
import { todayIn } from "@/lib/policies";
import { coursePath, type Assignment, type Course, type JobRole, type Requirement } from "@/lib/training";
import { loadProblem, problemText, StatePill, useExplain, type TrainingText } from "./common";
import { CompleteOnline, TrainingRecords } from "./records";

const order = { overdue: 0, due: 1, completed: 2, withdrawn: 3 } as const;

/** My training: overdue and due first, then what is done. */
export function MyTraining({ lang, t }: { lang: string; t: TrainingText }) {
  const session = useSession();
  const [items, setItems] = useState<Assignment[] | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [round, setRound] = useState(0);
  const [said, setSaid] = useState<string | null>(null);
  const day = dayFormat(lang);
  const inLang = (x: Localized | null | undefined) => pick(x, lang, session.tenant.defaultLocale);
  const m = t.mine;
  useLayoutEffect(() => () => setSaid(null), []);

  useEffect(() => {
    let current = true;
    api<{ items: Assignment[] }>("/training/me")
      .then((next) => current && setItems(next.items))
      .catch((err) => current && setFailed(loadProblem(err)));
    return () => {
      current = false;
    };
  }, [round]);

  const sorted = [...(items ?? [])].sort((a, b) => order[a.state] - order[b.state] || a.dueOn.localeCompare(b.dueOn));
  return (
    <>
      <PageHeader title={m.title} description={m.description} />
      {said && (
        <p role="status" className="mt-4 rounded-md border border-accent bg-accent-soft px-3 py-2 text-sm">
          {said}
        </p>
      )}
      <div className="mt-6 flex flex-col gap-4">
        <Panel>
          {failed ? (
            <EmptyState>{problemText(t, failed)}</EmptyState>
          ) : !items ? (
            <EmptyState>{t.loading}</EmptyState>
          ) : sorted.length === 0 ? (
            <EmptyState>{m.empty}</EmptyState>
          ) : (
            <ul>
              {sorted.map((a) => (
                <li key={a.id} className="border-b border-line px-4 py-3 last:border-b-0">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                    <Link href={coursePath(lang, a.course.id)} className="font-medium text-accent hover:underline">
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
                  {(a.state === "due" || a.state === "overdue") && (
                    <p className="mt-0.5 text-xs text-muted">{m.how[a.course.delivery]}</p>
                  )}
                  {(a.state === "due" || a.state === "overdue") &&
                    (a.course.delivery === "online" || a.course.delivery === "blended") && (
                      <CompleteOnline
                        t={t}
                        assignment={a}
                        onDone={() => {
                          setSaid(t.records.completed);
                          setRound((n) => n + 1);
                        }}
                      />
                    )}
                </li>
              ))}
            </ul>
          )}
        </Panel>
        <TrainingRecords lang={lang} t={t} userId={session.user.id} round={round} title={t.records.mine} />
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
      setSaid({ ok: true, text: fill(r.added, { covers: numbers.format(made.covers ?? 0) }) });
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
        <p role={said.ok ? "status" : "alert"} className={`mt-4 text-sm ${said.ok ? "text-accent" : "text-danger"}`}>
          {said.text}
        </p>
      )}
      {adding && (
        <form onSubmit={add} className="mt-6 flex flex-col gap-4 rounded-lg border border-line bg-surface p-4">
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
            <EmptyState>{problemText(t, failed)}</EmptyState>
          ) : !items ? (
            <EmptyState>{t.loading}</EmptyState>
          ) : items.length === 0 ? (
            <EmptyState>{r.empty}</EmptyState>
          ) : (
            <ul>
              {items.map((x) => (
                <li key={x.id} className="flex flex-col gap-2 border-b border-line px-4 py-3 last:border-b-0">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-sm">
                    <Link href={coursePath(lang, x.courseId)} className="font-medium text-accent hover:underline">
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
                    ending === x.id ? (
                      <form
                        onSubmit={async (e) => {
                          e.preventDefault();
                          const reason = String(new FormData(e.currentTarget).get("reason") ?? "").trim();
                          try {
                            await api(`/training/requirements/${x.id}/end`, { method: "POST", body: { reason, revision: x.revision } });
                            setEnding(null);
                            setSaid({ ok: true, text: r.endedDone });
                            setRound((n) => n + 1);
                          } catch (err) {
                            setSaid({ ok: false, text: explain(err) });
                          }
                        }}
                        className="flex flex-col gap-2"
                      >
                        <Field label={r.endReason}>
                          <input name="reason" required maxLength={1000} dir="auto" className={inputClass} />
                        </Field>
                        <div className="flex flex-wrap gap-2">
                          <Button type="submit" variant="secondary">{r.end}</Button>
                          <Button variant="secondary" onClick={() => setEnding(null)}>{t.cancel}</Button>
                        </div>
                      </form>
                    ) : (
                      <div>
                        <button type="button" onClick={() => setEnding(x.id)} className="text-xs font-medium text-accent hover:underline">
                          {r.end}
                        </button>
                      </div>
                    )
                  )}
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>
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
  const [courses, setCourses] = useState<Course[]>([]);
  const [people, setPeople] = useState<{ id: string; name: Localized }[]>([]);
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
    api<{ id: string; name: Localized; status: string }[]>("/users").then(
      (u) => current && setPeople(u.filter((x) => x.status === "active")),
      () => {},
    );
    return () => {
      current = false;
    };
  }, [assigning]);

  async function assign(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const userIds = people.filter((p) => data.get(`p-${p.id}`) === "on").map((p) => p.id);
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
      setSaid({ ok: true, text: fill(a.assigned, { made: numbers.format(made.made), asked: numbers.format(made.asked) }) });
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
      setSaid({ ok: true, text: what === "due" ? a.dueMoved : a.withdrawn });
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
        <p role={said.ok ? "status" : "alert"} className={`mt-4 text-sm ${said.ok ? "text-accent" : "text-danger"}`}>
          {said.text}
        </p>
      )}
      {assigning && (
        <form onSubmit={assign} className="mt-6 flex flex-col gap-4 rounded-lg border border-line bg-surface p-4">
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
          <fieldset className="flex max-h-64 flex-col gap-1 overflow-y-auto rounded-md border border-line bg-background p-3">
            <legend className="px-1 text-sm font-medium">{a.people}</legend>
            {people.map((p) => (
              <label key={p.id} className="flex min-h-9 items-center gap-2 text-sm">
                <input type="checkbox" name={`p-${p.id}`} className="size-4 accent-accent" />
                <bdi>{inLang(p.name)}</bdi>
              </label>
            ))}
          </fieldset>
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
            {(["open", "due", "overdue", "completed", "withdrawn"] as const).map((s) => (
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
            <EmptyState>{problemText(t, failed)}</EmptyState>
          ) : !items ? (
            <EmptyState>{t.loading}</EmptyState>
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
                    <Link href={coursePath(lang, x.course.id)} className="text-accent hover:underline">
                      <bdi dir="ltr">{x.course.code}</bdi>
                    </Link>{" "}
                    <bdi>{inLang(x.course.name)}</bdi>
                  </p>
                  <p className="text-xs text-muted">
                    {fill(t.mine.dueOn, { date: day(x.dueOn) ?? "" })}
                    {x.dueOn !== x.originalDueOn && <> · {fill(a.firstDue, { date: day(x.originalDueOn) ?? "" })}</>}
                  </p>
                  {manages && (x.state === "due" || x.state === "overdue") &&
                    (open?.id === x.id ? (
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          void act(x, open.what, new FormData(e.currentTarget));
                        }}
                        className="flex flex-col gap-2"
                      >
                        {open.what === "due" && (
                          <Field label={a.newDue}>
                            <input name="dueOn" type="date" required min={today} dir="ltr" defaultValue={x.dueOn} className={`${inputClass} sm:max-w-56`} />
                          </Field>
                        )}
                        <Field label={a.reason}>
                          <input name="reason" required maxLength={1000} dir="auto" className={inputClass} />
                        </Field>
                        <div className="flex flex-wrap gap-2">
                          <Button type="submit" variant="secondary">
                            {open.what === "due" ? a.moveDue : a.withdraw}
                          </Button>
                          <Button variant="secondary" onClick={() => setOpen(null)}>
                            {t.cancel}
                          </Button>
                        </div>
                      </form>
                    ) : (
                      <div className="flex flex-wrap gap-x-4">
                        <button type="button" onClick={() => setOpen({ id: x.id, what: "due" })} className="text-xs font-medium text-accent hover:underline">
                          {a.moveDue}
                        </button>
                        <button type="button" onClick={() => setOpen({ id: x.id, what: "withdraw" })} className="text-xs font-medium text-accent hover:underline">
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
    </>
  );
}
