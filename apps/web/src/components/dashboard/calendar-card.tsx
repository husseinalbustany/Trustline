"use client";

import { ArrowRight } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useSession } from "@/components/shell/session";
import { KIND_LOOK, KindIcon, type CalendarText } from "@/components/calendar/parts";
import { Panel } from "@/components/ui/panel";
import type { Dictionary } from "@/i18n/dictionaries";
import { CALENDAR_KINDS, addDays, countByKind, fetchCalendar, type CalendarAnswer } from "@/lib/calendar";
import { fill, numberFormat, pluralFormat } from "@/lib/format";
import { todayIn } from "@/lib/policies";

/**
 * "Next 14 days": the reader's own dates by kind, from the calendar's
 * endpoint (scope=mine), with what is overdue, and a link to the calendar.
 */
export function CalendarCard({
  lang,
  t,
  kinds,
}: {
  lang: string;
  t: Dictionary["dashboard"]["calendarCard"];
  kinds: CalendarText;
}) {
  const session = useSession();
  const [answer, setAnswer] = useState<CalendarAnswer | null>(null);
  const [failed, setFailed] = useState(false);
  const numbers = numberFormat(lang);
  const plural = pluralFormat(lang);

  useEffect(() => {
    let current = true;
    const today = todayIn(session.tenant.timeZone);
    // What is still overdue from the month before counts too.
    fetchCalendar({ from: addDays(today, -31), to: addDays(today, 13), scope: "mine", types: [...CALENDAR_KINDS], locale: lang }).then(
      (data) => {
        if (current) setAnswer(data);
      },
      () => {
        if (current) setFailed(true);
      },
    );
    return () => {
      current = false;
    };
  }, [lang, session.tenant.timeZone]);

  const shown = answer ? answer.items.filter((i) => i.state === "overdue" || (i.date >= answer.today && i.state !== "done")) : [];
  const rows = countByKind(shown);
  return (
    <Panel
      title={t.title}
      actions={
        <Link href={`/${lang}/calendar`} className="inline-flex items-center gap-1 text-sm font-medium text-accent-text hover:underline">
          {t.open}
          <ArrowRight className="size-3.5 rtl:-scale-x-100" aria-hidden />
        </Link>
      }
    >
      {failed ? (
        <p className="px-4 py-3 text-sm text-muted">{t.loadError}</p>
      ) : !answer ? (
        <p className="px-4 py-3 text-sm text-muted">{kinds.loading}</p>
      ) : rows.length === 0 ? (
        <p className="px-4 py-3 text-sm text-muted">{t.empty}</p>
      ) : (
        <ul className="flex flex-col divide-y divide-line">
          {rows.map((row) => (
            <li key={row.kind}>
              <Link href={`/${lang}/calendar?view=list&types=${row.kind}`} className="flex items-center gap-3 px-4 py-2.5 hover:bg-hover">
                <span className={`inline-flex size-7 shrink-0 items-center justify-center rounded-control ${KIND_LOOK[row.kind].className}`}>
                  <KindIcon kind={row.kind} />
                </span>
                <span className="min-w-0 flex-1 text-sm">{kinds.kinds[row.kind]}</span>
                {row.overdue > 0 && (
                  <span className="text-xs font-semibold text-danger">
                    {fill(plural(kinds.overdueCount, row.overdue), { count: numbers.format(row.overdue) })}
                  </span>
                )}
                <span className="text-base font-semibold tabular-nums">{numbers.format(row.total)}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
