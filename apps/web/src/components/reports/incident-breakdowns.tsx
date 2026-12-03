"use client";

import { Skeleton } from "@/components/ui/states";
import { Download } from "lucide-react";
import { useEffect, useLayoutEffect, useState } from "react";
import { useSession } from "@/components/shell/session";
import { Button } from "@/components/ui/button";
import { Field, inputClass } from "@/components/ui/field";
import { EmptyState, Panel } from "@/components/ui/panel";
import { Pill } from "@/components/ui/pill";
import { api, download, permissionOf, statusOf } from "@/lib/api";
import { fill } from "@/lib/format";
import { pick, type Localized } from "@/lib/localized";
import { useFigures, type ReportsText } from "./reports-view";
import { TrendChart } from "./trend-chart";

const breakdowns = ["month", "type", "harm", "category", "unit", "channel"] as const;
type By = (typeof breakdowns)[number];
const types = ["incident", "near_miss", "hazard"] as const;
const harms = ["none", "mild", "moderate", "severe", "death"] as const;

type Row = {
  key: string;
  count: number;
  share: number | null;
  runningShare?: number | null;
  partial?: boolean;
  name?: Localized;
  code?: string;
  here?: boolean;
};
type Breakdown = {
  unitId: string | null;
  from: string;
  to: string;
  by: By;
  type: string | null;
  harmLevel: string | null;
  total: number;
  /** Reports marked as duplicates in the period: not in `total` or the rows. */
  duplicates?: number;
  median: number | null;
  currentMonth: string;
  asOf: string;
  rows: Row[];
};

type Loaded = { key: string; by: Partial<Record<By, Breakdown>>; failed: Partial<Record<By, string>> };

/**
 * The incidents behind the figures, counted from the records as they are
 * now: by month with its median, by type, by harm, by category in Pareto
 * order, by unit, and by channel for those told who reported. Each with
 * its CSV file.
 */
export function IncidentBreakdowns({
  lang,
  t,
  unitId,
  from,
  to,
}: {
  lang: string;
  t: ReportsText;
  unitId: string;
  from: string;
  to: string;
}) {
  const session = useSession();
  const f = useFigures(lang, t);
  const b = t.incidents;
  const [type, setType] = useState("");
  const [harm, setHarm] = useState("");
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [csvFailed, setCsvFailed] = useState<By | null>(null);
  useLayoutEffect(() => () => setCsvFailed(null), []);

  const query = new URLSearchParams({ from, to });
  if (unitId) query.set("unitId", unitId);
  if (type) query.set("type", type);
  if (harm) query.set("harmLevel", harm);
  const key = query.toString();
  // Who reported is asked for only by those who may be told it somewhere.
  const asked = breakdowns.filter((by) => by !== "channel" || session.permissions.includes("incidents.see_reporter"));

  useEffect(() => {
    let current = true;
    Promise.all(
      asked.map((by) =>
        api<Breakdown>(`/reports/incidents?${key}&by=${by}`).then(
          (answer) => ({ by, answer, problem: null as string | null }),
          (err) => ({
            by,
            answer: null,
            // Not told who reported over this scope: the channel is left out.
            problem:
              by === "channel" && permissionOf(err) === "incidents.see_reporter"
                ? "hidden"
                : statusOf(err) === 403
                  ? t.noAccess
                  : statusOf(err) === 404
                    ? t.unitGone
                    : t.loadError,
          }),
        ),
      ),
    ).then((answers) => {
      if (!current) return;
      const next: Loaded = { key, by: {}, failed: {} };
      for (const a of answers) {
        if (a.answer) next.by[a.by] = a.answer;
        else if (a.problem) next.failed[a.by] = a.problem;
      }
      setLoaded(next);
    });
    return () => {
      current = false;
    };
    // `asked` follows the session's permissions.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, t]);

  const data = loaded?.key === key ? loaded : null;
  const locale = session.tenant.locales.includes(lang) ? lang : session.tenant.defaultLocale;
  // Every breakdown refused for want of incident reach: say it once.
  const noReach = !!data && asked.every((by) => data.failed[by] && data.failed[by] !== "hidden") && !!data.failed.month;

  const label = (by: By, row: Row): string => {
    if (by === "type") return (b.type as Record<string, string>)[row.key] ?? row.key;
    if (by === "harm") return (b.harm as Record<string, string>)[row.key] ?? row.key;
    if (by === "channel") return (b.channel as Record<string, string>)[row.key] ?? row.key;
    if (by === "unit" && row.here) return b.here;
    if (by === "month") return f.month(row.key);
    return pick(row.name, lang, session.tenant.defaultLocale) || row.code || row.key;
  };

  const csv = (by: By) => (
    <div className="flex flex-col items-start gap-1">
      <Button
        variant="secondary"
        onClick={() => {
          setCsvFailed(null);
          const q = new URLSearchParams(query);
          q.set("by", by);
          q.set("locale", locale);
          download(`/reports/exports/incidents?${q}`).catch(() => setCsvFailed(by));
        }}
      >
        <Download className="size-4" aria-hidden />
        {t.csv}
      </Button>
      {csvFailed === by && (
        <p role="alert" className="text-sm text-danger">
          {t.csvFailed}
        </p>
      )}
    </div>
  );

  const bars = (by: By, d: Breakdown) => (
    <ul className="flex flex-col gap-2">
      {d.rows.map((row) => (
        <li key={row.key} className="text-sm">
          <div className="flex flex-wrap items-baseline justify-between gap-x-3">
            <bdi className="min-w-0 break-words">{label(by, row)}</bdi>
            <span className="tabular-nums whitespace-nowrap">
              {f.numbers.format(row.count)} <span className="text-muted">· {f.share(row.share)}</span>
              {by === "category" && row.runningShare !== undefined && (
                <span className="text-muted"> · {fill(b.running, { share: f.share(row.runningShare) })}</span>
              )}
            </span>
          </div>
          {/* The bar says the share again; the figures say it in words. */}
          <div className="mt-1 h-2 rounded-full bg-sunken" aria-hidden>
            <div
              className={`h-2 rounded-full ${row.here ? "bg-chart-2" : "bg-chart-1"}`}
              style={{ inlineSize: `${Math.min(100, row.share ?? 0)}%` }}
            />
          </div>
        </li>
      ))}
    </ul>
  );

  const section = (by: By) => {
    const d = data?.by[by];
    const failed = data?.failed[by];
    if (failed === "hidden") return null;
    // Only the channels sent are shown: none, and the panel is left out.
    if (by === "channel" && !d && !failed && data) return null;
    const title = b.by[by];
    return (
      <Panel key={by} title={title}>
        <div className="flex flex-col gap-4 p-4">
          {failed ? (
            <p className="text-sm text-muted">{failed}</p>
          ) : !d ? (
            <p className="text-sm text-muted">{t.loading}</p>
          ) : d.total === 0 && by !== "month" ? (
            <p className="text-sm text-muted">{b.none}</p>
          ) : by === "month" ? (
            <>
              <TrendChart
                label={fill(b.chart, { first: f.month(d.from), last: f.month(d.to) })}
                points={d.rows.map((row) => ({
                  month: row.key,
                  value: row.count,
                  met: null,
                  text: `${f.month(row.key)}: ${f.numbers.format(row.count)}${row.partial ? ` (${b.soFar})` : ""}`,
                }))}
                target={d.median}
                targetLabel={b.median}
                format={(v) => f.numbers.format(v)}
                firstMonth={f.month(d.rows[0]?.key ?? d.from)}
                lastMonth={f.month(d.rows[d.rows.length - 1]?.key ?? d.to)}
              />
              <p className="text-sm">
                {d.median === null
                  ? b.noMedian
                  : fill(b.medianIs, { median: f.numbers.format(d.median) })}
              </p>
              <details className="text-sm">
                <summary className="cursor-pointer text-accent-text">{t.trend.figures}</summary>
                <ul className="mt-2 flex flex-col gap-1">
                  {d.rows.map((row) => (
                    <li key={row.key} className="flex justify-between gap-3">
                      <span>
                        {f.month(row.key)}
                        {row.partial && <span className="text-muted"> ({b.soFar})</span>}
                      </span>
                      <span className="tabular-nums">{f.numbers.format(row.count)}</span>
                    </li>
                  ))}
                </ul>
              </details>
            </>
          ) : (
            <>
              {by === "category" && <p className="text-meta text-muted">{b.paretoHelp}</p>}
              {bars(by, d)}
            </>
          )}
          {d && (
            <div className="flex flex-wrap items-end justify-between gap-3">
              <p className="text-meta text-muted">
                {fill(b.total, { total: f.numbers.format(d.total) })} ·{" "}
                {typeof d.duplicates === "number" && d.duplicates > 0 && <>{fill(b.duplicates, { count: f.numbers.format(d.duplicates) })} · </>}
                {fill(t.current.asOf, { time: f.moment(d.asOf) })}
              </p>
              {csv(by)}
            </div>
          )}
        </div>
      </Panel>
    );
  };

  return (
    <section aria-label={b.title} className="flex flex-col gap-4">
      <div>
        <h2 className="text-lg font-semibold">
          {b.title}
        </h2>
        <p className="mt-1 max-w-2xl text-sm text-muted">{b.description}</p>
      </div>
      <div className="flex flex-wrap gap-4">
        <div className="w-full sm:w-56">
          <Field label={b.typeLabel}>
            <select value={type} onChange={(e) => setType(e.target.value)} className={inputClass}>
              <option value="">{b.all}</option>
              {types.map((x) => (
                <option key={x} value={x}>
                  {b.type[x]}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <div className="w-full sm:w-56">
          <Field label={b.harmLabel}>
            <select value={harm} onChange={(e) => setHarm(e.target.value)} className={inputClass}>
              <option value="">{b.all}</option>
              {harms.map((x) => (
                <option key={x} value={x}>
                  {b.harm[x]}
                </option>
              ))}
            </select>
          </Field>
        </div>
        {(type || harm) && (
          <div className="flex items-end">
            <Pill tone="neutral">{b.filtered}</Pill>
          </div>
        )}
      </div>
      {!data ? (
        <Panel>
          <Skeleton label={t.loading} />
        </Panel>
      ) : noReach ? (
        <Panel>
          <EmptyState>{data.failed.month}</EmptyState>
        </Panel>
      ) : (
        <div className="grid items-start gap-6 lg:grid-cols-2">{asked.map(section)}</div>
      )}
    </section>
  );
}
