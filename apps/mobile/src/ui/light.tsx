import { useIsFocused } from '@react-navigation/native';
import { useEffect, useRef, useState } from 'react';
import { Animated, Easing, View, type ViewStyle } from 'react-native';
import { clear, fieldOf, lit, type Mood } from '../light';
import { useApp } from '../state/app';
import { isStill } from './motion';

/** Content never runs wider than this: on a tablet it stays readable, in the middle. */
export const WIDEST = 720;

type At = { x: number; y: number; r: number };

/** One soft cloud of light, moving slowly on its own way. */
function Cloud({ x, y, size, color, strength, time, drift }: { x: number; y: number; size: number; color: string; strength: number; time: Animated.Value; drift: [number, number] }) {
  const sway = (by: number) => time.interpolate({ inputRange: [0, 0.25, 0.5, 0.75, 1], outputRange: [0, by, 0, -by, 0] });
  return (
    <Animated.View
      style={{
        position: 'absolute', left: x - size / 2, top: y - size / 2, width: size, height: size,
        backgroundImage: `radial-gradient(circle closest-side at 50% 50%, ${clear(color, strength)} 0%, ${clear(color, strength * 0.62)} 38%, ${clear(color, strength * 0.2)} 70%, ${clear(color, 0)} 100%)`,
        transform: [{ translateX: sway(drift[0]) }, { translateY: sway(drift[1]) }],
      }}
    />
  );
}

/**
 * The field of light behind a ring. It starts as the deck's own colour at
 * the top, so that the bar above has no edge, and takes its mood where the
 * ring stands. Drawn by the phone's own gradients and moved by the phone:
 * nothing runs in the app while it moves, and it stands still for someone
 * who asked for less motion, and on a screen that is not in front.
 */
export function Light({ mood, glow: ring = mood, at, head }: { mood: Mood; glow?: Mood; at: At | null; head?: boolean }) {
  const { theme } = useApp();
  const front = useIsFocused();
  const time = useRef(new Animated.Value(0)).current;
  const pulse = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!front || isStill()) return;
    const slow = Animated.loop(Animated.timing(time, { toValue: 1, duration: 16_000, easing: Easing.linear, useNativeDriver: true }));
    const heart = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, { toValue: 1, duration: 620, easing: Easing.out(Easing.quad), useNativeDriver: true }),
        Animated.timing(pulse, { toValue: 0, duration: 1900, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
        Animated.delay(1500),
      ]),
    );
    slow.start();
    if (!head) heart.start();
    return () => {
      slow.stop();
      heart.stop();
    };
  }, [front, head, time, pulse]);
  if (!at) return null;
  const { x, y, r } = at;
  const field = fieldOf(mood, theme.look);
  const own = fieldOf('calm', theme.look);
  const glow = lit(ring, theme.look);
  const G = r * 3.3;
  const top = Math.max(0, y - r * 1.9);
  const ground = head
    ? `linear-gradient(180deg, ${theme.c.deck} 0%, ${mood === 'late' ? field.deep : own.deep} 100%)`
    : `linear-gradient(180deg, ${theme.c.deck} 0px, ${own.deep} ${Math.round(top)}px, ${field.deep} ${Math.round(Math.max(top + 1, y - r * 0.7))}px, ${field.deep} 100%)`;
  return (
    // Numbers from the left edge, in every language: the ring stands in the same place.
    <View pointerEvents="none" accessible={false} style={{ position: 'absolute', top: 0, bottom: 0, start: 0, end: 0, overflow: 'hidden', direction: 'ltr', backgroundImage: ground } as ViewStyle}>
      <Cloud x={x - r * 0.62} y={y + r * 0.3} size={r * 3.7} color={field.mid} strength={0.95} time={time} drift={[r * 0.16, -r * 0.1]} />
      <Cloud x={x + r * 0.7} y={y + r * 1.15} size={r * 3.3} color={field.mid} strength={0.85} time={time} drift={[-r * 0.18, r * 0.12]} />
      <Cloud x={x + r * 0.75} y={y - r * 0.55} size={r * 2.2} color={field.high} strength={0.6} time={time} drift={[-r * 0.12, -r * 0.14]} />
      <Cloud x={x - r * 0.95} y={y + r * 1.0} size={r * 1.9} color={field.high} strength={0.45} time={time} drift={[r * 0.14, r * 0.1]} />
      <Animated.View
        style={{
          position: 'absolute', left: x - G / 2, top: y - G / 2, width: G, height: G,
          opacity: pulse.interpolate({ inputRange: [0, 1], outputRange: [0.8, 1] }),
          transform: [{ scale: pulse.interpolate({ inputRange: [0, 1], outputRange: [1, 1.025] }) }],
          backgroundImage: `radial-gradient(circle closest-side at 50% 50%, ${clear(field.deep, 0.62)} 0%, ${clear(field.deep, 0.5)} 34%, ${clear(glow, 0.1)} 50%, ${clear(glow, 0.36)} 60.6%, ${clear(glow, 0.1)} 72%, ${clear(glow, 0)} 100%)`,
        }}
      />
    </View>
  );
}

/** The light in the head of a page: it gathers round the ring at the start of its row, and the words stand in the dark. */
export function HeadLight({ mood, middle, size }: { mood: Mood; middle: number | null; size: number }) {
  const { rtl } = useApp();
  const [width, setWidth] = useState(0);
  const fromStart = Math.max(16, (width - WIDEST) / 2 + 16) + size / 2;
  // In a head only the ring turns amber: a whole field of it turns to mud.
  return (
    <View pointerEvents="none" onLayout={(e) => setWidth(e.nativeEvent.layout.width)} style={{ position: 'absolute', top: 0, bottom: 0, start: 0, end: 0 }}>
      {width > 0 && middle !== null && <Light mood={mood === 'waiting' ? 'calm' : mood} glow={mood} head at={{ x: rtl ? width - fromStart : fromStart, y: middle, r: size * 0.43 }} />}
    </View>
  );
}
