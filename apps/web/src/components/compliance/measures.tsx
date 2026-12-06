"use client";

import { RotateCw } from "lucide-react";
import { useEffect, useState } from "react";
import { Panel } from "@/components/ui/panel";
import { useUiWords } from "@/components/ui/words";
import { api, statusOf } from "@/lib/api";
import type { Measures } from "@/lib/compliance";
import { dayFormat, fill, numberFormat, percentFormat } from "@/lib/format";
import type { ComplianceText } from "./parts";

/**
 * On-time performance of the calendar (docs/specs/compliance-calendar.md,
 * decision 13), over the API's default period (the last twelve months), for
 * whoever reads the whole calendar. Checks recorded later count by the day
 * they were performed, and are also counted apart, so that a share made
 * partly of records brought in is not read as one recorded as it happened.
 * Refused, it is not shown: the page around it says the rest.
 */
export function ComplianceMeasures({ lang, t }: { lang: string; t: ComplianceText }) {
  const w = useUiWords();
  const m = t.measures;
  const [round, setRound] = useState(0);
  const [answer, setAnswer] = useState<{ round: number; data: Measures } | null>(null);
  const [failed, setFailed] = useState<{ round: number; refused: boolean } | null>(null);

  useEffect(() => {
    let current = true;
    api<Measures>("/compliance/measures").then(
      (data) => current && setAnswer({ round, data }),
      (err) => current && setFailed({ round, refused: statusOf(err) === 403 }),
    );
    return () => {
      current = false;
    };
  }, [round]);

  const n = numberFormat(lang);
  const day = dayFormat(lang);
  const problem = failed?.round === round ? failed : null;
  if (problem?.refused) return null;
  const data = answer?.data ?? null;

  return (
    <Panel
      title={m.title}
      actions={
        data && data.onTimePercent !== null ? (
          <span className="text-section font-semibold tabular-nums">{fill(m.percent, { percent: percentFormat(lang)(data.onTimePercent) })}</span>
        ) : undefined
      }
    >
      <div className="flex flex-col gap-3 p-4 text-sm lg:px-5" aria-busy={!data && !problem ? true : undefined}>
        {problem ? (
          <div role="alert" className="flex flex-wrap items-center gap-3">
            <span>{m.loadError}</span>
            {w && (
              <button
                type="button"
                onClick={() => setRound((r) => r + 1)}
                className="inline-flex h-9 items-center gap-2 rounded-control border border-line-strong bg-panel px-3 text-sm font-medium hover:bg-hover"
              >
                <RotateCw className="size-4" aria-hidden />
                {w.tryAgain}
              </button>
            )}
          </div>
        ) : !data ? (
          <p className="text-muted">{m.loading}</p>
        ) : (
          <>
            <p className="text-meta text-muted">{fill(m.period, { from: day(data.from) ?? data.from, to: day(data.to) ?? data.to })}</p>
            {data.measured === 0 ? (
              <p className="text-muted">{m.none}</p>
            ) : (
              <>
                <dl className="grid grid-cols-3 gap-3">
                  {(
                    [
                      ["onTime", data.onTime],
                      ["late", data.late],
                      ["notPerformed", data.notPerformed],
                    ] as const
                  ).map(([key, value]) => (
                    <div key={key} className="flex flex-col gap-0.5 rounded-control border border-line px-3 py-2">
                      <dt className="text-meta text-muted">{m[key]}</dt>
                      <dd className="text-lg font-semibold tabular-nums">{n.format(value)}</dd>
                    </div>
                  ))}
                </dl>
                {data.recordedLate.total > 0 && <p className="text-meta text-muted">{fill(m.recordedLate, { n: n.format(data.recordedLate.total) })}</p>}
              </>
            )}
          </>
        )}
      </div>
    </Panel>
  );
}
