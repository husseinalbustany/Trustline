"use client";

import { TriangleAlert } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { PageHeader } from "@/components/ui/page-header";
import { LightHead } from "@/components/now/light-head";
import { EmptyState, Panel } from "@/components/ui/panel";
import { api } from "@/lib/api";
import { fill, numberFormat } from "@/lib/format";
import {
  bandCell,
  filterQuery,
  heatMapPath,
  ratingKinds,
  readRegisterFilters,
  registerPath,
  type Band,
  type HeatMap,
  type RegisterFilters,
} from "@/lib/risks";
import { usePick } from "./bits";
import type { RisksProps, RisksText } from "./types";

/**
 * The heat map: how many risks fall in each place of the matrix in use,
 * for the current, inherent or target rating, under the register's
 * filters. Likelihood rows highest at the top, impact columns lowest at the
 * inline start, so it mirrors in Arabic. A cell opens the register filtered
 * to it. The same figures follow as a table.
 */
export function HeatMapPage({ lang, t }: RisksProps) {
  const filters = readRegisterFilters(useSearchParams());
  const query = filterQuery(filters);
  const [answer, setAnswer] = useState<{ query: string; map: HeatMap } | null>(null);
  const [failed, setFailed] = useState<string | null>(null);

  useEffect(() => {
    let current = true;
    api<HeatMap>(`/risks/heat-map${query ? `?${query}` : ""}`)
      .then((map) => current && setAnswer({ query, map }))
      .catch(() => current && setFailed(query));
    return () => {
      current = false;
    };
  }, [query]);

  const map = answer?.query === query ? answer.map : null;
  const h = t.heatMap;
  const ask = (next: Partial<RegisterFilters>) =>
    window.history.pushState(null, "", heatMapPath(lang, { ...filters, ...next }));
  const chip = (on: boolean) =>
    `inline-flex h-9 items-center rounded-full border px-3 text-sm whitespace-nowrap ${
      on
        ? "border-accent bg-accent-soft font-medium text-accent-text"
        : "border-line text-muted hover:bg-hover hover:text-foreground"
    }`;

  return (
    <>
      <PageHeader
        title={h.title}
        description={h.description}
        actions={
          <Link href={registerPath(lang, { ...filters, likelihood: 0, impact: 0 })} className="text-sm text-accent-text hover:underline">
            {h.toRegister}
          </Link>
        }
      />
      <div role="group" aria-label={h.ratingLabel} className="mt-6 flex flex-wrap gap-2">
        {(["current", "inherent", "target"] as const).filter((k) => ratingKinds.includes(k)).map((k) => (
          <button
            key={k}
            type="button"
            aria-pressed={filters.rating === k}
            onClick={() => ask({ rating: k })}
            className={chip(filters.rating === k)}
          >
            {h.rating[k]}
          </button>
        ))}
      </div>
      <div className="mt-4">
        {!map && failed === query ? (
          <Panel>
            <EmptyState>{t.loadError}</EmptyState>
          </Panel>
        ) : !map ? (
          <Panel>
            <EmptyState>{t.loading}</EmptyState>
          </Panel>
        ) : (
          <LightHead mood={lightOf(map)} className="heat-stage">
            <HeatMapGrid t={t} lang={lang} map={map} filters={filters} />
          </LightHead>
        )}
      </div>
    </>
  );
}

/** The light behind the matrix is red only while an extreme risk stands on it. */
const lightOf = (map: HeatMap) => (map.cells.some((c) => c.count > 0 && c.band === "extreme") ? "late" : "calm");

/** The grid itself, with its legend and table; also on the printed register. */
export function HeatMapGrid({
  t,
  lang,
  map,
  filters,
  linked = true,
}: {
  t: RisksText;
  lang: string;
  map: HeatMap;
  filters?: RegisterFilters;
  /** Cells open the register; not on paper. */
  linked?: boolean;
}) {
  const inLang = usePick(lang);
  const numbers = numberFormat(lang);
  const h = t.heatMap;
  const bandName = (code: Band) =>
    inLang(map.matrix.bands.find((b) => b.code === code)?.name) || t.bands[code];
  const rows = [...map.matrix.likelihood].sort((a, b) => b.level - a.level);
  const cols = [...map.matrix.impact].sort((a, b) => a.level - b.level);
  const cellOf = (l: number, i: number) => map.cells.find((c) => c.likelihood === l && c.impact === i);
  const label = (l: number, i: number, band: Band, count: number) =>
    fill(h.cell, {
      band: bandName(band),
      count: numbers.format(count),
      likelihood: numbers.format(l),
      impact: numbers.format(i),
    });

  return (
    // On paper the figures sit beside the grid, so both fit under the header of the first sheet.
    <div className="flex flex-col gap-4 print:flex-row print:items-start">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-start print:flex-row print:items-start">
        <figure className="min-w-0 lg:flex-1 print:flex-none print:shrink-0">
          <div className="flex items-stretch gap-2">
            {/* The axis name runs beside the rows. */}
            <div className="flex w-5 shrink-0 items-center justify-center">
              <span className="-rotate-90 text-meta whitespace-nowrap text-muted rtl:rotate-90">{h.likelihood}</span>
            </div>
            <div className="min-w-0 flex-1 overflow-x-auto print:overflow-visible">
              <table className="heat-grid border-separate border-spacing-1 text-sm">
                <caption className="sr-only">{fill(h.caption, { rating: h.rating[map.rating] })}</caption>
                <tbody>
                  {rows.map((row) => (
                    <tr key={row.level}>
                      <th scope="row" className="pe-1 text-end align-middle font-normal text-muted">
                        <span className="tabular-nums">{numbers.format(row.level)}</span>
                        <span className="hidden max-w-28 truncate ps-1 text-meta sm:inline-block sm:align-middle">
                          <bdi>{inLang(row.label)}</bdi>
                        </span>
                      </th>
                      {cols.map((col) => {
                        const cell = cellOf(row.level, col.level);
                        const band = cell?.band ?? "low";
                        const count = cell?.count ?? 0;
                        const name = label(row.level, col.level, band, count);
                        const body = (
                          <span className="flex h-full w-full flex-col items-center justify-center gap-0.5">
                            {band === "extreme" && <TriangleAlert className="size-3" aria-hidden />}
                            <span className={`tabular-nums ${count > 0 ? "text-base font-semibold" : "opacity-60"}`}>
                              {numbers.format(count)}
                            </span>
                          </span>
                        );
                        return (
                          <td key={col.level} className="p-0">
                            {linked && filters && count > 0 ? (
                              <Link
                                href={registerPath(lang, {
                                  ...filters,
                                  likelihood: row.level,
                                  impact: col.level,
                                  page: 1,
                                })}
                                aria-label={name}
                                title={name}
                                data-band={band}
                                data-empty={count === 0 || undefined}
                                className={`heat-cell flex size-12 rounded-md hover:ring-2 hover:ring-accent focus-visible:ring-2 focus-visible:ring-accent sm:size-16 ${bandCell[band]}`}
                              >
                                {body}
                              </Link>
                            ) : (
                              <span
                                role="img"
                                aria-label={name}
                                title={name}
                                data-band={band}
                                data-empty={count === 0 || undefined}
                                className={`heat-cell flex size-12 rounded-md sm:size-16 ${bandCell[band]}`}
                              >
                                {body}
                              </span>
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                  <tr>
                    <td />
                    {cols.map((col) => (
                      <th key={col.level} scope="col" className="pt-1 text-center align-top font-normal text-muted">
                        <span className="block tabular-nums">{numbers.format(col.level)}</span>
                        <span className="hidden w-16 truncate text-meta sm:block">
                          <bdi>{inLang(col.label)}</bdi>
                        </span>
                      </th>
                    ))}
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
          <figcaption className="mt-1 ps-7 text-center text-meta text-muted">{h.impact}</figcaption>
        </figure>
        <div className="flex flex-col gap-2 text-sm">
          <p className="font-medium">{h.legend}</p>
          <ul className="flex flex-wrap gap-x-4 gap-y-2 lg:flex-col">
            {map.matrix.bands.map((b) => (
              <li key={b.code} className="flex items-center gap-2">
                <span aria-hidden data-band={b.code} className={`inline-flex size-4 items-center justify-center rounded ${bandCell[b.code]}`}>
                  {b.code === "extreme" && <TriangleAlert className="size-3" />}
                </span>
                <bdi>{bandName(b.code)}</bdi>
              </li>
            ))}
          </ul>
          <p className="text-muted">{fill(h.total, { count: numbers.format(map.total) })}</p>
          {map.unrated > 0 && <p className="text-muted">{fill(h.unrated, { count: numbers.format(map.unrated) })}</p>}
          {map.otherVersion > 0 && (
            <p className="text-muted">{fill(h.otherVersion, { count: numbers.format(map.otherVersion) })}</p>
          )}
        </div>
      </div>
      <details className="text-sm print:block" open={!linked}>
        <summary className="cursor-pointer text-accent-text print:hidden">{h.table}</summary>
        <div className="mt-2 overflow-x-auto">
          <table className="border-collapse text-meta">
            <caption className="sr-only">{h.table}</caption>
            <thead>
              <tr>
                <th scope="col" className="border border-line p-1.5 text-start font-medium">
                  {h.likelihoodByImpact}
                </th>
                {cols.map((col) => (
                  <th key={col.level} scope="col" className="border border-line p-1.5 text-start font-medium">
                    <span className="tabular-nums">{numbers.format(col.level)}</span> <bdi>{inLang(col.label)}</bdi>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.level}>
                  <th scope="row" className="border border-line p-1.5 text-start font-medium">
                    <span className="tabular-nums">{numbers.format(row.level)}</span> <bdi>{inLang(row.label)}</bdi>
                  </th>
                  {cols.map((col) => {
                    const cell = cellOf(row.level, col.level);
                    return (
                      <td key={col.level} className="border border-line p-1.5 tabular-nums">
                        {numbers.format(cell?.count ?? 0)} <span className="text-muted">· <bdi>{bandName(cell?.band ?? "low")}</bdi></span>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}
