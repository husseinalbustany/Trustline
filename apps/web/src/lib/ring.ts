/**
 * The geometry of the ring and the lines (docs/specs/ring-and-line.md):
 * every open matter is an arc on a ring and a line on one time axis, and
 * the one turns into the other. Plain numbers, no page: tested in
 * ring.test.ts.
 */

const HOUR = 3_600_000;

/** How far back and ahead each range looks, in hours. The present stands a quarter of the way in. */
export const RANGES = {
  day: { from: -20, to: 60, step: 12 },
  week: { from: -56, to: 168, step: 24 },
  month: { from: -240, to: 720, step: 168 },
} as const;
export type Range = keyof typeof RANGES;
export const NOW_AT = 25;

const clamp = (v: number, low = 0, high = 1) => Math.max(low, Math.min(high, v));
export const mix = (a: number, b: number, k: number) => a + (b - a) * k;
export const easeOut = (p: number) => 1 - (1 - clamp(p)) ** 3;
const easeBoth = (p: number) => (p < 0.5 ? 4 * p ** 3 : 1 - (-2 * p + 2) ** 3 / 2);

/** Where a moment stands on the axis, in percent of its width, held inside it. */
export function placeOn(range: Range, moment: Date, now: Date): number {
  const { from, to } = RANGES[range];
  const hours = (moment.getTime() - now.getTime()) / HOUR;
  return clamp((hours - from) / (to - from)) * 100;
}

/** Whether a deadline is further ahead than the axis reaches. */
export const beyond = (range: Range, moment: Date, now: Date) =>
  (moment.getTime() - now.getTime()) / HOUR > RANGES[range].to;

/** A day on the calendar lasts until it ends; the hour's zone does not show on a ring. */
export const endOfDay = (on: string) => new Date(Date.parse(on) + 24 * HOUR);

/** How much of the time between two moments has gone, 0 to 1. */
export const placeShare = (from: Date, to: Date, now: Date) =>
  clamp((now.getTime() - from.getTime()) / Math.max(1, to.getTime() - from.getTime()));

/** One arc's start and end, in degrees clockwise from the top, with a gap between neighbours. */
export function arcAt(index: number, count: number): { from: number; to: number } {
  if (count <= 1) return { from: 0, to: 359.9 };
  const step = 360 / count;
  const gap = Math.min(9, step * 0.3);
  return { from: index * step + gap / 2, to: (index + 1) * step - gap / 2 };
}

/** The shortest turn that brings an arc's middle to face `face` degrees, from the turn it has now. */
export function turnToFace(index: number, count: number, face: number, turn: number): number {
  const middle = (index + 0.5) * (360 / Math.max(1, count));
  const away = (((face - middle - turn) % 360) + 540) % 360;
  return turn + away - 180;
}

export type Circle = { x: number; y: number; r: number };
/** A line's place on the page: from the day it began to the day it is due. */
export type Line = { from: number; to: number; y: number };

/**
 * An arc on its way to being its line: an SVG path. `k` runs from 0 (the
 * ring) to 1 (the line). The arc travels first and straightens on the way.
 */
export function arcPath(
  circle: Circle,
  arc: { from: number; to: number },
  { line, k = 0, mirrored = false }: { line?: Line; k?: number; mirrored?: boolean } = {},
): string {
  const side = mirrored ? -1 : 1;
  const point = (degrees: number) => {
    const a = (degrees * Math.PI) / 180;
    return [circle.x + side * circle.r * Math.sin(a), circle.y - circle.r * Math.cos(a)] as const;
  };
  const parts = Math.max(12, Math.ceil((arc.to - arc.from) / 5));
  const moved = line ? easeBoth(clamp(k)) : 0;
  const straight = moved ** 1.7;
  const [cx, cy] = point((arc.from + arc.to) / 2);
  let [x0, x1] = line ? [line.from, line.to] : [0, 0];
  // Whichever end of the arc is nearer the start of the line becomes it, so nothing twists.
  if (line && point(arc.from)[0] > point(arc.to)[0] !== x0 > x1) [x0, x1] = [x1, x0];
  let d = "";
  for (let j = 0; j <= parts; j++) {
    const q = j / parts;
    let [x, y] = point(mix(arc.from, arc.to, q)) as [number, number];
    if (line && moved > 0) {
      x = mix(cx, (x0 + x1) / 2, moved) + mix(x - cx, (x1 - x0) * (q - 0.5), straight);
      y = mix(cy, line.y, moved) + mix(y - cy, 0, straight);
    }
    d += `${j ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`;
  }
  return d;
}

/** Arcs leave one after another: the share of the way arc `index` has gone at `k`. */
export const staggered = (k: number, index: number, count: number) =>
  clamp((k - (index / Math.max(1, count)) * 0.22) / 0.78);
