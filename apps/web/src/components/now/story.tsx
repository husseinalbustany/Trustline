import type { CSSProperties, ReactNode } from "react";
import { durationFormat, fill, momentFrom } from "@/lib/format";
import { useUiWords } from "@/components/ui/words";

/** Less than this between two stops is not worth a word. */
const HOUR = 3_600_000;

export type Stop = {
  id: string;
  /** When it happened; null leaves out the time since the one before. */
  at: string | null;
  tone?: "late" | "mine" | "next";
  children: ReactNode;
};

/**
 * What happened, as stops on one line (docs/specs/ring-and-line.md): the
 * line is longer where more time went by, and says how long. What is still
 * to come stands at its end, hollow.
 */
export function Story({ lang, stops }: { lang: string; stops: Stop[] }) {
  const later = useUiWords()?.ring.later;
  const span = durationFormat(lang);
  return (
    <ol className="story">
      {stops.map((stop, i) => {
        const before = momentFrom(stops[i - 1]?.at);
        const at = momentFrom(stop.at);
        const gap = before && at ? at.getTime() - before.getTime() : 0;
        const hours = Math.floor(gap / HOUR);
        // A day is as long again as an hour, a month as a day: long waits show, and none runs off the page.
        const stretch = hours < 1 ? 0 : Math.min(1, Math.log(1 + gap / HOUR) / Math.log(24 * 60));
        return (
          <li key={stop.id} data-tone={stop.tone} style={{ "--stretch": stretch.toFixed(2) } as CSSProperties}>
            {later && hours >= 1 && stop.tone !== "next" && stop.tone !== "late" && (
              <span className="story-gap">{fill(later, { time: hours < 48 ? span(hours, "hour") : span(Math.floor(hours / 24), "day") })}</span>
            )}
            {stop.children}
          </li>
        );
      })}
    </ol>
  );
}
