"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useSession } from "@/components/shell/session";
import { Pill } from "@/components/ui/pill";
import type { Dictionary } from "@/i18n/dictionaries";
import { api } from "@/lib/api";
import { actionPath, type ActionList } from "@/lib/actions";
import { dayFormat, fill, numberFormat } from "@/lib/format";
import { pick } from "@/lib/localized";

type Mine = { open: ActionList; inProgress: ActionList; overdue: number };

/**
 * The actions part of "My tasks": every action the reader owns and has in
 * hand, whatever record it came from (an incident, a committee, a risk),
 * with or without the actions module. The API's "mine" list, overdue first.
 */
export function ActionTasks({
  lang,
  t,
  onCount,
}: {
  lang: string;
  t: Dictionary["dashboard"]["actionTasks"];
  onCount: (n: number | null) => void;
}) {
  const session = useSession();
  const [mine, setMine] = useState<Mine | null>(null);
  const [failed, setFailed] = useState(false);
  const numbers = numberFormat(lang);
  const day = dayFormat(lang);

  useEffect(() => {
    let current = true;
    Promise.all([
      api<ActionList>("/actions?view=mine&status=open&pageSize=5"),
      api<ActionList>("/actions?view=mine&status=in_progress&pageSize=5"),
      api<ActionList>("/actions?view=mine&state=overdue&pageSize=1"),
    ])
      .then(([open, inProgress, overdue]) => {
        if (!current) return;
        setMine({ open, inProgress, overdue: overdue.total });
        onCount(open.total + inProgress.total);
      })
      .catch(() => {
        if (!current) return;
        setFailed(true);
        onCount(null);
      });
    return () => {
      current = false;
    };
  }, [onCount]);

  if (failed) return <p className="px-4 py-3 text-sm text-muted">{t.loadError}</p>;
  if (!mine) return null;
  const total = mine.open.total + mine.inProgress.total;
  if (total === 0) return null;
  // Overdue first, then the nearest due day: the order the list gives.
  const items = [...mine.open.items, ...mine.inProgress.items]
    .sort((a, b) => Number(b.overdue) - Number(a.overdue) || a.dueOn.localeCompare(b.dueOn))
    .slice(0, 5);
  return (
    <div className="flex flex-col gap-3 border-t border-line p-4 first:border-t-0">
      <h3 className="text-sm font-medium">{t.title}</h3>
      <ul className="flex flex-wrap gap-2 text-sm">
        {mine.overdue > 0 && (
          <li>
            <Pill tone="danger">{fill(t.overdue, { count: numbers.format(mine.overdue) })}</Pill>
          </li>
        )}
        <li>
          <Pill tone="neutral">{fill(t.open, { count: numbers.format(total) })}</Pill>
        </li>
      </ul>
      <ul className="flex flex-col">
        {items.map((x) => (
          <li key={x.id} className="flex flex-col gap-0.5 border-b border-line py-2 text-sm last:border-b-0">
            <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <Link href={actionPath(lang, x.id)} className="font-medium text-accent-text hover:underline">
                <bdi dir="ltr" className="whitespace-nowrap">
                  {x.reference}
                </bdi>
              </Link>
              <span className={`text-meta ${x.overdue ? "font-medium text-danger" : "text-muted"}`}>
                {fill(x.overdue ? t.wasDue : t.due, { date: day(x.dueOn) ?? "" })}
              </span>
            </span>
            <bdi className="break-words">{pick(x.title, lang, session.tenant.defaultLocale)}</bdi>
          </li>
        ))}
      </ul>
      <p className="text-sm">
        <Link href={`/${lang}/actions?view=mine`} className="text-accent-text hover:underline">
          {t.viewAll}
        </Link>
      </p>
    </div>
  );
}
