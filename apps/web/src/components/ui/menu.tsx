"use client";

import { MoreHorizontal } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";

export type MenuItem =
  | { key: string; label: string; onSelect: () => void; danger?: boolean; icon?: ReactNode }
  | { key: string; label: string; href: string; icon?: ReactNode };

/**
 * A menu of actions behind one button (ui-refresh 5.3, 5.5): "More
 * actions", a row's "More". Arrow keys move, Enter chooses, Escape closes
 * and gives focus back. The button is 36 pixels, 44 on touch.
 */
export function Menu({
  label,
  items,
  trigger,
  align = "end",
  side = "bottom",
}: {
  /**
   * Where the list opens: above the button for one at the foot of the
   * screen (a phone's action bar), where below would be out of sight.
   */
  side?: "bottom" | "top";
  /** The button's name, read when it shows only an icon. */
  label: string;
  items: MenuItem[];
  /** In place of the three dots: words and an icon. */
  trigger?: ReactNode;
  align?: "start" | "end";
}) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    list.current?.querySelector<HTMLElement>("[role=menuitem]")?.focus();
    const away = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", away);
    return () => document.removeEventListener("mousedown", away);
  }, [open]);

  const move = (e: KeyboardEvent<HTMLDivElement>) => {
    const all = [...(list.current?.querySelectorAll<HTMLElement>("[role=menuitem]") ?? [])];
    const at = all.indexOf(document.activeElement as HTMLElement);
    if (e.key === "ArrowDown") {
      e.preventDefault();
      all[(at + 1) % all.length]?.focus();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      all[(at - 1 + all.length) % all.length]?.focus();
    } else if (e.key === "Escape" || e.key === "Tab") {
      setOpen(false);
      if (e.key === "Escape") button.current?.focus();
    }
  };

  if (items.length === 0) return null;
  const itemClass = "flex min-h-9 w-full items-center gap-2 rounded-control px-2 text-start text-sm hover:bg-hover focus-visible:bg-hover [@media(pointer:coarse)]:min-h-11";
  return (
    <div ref={box} className="relative inline-block">
      <button
        ref={button}
        type="button"
        onClick={() => setOpen(!open)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={trigger ? undefined : label}
        title={trigger ? undefined : label}
        className={
          trigger
            ? "inline-flex h-9 items-center gap-2 rounded-control border border-line-strong bg-panel px-3 text-sm font-medium whitespace-nowrap hover:bg-hover [@media(pointer:coarse)]:h-11"
            : "inline-flex size-9 items-center justify-center rounded-control text-muted hover:bg-hover hover:text-foreground [@media(pointer:coarse)]:size-11"
        }
      >
        {trigger ?? <MoreHorizontal className="size-4" aria-hidden />}
      </button>
      {open && (
        <div
          ref={list}
          role="menu"
          aria-label={label}
          onKeyDown={move}
          className={`absolute z-40 min-w-48 rounded-panel border border-line bg-raised p-1 shadow-e2 ${side === "top" ? "bottom-full mb-1" : "top-full mt-1"} ${align === "end" ? "end-0" : "start-0"}`}
        >
          {items.map((item) =>
            "href" in item ? (
              <Link key={item.key} role="menuitem" href={item.href} onClick={() => setOpen(false)} className={itemClass}>
                {item.icon}
                {item.label}
              </Link>
            ) : (
              <button
                key={item.key}
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpen(false);
                  item.onSelect();
                }}
                className={`${itemClass} ${item.danger ? "text-danger" : ""}`}
              >
                {item.icon}
                {item.label}
              </button>
            ),
          )}
        </div>
      )}
    </div>
  );
}
