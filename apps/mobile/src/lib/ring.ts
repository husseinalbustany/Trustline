/**
 * The geometry of the ring and the lines (docs/specs/mobile-app.md, "The
 * light, the ring and the lines"): what waits is an arc on a ring and a
 * line on one time axis, and the one turns into the other. Plain numbers,
 * the same as the web app's: tested in ring.test.ts.
 */
const HOUR = 3_600_000;

/** How far back and ahead each range looks, in hours. The present stands a quarter of the way in. */
export const RANGES = {
  day: { from: -20, to: 60, step: 24 },
  week: { from: -56, to: 168, step: 48 },
  month: { from: -240, to: 720, step: 168 },
} as const;
export type Range = keyof typeof RANGES;
export const NOW_AT = 25;

const clamp = (v: number, low = 0, high = 1) => Math.max(low, Math.min(high, v));
const mix = (a: number, b: number, k: number) => a + (b - a) * k;
const easeBoth = (p: number) => (p < 0.5 ? 4 * p ** 3 : 1 - (-2 * p + 2) ** 3 / 2);

/** Where a moment stands on the axis, in percent of its width, held inside it. */
export function placeOn(range: Range, moment: Date, now: Date): number {
  const { from, to } = RANGES[range];
  return clamp(((moment.getTime() - now.getTime()) / HOUR - from) / (to - from)) * 100;
}
/** Whether a deadline is further ahead than the axis reaches. */
export const beyond = (range: Range, moment: Date, now: Date) => (moment.getTime() - now.getTime()) / HOUR > RANGES[range].to;

/** A day on the calendar lasts until it ends; the hour's zone does not show on a ring. */
export const endOfDay = (day: string) => new Date(Date.parse(day) + 24 * HOUR);

/** One arc's start and end, in degrees clockwise from the top, with a gap between neighbours. */
export function arcAt(index: number, count: number): { from: number; to: number } {
  if (count <= 1) return { from: 0, to: 360 };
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
/** A line's place: from the day it began to the day it is due. */
export type Line = { from: number; to: number; y: number };
/** Where one piece of an arc stands: its middle, the way it points in degrees, and its length. */
export type Pose = { x: number; y: number; turn: number; length: number };

/** The moments of the way from ring to line that are worked out; between them the phone draws straight on. */
export const MOMENTS = Array.from({ length: 15 }, (_, i) => i / 14);
/** Arcs leave one after another: the share of the way arc `index` has gone at `k`. */
export const staggered = (k: number, index: number, count: number) => clamp((k - (index / Math.max(1, count)) * 0.22) / 0.78);

/** An arc's pieces, short enough for their joins not to be seen. */
export const piecesOf = (arc: { from: number; to: number }) => Math.max(2, Math.ceil((arc.to - arc.from) / 5));

/**
 * One piece of an arc on its way to being its piece of the line, at each of
 * the MOMENTS. The arc travels first and straightens on the way. Worked out
 * once, so that the phone can move it with the finger and ask nothing.
 */
export function journey(circle: Circle, arc: { from: number; to: number }, piece: number, pieces: number, { line, index = 0, count = 1, mirrored = false }: { line?: Line; index?: number; count?: number; mirrored?: boolean } = {}): Pose[] {
  const side = mirrored ? -1 : 1;
  const point = (degrees: number) => {
    const a = (degrees * Math.PI) / 180;
    return [circle.x + side * circle.r * Math.sin(a), circle.y - circle.r * Math.cos(a)] as const;
  };
  const [cx, cy] = point((arc.from + arc.to) / 2);
  let [x0, x1] = line ? [line.from, line.to] : [0, 0];
  // Whichever end of the arc is nearer the start of the line becomes it, so nothing twists.
  if (point(arc.from)[0] > point(arc.to)[0] !== x0 > x1) [x0, x1] = [x1, x0];
  const at = (q: number, moved: number): [number, number] => {
    const [x, y] = point(mix(arc.from, arc.to, q));
    if (!line || moved <= 0) return [x, y];
    const straight = moved ** 1.7;
    return [mix(cx, (x0 + x1) / 2, moved) + mix(x - cx, (x1 - x0) * (q - 0.5), straight), mix(cy, line.y, moved) + mix(y - cy, 0, straight)];
  };
  let last = 0;
  return MOMENTS.map((k, n) => {
    const moved = easeBoth(staggered(k, index, count));
    const [ax, ay] = at(piece / pieces, moved);
    const [bx, by] = at((piece + 1) / pieces, moved);
    let turn = (Math.atan2(by - ay, bx - ax) * 180) / Math.PI;
    // The way it points goes on from where it was: never the long way round.
    if (n) turn = last + (((turn - last) % 360) + 540) % 360 - 180;
    last = turn;
    return { x: (ax + bx) / 2, y: (ay + by) / 2, turn, length: Math.hypot(bx - ax, by - ay) };
  });
}

/** The ring of one record: what it is made of and how far it has closed. Shares run from 0 to 1, clockwise from the top. */
export type RingArc = { from: number; to: number; tone: 'on' | 'faint' | 'ahead' | 'goal' };
const GAP = 0.018;

/** One arc for each stage: those behind it are lit, the rest wait. `at` counts from 0; -1 lights none. */
export function stagesRing(at: number, count: number): RingArc[] {
  const step = 1 / Math.max(1, count);
  const gap = count > 1 ? Math.min(GAP, step * 0.25) : 0;
  return Array.from({ length: count }, (_, i) => ({ from: i * step + gap, to: (i + 1) * step - gap, tone: i <= at ? ('on' as const) : ('ahead' as const) }));
}
/** One arc for each thing, lit or not, in the order given: courses done, questions answered. */
export const countRing = (done: boolean[]): RingArc[] => stagesRing(-1, done.length).map((arc, i) => ({ ...arc, tone: done[i] ? 'on' : 'ahead' }));

/** The time a record has, closing as it is used up: full once it is due. */
export function timeRing(from: Date | null, to: Date | null, now: Date): RingArc[] {
  const share = from && to ? clamp((now.getTime() - from.getTime()) / Math.max(1, to.getTime() - from.getTime())) : 0;
  if (share >= 1) return [{ from: 0, to: 1, tone: 'on' }];
  if (share <= 0) return [{ from: 0, to: 1, tone: 'ahead' }];
  return [{ from: 0, to: share, tone: 'on' }, ...(share + GAP < 1 - GAP / 2 ? [{ from: share + GAP / 2, to: 1 - GAP / 2, tone: 'ahead' as const }] : [])];
}

/** A rating on its scale: lit up to today's, faint up to what it was, and a mark at the target. */
export function scoreRing(scores: { was: number | null; now: number; goal: number | null }, most: number): RingArc[] {
  const share = (score: number) => clamp(score / Math.max(1, most));
  const now = share(scores.now);
  const was = scores.was === null ? now : share(scores.was);
  const arcs: RingArc[] = [{ from: 0, to: now, tone: 'on' }];
  if (was > now) arcs.push({ from: now + GAP / 2, to: was, tone: 'faint' });
  const end = Math.max(now, was);
  if (end + GAP / 2 < 1) arcs.push({ from: end + GAP / 2, to: 1 - GAP / 2, tone: 'ahead' });
  if (scores.goal !== null) arcs.push({ from: share(scores.goal) - 0.007, to: share(scores.goal) + 0.007, tone: 'goal' });
  return arcs;
}

/** An arc as an SVG path. A whole circle is two halves: an arc cannot end where it began. */
export function arcPath(cx: number, cy: number, r: number, from: number, to: number, mirrored = false): string {
  const point = (share: number) => {
    const a = share * 2 * Math.PI;
    return `${(cx + (mirrored ? -1 : 1) * r * Math.sin(a)).toFixed(2)} ${(cy - r * Math.cos(a)).toFixed(2)}`;
  };
  const sweep = mirrored ? 0 : 1;
  if (to - from >= 0.999) return `M${point(0)}A${r} ${r} 0 0 ${sweep} ${point(0.5)}A${r} ${r} 0 0 ${sweep} ${point(0)}`;
  return `M${point(from)}A${r} ${r} 0 ${to - from > 0.5 ? 1 : 0} ${sweep} ${point(to)}`;
}
