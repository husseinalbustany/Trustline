import type { CSSProperties } from "react";
import type { HeatMap } from "@/lib/risks";
import { placeOnLine, trendIn } from "@/lib/wall";
import type { Dated } from "./wall-data";

/**
 * The drawings of the live wall: each says in light what the words beside
 * it say, so all of them are hidden from a screen reader. Plain SVG and
 * boxes in the wall's own colours (wall.css), nothing loaded.
 */
const Box = ({ height = 120, children }: { height?: number; children: React.ReactNode }) => (
  <svg aria-hidden viewBox={`0 0 600 ${height}`} preserveAspectRatio="none" className="wall-art">
    {children}
  </svg>
);

/** Reports month by month, the present month lit. With none yet, twelve places for them. */
export function Months({ counts, late }: { counts: number[] | null; late?: boolean }) {
  const most = Math.max(1, ...(counts ?? []));
  return (
    <Box>
      {Array.from({ length: 12 }, (_, k) => {
        const n = counts?.[k];
        const h = n === undefined ? 56 : n === 0 ? 4 : Math.max(10, (n / most) * 108);
        const tone = n === undefined || n === 0 ? "off" : k === 11 ? (late ? "late" : "lit") : "rest";
        return <rect key={k} data-tone={tone} x={k * 50 + 5} y={118 - h} width="40" height={h} rx="4" />;
      })}
    </Box>
  );
}

/** A share as fifty strokes: amber under its target. */
export const Strokes = ({ percent, low }: { percent: number; low?: boolean }) => (
  <Box height={60}>
    {Array.from({ length: 50 }, (_, k) => (
      <rect key={k} data-tone={k < percent / 2 ? (low ? "wait" : "lit") : "off"} x={k * 12 + 1.5} y="8" width="7" height="44" rx="3" />
    ))}
  </Box>
);

/** The parts of a whole, side by side. */
export function Parts({ parts }: { parts: { count: number; tone: "lit" | "wait" | "late" | "rest" }[] }) {
  const whole = parts.reduce((a, p) => a + p.count, 0);
  if (whole === 0) return <Blank />;
  const shown = parts.filter((p) => p.count > 0);
  const starts = shown.map((_, k) => (shown.slice(0, k).reduce((a, p) => a + p.count, 0) / whole) * 600);
  return (
    <Box height={60}>
      {shown.map((p, k) => (
        <rect key={p.tone} data-tone={p.tone} x={starts[k] + 2} y="14" width={Math.max(4, (p.count / whole) * 600 - 4)} height="32" rx="6" />
      ))}
    </Box>
  );
}

/** Nothing to draw yet: one unlit bar. */
export const Blank = () => (
  <Box height={60}>
    <rect data-tone="off" x="2" y="14" width="596" height="32" rx="6" />
  </Box>
);

/** A share month by month, with its target. */
export function Trend({ values, target, low }: { values: number[]; target: number; low: boolean }) {
  const { points, target: y } = trendIn(values, target);
  return (
    <Box>
      <polygon data-tone={low ? "wait" : "lit"} points={`6,120 ${points} 594,120`} />
      <line x1="0" x2="600" y1={y} y2={y} />
      <polyline data-tone={low ? "wait" : "lit"} points={points} />
    </Box>
  );
}

/** A feature's dates from two weeks back to six weeks ahead, today's mark a quarter of the way in. */
export function Dates({ dated = [] }: { dated?: Dated[] }) {
  return (
    <div aria-hidden className="wall-line">
      <u />
      {dated.map((d) => {
        const at = placeOnLine(d.days);
        return at === null ? null : <i key={d.id} data-state={d.state} style={{ insetInlineStart: `${at.toFixed(1)}%` }} />;
      })}
    </div>
  );
}

/** The risk map as the register draws it: likelihood upward, impact across. */
export function Heat({ map, write }: { map: HeatMap | null; write: (n: number) => string }) {
  const rows = map ? [...map.matrix.likelihood].sort((a, b) => b.level - a.level).map((l) => l.level) : [5, 4, 3, 2, 1];
  const columns = map ? [...map.matrix.impact].sort((a, b) => a.level - b.level).map((l) => l.level) : [1, 2, 3, 4, 5];
  return (
    <div aria-hidden className="wall-heat" style={{ "--across": columns.length } as CSSProperties}>
      {rows.flatMap((likelihood) =>
        columns.map((impact) => {
          const cell = map?.cells.find((c) => c.likelihood === likelihood && c.impact === impact);
          return (
            <i key={`${likelihood}-${impact}`} data-band={cell?.count ? cell.band : undefined}>
              {cell?.count ? write(cell.count) : ""}
            </i>
          );
        }),
      )}
    </div>
  );
}

/** Rows of names with a share each, the lowest first; unlit rows while there are none. */
export function Shares({ rows }: { rows: { key: string; name: string; share: number; text: string; low: boolean }[] }) {
  return (
    <ul className="wall-shares">
      {rows.map((r) => (
        <li key={r.key}>
          <bdi>{r.name}</bdi>
          <u aria-hidden>
            <i data-low={r.low || undefined} style={{ inlineSize: `${r.share}%` }} />
          </u>
          <span>{r.text}</span>
        </li>
      ))}
    </ul>
  );
}
export const NoShares = () => (
  <Box>
    {[8, 38, 68, 98].map((y) => (
      <rect key={y} data-tone="off" x="0" y={y} width="600" height="9" rx="4" />
    ))}
  </Box>
);
