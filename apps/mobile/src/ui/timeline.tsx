import { ChevronRight } from 'lucide-react-native';
import { useCallback, useEffect, useRef } from 'react';
import { Animated, View } from 'react-native';
import { addDays, dateText, dayOf, daysBetween, timeText, weekdayText } from '../lib/format';
import { beyond, endOfDay, NOW_AT, placeOn, RANGES, type Range } from '../lib/ring';
import { ink, inkFg, type Mood } from '../light';
import { useApp } from '../state/app';
import { Press, Txt, type IconType } from './base';

/** One thing on the time axis, with its words. */
export type OnLine = { key: string; mood: Mood; icon: IconType; what: string; when: string | null; title: string; label: string; born: Date | null; due: Date | null; open: () => void };
export const PAD = 16;
const TRACK = 34;
const FLAG = 28;
const FOOT = 10;

/** Where a thing's line runs, in percent of the axis: from the day it began, through now, to the day it is due. */
export function spanOf(row: Pick<OnLine, 'born' | 'due'>, range: Range, now: Date) {
  const born = row.born ? Math.min(NOW_AT, placeOn(range, row.born, now)) : NOW_AT;
  const due = row.due ? placeOn(range, row.due, now) : NOW_AT;
  return { born, due, from: Math.min(born, due), to: Math.max(NOW_AT, due) };
}

/**
 * Everything at once, on paper: one line for each thing on one time axis,
 * the nearest first. `shown` fades the lines in as the ring's arcs arrive.
 */
export function TimeLines({ rows, range, now, width, shown, onRow }: { rows: OnLine[]; range: Range; now: Date; width: number; shown: Animated.AnimatedInterpolation<number> | number; onRow: (at: Map<string, number>) => void }) {
  const { theme } = useApp();
  const inner = Math.max(0, width - PAD * 2);
  const places = useRef(new Map<string, number>());
  const top = useRef(0);
  const frame = useRef(0);
  const tell = useCallback(() => {
    frame.current ||= requestAnimationFrame(() => {
      frame.current = 0;
      onRow(new Map([...places.current].map(([key, y]) => [key, top.current + y])));
    });
  }, [onRow]);
  useEffect(() => () => cancelAnimationFrame(frame.current), []);
  return (
    <View>
      <View style={{ position: 'absolute', top: 0, bottom: 0, start: 0, width: PAD + (inner * NOW_AT) / 100, backgroundColor: theme.c.canvas }} />
      <Axis range={range} now={now} inner={inner} />
      <View onLayout={(e) => { top.current = e.nativeEvent.layout.y; tell(); }}>
        {rows.map((row) => (
          <View key={row.key} onLayout={(e) => { const { y, height } = e.nativeEvent.layout; places.current.set(row.key, y + height - FOOT - 1 - TRACK / 2); tell(); }} style={{ borderBottomWidth: 1, borderColor: theme.c.line }}>
            <Press role="link" onPress={row.open} label={row.label} style={{ paddingHorizontal: PAD, paddingTop: 13, paddingBottom: FOOT }}>
              <Txt size="meta" weight={600} color={row.mood === 'late' ? 'danger' : 'muted'}>
                {row.what}
                {row.when ? ` · ${row.when}` : ''}
              </Txt>
              <Txt weight={600} lines={2}>
                {row.title}
              </Txt>
              <Track row={row} range={range} now={now} inner={inner} shown={shown} />
            </Press>
          </View>
        ))}
      </View>
    </View>
  );
}

function Track({ row, range, now, inner, shown }: { row: OnLine; range: Range; now: Date; inner: number; shown: Animated.AnimatedInterpolation<number> | number }) {
  const { theme, rtl } = useApp();
  const color = ink(row.mood, theme.dark);
  const { born, due } = spanOf(row, range, now);
  const px = (share: number) => (inner * share) / 100;
  const off = !!row.due && beyond(range, row.due, now);
  const late = row.mood === 'late' && due < NOW_AT;
  const middle = TRACK / 2;
  const flag = Math.max(0, Math.min(inner - FLAG - (off ? 18 : 0), px(due) - FLAG / 2));
  const Icon = row.icon;
  // The days still ahead are dashes: they have not been used yet.
  const ahead = px(due) - px(NOW_AT);
  const dashes = Math.max(0, Math.floor(ahead / 10));
  return (
    <View accessible={false} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden style={{ height: TRACK }}>
      <View style={{ position: 'absolute', top: 0, bottom: 0, start: px(NOW_AT) - 1, width: 2, backgroundColor: theme.c.foreground }} />
      <Animated.View style={{ position: 'absolute', top: 0, bottom: 0, start: 0, end: 0, opacity: shown }}>
        {born < NOW_AT && <View style={{ position: 'absolute', top: middle - 2, height: 4, borderRadius: 2, start: px(born), width: px(NOW_AT) - px(born), backgroundColor: color }} />}
        {late && <View style={{ position: 'absolute', top: middle - 7, height: 14, borderRadius: 7, start: px(due), width: px(NOW_AT) - px(due), backgroundColor: color }} />}
        {Array.from({ length: dashes }, (_, i) => (
          <View key={i} style={{ position: 'absolute', top: middle - 1, height: 2, start: px(NOW_AT) + i * 10 + 2, width: 5, backgroundColor: color }} />
        ))}
        {born < NOW_AT && <View style={{ position: 'absolute', top: middle - 6, start: px(born) - 6, width: 12, height: 12, borderRadius: 6, borderWidth: 3, borderColor: color, backgroundColor: theme.c.panel }} />}
        <View style={{ position: 'absolute', top: middle - FLAG / 2, start: flag, width: FLAG, height: FLAG, borderRadius: FLAG / 2, alignItems: 'center', justifyContent: 'center', backgroundColor: color, borderWidth: 2, borderColor: theme.c.panel }}>
          <Icon size={14} color={inkFg(row.mood, theme.dark)} strokeWidth={2.4} />
        </View>
        {off && (
          <View style={{ position: 'absolute', top: middle - 9, end: 0, transform: [{ scaleX: rtl ? -1 : 1 }] }}>
            <ChevronRight size={18} color={color} strokeWidth={2.6} />
          </View>
        )}
      </Animated.View>
    </View>
  );
}

/** The days either side of now, on the hospital's own clock. */
function Axis({ range, now, inner }: { range: Range; now: Date; inner: number }) {
  const { theme, lang, timeZone } = useApp();
  const today = dayOf(now, timeZone);
  const [h, m] = timeText(now, 'en', timeZone).split(':').map(Number);
  const { from, to, step } = RANGES[range];
  const place = (day: string) => ((daysBetween(today, day) * 24 - (h + m / 60) - from) / (to - from)) * 100;
  const marks: { day: string; x: number }[] = [];
  for (let n = -14; n <= 30; n += step / 24) {
    const day = addDays(today, n);
    const x = place(day);
    if (x > 6 && x < 94 && Math.abs(x - NOW_AT) > 15) marks.push({ day, x });
  }
  const at = (x: number) => ({ position: 'absolute', bottom: 7, start: PAD + (inner * x) / 100 - 40, width: 80, alignItems: 'center' }) as const;
  return (
    <View accessible={false} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden style={{ height: 44, backgroundColor: theme.c.panel, borderBottomWidth: 1, borderColor: theme.c.line, overflow: 'hidden' }}>
      {marks.map(({ day, x }) => (
        <View key={day} style={at(x)}>
          <Txt size="micro" weight={500} color="muted" lines={1}>
            {range === 'month' ? dateText(day, lang) : weekdayText(day, lang)}
          </Txt>
        </View>
      ))}
      <View style={at(NOW_AT)}>
        <View style={{ borderRadius: 9, paddingHorizontal: 9, paddingVertical: 2, backgroundColor: theme.c.foreground }}>
          <Txt size="micro" tabular color="panel" lines={1}>
            {timeText(now, lang, timeZone)}
          </Txt>
        </View>
      </View>
    </View>
  );
}

/** When a thing is due, as a moment: at its hour where it has one, else at the end of its day. */
export const dueMoment = (w: { due: string | null; at?: string | null }) => (w.at ? new Date(w.at) : w.due ? endOfDay(w.due) : null);
