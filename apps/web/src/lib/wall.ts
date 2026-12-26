/**
 * The arithmetic of the live wall (docs/specs/live-wall.md): which panels
 * share a row, and where things stand in a panel's drawing. Plain numbers,
 * no page: tested in wall.test.ts.
 */

/** A panel's share of its row's width, 0 to 1, and how many share the row. */
export type Share = { share: number; beside: number };

/**
 * Panels into rows, in their order, so that each row comes as near as it
 * can to `full` parts; each row is then stretched to the whole width. A
 * reader sees only the features open to them, so any set has to fill the
 * wall without a gap.
 */
export function rowsOf(parts: number[], full: number): Share[] {
  // The cheapest way to lay out the first n panels, and where its last row starts.
  const cost = [0];
  const start = [0];
  for (let n = 1; n <= parts.length; n++) {
    cost[n] = Infinity;
    let sum = 0;
    for (let i = n - 1; i >= 0; i--) {
      sum += parts[i];
      // A row too full squeezes its panels, which is worse than one with room.
      const c = cost[i] + (full - sum) ** 2 * (sum > full ? 8 : 1);
      if (c < cost[n]) [cost[n], start[n]] = [c, i];
      if (sum > full * 2) break;
    }
  }
  const out: Share[] = [];
  for (let n = parts.length; n > 0; n = start[n]) {
    const row = parts.slice(start[n], n);
    const sum = row.reduce((a, b) => a + b, 0);
    out.unshift(...row.map((p) => ({ share: p / sum, beside: row.length })));
  }
  return out;
}

const DAY = 86_400_000;
/** Whole days from one day to another, both written "2026-12-26". */
export const daysFrom = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY);

/** A panel's small time line: two weeks back, today at a quarter, six weeks ahead. */
export const LINE = { back: 14, ahead: 45, now: 25 } as const;

/** Where a day stands on it, in percent; null when it is off the line. */
export function placeOnLine(days: number): number | null {
  if (days < -LINE.back || days > LINE.ahead) return null;
  return days < 0 ? LINE.now + (days / LINE.back) * (LINE.now - 3) : LINE.now + (days / LINE.ahead) * (97 - LINE.now);
}

/** The twelve months up to and with `month`, oldest first: "2026-01" to "2026-12". */
export function yearTo(month: string): string[] {
  const [y, m] = month.split("-").map(Number);
  return Array.from({ length: 12 }, (_, k) => new Date(Date.UTC(y, m - 12 + k, 1)).toISOString().slice(0, 7));
}

/**
 * A share month by month and its target, as points in a box 600 by 120.
 * The box starts a little under the lowest of them, so that a fall is seen.
 */
export function trendIn(values: number[], target: number) {
  const low = Math.max(0, Math.floor((Math.min(...values, target) - 8) / 10) * 10);
  const y = (v: number) => 112 - ((v - low) / Math.max(1, 100 - low)) * 104;
  const points = values.map((v, k) => [6 + (k * 588) / Math.max(1, values.length - 1), y(v)] as const);
  return { points: points.map(([a, b]) => `${a.toFixed(1)},${b.toFixed(1)}`).join(" "), target: y(target) };
}
