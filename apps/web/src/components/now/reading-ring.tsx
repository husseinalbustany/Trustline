"use client";

import { Check } from "lucide-react";
import { useEffect, useRef, type RefObject } from "react";

/**
 * How far a long text has been read (docs/specs/ring-and-line.md): a small
 * ring at the corner that closes as the text goes by, and is gone before it
 * begins and after it ends. For the eye only, since a screen reader has its
 * own place in the text. It never says that a text was understood: that is
 * what the signature under it is for.
 */
export function ReadingRing({ text }: { text: RefObject<HTMLElement | null> }) {
  const ring = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let frame = 0;
    const look = () => {
      frame = 0;
      const el = text.current;
      const dial = ring.current;
      if (!el || !dial) return;
      const b = el.getBoundingClientRect();
      const page = window.innerHeight;
      const read = Math.max(0, Math.min(1, (page * 0.72 - b.top) / Math.max(1, b.height)));
      dial.style.setProperty("--read", read.toFixed(3));
      dial.toggleAttribute("data-done", read >= 0.995);
      // A text that fits the screen has nothing to follow.
      dial.toggleAttribute("data-seen", b.height > page * 1.2 && b.top < page * 0.5 && b.bottom > page * 0.35);
    };
    const ask = () => {
      frame ||= requestAnimationFrame(look);
    };
    look();
    window.addEventListener("scroll", ask, { passive: true });
    window.addEventListener("resize", ask);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", ask);
      window.removeEventListener("resize", ask);
    };
  }, [text]);
  return (
    <div ref={ring} aria-hidden className="reading-ring print:hidden">
      <svg viewBox="0 0 48 48">
        <circle cx="24" cy="24" r="20" />
        <circle cx="24" cy="24" r="20" pathLength={1} />
      </svg>
      <Check className="size-5" />
    </div>
  );
}
