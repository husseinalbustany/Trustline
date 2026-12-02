"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useSession } from "@/components/shell/session";
import { Pill } from "@/components/ui/pill";
import type { Dictionary } from "@/i18n/dictionaries";
import { api } from "@/lib/api";
import { dayFormat, fill, numberFormat } from "@/lib/format";
import { pick, type Localized } from "@/lib/localized";
import { actionPath, riskPath } from "@/lib/risks";

type Kind = "review" | "action" | "closure_signature" | "acceptance_signature";
type Tasks = {
  counts: {
    reviewsOverdue: number;
    reviewsDue: number;
    actionsOpen: number;
    actionsOverdue: number;
    actionsDueSoon: number;
    signatures: number;
  };
  total: number;
  items: {
    kind: Kind;
    riskId: string | null;
    actionId: string | null;
    reference: string;
    title: Localized;
    dueOn: string | null;
    overdue: boolean;
  }[];
};

/**
 * The risk part of "My tasks": reviews and signatures waiting for the
 * reader, counted, and the soonest of them. Actions, risk actions among
 * them, are counted with all the others under "My actions".
 */
export function RiskTasks({ lang, t, onCount }: { lang: string; t: Dictionary["dashboard"]["riskTasks"]; onCount: (n: number | null) => void }) {
  const session = useSession();
  const [tasks, setTasks] = useState<Tasks | null>(null);
  const [failed, setFailed] = useState(false);
  const numbers = numberFormat(lang);
  const day = dayFormat(lang);
  const inLang = (x: Localized | null | undefined) => pick(x, lang, session.tenant.defaultLocale);

  useEffect(() => {
    let current = true;
    api<Tasks>("/risks/tasks")
      .then((next) => {
        if (!current) return;
        setTasks(next);
        onCount(next.items.filter((x) => x.kind !== "action").length + next.counts.reviewsOverdue + next.counts.reviewsDue + next.counts.signatures);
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
  const items = tasks?.items.filter((x) => x.kind !== "action") ?? [];
  if (!tasks || items.length === 0) return null;
  const c = tasks.counts;
  const counts = (
    [
      ["reviewsOverdue", c.reviewsOverdue, true],
      ["reviewsDue", c.reviewsDue, false],
      ["signatures", c.signatures, false],
    ] as const
  ).filter(([, n]) => n > 0);
  return (
    <div className="flex flex-col gap-3 border-t border-line p-4 first:border-t-0">
      <h3 className="text-sm font-medium">{t.titleRisks}</h3>
      <ul className="flex flex-wrap gap-2 text-sm">
        {counts.map(([k, n, bad]) => (
          <li key={k}>
            <Pill tone={bad ? "danger" : "neutral"}>{fill(t.counts[k], { count: numbers.format(n) })}</Pill>
          </li>
        ))}
      </ul>
      <ul className="flex flex-col">
        {items.map((x) => {
          const href = x.kind === "action" && x.actionId ? actionPath(lang, x.actionId) : x.riskId ? riskPath(lang, x.riskId) : null;
          return (
            <li key={`${x.kind}-${x.actionId ?? x.riskId}-${x.reference}`} className="flex flex-col gap-0.5 border-b border-line py-2 text-sm last:border-b-0">
              <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span className="text-meta text-muted">{t.kinds[x.kind]}</span>
                {href ? (
                  <Link href={href} className="font-medium text-accent-text hover:underline">
                    <bdi dir="ltr" className="whitespace-nowrap">
                      {x.reference}
                    </bdi>
                  </Link>
                ) : (
                  <bdi dir="ltr" className="font-medium whitespace-nowrap">
                    {x.reference}
                  </bdi>
                )}
                {x.dueOn && (
                  <span className={`text-meta ${x.overdue ? "font-medium text-danger" : "text-muted"}`}>
                    {fill(x.overdue ? t.wasDue : t.due, { date: day(x.dueOn) ?? "" })}
                  </span>
                )}
              </span>
              <bdi className="break-words">{inLang(x.title)}</bdi>
            </li>
          );
        })}
      </ul>
      <p className="text-sm">
        <Link href={`/${lang}/risks/mine`} className="text-accent-text hover:underline">
          {tasks.total > tasks.items.length
            ? fill(t.viewAllMore, { count: numbers.format(tasks.total) })
            : t.viewAll}
        </Link>
      </p>
    </div>
  );
}
