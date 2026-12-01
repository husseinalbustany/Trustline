"use client";

import { ArrowDown, ArrowUp, Rows3, Rows4 } from "lucide-react";
import Link from "next/link";
import { useSyncExternalStore, type ReactNode } from "react";
import { Menu, type MenuItem } from "./menu";
import { EmptyState, ErrorState, Skeleton } from "./states";
import { useUiWords } from "./words";

export type Column<Row> = {
  key: string;
  header: string;
  cell: (row: Row) => ReactNode;
  /** Sortable by this key, when the list sorts on the server. */
  sort?: string;
  /** Numbers and dates at the inline end. */
  align?: "start" | "end";
  /** The first column links to the record, as its reference. */
  className?: string;
};

type Density = "comfortable" | "compact";
const DENSITY_KEY = "trustline.density";
const densityListeners = new Set<() => void>();

function readDensity(): Density {
  try {
    return localStorage.getItem(DENSITY_KEY) === "compact" ? "compact" : "comfortable";
  } catch {
    return "comfortable";
  }
}

/** Comfortable or compact, kept for the person in this browser. */
export function useDensity(): [Density, (d: Density) => void] {
  const density = useSyncExternalStore(
    (on) => {
      densityListeners.add(on);
      return () => densityListeners.delete(on);
    },
    readDensity,
    () => "comfortable" as Density,
  );
  const set = (d: Density) => {
    try {
      localStorage.setItem(DENSITY_KEY, d);
    } catch {
      // Not kept: this page still changes.
    }
    densityListeners.forEach((on) => on());
  };
  return [density, set];
}

/**
 * A register (ui-refresh 5.3): a real table at 1024 pixels and wider, for
 * comparing across rows; a card below, designed for the phone. The row
 * opens the record; other actions sit in its "More" menu. Loading, empty,
 * failed and filtered-to-nothing never look alike.
 */
export function DataList<Row>({
  caption,
  rows,
  rowKey,
  columns,
  card,
  rowHref,
  rowMenu,
  sort,
  onSort,
  state,
  loadingLabel,
  empty,
  error,
  onRetry,
}: {
  /** Names the table for screen readers. */
  caption: string;
  rows: Row[];
  rowKey: (row: Row) => string;
  columns: Column<Row>[];
  /** The row as a card, below 1024 pixels. */
  card: (row: Row) => ReactNode;
  rowHref?: (row: Row) => string;
  rowMenu?: (row: Row) => MenuItem[];
  sort?: { key: string; dir: "asc" | "desc" };
  onSort?: (key: string) => void;
  state: "loading" | "error" | "ready";
  loadingLabel: string;
  /** What to show when there are no rows: an EmptyState of the right kind. */
  empty: ReactNode;
  error?: ReactNode;
  onRetry?: () => void;
}) {
  const w = useUiWords();
  const [density] = useDensity();
  if (state === "loading") return <Skeleton label={loadingLabel} rows={5} />;
  if (state === "error") return <ErrorState onRetry={onRetry}>{error}</ErrorState>;
  if (rows.length === 0) return <>{empty}</>;
  const pad = density === "compact" ? "py-1.5" : "py-3";
  const more = w?.more ?? "";
  return (
    <>
      <div className="max-lg:hidden">
        <table className="w-full border-collapse text-sm">
          <caption className="sr-only">{caption}</caption>
          <thead className="sticky top-14 z-10">
            <tr className="bg-sunken">
              {columns.map((c) => {
                const sorted = sort && c.sort && sort.key === c.sort ? sort.dir : null;
                return (
                  <th
                    key={c.key}
                    scope="col"
                    aria-sort={sorted === "asc" ? "ascending" : sorted === "desc" ? "descending" : undefined}
                    className={`border-b border-line px-3 py-2 text-label font-medium text-muted first:ps-4 ${c.align === "end" ? "text-end" : "text-start"}`}
                  >
                    {c.sort && onSort ? (
                      <button type="button" onClick={() => onSort(c.sort!)} className="inline-flex items-center gap-1 rounded-sm hover:text-foreground">
                        {c.header}
                        {sorted === "asc" && <ArrowUp className="size-3.5" aria-hidden />}
                        {sorted === "desc" && <ArrowDown className="size-3.5" aria-hidden />}
                      </button>
                    ) : (
                      c.header
                    )}
                  </th>
                );
              })}
              {rowMenu && (
                <th scope="col" className="w-12 border-b border-line">
                  <span className="sr-only">{more}</span>
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={rowKey(row)} className="border-b border-line last:border-b-0 hover:bg-hover">
                {columns.map((c, i) => (
                  <td
                    key={c.key}
                    className={`px-3 ${pad} align-top first:ps-4 ${c.align === "end" ? "text-end tabular-nums" : "text-start"} ${c.className ?? ""}`}
                  >
                    {i === 0 && rowHref ? (
                      <Link href={rowHref(row)} className="font-medium text-accent-text hover:underline">
                        {c.cell(row)}
                      </Link>
                    ) : (
                      c.cell(row)
                    )}
                  </td>
                ))}
                {rowMenu && (
                  <td className={`px-2 ${pad} text-end align-top`}>
                    <Menu label={more} items={rowMenu(row)} />
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul className="lg:hidden">
        {rows.map((row) => (
          <li key={rowKey(row)} className="flex items-start gap-2 border-b border-line px-4 py-3 last:border-b-0">
            <div className="min-w-0 flex-1">{card(row)}</div>
            {rowMenu && <Menu label={more} items={rowMenu(row)} />}
          </li>
        ))}
      </ul>
    </>
  );
}

/** Comfortable or compact rows, in a list's toolbar. */
export function DensityToggle() {
  const w = useUiWords();
  const [density, set] = useDensity();
  if (!w) return null;
  const compact = density === "compact";
  return (
    <button
      type="button"
      onClick={() => set(compact ? "comfortable" : "compact")}
      aria-pressed={compact}
      title={w.compact}
      className="inline-flex h-9 items-center gap-1.5 rounded-control px-2 text-sm text-muted hover:bg-hover hover:text-foreground max-lg:hidden"
    >
      {compact ? <Rows4 className="size-4" aria-hidden /> : <Rows3 className="size-4" aria-hidden />}
      {w.compact}
    </button>
  );
}

/** A list with nothing in it yet, or filtered to nothing: the right kind of empty. */
export function ListEmpty({ filtered, onClear, action, children }: { filtered: boolean; onClear?: () => void; action?: ReactNode; children: ReactNode }) {
  return (
    <EmptyState kind={filtered ? "filtered" : "first"} onClear={onClear} action={action}>
      {children}
    </EmptyState>
  );
}
