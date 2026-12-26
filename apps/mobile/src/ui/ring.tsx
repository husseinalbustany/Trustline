import { Check } from 'lucide-react-native';
import { memo, useEffect, useMemo, useRef } from 'react';
import { Animated, Easing, View, type ViewStyle } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { arcAt, arcPath, journey, MOMENTS, piecesOf, turnToFace, type Circle, type Line, type RingArc } from '../lib/ring';
import { lit, type Mood } from '../light';
import { useApp } from '../state/app';
import { Txt } from './base';
import { isStill, ms } from './motion';

/** One thing on the ring. */
export type OnRing = { key: string; mood: Mood };
/** Where the page has to be scrolled for the ring to begin to unroll, and for it to have become the lines. */
export type Way = { from: number; to: number };

/**
 * The ring of all that waits. As the page is scrolled each arc travels to
 * its own line below and straightens into it. Every piece of every arc has
 * its way worked out beforehand and is moved by the phone itself, so it
 * keeps to the finger whatever else the app is doing.
 */
export const MovingRing = memo(function MovingRing({ items, chosen, circle, lines, way, scroll }: { items: OnRing[]; chosen: string | null; circle: Circle; lines: Map<string, Line>; way: Way | null; scroll: Animated.Value }) {
  const { theme, rtl } = useApp();
  const spin = useRef(new Animated.Value(0)).current;
  const turned = useRef<number | null>(null);
  const at = Math.max(0, items.findIndex((i) => i.key === chosen));
  // The chosen arc faces the card under the ring.
  const turn = useMemo(() => turnToFace(at, items.length, 180, turned.current ?? 180), [at, items.length]);
  useEffect(() => {
    const before = turned.current;
    turned.current = turn;
    if (isStill()) return spin.setValue(0);
    spin.setValue((before === null ? -70 : before - turn) * (rtl ? -1 : 1));
    Animated.timing(spin, { toValue: 0, duration: 700, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
  }, [turn, spin, rtl]);

  const R = circle.r + 16;
  const pieces = useMemo(() => {
    const own = { x: R, y: R, r: circle.r };
    const input = way ? MOMENTS.map((k) => way.from + k * (way.to - way.from)) : null;
    return items.flatMap((item, index) => {
      const flat = arcAt(index, items.length);
      const arc = { from: flat.from + turn, to: flat.to + turn };
      const count = piecesOf(flat);
      const line = lines.get(item.key);
      const goal = line && { from: line.from - circle.x + R, to: line.to - circle.x + R, y: line.y - circle.y + R };
      const thick = item.key === chosen ? 13 : 8;
      return Array.from({ length: count }, (_, n) => {
        const poses = journey(own, arc, n, count, { line: goal || undefined, index, count: items.length, mirrored: rtl });
        const first = poses[0];
        // A little longer than its share, so that no light shows between two pieces.
        const long = first.length + 1.6;
        const run = (pick: (p: (typeof poses)[number]) => number) => (input && goal ? scroll.interpolate({ inputRange: input, outputRange: poses.map(pick), extrapolate: 'clamp' }) : pick(first));
        const turnBy = input && goal ? scroll.interpolate({ inputRange: input, outputRange: poses.map((p) => `${p.turn}deg`), extrapolate: 'clamp' }) : `${first.turn}deg`;
        const cap = thick / 2;
        return (
          <Animated.View
            key={`${item.key} ${n}`}
            style={{
              position: 'absolute', left: -long / 2, top: -thick / 2, width: long, height: thick, backgroundColor: lit(item.mood, theme.look),
              borderTopLeftRadius: n === 0 && items.length > 1 ? cap : 0,
              borderBottomLeftRadius: n === 0 && items.length > 1 ? cap : 0,
              borderTopRightRadius: n === count - 1 && items.length > 1 ? cap : 0,
              borderBottomRightRadius: n === count - 1 && items.length > 1 ? cap : 0,
              transform: [{ translateX: run((p) => p.x) }, { translateY: run((p) => p.y) }, { rotate: turnBy }, { scaleX: run((p) => (p.length + 1.6) / long) }, { scaleY: input && goal ? scroll.interpolate({ inputRange: [input[0], input.at(-1)!], outputRange: [1, 4 / thick], extrapolate: 'clamp' }) : 1 }],
            }}
          />
        );
      });
    });
  }, [items, chosen, circle, lines, way, scroll, turn, theme.look, rtl, R]);

  return (
    <Animated.View
      pointerEvents="none"
      importantForAccessibility="no-hide-descendants"
      accessibilityElementsHidden
      style={{
        position: 'absolute', left: circle.x - R, top: circle.y - R, width: R * 2, height: R * 2, direction: 'ltr',
        // The lines drawn on the page take over from the arcs that have become them.
        ...(way && { opacity: scroll.interpolate({ inputRange: [way.from + 0.93 * (way.to - way.from), way.to], outputRange: [1, 0], extrapolate: 'clamp' }) }),
        transform: [{ rotate: spin.interpolate({ inputRange: [-360, 360], outputRange: ['-360deg', '360deg'] }) }],
      } as ViewStyle}
    >
      {pieces}
    </Animated.View>
  );
});

/** What a record's ring is made of, and what stands in its middle. */
export type RecordRing = { mood: Mood; arcs: RingArc[]; big: string | 'done'; small?: string };

const stroke = { on: 12, ahead: 5, faint: 6, goal: 21 } as const;
/** The ring of one record, in the light at the head of its page: how far it has closed. */
export function Ring({ ring, size = 112, paper }: { ring: RecordRing; size?: number; paper?: boolean }) {
  const { theme, rtl } = useApp();
  const grown = useRef(new Animated.Value(isStill() ? 1 : 0)).current;
  useEffect(() => {
    Animated.timing(grown, { toValue: 1, duration: ms(900), easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
  }, [grown]);
  const color = paper ? theme.c.accent : lit(ring.mood, theme.look);
  const rest = paper ? theme.c.line : 'rgba(255, 255, 255, 0.3)';
  const long = /\D/.test(ring.big);
  return (
    <View accessible accessibilityLabel={[ring.big === 'done' ? '' : ring.big, ring.small].filter(Boolean).join(' ')} style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      <Animated.View style={{ position: 'absolute', width: size, height: size, opacity: grown, transform: [{ rotate: grown.interpolate({ inputRange: [0, 1], outputRange: [rtl ? '80deg' : '-80deg', '0deg'] }) }] }}>
        <Svg width={size} height={size} viewBox="0 0 200 200" fill="none">
          {ring.arcs.map((a, i) => (
            <Path key={i} d={arcPath(100, 100, 86, a.from, a.to, rtl)} stroke={a.tone === 'ahead' ? rest : a.tone === 'goal' ? (paper ? theme.c.foreground : '#ffffff') : color} strokeOpacity={a.tone === 'faint' ? 0.45 : 1} strokeWidth={stroke[a.tone]} strokeLinecap={a.tone === 'goal' ? 'butt' : 'round'} />
          ))}
        </Svg>
      </Animated.View>
      {ring.big === 'done' ? (
        <Check size={size * 0.34} color={color} strokeWidth={2.2} />
      ) : (
        <Txt weight={long ? 600 : 500} tabular center color={paper ? 'foreground' : '#ffffff'} lines={1} style={{ fontSize: size * (long ? 0.17 : 0.3), lineHeight: size * (long ? 0.24 : 0.36) }}>
          {ring.big}
        </Txt>
      )}
      {ring.small && (
        <Txt size="micro" center color={paper ? 'muted' : '#ffffff'} lines={2} style={{ maxWidth: size * 0.68, lineHeight: 14 }}>
          {ring.small}
        </Txt>
      )}
    </View>
  );
}
