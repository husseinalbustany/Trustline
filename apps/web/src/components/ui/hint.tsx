"use client";

import {
  cloneElement,
  isValidElement,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactElement,
} from "react";

type Side = "above" | "below" | "end";

/** How long the pointer rests on a control before its tip shows. */
const DELAY_MS = 350;

/**
 * Hover help (docs/specs/hospital-looks.md, "Hover help"): a short tip on
 * what a control does and, for a step in a workflow, who the item goes to
 * next. It shows when the pointer rests on the control and when the control
 * takes keyboard focus, and goes on Escape, on leaving, or on scrolling.
 * The tip is the control's description too (aria-describedby), so a screen
 * reader hears it where nobody hovers. On a touch screen it never shows:
 * the control's own name says enough there.
 *
 * Wraps one element (a button or a link), which keeps its own name: the tip
 * adds to it, it never replaces it.
 */
export function Hint({
  text,
  title,
  side = "above",
  className = "",
  children,
}: {
  /** What the control does, in a sentence or two. */
  text: string;
  /** A few words in bold before it: usually the control's own name. */
  title?: string;
  /** Where the tip opens: above (the default), below, or beside at the end. */
  side?: Side;
  className?: string;
  children: ReactElement<{ "aria-describedby"?: string }>;
}) {
  const id = useId();
  const box = useRef<HTMLSpanElement>(null);
  const tip = useRef<HTMLSpanElement>(null);
  const timer = useRef<number | null>(null);
  const [at, setAt] = useState<{ left: number; top: number; transform: string } | null>(null);

  const hide = useCallback(() => {
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = null;
    setAt(null);
  }, []);

  const show = useCallback(() => {
    const el = box.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const rtl = getComputedStyle(el).direction === "rtl";
    if (side === "end") {
      setAt(
        rtl
          ? { left: r.left - 10, top: r.top + r.height / 2, transform: "translate(-100%, -50%)" }
          : { left: r.right + 10, top: r.top + r.height / 2, transform: "translate(0, -50%)" },
      );
    } else if (side === "below") {
      setAt({ left: r.left + r.width / 2, top: r.bottom + 8, transform: "translate(-50%, 0)" });
    } else {
      setAt({ left: r.left + r.width / 2, top: r.top - 8, transform: "translate(-50%, -100%)" });
    }
  }, [side]);

  // Kept inside the window: moved in from whichever edge it crosses.
  useLayoutEffect(() => {
    const t = tip.current;
    if (!at || !t) return;
    const r = t.getBoundingClientRect();
    let dx = 0;
    let dy = 0;
    if (r.left < 8) dx = 8 - r.left;
    else if (r.right > window.innerWidth - 8) dx = window.innerWidth - 8 - r.right;
    if (r.top < 8) dy = 8 - r.top;
    else if (r.bottom > window.innerHeight - 8) dy = window.innerHeight - 8 - r.bottom;
    if (dx || dy) t.style.translate = `${dx}px ${dy}px`;
    else t.style.translate = "";
  }, [at]);

  // A tip stays with its control: gone on any scroll or resize.
  useEffect(() => {
    if (!at) return;
    const away = () => hide();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && hide();
    window.addEventListener("scroll", away, true);
    window.addEventListener("resize", away);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("scroll", away, true);
      window.removeEventListener("resize", away);
      window.removeEventListener("keydown", onKey);
    };
  }, [at, hide]);

  useEffect(() => hide, [hide]);

  // Nothing to say: the control alone.
  if (!text) return children;
  const described = [children.props["aria-describedby"], id].filter(Boolean).join(" ");
  const child = isValidElement(children) ? cloneElement(children, { "aria-describedby": described }) : children;

  return (
    <span
      ref={box}
      className={`hint ${className}`}
      onPointerEnter={(e) => {
        if (e.pointerType !== "mouse") return;
        if (timer.current) window.clearTimeout(timer.current);
        timer.current = window.setTimeout(show, DELAY_MS);
      }}
      onPointerLeave={hide}
      onPointerDown={hide}
      onFocus={(e) => {
        if (e.target instanceof Element && e.target.matches(":focus-visible")) show();
      }}
      onBlur={hide}
    >
      {child}
      <span
        ref={tip}
        id={id}
        role="tooltip"
        hidden={!at}
        className="hint-tip"
        style={at ? { left: at.left, top: at.top, transform: at.transform } : undefined}
      >
        {title && <b>{title} </b>}
        {text}
      </span>
    </span>
  );
}
