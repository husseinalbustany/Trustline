/**
 * The geometry of a record's ring and lines (docs/specs/ring-and-line.md).
 * Plain numbers, no page: tested in ring.test.ts.
 */

const HOUR = 3_600_000;

const clamp = (v: number, low = 0, high = 1) => Math.max(low, Math.min(high, v));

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

export type Circle = { x: number; y: number; r: number };

/** An arc on its circle, as an SVG path. */
export function arcPath(circle: Circle, arc: { from: number; to: number }): string {
  const parts = Math.max(12, Math.ceil((arc.to - arc.from) / 5));
  let d = "";
  for (let j = 0; j <= parts; j++) {
    const a = ((arc.from + ((arc.to - arc.from) * j) / parts) * Math.PI) / 180;
    d += `${j ? "L" : "M"}${(circle.x + circle.r * Math.sin(a)).toFixed(1)} ${(circle.y - circle.r * Math.cos(a)).toFixed(1)}`;
  }
  return d;
}
