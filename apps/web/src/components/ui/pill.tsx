import { Check, Circle, CircleAlert, CircleDot, OctagonAlert, Sparkles, TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";

/**
 * A state, in three ways at once: a word, a colour and an icon of a fixed
 * shape per tone (docs/specs/ui-refresh.md, 3.2 and 5.8), so a pill is read
 * in greyscale, with colour blindness, in dark mode and on a photocopy.
 */
const tones = {
  neutral: { className: "bg-neutral-soft text-neutral", Icon: Circle },
  info: { className: "bg-info-soft text-info", Icon: CircleDot },
  good: { className: "bg-good-soft text-good", Icon: Check },
  warn: { className: "bg-warn-soft text-warn", Icon: CircleAlert },
  danger: { className: "bg-danger-soft text-danger", Icon: TriangleAlert },
  // The only solid fill, for what must not be missed.
  critical: { className: "bg-critical text-critical-fg", Icon: OctagonAlert },
  ai: { className: "bg-ai-soft text-ai", Icon: Sparkles },
  // Risk bands: a measurement, not a status. Their own ramp; the pale ones
  // carry an edge, High a heavier one, Extreme its icon.
  "band-1": { className: "bg-band-1 text-band-1-fg ring-1 ring-inset ring-line-strong", Icon: null },
  "band-2": { className: "bg-band-2 text-band-2-fg ring-1 ring-inset ring-line-strong", Icon: null },
  "band-3": { className: "bg-band-3 text-band-3-fg ring-2 ring-inset ring-band-3-fg/50", Icon: null },
  "band-4": { className: "bg-band-4 text-band-4-fg", Icon: TriangleAlert },
} as const;

/** The old names, kept until the last module pass (section 3.5). */
const aliases = { ok: "good", alert: "critical" } as const;

export type PillTone = keyof typeof tones | keyof typeof aliases;

export function Pill({
  tone,
  icon,
  children,
}: {
  tone: PillTone;
  /**
   * In place of the tone's own icon, a more specific one of the same tone
   * (a calendar for "Review due"). Decoration only: the words say it.
   */
  icon?: ReactNode;
  children: ReactNode;
}) {
  const { className, Icon } = tones[tone in aliases ? aliases[tone as keyof typeof aliases] : (tone as keyof typeof tones)];
  return (
    <span
      data-pill
      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-micro font-medium whitespace-nowrap ${className}`}
    >
      {icon ?? (Icon ? <Icon className="size-3 shrink-0" strokeWidth={2.5} aria-hidden /> : null)}
      {children}
    </span>
  );
}
