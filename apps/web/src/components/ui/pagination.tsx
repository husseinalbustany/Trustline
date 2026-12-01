"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { fill, numberFormat } from "@/lib/format";
import { useUiWords } from "./words";

/**
 * Always under the list (ui-refresh 5.3): "1–25 of 312", previous, next,
 * and rows per page.
 */
export function Pagination({
  lang,
  page,
  pageSize,
  total,
  onPage,
  onPageSize,
  sizes = [25, 50, 100],
}: {
  lang: string;
  page: number;
  pageSize: number;
  total: number;
  onPage: (page: number) => void;
  onPageSize?: (size: number) => void;
  sizes?: number[];
}) {
  const w = useUiWords();
  if (!w || total === 0) return null;
  const n = numberFormat(lang);
  const from = (page - 1) * pageSize + 1;
  const to = Math.min(total, page * pageSize);
  const last = Math.max(1, Math.ceil(total / pageSize));
  const btn = "inline-flex h-9 items-center gap-1 rounded-control border border-line-strong bg-panel px-3 text-sm hover:bg-hover disabled:opacity-50 disabled:hover:bg-panel";
  return (
    <nav aria-label={w.pagination} className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-4 py-3 text-sm">
      <p className="text-muted tabular-nums">{fill(w.range, { from: n.format(from), to: n.format(to), total: n.format(total) })}</p>
      <div className="flex flex-wrap items-center gap-2">
        {onPageSize && (
          <label className="flex items-center gap-2 text-muted">
            {w.rowsPerPage}
            <select value={pageSize} onChange={(e) => onPageSize(Number(e.target.value))} className="h-9 rounded-control border border-line-strong bg-panel px-2 text-foreground">
              {sizes.map((s) => (
                <option key={s} value={s}>
                  {n.format(s)}
                </option>
              ))}
            </select>
          </label>
        )}
        <button type="button" className={btn} disabled={page <= 1} onClick={() => onPage(page - 1)}>
          <ChevronLeft className="size-4 rtl:-scale-x-100" aria-hidden />
          {w.previous}
        </button>
        <button type="button" className={btn} disabled={page >= last} onClick={() => onPage(page + 1)}>
          {w.next}
          <ChevronRight className="size-4 rtl:-scale-x-100" aria-hidden />
        </button>
      </div>
    </nav>
  );
}
