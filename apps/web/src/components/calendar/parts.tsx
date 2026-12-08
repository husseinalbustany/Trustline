import {
  ArrowRight,
  Check,
  BookOpen,
  ClipboardCheck,
  FileSignature,
  FileText,
  Gauge,
  GraduationCap,
  Handshake,
  KeyRound,
  Landmark,
  ListChecks,
  Search,
  ShieldCheck,
  TriangleAlert,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { Pill } from "@/components/ui/pill";
import type { Dictionary } from "@/i18n/dictionaries";
import type { CalendarItem, CalendarKind } from "@/lib/calendar";

export type CalendarText = Dictionary["calendar"];

/**
 * Each kind's look: a colour by family and an icon of its own, so a chip
 * is told apart without colour (greyscale, colour blindness, print).
 * Red is kept for "Overdue".
 */
export const KIND_LOOK: Record<CalendarKind, { Icon: LucideIcon; className: string }> = {
  control_check: { Icon: ClipboardCheck, className: "bg-info-soft text-info" },
  policy_review: { Icon: FileText, className: "bg-accent-soft text-accent-text" },
  policy_acknowledgement: { Icon: FileSignature, className: "bg-accent-soft text-accent-text" },
  action: { Icon: ListChecks, className: "bg-warn-soft text-warn" },
  provider_review: { Icon: Handshake, className: "bg-neutral-soft text-neutral" },
  provider_aoc: { Icon: ShieldCheck, className: "bg-neutral-soft text-neutral" },
  inventory_expiry: { Icon: KeyRound, className: "bg-neutral-soft text-neutral" },
  committee_meeting: { Icon: Landmark, className: "bg-good-soft text-good" },
  training_session: { Icon: GraduationCap, className: "bg-good-soft text-good" },
  training_due: { Icon: BookOpen, className: "bg-good-soft text-good" },
  investigation_deadline: { Icon: Search, className: "bg-warn-soft text-warn" },
  // The risk band ramp's mild step: risks own it, and no other kind uses it.
  risk_review: { Icon: Gauge, className: "bg-band-2 text-band-2-fg" },
};

export function KindIcon({ kind, className = "size-3.5" }: { kind: CalendarKind; className?: string }) {
  const { Icon } = KIND_LOOK[kind];
  return <Icon className={`shrink-0 ${className}`} aria-hidden />;
}

/** The word "Overdue", in red with its icon. */
export function OverdueMark({ t }: { t: CalendarText }) {
  return (
    <span className="inline-flex shrink-0 items-center gap-1 text-xs font-semibold text-danger">
      <TriangleAlert className="size-3.5" aria-hidden />
      {t.overdue}
    </span>
  );
}

/** A Latin reference or a time, kept in its own order inside a tooltip that may be Arabic. */
const ltr = (value: string) => `\u2066${value}\u2069`;

/**
 * One item as a chip in the month or week grid: the kind's colour and
 * icon, the time and title, a red ring and the word when overdue. The
 * kind's name is read out, not only shown by colour.
 */
export function ItemChip({ item, lang, t }: { item: CalendarItem; lang: string; t: CalendarText }) {
  const overdue = item.state === "overdue";
  return (
    <Link
      href={`/${lang}${item.path}`}
      title={[item.reference && ltr(item.reference), item.title, item.time && ltr(item.time), overdue ? t.overdue : item.state === "done" ? t.states.done : null].filter(Boolean).join(" · ")}
      className={`flex w-full min-w-0 items-center gap-1 rounded px-1.5 py-0.5 text-xs leading-5 hover:underline focus-visible:outline-2 focus-visible:outline-focus ${KIND_LOOK[item.kind].className} ${
        overdue ? "ring-2 ring-danger ring-inset" : ""
      } ${item.state === "done" ? "opacity-60" : ""}`}
    >
      <KindIcon kind={item.kind} />
      <span className="sr-only">{t.kinds[item.kind]} </span>
      {item.state === "done" && <Check className="size-3.5 shrink-0" aria-label={t.states.done} />}
      {item.time && (
        <bdi dir="ltr" className="shrink-0 tabular-nums">
          {item.time}
        </bdi>
      )}
      {/* The title only: a Latin reference cut short reads wrong in Arabic. It is in the tooltip and read out. */}
      {item.reference && (
        <span className="sr-only">
          <bdi dir="ltr">{item.reference}</bdi>{" "}
        </span>
      )}
      <span className="min-w-0 flex-1 truncate" dir="auto">
        {item.title}
      </span>
      {overdue && (
        <span className="shrink-0 text-danger">
          <TriangleAlert className="size-3.5" aria-hidden />
          <span className="sr-only">{t.overdue}</span>
        </span>
      )}
    </Link>
  );
}

const STATE_TONE = { overdue: "danger", due: "warn", scheduled: "neutral", done: "good" } as const;

/**
 * One item as a card (the list, and the day panel): the kind's icon and
 * name in its colour, the reference and title, the state as a pill, and
 * "Open". Overdue cards carry a red ring as well as the word.
 */
export function ItemRow({
  item,
  lang,
  t,
  withDate,
}: {
  item: CalendarItem;
  lang: string;
  t: CalendarText;
  /** The day, where the heading does not give it (overdue items). */
  withDate?: string;
}) {
  const overdue = item.state === "overdue";
  const look = KIND_LOOK[item.kind];
  return (
    <li>
      <Link
        href={`/${lang}${item.path}`}
        className={`group flex items-center gap-3 rounded-panel border bg-panel px-3 py-3 hover:bg-hover focus-visible:outline-2 focus-visible:outline-focus ${item.state === "done" ? "opacity-70" : ""} ${
          overdue ? "border-danger ring-1 ring-danger" : "border-line"
        }`}
      >
        <span className={`inline-flex size-9 shrink-0 items-center justify-center rounded-control ${look.className}`}>
          <KindIcon kind={item.kind} className="size-4" />
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className={`text-xs font-semibold ${look.className.split(" ").find((c) => c.startsWith("text-"))}`}>
            {t.kinds[item.kind]}
            {item.reference && (
              <>
                {" · "}
                <bdi dir="ltr">{item.reference}</bdi>
              </>
            )}
            {withDate && ` · ${withDate}`}
          </span>
          <span className={`text-sm ${item.state === "done" ? "text-muted" : ""}`}>
            <bdi>{item.title}</bdi>
            {item.time && (
              <>
                {" · "}
                <bdi dir="ltr" className="tabular-nums">
                  {item.time}
                </bdi>
              </>
            )}
          </span>
        </span>
        <span className="flex shrink-0 flex-col items-end gap-1.5">
          <Pill tone={STATE_TONE[item.state]}>{t.states[item.state]}</Pill>
          <span className="inline-flex items-center gap-1 text-sm font-medium text-accent-text group-hover:underline">
            {t.open}
            <ArrowRight className="size-3.5 rtl:-scale-x-100" aria-hidden />
          </span>
        </span>
      </Link>
    </li>
  );
}
