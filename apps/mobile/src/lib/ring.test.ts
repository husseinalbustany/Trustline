import { arcAt, beyond, countRing, journey, MOMENTS, NOW_AT, placeOn, piecesOf, scoreRing, stagesRing, timeRing, turnToFace } from './ring';

const now = new Date('2026-12-26T09:00:00Z');
const later = (hours: number) => new Date(now.getTime() + hours * 3_600_000);

describe('the axis', () => {
  it('has the present a quarter of the way in, whatever the range', () => {
    expect((['day', 'week', 'month'] as const).map((r) => placeOn(r, now, now))).toEqual([NOW_AT, NOW_AT, NOW_AT]);
  });
  it('holds what is far away at its ends, and knows when a deadline is past them', () => {
    expect([placeOn('day', later(-900), now), placeOn('day', later(900), now)]).toEqual([0, 100]);
    expect([beyond('day', later(59), now), beyond('day', later(61), now)]).toEqual([false, true]);
  });
});

describe('the ring', () => {
  it('shares the circle, with gaps', () => {
    const arcs = [0, 1, 2, 3].map((i) => arcAt(i, 4));
    expect(arcs.every((a, i) => a.from > i * 90 && a.to < (i + 1) * 90)).toBe(true);
  });
  it('turns the short way to face the chosen arc', () => {
    const turn = turnToFace(0, 4, 180, 180);
    expect((45 + turn + 720) % 360).toBeCloseTo(180);
    expect(Math.abs(turn - 180)).toBeLessThanOrEqual(180);
  });
  it.each([false, true])('unrolls each arc into its line without a gap or a jump (mirrored: %s)', (mirrored) => {
    const circle = { x: 195, y: 900, r: 160 };
    const line = mirrored ? { from: 300, to: 40, y: 1500 } : { from: 40, to: 300, y: 1500 };
    const arc = arcAt(1, 5);
    const pieces = piecesOf(arc);
    const all = Array.from({ length: pieces }, (_, p) => journey(circle, arc, p, pieces, { line, index: 1, count: 5, mirrored }));
    const end = all.map((p) => p.at(-1)!);
    expect(end.every((p) => Math.abs(p.y - 1500) < 0.01 && Math.abs(p.length - 260 / pieces) < 0.01)).toBe(true);
    expect([Math.min(...end.map((p) => p.x)), Math.max(...end.map((p) => p.x))]).toEqual([expect.closeTo(40 + 130 / pieces), expect.closeTo(300 - 130 / pieces)]);
    for (const way of all) {
      expect(way).toHaveLength(MOMENTS.length);
      expect(Math.hypot(way[0].x - circle.x, way[0].y - circle.y)).toBeCloseTo(circle.r, 0);
      for (let i = 1; i < way.length; i++) expect(Math.abs(way[i].turn - way[i - 1].turn)).toBeLessThan(75);
    }
  });
});

describe('a record’s ring', () => {
  it('lights the stages behind it', () => expect(stagesRing(1, 4).map((a) => a.tone)).toEqual(['on', 'on', 'ahead', 'ahead']));
  it('lights what is done, in its place', () => expect(countRing([true, false, true]).map((a) => a.tone)).toEqual(['on', 'ahead', 'on']));
  it('closes as time goes, and is full once due', () => {
    expect(timeRing(later(-10), later(10), now)[0]).toEqual({ from: 0, to: 0.5, tone: 'on' });
    expect(timeRing(later(-10), later(-1), now)).toEqual([{ from: 0, to: 1, tone: 'on' }]);
    expect(timeRing(null, later(9), now)).toEqual([{ from: 0, to: 1, tone: 'ahead' }]);
  });
  it('shows a risk today, as it was and as it should be', () => {
    expect(scoreRing({ was: 20, now: 10, goal: 5 }, 25).map((a) => a.tone)).toEqual(['on', 'faint', 'ahead', 'goal']);
    expect(scoreRing({ was: null, now: 25, goal: null }, 25).map((a) => a.tone)).toEqual(['on']);
  });
});
