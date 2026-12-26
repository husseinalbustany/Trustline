"use client";

import { Check } from "lucide-react";
import { useSession } from "@/components/shell/session";
import { useUiWords } from "@/components/ui/words";
import { fill, momentFrom, numberFormat, shortSpanFormat } from "@/lib/format";
import { countRing, stagesRing, timeRing } from "@/lib/record-ring";
import { endOfDay } from "@/lib/ring";
import { todayIn } from "@/lib/policies";
import { useMinute } from "@/lib/use-minute";
import type { RecordRing } from "./light-head";
import type { Mood } from "./light";

const done = <Check className="size-[1em]" strokeWidth={1.5} aria-hidden />;

/**
 * The rings the record pages share (docs/specs/ring-and-line.md), with
 * their words. Each answers null until the clock is known: the server has
 * no "now" of its own.
 */
export function useRings(lang: string) {
  const w = useUiWords()?.ring;
  const now = useMinute();
  const today = todayIn(useSession().tenant.timeZone);
  const span = shortSpanFormat(lang);
  const numbers = numberFormat(lang);
  if (!w) return null;

  /** What stands in the middle for a deadline on the clock. */
  const clock = (due: Date) => (now ? { big: span(due, now), small: due.getTime() < now.getTime() ? w.late : w.left } : { big: "", small: "" });
  /** The same for a day on the calendar, which lasts until it ends. */
  const calendar = (on: string) => {
    const days = Math.round((Date.parse(on) - Date.parse(today)) / 86_400_000);
    if (days === 0) return { big: numbers.format(0), small: w.today, late: false };
    const at = new Date(0);
    return { big: span(new Date(days * 86_400_000), at), small: days < 0 ? w.late : w.left, late: days < 0 };
  };

  return {
    /** Stages, and the time left for the one it is in; ended, it is closed and calm. */
    stages({ at, of, due, mine, word }: { at: number; of: number; due?: { at: Date; late: boolean } | { on: string } | null; mine: boolean; word: string }): RecordRing {
      const ended = at >= of - 1;
      const time = ended || !due ? null : "on" in due ? calendar(due.on) : { ...clock(due.at), late: due.late };
      const stage = fill(w.stage, { at: numbers.format(at + 1), of: numbers.format(of) });
      const middle = time ? { big: time.big, small: time.small } : ended ? { big: done, small: word } : { big: numbers.format(at + 1), small: stage };
      return {
        mood: time?.late ? "late" : mine && !ended ? "waiting" : "calm",
        arcs: stagesRing(at, of),
        ...middle,
        label: [time && `${time.big} ${time.small}`, stage, word].filter(Boolean).join(", "),
      };
    },
    /** The time between two days, closing as it goes; `small` in place of "left". */
    time({ from, on, small, late, mine = false }: { from: string | null; on: string; small?: string; late?: string; mine?: boolean }): RecordRing {
      const time = calendar(on);
      const mood: Mood = time.late ? "late" : mine ? "waiting" : "calm";
      const word = time.late ? (late ?? time.small) : time.small === w.today ? time.small : (small ?? time.small);
      return { mood, arcs: timeRing(momentFrom(from), endOfDay(on), now), big: time.big, small: word };
    },
    /** One arc for each thing: how many are still to do, or that none is. */
    count({ items, late }: { items: boolean[]; late: boolean }): RecordRing {
      const left = items.filter((x) => !x).length;
      return {
        mood: left === 0 ? "calm" : late ? "late" : "waiting",
        arcs: items.length > 0 ? countRing(items) : [{ from: 0, to: 1, tone: "on" }],
        big: left === 0 ? done : numbers.format(left),
        small: left === 0 ? w.allDone : w.toDo,
      };
    },
    words: w,
  };
}
