import type { CSSProperties } from "react";
import type { IncidentStatus } from "@/lib/incidents";
import type { Rating, RatingKind } from "@/lib/risks";

/** The stops of a report's way, in order; a report can end before the last one. */
const STOPS = ["new", "triaged", "in_progress", "awaiting_sign_off", "closed"];

/**
 * How far a report has come, as stops on one line (docs/specs/ring-and-line.md).
 * For the eye only: its status stands beside it in words. Nothing for a
 * report not taken forward, a duplicate, or a status this app does not know.
 */
export function StageLine({ status, late = false }: { status: IncidentStatus; late?: boolean }) {
  const at = STOPS.indexOf(status);
  if (at < 0) return null;
  return (
    <span aria-hidden className="stage-line" data-late={late || undefined}>
      {STOPS.map((stop, j) => (
        <i key={stop} data-on={j <= at || undefined} />
      ))}
    </span>
  );
}

/** A 5 by 5 matrix scores from 1 to 25: the worst stands at the start, so a risk's line runs forward as it is brought down. */
const along = (score: number) => `${(1 - Math.sqrt(Math.max(0, Math.min(25, score) - 1) / 24)) * 100}%`;

/**
 * A risk's line: from its rating before anything was done, through today's,
 * to its target. The three scores are read out; the line is for the eye.
 */
export function RiskLine({ ratings, words }: { ratings: Record<RatingKind, Rating | null>; words: Record<RatingKind, string> }) {
  const { inherent, current, target } = ratings;
  if (!current) return null;
  const from = along((inherent ?? current).score);
  const now = along(current.score);
  const to = along((target ?? current).score);
  const said = [inherent && `${words.inherent} ${inherent.score}`, target && `${words.target} ${target.score}`].filter(Boolean).join(", ");
  return (
    <>
      {said && <span className="sr-only">{said}</span>}
      <span aria-hidden title={said || undefined} className="risk-line" style={{ "--from": from, "--now": now, "--to": to } as CSSProperties}>
        {inherent && <i className="risk-was" />}
        {target && <i className="risk-will" />}
        {inherent && <b className="risk-began" />}
        {target && <b className="risk-goal" />}
        <b className="risk-now" data-band={current.band} />
      </span>
    </>
  );
}
