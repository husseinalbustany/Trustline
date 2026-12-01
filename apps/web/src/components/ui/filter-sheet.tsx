"use client";

import { fill } from "@/lib/format";
import { SlidersHorizontal, X } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Button } from "./button";
import { Drawer } from "./drawer";
import { useUiWords } from "./words";

/**
 * "Filters" (ui-refresh 5.3): a sheet from the inline end, full screen on a
 * phone, with Show results and Clear. The list stays where it is.
 */
export function FilterSheet({
  title,
  count = 0,
  onApply,
  onClear,
  children,
}: {
  title?: string;
  /** How many filters are applied, shown on the button. */
  count?: number;
  /** Reads the sheet's form and applies it. */
  onApply: (data: FormData) => void;
  onClear: () => void;
  children: ReactNode;
}) {
  const w = useUiWords();
  const [open, setOpen] = useState(false);
  if (!w) return null;
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex h-9 items-center gap-2 rounded-control border border-line-strong bg-panel px-3 text-sm font-medium hover:bg-hover"
      >
        <SlidersHorizontal className="size-4" aria-hidden />
        {w.filters}
        {count > 0 && <span className="rounded-full bg-accent px-1.5 text-micro text-accent-fg tabular-nums">{count}</span>}
      </button>
      <Drawer open={open} onClose={() => setOpen(false)} title={title ?? w.filters}>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            onApply(new FormData(e.currentTarget));
            setOpen(false);
          }}
          className="flex flex-col gap-5"
        >
          {children}
          <div className="sticky bottom-0 -mx-5 flex gap-2 border-t border-line bg-raised px-5 py-3">
            <Button type="submit">{w.showResults}</Button>
            <Button
              variant="secondary"
              onClick={() => {
                onClear();
                setOpen(false);
              }}
            >
              {w.clearFilters}
            </Button>
          </div>
        </form>
      </Drawer>
    </>
  );
}

/** An applied filter, as a chip that removes it. */
export function FilterChip({ label, onRemove }: { label: string; onRemove: () => void }) {
  const w = useUiWords();
  return (
    <span className="inline-flex items-center gap-1 rounded-full border border-line-strong bg-panel ps-2.5 pe-1 text-meta">
      {label}
      <button
        type="button"
        onClick={onRemove}
        aria-label={w ? fill(w.labelled, { label: w.remove, value: label }) : label}
        className="flex size-6 items-center justify-center rounded-full text-muted hover:bg-hover hover:text-foreground"
      >
        <X className="size-3.5" aria-hidden />
      </button>
    </span>
  );
}
