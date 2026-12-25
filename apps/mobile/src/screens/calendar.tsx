import { CalendarCheck, ChevronLeft, ChevronRight } from 'lucide-react-native';
import { useState } from 'react';
import { View } from 'react-native';
import type { CalendarAnswer, CalendarItem } from '../api/types';
import { addDays, dayOf, dayText, monthText, numberText, weekdayText } from '../lib/format';
import { screenFor, useOpen } from '../nav';
import { useApp, useData } from '../state/app';
import { Card, IconButton, Pill, Press, Row, Section, Txt } from '../ui/base';
import { HeaderTools } from '../ui/header';
import { Empty, Pending, Screen } from '../ui/screen';

/** Weeks start on Sunday where Arabic is read here, as on the web calendar's; on Monday elsewhere. */
const weekStart = (day: string, sunday: boolean) => {
  const weekday = new Date(`${day}T00:00:00Z`).getUTCDay();
  return addDays(day, -(sunday ? weekday : (weekday + 6) % 7));
};

/** The person's own dates: a week to tap through, the chosen day, then what comes after it. */
export function CalendarScreen({ tab }: { tab?: boolean }) {
  const { t, theme, lang, rtl, timeZone } = useApp();
  const today = dayOf(new Date(), timeZone);
  const [day, setDay] = useState(today);
  const start = weekStart(day, lang === 'ar');
  const answer = useData<CalendarAnswer>(`/calendar?from=${start}&to=${addDays(start, 41)}&scope=mine&locale=${lang}`);
  const items = answer.data?.items ?? [];
  const on = (d: string) => items.filter((i) => i.date === d);
  const later = items.filter((i) => i.date > day && i.state !== 'done').slice(0, 12);
  const Earlier = rtl ? ChevronRight : ChevronLeft;
  const After = rtl ? ChevronLeft : ChevronRight;
  return (
    <Screen
      title={t('dates')}
      back={!tab}
      right={tab ? <HeaderTools /> : undefined}
      refresh={answer.reload}
      deck={
        <View style={{ gap: 8, marginHorizontal: -8 }}>
          <Row style={{ justifyContent: 'space-between' }}>
            <IconButton icon={Earlier} color={theme.c.deckFg} label={t('weekBefore')} onPress={() => setDay(addDays(day, -7))} />
            <Txt size="section" color="deckFg" live>
              {monthText(day.slice(0, 7), lang, 'long')} {day.slice(0, 4)}
            </Txt>
            <IconButton icon={After} color={theme.c.deckFg} label={t('weekAfter')} onPress={() => setDay(addDays(day, 7))} />
          </Row>
          <Row gap={3}>
            {Array.from({ length: 7 }, (_, n) => addDays(start, n)).map((d) => {
              const chosen = d === day;
              const its = on(d);
              return (
                <View key={d} style={{ flex: 1 }}>
                  <Press onPress={() => setDay(d)} selected={chosen} role="tab" label={`${dayText(d, lang, today, 'long')}${its.length ? `, ${its.length}` : ''}`} style={{ alignItems: 'center', gap: 3, paddingVertical: 9, borderRadius: 14, backgroundColor: chosen ? theme.c.thread : d === today ? theme.c.deckLift : 'transparent' }}>
                    <Txt size="micro" weight={500} color={chosen ? '#06201f' : 'deckMuted'} lines={1}>
                      {weekdayText(d, lang)}
                    </Txt>
                    <Txt size="section" weight={700} tabular color={chosen ? '#06201f' : 'deckFg'}>
                      {numberText(Number(d.slice(8)), lang)}
                    </Txt>
                    <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: !its.length ? 'transparent' : chosen ? '#06201f' : its.some((i) => i.state === 'overdue') ? '#f59088' : theme.c.thread }} />
                  </Press>
                </View>
              );
            })}
          </Row>
        </View>
      }
    >
      <Section title={dayText(day, lang, today, 'long')}>
        {!answer.data ? <Pending of={answer} rows={2} height={84} /> : on(day).length ? on(day).map((i) => <DateCard key={i.kind + i.id} i={i} />) : <Empty icon={CalendarCheck} title={t('nothingThatDay')} />}
      </Section>
      {later.length > 0 && (
        <Section title={t('whenLater')}>
          {later.map((i) => (
            <DateCard key={i.kind + i.id + i.date} i={i} date />
          ))}
        </Section>
      )}
    </Screen>
  );
}

function DateCard({ i, date }: { i: CalendarItem; date?: boolean }) {
  const { t, lang } = useApp();
  const open = useOpen();
  const target = screenFor(i.path);
  return (
    <Card onPress={target ? () => open(target) : undefined} style={{ gap: 4 }}>
      <Txt size="meta" weight={600} color={i.state === 'overdue' ? 'danger' : 'accentText'}>
        {[t(`k_${i.kind}`), date ? dayText(i.date, lang) : '', i.time].filter(Boolean).join(' · ')}
      </Txt>
      <Txt weight={600}>{i.title}</Txt>
      {i.state === 'overdue' && <Pill tone="danger">{t('overdue')}</Pill>}
    </Card>
  );
}
