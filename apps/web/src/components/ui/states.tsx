"use client";

import { CircleCheck, FilterX, Inbox, RotateCw, TriangleAlert } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { useUiWords } from "./words";

/**
 * An empty list (ui-refresh 5.6). `first`: nothing exists yet, with the
 * action that creates the first one if the reader may. `filtered`: the
 * filters match nothing, with a way to clear them. `clear`: nothing to do,
 * which is good news. Without a kind, the plain sentence as before.
 */
export function EmptyState({
  kind,
  action,
  onClear,
  children,
}: {
  kind?: "first" | "filtered" | "clear";
  /** For `first`: the button or link that makes the first one. */
  action?: ReactNode;
  /** For `filtered`: clears the filters. */
  onClear?: () => void;
  children: ReactNode;
}) {
  const w = useUiWords();
  if (!kind) return <p className="px-4 py-10 text-center text-sm text-muted">{children}</p>;
  const Icon = kind === "clear" ? CircleCheck : kind === "filtered" ? FilterX : Inbox;
  return (
    <div className="flex flex-col items-center gap-3 px-4 py-10 text-center">
      <Icon className={`size-8 ${kind === "clear" ? "text-good" : "text-muted"}`} aria-hidden />
      <p className={`max-w-md text-sm ${kind === "clear" ? "text-good" : "text-muted"}`}>{children}</p>
      {kind === "filtered" && onClear && w && (
        <button
          type="button"
          onClick={onClear}
          className="inline-flex h-9 items-center gap-2 rounded-control border border-line-strong bg-panel px-3 text-sm font-medium hover:bg-hover"
        >
          {w.clearFilters}
        </button>
      )}
      {kind === "first" && action}
    </div>
  );
}

/**
 * A load that failed (ui-refresh 5.6): it must not look like "no records".
 * What could not be loaded, and Try again. Anything already shown stays.
 */
export function ErrorState({ children, onRetry }: { children: ReactNode; onRetry?: () => void }) {
  const w = useUiWords();
  return (
    <div role="alert" className="flex flex-col items-center gap-3 px-4 py-10 text-center">
      <TriangleAlert className="size-8 text-danger" aria-hidden />
      <p className="max-w-md text-sm">{children}</p>
      {onRetry && w && (
        <button
          type="button"
          onClick={onRetry}
          className="inline-flex h-9 items-center gap-2 rounded-control border border-line-strong bg-panel px-3 text-sm font-medium hover:bg-hover"
        >
          <RotateCw className="size-4" aria-hidden />
          {w.tryAgain}
        </button>
      )}
    </div>
  );
}

/**
 * The shape of what is coming, shown only after 300 ms so a fast load does
 * not flash. Busy for screen readers, with the present "Loading…" word.
 * No pulse under reduced motion.
 */
export function Skeleton({ label, rows = 4, shape = "rows" }: { label: string; rows?: number; shape?: "rows" | "tiles" }) {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setShown(true), 300);
    return () => clearTimeout(timer);
  }, []);
  return (
    <div aria-busy="true" className="p-4">
      <span className="sr-only">{label}</span>
      {shown &&
        (shape === "tiles" ? (
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4" aria-hidden>
            {Array.from({ length: rows }, (_, i) => (
              <div key={i} className="h-28 rounded-panel bg-sunken motion-safe:animate-pulse" />
            ))}
          </div>
        ) : (
          <div className="flex flex-col gap-3" aria-hidden>
            {Array.from({ length: rows }, (_, i) => (
              <div key={i} className="flex flex-col gap-2">
                <div className="h-4 w-1/3 rounded bg-sunken motion-safe:animate-pulse" />
                <div className="h-3 w-2/3 rounded bg-sunken motion-safe:animate-pulse" />
              </div>
            ))}
          </div>
        ))}
    </div>
  );
}
