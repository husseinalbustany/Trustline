import { Check } from 'lucide-react-native';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Animated, Easing, View } from 'react-native';
import { useApp } from '../state/app';
import { toneColors, type Tone } from '../theme';
import { Txt, type IconType } from './base';
import { ms } from './motion';

/**
 * The line: what makes the app Trustline's. One unbroken line joins the
 * day's work on the first screen, the steps of a report, the stages of an
 * incident from report to close, and everything that happened on it.
 */
export const RAIL = 40;

/** One thing on a line: its node, and what it says beside it. */
export function Node({ children, tone = 'neutral', icon: Icon, first, last, color, size = 30, solid, gap = 18 }: {
  children: ReactNode;
  tone?: Tone;
  icon?: IconType;
  first?: boolean;
  last?: boolean;
  color?: string;
  size?: number;
  solid?: boolean;
  gap?: number;
}) {
  const { theme } = useApp();
  const { fg, bg, mark } = toneColors(theme, tone);
  const line = { position: 'absolute', start: RAIL / 2 - 1, width: 2, backgroundColor: color ?? theme.c.accent } as const;
  return (
    <View style={{ flexDirection: 'row' }}>
      {!first && <View style={[line, { top: 0, height: 14 + size / 2 }]} />}
      {!last && <View style={[line, { top: 14 + size / 2, bottom: 0 }]} />}
      <View style={{ width: RAIL, alignItems: 'center', paddingTop: 14 }}>
        <View style={{ width: size, height: size, borderRadius: size / 2, alignItems: 'center', justifyContent: 'center', backgroundColor: solid ? mark : bg, borderWidth: 2, borderColor: theme.c.canvas, boxShadow: `0px 0px 0px 2px ${mark}` }}>
          {Icon && <Icon size={size * 0.5} color={solid ? (tone === 'critical' ? fg : theme.c.panel) : tone === 'critical' ? theme.c.criticalFg : fg} strokeWidth={2.4} />}
        </View>
      </View>
      <View style={{ flex: 1, paddingStart: 12, paddingBottom: last ? 0 : gap }}>{children}</View>
    </View>
  );
}

export type Stage = { key: string; label: string };

/** The stages of an incident across the card or the deck: done, here, still to come. */
export function StageLine({ stages, at, ended, onDeck, labels = true }: { stages: Stage[]; at: number; ended?: boolean; onDeck?: boolean; labels?: boolean }) {
  const { theme } = useApp();
  const [width, setWidth] = useState(0);
  const grow = useRef(new Animated.Value(0)).current;
  const share = stages.length > 1 ? at / (stages.length - 1) : 0;
  useEffect(() => {
    const run = Animated.timing(grow, { toValue: share, duration: ms(650), easing: Easing.out(Easing.cubic), useNativeDriver: false });
    run.start();
    return () => run.stop();
  }, [grow, share]);
  const on = onDeck ? theme.c.thread : theme.c.accent;
  const off = onDeck ? theme.c.deckLift : theme.c.line;
  const ground = onDeck ? theme.c.deck : theme.c.panel;
  const D = labels ? 22 : 14;
  const cell = width / stages.length;
  const span = Math.max(0, width - cell);
  return (
    <View accessible accessibilityLabel={`${stages[at]?.label} (${at + 1}/${stages.length})`} onLayout={(e) => setWidth(e.nativeEvent.layout.width)} style={{ paddingTop: 2 }}>
      <View style={{ position: 'absolute', top: 2 + D / 2 - 1.5, start: cell / 2, width: span, height: 3, borderRadius: 2, backgroundColor: off }} />
      <Animated.View style={{ position: 'absolute', top: 2 + D / 2 - 1.5, start: cell / 2, height: 3, borderRadius: 2, backgroundColor: on, width: grow.interpolate({ inputRange: [0, 1], outputRange: [0, span] }) }} />
      <View style={{ flexDirection: 'row' }}>
        {stages.map((s, i) => {
          const done = i < at || (ended && i === at);
          const here = i === at && !ended;
          return (
            <View key={s.key} style={{ flex: 1, alignItems: 'center', gap: 6 }}>
              <View style={{ width: D, height: D, borderRadius: D / 2, alignItems: 'center', justifyContent: 'center', backgroundColor: done ? on : ground, borderWidth: labels ? 3 : 2.5, borderColor: done || here ? on : off }}>
                {done && labels ? <Check size={12} color={onDeck ? theme.c.deck : theme.c.accentFg} strokeWidth={3.6} /> : here ? <View style={{ width: D * 0.36, height: D * 0.36, borderRadius: D, backgroundColor: on }} /> : null}
              </View>
              {labels && (
                <Txt size="micro" weight={here ? 700 : 500} center color={onDeck ? (here || done ? 'deckFg' : 'deckMuted') : here || done ? 'foreground' : 'muted'} lines={2}>
                  {s.label}
                </Txt>
              )}
            </View>
          );
        })}
      </View>
    </View>
  );
}

/** How far along: the line of a step-by-step form, or of a document being read. */
export function ProgressLine({ share, color, track, height = 4 }: { share: number; color?: string; track?: string; height?: number }) {
  const { theme } = useApp();
  const at = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const run = Animated.timing(at, { toValue: Math.max(0, Math.min(1, share)), duration: ms(320), easing: Easing.out(Easing.cubic), useNativeDriver: false });
    run.start();
    return () => run.stop();
  }, [at, share]);
  return (
    <View style={{ height, borderRadius: height, backgroundColor: track ?? theme.c.deckLift, overflow: 'hidden' }}>
      <Animated.View style={{ height, borderRadius: height, backgroundColor: color ?? theme.c.thread, width: at.interpolate({ inputRange: [0, 1], outputRange: ['0%', '100%'] }) }} />
    </View>
  );
}
