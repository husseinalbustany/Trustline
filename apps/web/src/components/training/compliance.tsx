"use client";

import { ErrorState, Skeleton } from "@/components/ui/states";
import { FileDown } from "lucide-react";
import { useEffect, useLayoutEffect, useState } from "react";
import { useSession } from "@/components/shell/session";
import { Button } from "@/components/ui/button";
import { Field, inputClass } from "@/components/ui/field";
import { PageHeader } from "@/components/ui/page-header";
import { Panel } from "@/components/ui/panel";
import { Pill } from "@/components/ui/pill";
import { api, download } from "@/lib/api";
import { dayFormat, fill, numberFormat } from "@/lib/format";
import { pick, type Localized } from "@/lib/localized";
import { loadProblem, problemText, useExplain, type TrainingText } from "./common";
import { personFilePath } from "./person-file";

type By = "unit" | "course" | "job_role";
type State = "overdue" | "expired" | "expiring" | "compliant";
type Row = { key: string | null; counted: number; compliant: number; share: number | null; overdue: number; expired: number; expiring: number };
type Summary = {
  today: string;
  measure: { value: number | null; numerator: number; denominator: number; target: number; met: boolean | null };
  total: { counted: number; compliant: number; overdue: number; expired: number; expiring: number; share: number | null };
  rows: Row[];
  names: Record<string, Localized & { code?: string }>;
};
type People = {
  items: { person: { id: string; name: Localized; employeeNumber: string | null }; course: { id: string; code: string; name: Localized }; state: string; dueOn: string | null; validUntil: string | null }[];
  total: number;
  truncated: boolean;
};

const filterKey = { unit: "orgUnitId", course: "courseId", job_role: "jobRoleId" } as const;

/**
 * Training compliance within the reader's reach: the share of required
 * training that counts today, by unit, course or job role, against the
 * client's target. Each figure opens the people behind it; each view has
 * its CSV.
 */
export function Compliance({ lang, t }: { lang: string; t: TrainingText }) {
  const session = useSession();
  const [by, setBy] = useState<By>("unit");
  const [summary, setSummary] = useState<Summary | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [list, setList] = useState<null | { state: State; key: string | null; label: string }>(null);
  const [people, setPeople] = useState<People | null>(null);
  const [error, setError] = useState<string | null>(null);
  const explain = useExplain(t);
  const numbers = numberFormat(lang);
  const day = dayFormat(lang);
  const inLang = (x: Localized | null | undefined) => pick(x, lang, session.tenant.defaultLocale);
  const c = t.compliance;
  const locale = session.tenant.locales.includes(lang) ? lang : session.tenant.defaultLocale;
  useLayoutEffect(
    () => () => {
      setList(null);
      setError(null);
    },
    [],
  );

  useEffect(() => {
    let current = true;
    api<Summary>(`/training/compliance?by=${by}`)
      .then((next) => {
        if (!current) return;
        setSummary(next);
        setFailed(null);
      })
      .catch((err) => current && setFailed(loadProblem(err)));
    return () => {
      current = false;
    };
  }, [by]);

  const peopleQuery = (l: { state: State; key: string | null }) =>
    new URLSearchParams({ state: l.state, ...(l.key ? { [filterKey[by]]: l.key } : {}) });

  useEffect(() => {
    if (!list) return;
    let current = true;
    api<People>(`/training/compliance/people?${peopleQuery(list)}`).then(
      (next) => current && setPeople(next),
      (err) => current && setError(explain(err)),
    );
    return () => {
      current = false;
    };
    // The list follows the figure chosen.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [list]);

  const share = (v: number | null) => (v === null ? "—" : `${numbers.format(v)} %`);
  const nameOf = (key: string | null) => {
    if (!key) return by === "job_role" ? c.noJobRole : c.wholeOrganization;
    const n = summary?.names[key];
    return n ? `${n.code ? `${n.code} · ` : ""}${inLang(n)}` : t.someUnit;
  };
  async function csv(path: string) {
    setError(null);
    try {
      await download(path);
    } catch (err) {
      setError(explain(err));
    }
  }
  const figure = (key: string | null, label: string, state: State, n: number, tone: string) =>
    n === 0 ? (
      <span className="text-muted">{numbers.format(0)}</span>
    ) : (
      <button
        type="button"
        onClick={() => {
          setPeople(null);
          setList({ state, key, label });
        }}
        className={`font-medium underline-offset-2 hover:underline ${tone}`}
      >
        {numbers.format(n)}
      </button>
    );
  const cell = "border-b border-line px-3 py-2 text-start align-top";

  return (
    <>
      <PageHeader title={c.title} description={c.description} />
      <div className="mt-6 flex flex-wrap items-end gap-3">
        <div className="basis-56">
          <Field label={c.by}>
            <select
              value={by}
              onChange={(e) => {
                setList(null);
                setBy(e.target.value as By);
              }}
              className={inputClass}
            >
              {(["unit", "course", "job_role"] as const).map((b) => (
                <option key={b} value={b}>
                  {c.byOptions[b]}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <Button variant="secondary" className="h-10" onClick={() => void csv(`/training/compliance/export?${new URLSearchParams({ by, locale })}`)}>
          <FileDown className="size-4" aria-hidden />
          {t.file.csv}
        </Button>
      </div>
      {error && (
        <p role="alert" className="mt-3 text-sm text-danger">
          {error}
        </p>
      )}
      <div className="mt-4 flex flex-col gap-6">
        <Panel>
          {failed ? (
            <ErrorState>{problemText(t, failed)}</ErrorState>
          ) : !summary ? (
            <Skeleton label={t.loading} />
          ) : (
            <div className="flex flex-col gap-3 p-4 text-sm">
              <p className="flex flex-wrap items-center gap-3">
                <span className="text-display font-semibold tabular-nums">{share(summary.measure.value)}</span>
                <span className="text-muted">
                  {fill(c.overall, { compliant: numbers.format(summary.total.compliant), counted: numbers.format(summary.total.counted) })}
                </span>
                <Pill tone={summary.measure.met === false ? "danger" : summary.measure.met ? "good" : "neutral"}>
                  {fill(c.target, { target: numbers.format(summary.measure.target) })}
                </Pill>
              </p>
              {summary.rows.length === 0 ? (
                <p className="text-muted">{c.empty}</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[40rem] border-collapse">
                    <thead>
                      <tr className="text-meta text-muted">
                        <th scope="col" className={cell}>{c.byOptions[by]}</th>
                        <th scope="col" className={cell}>{c.share}</th>
                        <th scope="col" className={cell}>{c.states.compliant}</th>
                        <th scope="col" className={cell}>{c.states.overdue}</th>
                        <th scope="col" className={cell}>{c.states.expired}</th>
                        <th scope="col" className={cell}>{c.states.expiring}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {summary.rows.map((r) => {
                        const label = nameOf(r.key);
                        return (
                          <tr key={r.key ?? "none"}>
                            <th scope="row" className={`${cell} font-normal`}>
                              <bdi>{label}</bdi>
                            </th>
                            <td className={`${cell} tabular-nums ${r.share !== null && r.share < summary.measure.target ? "font-semibold text-danger" : ""}`}>
                              {share(r.share)}
                            </td>
                            <td className={cell}>
                              {figure(r.key, label, "compliant", r.compliant, "text-accent-text")}
                              <span className="text-meta text-muted"> / {numbers.format(r.counted)}</span>
                            </td>
                            <td className={cell}>{figure(r.key, label, "overdue", r.overdue, "text-danger")}</td>
                            <td className={cell}>{figure(r.key, label, "expired", r.expired, "text-danger")}</td>
                            <td className={cell}>{figure(r.key, label, "expiring", r.expiring, "text-warn")}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </Panel>
        {list && (
          <Panel title={fill(c.peopleTitle, { state: c.states[list.state], of: list.label })}>
            <div className="flex flex-col gap-3 p-4 text-sm">
              <div>
                <Button
                  variant="secondary"
                  onClick={() => void csv(`/training/compliance/people/export?${peopleQuery(list)}&${new URLSearchParams({ locale })}`)}
                >
                  <FileDown className="size-4" aria-hidden />
                  {t.file.csv}
                </Button>
              </div>
              {!people ? (
                <p className="text-muted">{t.loading}</p>
              ) : people.items.length === 0 ? (
                <p className="text-muted">{t.file.none}</p>
              ) : (
                <ul>
                  {people.items.map((p, i) => (
                    <li key={`${p.person.id}-${p.course.id}-${i}`} className="flex flex-col gap-0.5 border-b border-line py-2 last:border-b-0">
                      <span className="flex flex-wrap items-center gap-2">
                        <a href={personFilePath(lang, p.person.id)} className="font-medium text-accent-text hover:underline">
                          <bdi>{inLang(p.person.name)}</bdi>
                        </a>
                        {p.person.employeeNumber && <bdi dir="ltr" className="text-meta text-muted">{p.person.employeeNumber}</bdi>}
                      </span>
                      <span>
                        <bdi dir="ltr">{p.course.code}</bdi> <bdi>{inLang(p.course.name)}</bdi>
                      </span>
                      <span className="text-meta text-muted">
                        {p.validUntil
                          ? fill(t.records.expires, { date: day(p.validUntil) ?? "" })
                          : p.dueOn
                            ? fill(t.mine.dueOn, { date: day(p.dueOn) ?? "" })
                            : ""}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              {people?.truncated && <p className="text-meta text-muted">{fill(c.truncated, { total: numbers.format(people.total) })}</p>}
            </div>
          </Panel>
        )}
      </div>
    </>
  );
}
