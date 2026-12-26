import { placeShare } from "./ring.ts";

/**
 * The ring of one record (docs/specs/ring-and-line.md): what it is made of
 * and how far it has closed. Plain data, no page and no words of its own:
 * tested in ring.test.ts. Shares run from 0 to 1, clockwise from the top.
 */
export type RingArc = { from: number; to: number; tone: "on" | "faint" | "ahead" | "goal" };

const GAP = 0.018;

/** One arc for each stage: those behind it are lit, the rest wait. `at` counts from 0; -1 lights none. */
export function stagesRing(at: number, count: number): RingArc[] {
  const step = 1 / Math.max(1, count);
  const gap = count > 1 ? Math.min(GAP, step * 0.25) : 0;
  return Array.from({ length: count }, (_, i) => ({
    from: i * step + gap,
    to: (i + 1) * step - gap,
    tone: i <= at ? ("on" as const) : ("ahead" as const),
  }));
}

/** One arc for each thing, lit or not, in the order given: courses done, questions answered. */
export function countRing(done: boolean[]): RingArc[] {
  return stagesRing(-1, done.length).map((arc, i) => ({ ...arc, tone: done[i] ? "on" : "ahead" }));
}

/** The time a record has, closing as it is used up: full once it is due. */
export function timeRing(from: Date | null, to: Date | null, now: Date | null): RingArc[] {
  const share = from && to && now ? placeShare(from, to, now) : 0;
  return filled(share);
}

/** A rating on its scale: lit up to today's, faint up to what it was, and a mark at the target. */
export function scoreRing(scores: { was: number | null; now: number; goal: number | null }, most: number): RingArc[] {
  const share = (score: number) => Math.max(0, Math.min(1, score / Math.max(1, most)));
  const now = share(scores.now);
  const was = scores.was === null ? now : share(scores.was);
  const arcs: RingArc[] = [{ from: 0, to: now, tone: "on" }];
  if (was > now) arcs.push({ from: now + GAP / 2, to: was, tone: "faint" });
  const end = Math.max(now, was);
  if (end + GAP / 2 < 1) arcs.push({ from: end + GAP / 2, to: 1 - GAP / 2, tone: "ahead" });
  if (scores.goal !== null) {
    const goal = share(scores.goal);
    arcs.push({ from: goal - 0.007, to: goal + 0.007, tone: "goal" });
  }
  return arcs;
}

function filled(share: number): RingArc[] {
  if (share >= 1) return [{ from: 0, to: 1, tone: "on" }];
  if (share <= 0) return [{ from: 0, to: 1, tone: "ahead" }];
  return [
    { from: 0, to: share, tone: "on" },
    ...(share + GAP < 1 - GAP / 2 ? [{ from: share + GAP / 2, to: 1 - GAP / 2, tone: "ahead" as const }] : []),
  ];
}
