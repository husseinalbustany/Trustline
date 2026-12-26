import assert from "node:assert/strict";
import { test } from "node:test";
import { scoreRing, stagesRing, timeRing } from "./record-ring.ts";
import { arcAt, arcPath, beyond, NOW_AT, placeOn, staggered, turnToFace } from "./ring.ts";

const now = new Date("2026-12-26T07:40:00Z");
const hours = (h: number) => new Date(now.getTime() + h * 3_600_000);
const ends = (d: string) => {
  const points = d.slice(1).split("L").map((p) => p.split(" ").map(Number));
  return [points[0], points[points.length - 1]];
};

test("the present stands a quarter of the way in, whatever the range", () => {
  for (const range of ["day", "week", "month"] as const) assert.equal(placeOn(range, now, now), NOW_AT);
});

test("a moment outside the axis is held at its edge, and said to be beyond it", () => {
  assert.equal(placeOn("day", hours(-500), now), 0);
  assert.equal(placeOn("day", hours(500), now), 100);
  assert.equal(beyond("day", hours(61), now), true);
  assert.equal(beyond("day", hours(59), now), false);
});

test("arcs never touch, and one alone is the whole ring", () => {
  for (const count of [2, 7, 40]) {
    for (let i = 1; i < count; i++) assert.ok(arcAt(i, count).from > arcAt(i - 1, count).to);
    assert.ok(arcAt(0, count).to > arcAt(0, count).from);
  }
  assert.ok(arcAt(0, 1).to > 359);
});

test("the ring turns the short way round to face the chosen arc", () => {
  for (const from of [0, 340, -720]) {
    const turn = turnToFace(2, 7, 180, from);
    assert.ok(Math.abs(turn - from) <= 180);
    assert.ok(Math.abs((((2.5 * (360 / 7) + turn) % 360) + 360) % 360 - 180) < 1e-6);
  }
});

test("an arc ends as its line, exactly, in either direction of reading", () => {
  const circle = { x: 200, y: 200, r: 150 };
  for (const [line, mirrored] of [
    [{ from: 20, to: 300, y: 900 }, false],
    [{ from: 380, to: 90, y: 900 }, true],
  ] as const) {
    const [a, b] = ends(arcPath(circle, arcAt(1, 5), { line, k: 1, mirrored }));
    assert.deepEqual([a[0], b[0]].sort((p, q) => p - q), [line.from, line.to].sort((p, q) => p - q));
    assert.equal(a[1], 900);
    assert.equal(b[1], 900);
  }
});

test("before it moves an arc lies on the ring", () => {
  const [a] = ends(arcPath({ x: 0, y: 0, r: 100 }, arcAt(0, 4), { line: { from: 0, to: 9, y: 9 }, k: 0 }));
  assert.ok(Math.abs(Math.hypot(a[0], a[1]) - 100) < 0.2);
});

test("every arc has arrived when the way is done", () => {
  for (let i = 0; i < 9; i++) assert.equal(staggered(1, i, 9), 1);
  assert.equal(staggered(0, 0, 9), 0);
});

test("a record's ring lights the stages behind it and leaves the rest", () => {
  const arcs = stagesRing(1, 5);
  assert.deepEqual(arcs.map((a) => a.tone), ["on", "on", "ahead", "ahead", "ahead"]);
  for (let i = 1; i < arcs.length; i++) assert.ok(arcs[i].from > arcs[i - 1].to);
  assert.ok(arcs.every((a) => a.to > a.from));
});

test("a time ring closes with the time and is whole once it is up", () => {
  assert.equal(timeRing(hours(-1), hours(3), now)[0].to, 0.25);
  assert.deepEqual(timeRing(hours(-5), hours(-1), now), [{ from: 0, to: 1, tone: "on" }]);
  assert.deepEqual(timeRing(null, hours(3), now), [{ from: 0, to: 1, tone: "ahead" }]);
  for (let h = 0; h <= 100; h++) for (const a of timeRing(hours(-h), hours(100 - h), now)) assert.ok(a.to > a.from && a.to <= 1, `${h}`);
});

test("a rating's ring shows what it was, what it is and its target, on one scale", () => {
  const arcs = scoreRing({ was: 20, now: 12, goal: 6 }, 25);
  assert.equal(arcs[0].to, 12 / 25);
  assert.equal(arcs.find((a) => a.tone === "faint")?.to, 20 / 25);
  const goal = arcs.find((a) => a.tone === "goal");
  assert.ok(goal && goal.from < 6 / 25 && goal.to > 6 / 25);
  assert.equal(scoreRing({ was: null, now: 25, goal: null }, 25).length, 1);
});
