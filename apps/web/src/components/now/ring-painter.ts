import { arcAt, arcPath, easeOut, mix, staggered, turnToFace, type Circle, type Line } from "@/lib/ring";
import type { Tone } from "./matters";

type Arc = { id: string; tone: Tone; to: [number, number, number]; was: [number, number, number] };
type Rgb = [number, number, number];

/** On the light, whatever the theme; on paper, in either theme. */
const LIT: Record<Tone, Rgb> = { late: [255, 138, 112], mine: [255, 203, 112], moving: [141, 235, 210] };
const INK: Record<"light" | "dark", Record<Tone, Rgb>> = {
  light: { late: [210, 52, 31], mine: [217, 138, 0], moving: [123, 169, 165] },
  dark: { late: [255, 138, 117], mine: [255, 192, 77], moving: [86, 128, 125] },
};
const TURN_MS = 700;
const UNROLL_MS = 1300;
const rgb = (c: Rgb) => `rgb(${c.join()})`;

/**
 * Draws the ring, and each arc on its way to its line. React owns the page;
 * this owns the inside of one <svg>, because it changes on every frame of a
 * scroll and measures nothing while it does.
 */
export class RingPainter {
  private arcs: Arc[] = [];
  private circle: Circle | null = null;
  private lines = new Map<string, Line>();
  private thread: { x: number; y: number; tone: Tone } | null = null;
  private turn: [number, number] = [180, 180];
  private since = -Infinity;
  private frame = 0;
  private unrolled = 0;
  private play: { since: number; done: () => void } | null = null;
  mirrored = false;
  still = false;
  dark = false;

  constructor(private readonly svg: SVGSVGElement) {}

  place(circle: Circle | null, lines: Map<string, Line>, width: number, height: number) {
    this.circle = circle;
    this.lines = lines;
    this.svg.setAttribute("viewBox", `0 0 ${Math.max(1, width)} ${Math.max(1, height)}`);
    this.draw();
  }

  /** New arcs grow in, handled ones are gone, and the chosen one turns to face `face` degrees. */
  show(matters: { id: string; tone: Tone }[], chosen: string | null, face: number) {
    const p = easeOut((performance.now() - this.since) / TURN_MS);
    const first = this.arcs.length === 0;
    const old = new Map(this.arcs.map((a) => [a.id, a.was.map((v, j) => mix(v, a.to[j], p)) as Arc["was"]]));
    const turn = mix(this.turn[0], this.turn[1], p);
    this.arcs = matters.map((m, i) => {
      const { from, to } = arcAt(i, matters.length);
      const middle = (from + to) / 2;
      const goal: Arc["to"] = [from, to, m.tone === "moving" ? 4 : m.id === chosen ? 13 : 8];
      return { id: m.id, tone: m.tone, to: goal, was: this.still ? goal : (old.get(m.id) ?? [middle, middle, first ? 2 : 24]) };
    });
    const at = Math.max(0, matters.findIndex((m) => m.id === chosen));
    const next = turnToFace(at, matters.length, face, turn);
    this.turn = this.still ? [next, next] : [first ? next - 70 : turn, next];
    this.since = this.still ? -Infinity : performance.now();
    this.again();
  }

  /** How far the page has been scrolled from the ring to the lines, 0 to 1. */
  roll(k: number) {
    this.unrolled = k;
    if (!this.frame) this.draw();
  }

  /** Wide screens show ring and lines at once: the unrolling plays by itself, once. */
  unroll(done: () => void) {
    if (this.still) return done();
    this.play = { since: performance.now() + 350, done };
    this.again();
  }

  /** From the arc that faces the lines to the line it belongs to. */
  join(thread: { x: number; y: number; tone: Tone } | null) {
    this.thread = thread;
    if (!this.frame) this.draw();
  }

  stop() {
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    this.play = null;
  }

  private again() {
    if (!this.frame) this.frame = requestAnimationFrame(this.tick);
  }

  private readonly tick = () => {
    this.frame = 0;
    const moving = this.draw();
    if (this.play && performance.now() - this.play.since >= UNROLL_MS) {
      const { done } = this.play;
      this.play = null;
      this.draw();
      done();
    }
    if (moving || this.play) this.again();
  };

  private paths(k: number, p: number, turn: number) {
    const circle = this.circle;
    if (!circle) return "";
    const ink = INK[this.dark ? "dark" : "light"];
    return this.arcs
      .map((a, i) => {
        const line = this.lines.get(a.id);
        const gone = line ? staggered(k, i, this.arcs.length) : 0;
        const arc = { from: mix(a.was[0], a.to[0], p) + turn, to: mix(a.was[1], a.to[1], p) + turn };
        const colour = LIT[a.tone].map((v, j) => Math.round(mix(v, ink[a.tone][j], gone))) as Rgb;
        return `<path d="${arcPath(circle, arc, { line, k: gone, mirrored: this.mirrored })}" stroke="${rgb(colour)}" stroke-width="${mix(mix(a.was[2], a.to[2], p), 4, gone).toFixed(1)}"/>`;
      })
      .join("");
  }

  /** True while something is still turning. */
  private draw(): boolean {
    const circle = this.circle;
    if (!circle) return false;
    const now = performance.now();
    const p = easeOut((now - this.since) / TURN_MS);
    const turn = mix(this.turn[0], this.turn[1], p);
    let out = this.unrolled < 0.985 ? this.paths(this.unrolled, p, turn) : "";
    if (this.play) out += this.paths(Math.max(0, Math.min(1, (now - this.play.since) / UNROLL_MS)), p, turn);
    if (this.thread) {
      const { x, y, tone } = this.thread;
      const from = circle.x + (this.mirrored ? -1 : 1) * (circle.r + 12);
      const half = (from + x) / 2;
      out += `<path d="M${from} ${circle.y}C${half} ${circle.y} ${half} ${y} ${x} ${y}" stroke="${rgb(LIT[tone])}" stroke-width="2"/><circle cx="${x}" cy="${y}" r="5" fill="${rgb(LIT[tone])}"/>`;
    }
    // Only numbers and fixed colours go in, never a word from a report.
    this.svg.innerHTML = out;
    return p < 1;
  }
}
