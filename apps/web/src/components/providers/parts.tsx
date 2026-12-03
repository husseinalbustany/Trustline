"use client";

import type { Dictionary } from "@/i18n/dictionaries";
import { Pill } from "@/components/ui/pill";
import { fill, numberFormat } from "@/lib/format";
import type { ProviderListItem, ProviderStatus } from "@/lib/providers";

export type ProvidersText = Dictionary["providers"];

/** Whole-organization rights only (decision 2): a provider serves the organization, not a unit. */
export const providerRights = (session: { scope?: Record<string, "all" | string[]> | null }) => ({
  view: session.scope?.["providers.view"] === "all" || session.scope?.["providers.manage"] === "all",
  manage: session.scope?.["providers.manage"] === "all",
});

export const statusTone: Record<ProviderStatus, "info" | "good" | "neutral"> = { onboarding: "info", active: "good", ended: "neutral" };

/** Days from today (the client's day) to a day, by calendar date. */
export function daysUntil(day: string, today: string): number {
  return Math.round((Date.parse(`${day}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
}

/**
 * The reminders as pills (decision 6), from the API's standing: an AOC
 * expiring within 30 days or lapsed, a review due within 30 days or
 * overdue. With `calm`, on the provider's own page, also what is fine.
 */
export function StandingPills({
  lang,
  t,
  item,
  today,
  day,
  calm = false,
}: {
  lang: string;
  t: ProvidersText;
  item: Pick<ProviderListItem, "status" | "compliance" | "aocExpiresOn" | "nextReviewOn" | "standing">;
  today: string;
  day: (d: string | null | undefined) => string | null;
  calm?: boolean;
}) {
  if (item.status === "ended") return null;
  const n = numberFormat(lang);
  const p = t.pill;
  const pills: React.ReactNode[] = [];
  const { aoc, review } = item.standing;
  if (item.compliance === "aoc") {
    const left = item.aocExpiresOn ? daysUntil(item.aocExpiresOn, today) : null;
    if (left === null) pills.push(<Pill key="aoc" tone="warn">{p.noAoc}</Pill>);
    else if (aoc === "past") pills.push(<Pill key="aoc" tone="danger">{p.aocExpired}</Pill>);
    else if (aoc === "due") pills.push(<Pill key="aoc" tone="warn">{left <= 0 ? p.aocExpiresToday : fill(p.aocExpiring, { days: n.format(left) })}</Pill>);
    else if (calm) pills.push(<Pill key="aoc" tone="good">{fill(p.aocValid, { date: day(item.aocExpiresOn) ?? "" })}</Pill>);
  }
  if (item.nextReviewOn) {
    const left = daysUntil(item.nextReviewOn, today);
    if (review === "past") pills.push(<Pill key="review" tone="danger">{p.reviewOverdue}</Pill>);
    else if (review === "due") pills.push(<Pill key="review" tone="warn">{fill(p.reviewDue, { days: n.format(Math.max(0, left)) })}</Pill>);
    else if (calm) pills.push(<Pill key="review" tone="neutral">{fill(p.reviewOn, { date: day(item.nextReviewOn) ?? "" })}</Pill>);
  }
  if (pills.length === 0) return null;
  return <span className="flex flex-wrap gap-1.5">{pills}</span>;
}
