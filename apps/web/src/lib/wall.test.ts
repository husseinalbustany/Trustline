import assert from "node:assert/strict";
import { test } from "node:test";
import { daysFrom, placeOnLine, rowsOf, trendIn, yearTo } from "./wall.ts";

const rows = (parts: number[], full: number) => {
  const out: number[] = [];
  const laid = rowsOf(parts, full);
  for (let i = 0; i < laid.length; i += laid[i].beside) out.push(laid[i].beside);
  return out;
};

test("every feature: three full rows, as drawn", () => {
  assert.deepEqual(rows([5, 3, 4, 3, 4, 5, 2, 3, 3, 2, 2], 12), [3, 3, 5]);
  assert.deepEqual(rows([5, 3, 4, 3, 4, 5, 4, 4, 4, 4, 4], 12), [3, 3, 3, 2]);
});

test("any set of features fills its rows to the edge", () => {
  const parts = [5, 3, 4, 3, 4, 5, 2, 3, 3, 2, 2, 2];
  for (let set = 1; set < 2 ** parts.length; set++) {
    const shown = parts.filter((_, k) => set & (1 << k));
    const laid = rowsOf(shown, 12);
    assert.equal(laid.length, shown.length);
    for (let i = 0; i < laid.length; i += laid[i].beside) {
      const row = laid.slice(i, i + laid[i].beside);
      assert.ok(Math.abs(row.reduce((a, r) => a + r.share, 0) - 1) < 1e-9);
    }
    // Never squeezed: on a laptop each panel keeps a fifth of the wall.
    const laptop = rowsOf([5, 3, 4, 3, 4, 5, 4, 4, 4, 4, 4, 4].filter((_, k) => set & (1 << k)), 12);
    assert.ok(Math.min(...laptop.map((r) => r.share)) > 0.2, String(shown));
    assert.ok(Math.min(...laid.map((r) => r.share)) > 0.1, String(shown));
  }
  assert.deepEqual(rowsOf([], 12), []);
});

test("days are counted on the calendar, over a change of clocks too", () => {
  assert.equal(daysFrom("2026-12-26", "2027-01-02"), 7);
  assert.equal(daysFrom("2026-03-30", "2026-03-28"), -2);
});

test("the small line: today at a quarter, what is too far off left out", () => {
  assert.equal(placeOnLine(0), 25);
  assert.equal(placeOnLine(-14), 3);
  assert.equal(placeOnLine(45), 97);
  assert.equal(placeOnLine(46), null);
  assert.equal(placeOnLine(-15), null);
});

test("twelve months, over the new year", () => {
  const year = yearTo("2027-02");
  assert.equal(year.length, 12);
  assert.equal(year[0], "2026-03");
  assert.equal(year[11], "2027-02");
});

test("a trend stays inside its box", () => {
  const { points, target } = trendIn([82, 0, 100], 95);
  for (const p of points.split(" ")) {
    const [x, y] = p.split(",").map(Number);
    assert.ok(x >= 6 && x <= 594 && y >= 8 && y <= 112);
  }
  assert.ok(target >= 8 && target <= 112);
  assert.equal(trendIn([90], 95).points.split(" ").length, 1);
});
