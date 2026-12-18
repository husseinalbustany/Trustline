"use client";

import Link from "next/link";
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Hint } from "@/components/ui/hint";

export type FlyoutItem = {
  key: string;
  href: string;
  label: string;
  hint: string;
  active: boolean;
  /** Beside the name: a badge or a count. */
  extra?: ReactNode;
};

/**
 * The pages of one menu section, opened from its button in the slim icon
 * menu (night look) or the menu across the top (bright look): a list of
 * links beside or below the button, placed in the window so that nothing
 * cuts it off. Escape closes it and gives focus back to the button; so does
 * a click anywhere else, or choosing a page.
 */
export function SectionFlyout({
  label,
  hint,
  side,
  current,
  items,
  className,
  children,
}: {
  /** The section's name: the list's name too. */
  label: string;
  /** What the section holds, shown on hover. */
  hint: string;
  side: "end" | "below";
  /** Whether the page shown is in this section. */
  current: boolean;
  items: FlyoutItem[];
  className: string;
  /** What the button shows: an icon and a word, or the name. */
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState<{ left: number; top: number } | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const id = useId();

  useLayoutEffect(() => {
    if (!open || !button.current) return;
    const r = button.current.getBoundingClientRect();
    const rtl = getComputedStyle(button.current).direction === "rtl";
    if (side === "end") setAt({ left: rtl ? r.left - 8 : r.right + 8, top: r.top });
    else setAt({ left: rtl ? r.right : r.left, top: r.bottom + 6 });
  }, [open, side]);

  // Moved in from an edge it would cross, once its size is known.
  useLayoutEffect(() => {
    const p = panel.current;
    if (!at || !p || !button.current) return;
    const rtl = getComputedStyle(button.current).direction === "rtl";
    const w = p.offsetWidth;
    const h = p.offsetHeight;
    let left = rtl ? at.left - w : at.left;
    left = Math.max(8, Math.min(left, window.innerWidth - 8 - w));
    const top = Math.max(8, Math.min(at.top, window.innerHeight - 8 - h));
    p.style.left = `${left}px`;
    p.style.top = `${top}px`;
  }, [at]);

  useEffect(() => {
    if (!open) return;
    panel.current?.querySelector<HTMLElement>("a")?.focus();
    const away = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!panel.current?.contains(t) && !button.current?.contains(t)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        button.current?.focus();
      }
    };
    const shut = () => setOpen(false);
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", onKey);
    window.addEventListener("resize", shut);
    return () => {
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", shut);
    };
  }, [open]);

  return (
    <>
      <Hint text={hint} title={label} side={side === "end" ? "end" : "below"} className="flex">
        <button
          ref={button}
          type="button"
          aria-expanded={open}
          aria-controls={open ? id : undefined}
          data-current={current || undefined}
          onClick={() => setOpen(!open)}
          className={className}
        >
          {children}
        </button>
      </Hint>
      {open && (
        <div
          ref={panel}
          id={id}
          role="group"
          aria-label={label}
          style={{ position: "fixed", left: -9999, top: -9999 }}
          className="z-50 min-w-60 max-w-80 rounded-panel border border-line bg-raised p-1.5 text-foreground shadow-e3"
        >
          <p className="px-2 pt-1 pb-1.5 text-micro font-semibold tracking-wide text-muted uppercase">{label}</p>
          <ul className="flex flex-col gap-0.5">
            {items.map((item) => (
              <li key={item.key}>
                <Hint text={item.hint} side="end" className="flex">
                  <Link
                    href={item.href}
                    onClick={() => setOpen(false)}
                    aria-current={item.active ? "page" : undefined}
                    className={`flex min-h-9 w-full items-center gap-2 rounded-control px-2 text-sm [@media(pointer:coarse)]:min-h-11 ${
                      item.active ? "bg-accent-soft font-medium text-accent-text" : "hover:bg-hover"
                    }`}
                  >
                    <span className="min-w-0 flex-1 truncate">{item.label}</span>
                    {item.extra}
                  </Link>
                </Hint>
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
}
