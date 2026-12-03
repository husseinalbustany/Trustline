"use client";

import type { Dictionary } from "@/i18n/dictionaries";
import { Pill } from "@/components/ui/pill";
import { fill, numberFormat } from "@/lib/format";
import { SOON_DAYS, type ProviderListItem, type ProviderStatus } from "@/lib/providers";

export type ProvidersText = Dictionary["providers"];

/** Whole-organization rights only (decision 2): a provider serves the organization, not a unit. */
export const providerRights = (session: { scope?: Record<string, "all" | string[]> | null }) => ({
  view: session.scope?.["providers.view"] === "all" || session.scope?.["providers.manage"] === "all",
  manage: session.scope?.["providers.manage"] === "all",
});

export const statusTone: Record<ProviderStatus, "info" | "good" | "neutral"> = { onboarding: "info", active: "good", ended: "neutral" };

/** Days from today (the hospital's day) to a day, by calendar date. */
export function daysUntil(day: string, today: string): number {
  return Math.round((Date.parse(`${day}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
}

/**
 * The reminders as pills (decision 6): an AOC about to lapse or lapsed, a
 * review due soon or overdue. Nothing for an ended provider.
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
  item: Pick<ProviderListItem, "status" | "compliance" | "aocExpiresOn" | "aocExpiresIn" | "nextReviewOn" | "reviewOverdue">;
  today: string;
  day: (d: string | null | undefined) => string | null;
  /** Also say what is fine (a valid AOC, a review not yet due): on the provider's own page. */
  calm?: boolean;
}) {
  if (item.status === "ended") return null;
  const n = numberFormat(lang);
  const p = t.pill;
  const pills: React.ReactNode[] = [];
  if (item.compliance === "aoc") {
    const left = item.aocExpiresIn ?? (item.aocExpiresOn ? daysUntil(item.aocExpiresOn, today) : null);
    if (left === null) pills.push(<Pill key="aoc" tone="warn">{p.noAoc}</Pill>);
    else if (left < 0) pills.push(<Pill key="aoc" tone="danger">{p.aocExpired}</Pill>);
    else if (left === 0) pills.push(<Pill key="aoc" tone="danger">{p.aocExpiresToday}</Pill>);
    else if (left <= SOON_DAYS) pills.push(<Pill key="aoc" tone="warn">{fill(p.aocExpiring, { days: n.format(left) })}</Pill>);
    else if (calm && item.aocExpiresOn) pills.push(<Pill key="aoc" tone="good">{fill(p.aocValid, { date: day(item.aocExpiresOn) ?? "" })}</Pill>);
  }
  if (item.nextReviewOn) {
    const left = daysUntil(item.nextReviewOn, today);
    if (item.reviewOverdue || left < 0) pills.push(<Pill key="review" tone="danger">{p.reviewOverdue}</Pill>);
    else if (left <= SOON_DAYS) pills.push(<Pill key="review" tone="warn">{fill(p.reviewDue, { days: n.format(left) })}</Pill>);
    else if (calm) pills.push(<Pill key="review" tone="neutral">{fill(p.reviewOn, { date: day(item.nextReviewOn) ?? "" })}</Pill>);
  }
  if (pills.length === 0) return null;
  return <span className="flex flex-wrap gap-1.5">{pills}</span>;
}
