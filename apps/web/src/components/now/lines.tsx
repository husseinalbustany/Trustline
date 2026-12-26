import type { CSSProperties } from "react";
import type { IncidentStatus } from "@/lib/incidents";
import type { Rating, RatingKind } from "@/lib/risks";
import { endOfDay, placeShare } from "@/lib/ring";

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

/** The same way, large, on the risk's own page: the scores stand in their places. The list beside it says them in words. */
export function RiskWay({ ratings, number }: { ratings: Record<RatingKind, Rating | null>; number: (n: number) => string }) {
  if (!ratings.current) return null;
  return (
    <div aria-hidden className="risk-way">
      {(["inherent", "target", "current"] as const).map((kind) => {
        const rating = ratings[kind];
        // Two in one place: today's is the one that is seen.
        if (!rating || (kind !== "current" && rating.score === ratings.current?.score)) return null;
        return (
          <b key={kind} data-kind={kind} data-band={kind === "current" ? rating.band : undefined} style={{ "--at": along(rating.score) } as CSSProperties}>
            {number(rating.score)}
          </b>
        );
      })}
    </div>
  );
}

/** The time a task has, from the day it was given to the day it is due. For the eye only: the day stands beside it. */
export function DueLine({ from, on, now, late }: { from: string; on: string; now: Date | null; late: boolean }) {
  if (!now) return null;
  const share = late ? 1 : placeShare(new Date(from), endOfDay(on), now);
  return (
    <span aria-hidden className="due-line" data-late={late || undefined} style={{ "--at": `${(share * 100).toFixed(1)}%` } as CSSProperties}>
      <b />
      <i />
    </span>
  );
}
