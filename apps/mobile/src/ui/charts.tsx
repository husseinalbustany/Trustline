import { useState, type ReactNode } from 'react';
import { View } from 'react-native';
import Svg, { Circle, Defs, Line, LinearGradient, Path, Stop } from 'react-native-svg';
import { useApp } from '../state/app';
import type { Tone } from '../theme';
import { toneColors } from '../theme';
import { Press, Row, Txt } from './base';

export type Point = { key: string; label: string; value: number | null; said: string; partial?: boolean };

/**
 * Months as one line. Time runs from the start side, so from the right in
 * Arabic. A tap anywhere on a month says its figure above the line; the
 * last month, still running, is dashed.
 */
export function TrendLine({ points, height = 150, unit }: { points: Point[]; height?: number; unit?: string }) {
  const { theme, rtl } = useApp();
  const [width, setWidth] = useState(0);
  const [picked, setPicked] = useState<number | null>(null);
  const top = Math.max(1, ...points.map((p) => p.value ?? 0)) * 1.18;
  const at = picked ?? points.length - 1;
  const cell = width / points.length;
  const x = (i: number) => (rtl ? width - (i + 0.5) * cell : (i + 0.5) * cell);
  const y = (v: number) => 8 + (height - 16) * (1 - v / top);
  const full = points.map((p, i) => ({ ...p, i })).filter((p) => p.value !== null);
  const d = (from: number, to: number) => full.slice(from, to).map((p, n) => `${n ? 'L' : 'M'}${x(p.i)} ${y(p.value!)}`).join(' ');
  const partial = full.at(-1)?.partial;
  const solid = d(0, partial ? full.length - 1 : full.length);
  const color = theme.c.chart1;
  const every = points.length > 8 ? 2 : 1;
  return (
    <View style={{ gap: 6 }}>
      <Row style={{ alignItems: 'baseline', gap: 8, minHeight: 40 }}>
        <Txt size="display" tabular live>
          {points[at]?.value ?? '–'}
        </Txt>
        <Txt size="label" color="muted" style={{ flexShrink: 1 }}>
          {[unit, points[at]?.said].filter(Boolean).join(' · ')}
        </Txt>
      </Row>
      <View onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>
        {width > 0 && (
          <Svg width={width} height={height}>
            <Defs>
              <LinearGradient id="under" x1="0" y1="0" x2="0" y2="1">
                <Stop offset="0" stopColor={color} stopOpacity={0.22} />
                <Stop offset="1" stopColor={color} stopOpacity={0} />
              </LinearGradient>
            </Defs>
            {[0.25, 0.5, 0.75, 1].map((s) => (
              <Line key={s} x1={0} x2={width} y1={8 + (height - 16) * s} y2={8 + (height - 16) * s} stroke={theme.c.line} strokeWidth={1} />
            ))}
            {full.length > 1 && <Path d={`${d(0, full.length)} L${x(full.at(-1)!.i)} ${height - 8} L${x(full[0].i)} ${height - 8} Z`} fill="url(#under)" />}
            <Path d={solid} fill="none" stroke={color} strokeWidth={2.6} strokeLinecap="round" strokeLinejoin="round" />
            {partial && full.length > 1 && <Path d={d(full.length - 2, full.length)} fill="none" stroke={color} strokeWidth={2.6} strokeDasharray="2 6" strokeLinecap="round" />}
            {points[at]?.value != null && (
              <>
                <Line x1={x(at)} x2={x(at)} y1={y(points[at].value!)} y2={height - 8} stroke={color} strokeWidth={1.4} strokeDasharray="3 4" />
                <Circle cx={x(at)} cy={y(points[at].value!)} r={6.5} fill={color} stroke={theme.c.panel} strokeWidth={3} />
              </>
            )}
          </Svg>
        )}
        <View style={{ position: 'absolute', top: 0, bottom: 0, start: 0, end: 0, flexDirection: 'row' }}>
          {points.map((p, i) => (
            <View key={p.key} style={{ flex: 1 }}>
              <Press onPress={() => setPicked(i)} label={`${p.said}: ${p.value ?? '–'}`} selected={i === at} style={{ height }}>
                {null}
              </Press>
            </View>
          ))}
        </View>
      </View>
      <Row gap={0}>
        {points.map((p, i) => (
          <View key={p.key} style={{ flex: 1, alignItems: 'center' }}>
            {(points.length - 1 - i) % every === 0 && (
              <Txt size="micro" weight={i === at ? 700 : 500} color={i === at ? 'foreground' : 'muted'} lines={1}>
                {p.label}
              </Txt>
            )}
          </View>
        ))}
      </Row>
    </View>
  );
}

/** Parts of a whole, longest first or in their own order: the word, the bar, the count. */
export function Bars({ rows, onPress }: { rows: { key: string; label: string; value: number; text?: string; tone?: Tone; color?: string }[]; onPress?: (key: string) => void }) {
  const { theme } = useApp();
  const top = Math.max(1, ...rows.map((r) => r.value));
  return (
    <View style={{ gap: 13 }}>
      {rows.map((r) => {
        const body = (
          <View style={{ gap: 6 }}>
            <Row style={{ justifyContent: 'space-between' }}>
              <Txt size="label" style={{ flexShrink: 1 }}>
                {r.label}
              </Txt>
              <Txt size="label" weight={600} tabular>
                {r.text ?? r.value}
              </Txt>
            </Row>
            <View style={{ height: 9, borderRadius: 5, backgroundColor: theme.c.sunken }}>
              <View style={{ width: `${(100 * r.value) / top}%`, minWidth: r.value ? 6 : 0, height: 9, borderRadius: 5, backgroundColor: r.color ?? (r.tone ? toneColors(theme, r.tone).mark : theme.c.chart1) }} />
            </View>
          </View>
        );
        return onPress ? (
          <Press key={r.key} onPress={() => onPress(r.key)} label={`${r.label}: ${r.text ?? r.value}`}>
            {body}
          </Press>
        ) : (
          <View key={r.key} accessible accessibilityLabel={`${r.label}: ${r.text ?? r.value}`}>
            {body}
          </View>
        );
      })}
    </View>
  );
}

/** A share out of 100 with its target marked on it. */
export function Meter({ value, target, met }: { value: number; target?: number | null; met?: boolean | null }) {
  const { theme } = useApp();
  const color = met === false ? theme.c.danger : theme.c.chart1;
  return (
    <View style={{ height: 14, justifyContent: 'center' }}>
      <View style={{ height: 8, borderRadius: 5, backgroundColor: theme.c.sunken, overflow: 'hidden' }}>
        <View style={{ width: `${Math.min(100, Math.max(0, value))}%`, height: 8, borderRadius: 5, backgroundColor: color }} />
      </View>
      {target != null && <View style={{ position: 'absolute', start: `${Math.min(100, target)}%`, marginStart: -1.5, width: 3, height: 14, borderRadius: 2, backgroundColor: theme.c.foreground }} />}
    </View>
  );
}

/** A few months as a small line, beside a figure. */
export function Spark({ values, color, width = 72, height = 26 }: { values: number[]; color?: string; width?: number; height?: number }) {
  const { theme, rtl } = useApp();
  if (values.length < 2) return null;
  const low = Math.min(...values);
  const high = Math.max(...values);
  const x = (i: number) => {
    const at = 3 + ((width - 6) * i) / (values.length - 1);
    return rtl ? width - at : at;
  };
  const y = (v: number) => 4 + (height - 8) * (1 - (high === low ? 0.5 : (v - low) / (high - low)));
  const stroke = color ?? theme.c.chart1;
  return (
    <Svg width={width} height={height}>
      <Path d={values.map((v, i) => `${i ? 'L' : 'M'}${x(i)} ${y(v)}`).join(' ')} fill="none" stroke={stroke} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
      <Circle cx={x(values.length - 1)} cy={y(values.at(-1)!)} r={3} fill={stroke} />
    </Svg>
  );
}

export const Legend = ({ children }: { children: ReactNode }) => (
  <Txt size="meta" color="muted">
    {children}
  </Txt>
);
