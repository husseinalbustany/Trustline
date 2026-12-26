"use client";

import { useEffect, useLayoutEffect, useRef, type ReactNode } from "react";
import { useSession } from "@/components/shell/session";
import { arcPath } from "@/lib/ring";
import type { RingArc } from "@/lib/record-ring";
import { Light, type Mood } from "./light";

/** What a record's ring shows, and the few signs in its middle. */
export type RecordRing = {
  mood: Mood;
  arcs: RingArc[];
  /** Few signs: "5h", "12", a mark. */
  big: ReactNode;
  /** A word or two under it. */
  small: string;
  /** Read out in place of the drawing, where the two together are not a sentence. */
  label?: string;
};

const BOX = 200;
const CIRCLE = { x: BOX / 2, y: BOX / 2, r: 88 };

/**
 * The one thing in front of the reader stands in the light
 * (docs/specs/ring-and-line.md): the head of a record, the matrix of the
 * risks, the question being answered. The moving field is drawn behind
 * whatever is put in it, with the ring's glow under the ring; without a
 * ring the glow runs off the far corner. Dark in every theme: the tokens
 * inside it take their dark values, and print as plain paper.
 */
export function LightHead({ ring, mood = "calm", className = "", children }: { ring?: RecordRing | null; mood?: Mood; className?: string; children: ReactNode }) {
  const look = useSession().tenant.look ?? "calm";
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const dial = useRef<HTMLDivElement>(null);
  const light = useRef<Light | null>(null);
  const heat = ring?.mood ?? mood;
  const ringed = !!ring;

  useLayoutEffect(() => {
    const field = canvas.current;
    const root = box.current;
    if (!field || !root) return;
    const drawn = Light.on(field, { gathered: true });
    light.current = drawn;
    if (!drawn) return;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)");
    let seen = true;
    const run = () => drawn.run(seen && !still.matches && !document.hidden);
    const fit = () => {
      const f = field.getBoundingClientRect();
      const d = dial.current?.getBoundingClientRect();
      const rtl = getComputedStyle(root).direction === "rtl";
      drawn.size(f.width, f.height);
      if (d) drawn.place(d.x + d.width / 2 - f.x, d.y + d.height / 2 - f.y, (d.width / BOX) * CIRCLE.r);
      else {
        // Off the far corner: a curve of it shows, clear of the words.
        const r = Math.min(f.height * 0.8, 260);
        drawn.place(rtl ? -r * 0.35 : f.width + r * 0.35, -r * 0.35, r, { quiet: true });
      }
    };
    fit();
    run();
    const size = new ResizeObserver(fit);
    size.observe(root);
    const watch = typeof IntersectionObserver === "undefined" ? null : new IntersectionObserver((e) => { seen = e[e.length - 1].isIntersecting; run(); });
    watch?.observe(root);
    document.addEventListener("visibilitychange", run);
    still.addEventListener("change", run);
    return () => {
      size.disconnect();
      watch?.disconnect();
      document.removeEventListener("visibilitychange", run);
      still.removeEventListener("change", run);
      drawn.stop();
      light.current = null;
    };
  }, [ringed]);

  useEffect(() => light.current?.mood(heat, look), [heat, look, ringed]);

  return (
    <div ref={box} data-light={heat} data-look={look} className={`light-head ${className}`}>
      <div className="light-field" aria-hidden>
        <canvas ref={canvas} />
      </div>
      {ring && (
        <div ref={dial} className="light-ring" role="img" aria-label={ring.label ?? (typeof ring.big === "string" ? `${ring.big} ${ring.small}` : ring.small)}>
          <svg viewBox={`0 0 ${BOX} ${BOX}`} aria-hidden>
            {ring.arcs.map((arc, i) => (
              <path key={i} data-tone={arc.tone} pathLength={1} d={arcPath(CIRCLE, { from: arc.from * 360, to: arc.to * 360 })} />
            ))}
          </svg>
          <span aria-hidden className="light-big" data-long={(typeof ring.big === "string" && ring.big.length > 4) || undefined}>{ring.big}</span>
          <span aria-hidden className="light-small">{ring.small}</span>
        </div>
      )}
      {children}
    </div>
  );
}
