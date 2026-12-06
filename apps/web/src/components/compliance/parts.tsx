"use client";

import { History } from "lucide-react";
import type { Dictionary } from "@/i18n/dictionaries";
import { useSubscriptionRefusal } from "@/components/shell/subscription";
import { Pill } from "@/components/ui/pill";
import { codeOf, detailsOf, statusOf } from "@/lib/api";
import { dayFormat, fill, numberFormat } from "@/lib/format";
import type { CheckListItem, Performance } from "@/lib/compliance";

export type ComplianceText = Dictionary["compliance"];

/** Whole-organization rights (the contract's "Who"); performers and reviewers need none. */
export const complianceRights = (session: { scope?: Record<string, "all" | string[]> | null }) => ({
  view: session.scope?.["compliance.view"] === "all" || session.scope?.["compliance.manage"] === "all",
  manage: session.scope?.["compliance.manage"] === "all",
});

/**
 * What the API refused, in words. A wrong or locked password is a 401 with
 * its own code: never taken for a session that ended. The days a refusal
 * names (a check recorded later: `closedOn`, `startedOn`, …) are filled
 * in, in the reader's words.
 */
export function useComplianceRefusal(t: ComplianceText, lang: string) {
  const subscription = useSubscriptionRefusal();
  const day = dayFormat(lang);
  return (err: unknown) => {
    const plan = subscription(err);
    if (plan) return plan;
    const code = codeOf(err);
    const e = t.errors as Record<string, string>;
    if (code === "password_locked") return t.errors.locked;
    if (code === "remediation_required") {
      // Names what is still missing, in the API's order.
      const missing = (detailsOf(err).missing as string[] | undefined) ?? [];
      const named = missing.flatMap((m) => (m === "note" || m === "action" ? [t.remediation.missing[m]] : []));
      return named.length ? `${t.errors.remediation_required} ${fill(t.remediation.missingList, { items: named.join(t.listSeparator) })}` : t.errors.remediation_required;
    }
    // At signing, the reviewer lost the responsibility since being named.
    if (code === "reviewer_not_compliance_manager" && statusOf(err) === 403) return t.errors.reviewer_no_longer_manager;
    if (code && Object.hasOwn(e, code)) {
      const days = Object.fromEntries(Object.entries(detailsOf(err)).flatMap(([k, v]) => (typeof v === "string" && day(v) ? [[k, day(v) as string]] : [])));
      return fill(e[code], days);
    }
    const status = statusOf(err);
    if (status === 401) return t.errors.signedOut;
    if (status === 404) return t.errors.notFound;
    if (status === 403) return t.errors.missing_permission;
    return status === 400 ? t.errors.invalid : t.errors.generic;
  };
}

/**
 * "Every month", "Every 3 months". Its own forms per count, not
 * durationFormat: after «كل» Arabic needs the genitive («كل شهرين»), and
 * the counted noun changes from 3-10 («أشهر») to 11 and up («شهرًا»).
 */
export const everyText = (t: ComplianceText, months: number, lang: string) => {
  if (months === 1) return t.everyOne;
  if (months === 2) return t.everyTwo;
  return fill(months <= 10 ? t.everyFew : t.everyMany, { months: numberFormat(lang).format(months) });
};

/** Where a check stands: ended, overdue, waiting for review, or due on a day. */
export function CheckState({ t, item, day }: { t: ComplianceText; item: CheckListItem; day: (d: string | null | undefined) => string | null }) {
  if (!item.active && !item.current) return <Pill tone="neutral">{t.state.ended}</Pill>;
  if (item.current?.status === "performed") return <Pill tone="info">{t.state.awaiting_review}</Pill>;
  if (item.overdue) return <Pill tone="danger">{t.state.overdue}</Pill>;
  if (item.nextDueOn) return <Pill tone="neutral">{fill(t.state.due, { date: day(item.nextDueOn) ?? "" })}</Pill>;
  return null;
}

/**
 * When an occurrence was performed (decisions 12 and 13): "Recorded later"
 * with both days for one brought in from before the calendar, and whether
 * it was on time, by the day performed. Nothing until it is performed.
 */
export function PerformanceTags({
  t,
  p,
  day,
  timeliness = true,
}: {
  t: ComplianceText;
  p: Performance;
  day: (d: string | null | undefined) => string | null;
  /** Whether to say on time or late: not where the state already says enough. */
  timeliness?: boolean;
}) {
  if (!p.performedOn) return null;
  const timely = timeliness && p.onTime !== null;
  if (!p.recordedLate && !timely) return null;
  return (
    <span className="flex flex-col gap-1">
      <span className="flex flex-wrap items-center gap-1.5">
        {p.recordedLate && (
          <Pill tone="neutral" icon={<History className="size-3 shrink-0" aria-hidden />}>
            {t.recordedLater.badge}
          </Pill>
        )}
        {timely && <Pill tone={p.onTime ? "good" : "warn"}>{p.onTime ? t.timeliness.onTime : t.timeliness.late}</Pill>}
      </span>
      {p.recordedLate && (
        <span className="text-meta text-muted">{fill(t.recordedLater.days, { performedOn: day(p.performedOn) ?? "", recordedOn: day(p.recordedOn) ?? "" })}</span>
      )}
    </span>
  );
}
