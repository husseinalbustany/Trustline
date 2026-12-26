import { daysBetween, numberText, dayOf } from '../lib/format';
import { countRing, endOfDay, stagesRing, timeRing } from '../lib/ring';
import type { Mood } from '../light';
import { useApp } from '../state/app';
import { times } from '../words';
import type { RecordRing } from './ring';

/** The rings that records share, with their words: the stages of one, the time one has, the things in one. */
export function useRings() {
  const { t, lang, timeZone } = useApp();
  const now = new Date();
  const today = dayOf(now, timeZone);
  const span = (ms: number) => {
    const hours = Math.abs(ms) / 3_600_000;
    return hours >= 24 ? times[lang].count(Math.floor(hours / 24), 'day') : hours >= 1 ? times[lang].count(Math.floor(hours), 'hour') : times[lang].count(Math.max(1, Math.round(hours * 60)), 'minute');
  };
  /** What stands in the middle: for an hour on the clock, or for a day on the calendar, which lasts until it ends. */
  const left = (due: string) => {
    if (due.length > 10) {
      const ms = new Date(due).getTime() - now.getTime();
      return { big: span(ms), small: t(ms < 0 ? 'lateBy' : 'left'), late: ms < 0 };
    }
    const days = daysBetween(today, due);
    return days === 0 ? { big: numberText(0, lang), small: t('dueToday'), late: false } : { big: times[lang].count(Math.abs(days), 'day'), small: t(days < 0 ? 'lateBy' : 'left'), late: days < 0 };
  };
  return {
    left,
    /** Stages, and the time left for the one it is in; ended, it is closed and calm. */
    stages({ at, of, due, mine }: { at: number; of: number; due?: string | null; mine: boolean }): RecordRing {
      const ended = at >= of - 1;
      if (ended) return { mood: 'calm', arcs: stagesRing(at, of), big: 'done' };
      const time = due ? left(due) : null;
      return { mood: time?.late ? 'late' : mine ? 'waiting' : 'calm', arcs: stagesRing(at, of), big: time?.big ?? numberText(at + 1, lang), small: time?.small ?? t('ofMost', { n: of }) };
    },
    /** The time between two moments, closing as it goes. */
    time({ from, due, mine, small }: { from: string | null | undefined; due: string; mine: boolean; small?: string }): RecordRing {
      const time = left(due);
      const mood: Mood = time.late ? 'late' : mine ? 'waiting' : 'calm';
      return { mood, arcs: timeRing(from ? new Date(from) : null, due.length > 10 ? new Date(due) : endOfDay(due), now), big: time.big, small: time.late || time.small === t('dueToday') ? time.small : (small ?? time.small) };
    },
    /** One arc for each thing: how many are still to do, or that none is. */
    count({ items, late }: { items: boolean[]; late: boolean }): RecordRing {
      const rest = items.filter((x) => !x).length;
      return rest ? { mood: late ? 'late' : 'waiting', arcs: countRing(items), big: numberText(rest, lang), small: t('toDo') } : { mood: 'calm', arcs: items.length ? countRing(items) : [{ from: 0, to: 1, tone: 'on' }], big: 'done' };
    },
    done: { mood: 'calm', arcs: [{ from: 0, to: 1, tone: 'on' }], big: 'done' } satisfies RecordRing as RecordRing,
  };
}
