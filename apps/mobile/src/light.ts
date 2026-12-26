import type { HospitalLook } from './api/types';

/**
 * The light's colours, as the web app's light has them: red while something
 * is late, amber while something waits for the reader, the look's own when
 * nothing does. It says nothing the words beside it do not say. White words
 * stay readable on every one of them but the ring's own glow: `tokens.test.ts`.
 */
export type Mood = 'late' | 'waiting' | 'calm';
type Field = { deep: string; mid: string; high: string };

const calm: Record<HospitalLook, Field> = {
  calm: { deep: '#031415', mid: '#054543', high: '#1a6e5c' },
  bright: { deep: '#080720', mid: '#221e77', high: '#4e52cd' },
  night: { deep: '#010608', mid: '#021e27', high: '#0e5c60' },
};
const waiting: Field = { deep: '#110a03', mid: '#5c2f08', high: '#835a21' };
const late: Field = { deep: '#18050c', mid: '#600d17', high: '#ab3d1d' };
export const fieldOf = (mood: Mood, look: HospitalLook): Field => (mood === 'late' ? late : mood === 'waiting' ? waiting : calm[look]);

/** An arc on the light: late, waiting for the reader, or going well. */
export const lit = (mood: Mood, look: HospitalLook) => (mood === 'late' ? '#ff8a70' : mood === 'waiting' ? '#ffcb70' : look === 'bright' ? '#b8bdff' : '#8debd2');
/** The same on paper. Never alone: a word and a shape say it too. */
export const ink = (mood: Mood, dark: boolean) => ({ late: ['#d2341f', '#ff8a75'], waiting: ['#d98a00', '#ffc04d'], calm: ['#7ba9a5', '#56807d'] })[mood][dark ? 1 : 0];
/** What a flag's word is written in, on that ink. */
export const inkFg = (mood: Mood, dark: boolean) => (mood === 'late' ? (dark ? '#2a0b09' : '#ffffff') : '#2f1d00');

/** A colour with some of it let through. */
export const clear = (hex: string, alpha: number) => `rgba(${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(', ')}, ${alpha})`;
/** The second words on the light, under the white ones. */
export const soft = '#dfe8e8';
export const glass = { fill: 'rgba(255, 255, 255, 0.09)', edge: 'rgba(255, 255, 255, 0.2)', lift: 'rgba(255, 255, 255, 0.16)' };
