import { BookOpenCheck, CalendarDays, Check, ClipboardCheck, FileSignature, GraduationCap, ListChecks, QrCode, SearchCheck, TriangleAlert } from 'lucide-react-native';
import { View } from 'react-native';
import type { ActionList, ApprovalItem, Assignment, CalendarAnswer, DocumentList, IncidentList, IncidentSummary, Measure, MeasureSeries, SessionInList } from '../api/types';
import { addDays, addMonths, dayOf, dayText, numberText } from '../lib/format';
import { stagesOf } from '../lib/incident';
import { comingUp, figuresOf, workOf, type TodayAnswers, type Work } from '../lib/today';
import { useGo, useOpen } from '../nav';
import { useApp, useData } from '../state/app';
import { Card, Press, Row, Section, Txt, type IconType } from '../ui/base';
import { Spark } from '../ui/charts';
import { HeaderTools } from '../ui/header';
import { Node, RAIL, StageLine } from '../ui/line';
import { Pending, Screen, Skeleton } from '../ui/screen';
import { useDayWord } from '../ui/words';

const icons: Record<Work['icon'], IconType> = {
  read: BookOpenCheck,
  learn: GraduationCap,
  action: ListChecks,
  check: SearchCheck,
  approve: FileSignature,
  incident: TriangleAlert,
  sign: ClipboardCheck,
  session: QrCode,
  calendar: CalendarDays,
};

/** The first screen: the day as one line, from a circle that counts what waits, down through each thing in the order to do it. */
export function Today() {
  const app = useApp();
  const { t, theme, session, name, can, has, lang, timeZone, store } = app;
  const go = useGo();
  const today = dayOf(new Date(), timeZone);
  const handles = can('incidents.triage');
  const quality = can('incidents.triage', 'incidents.view');

  const incidents = has('incidents');
  // Each area is asked only of those it answers; the rest would be refused.
  const asks: Record<keyof TodayAnswers, string | null> = {
    documents: has('policies') && can('policies.view', 'policies.manage', 'policies.view_all', 'policies.approve') ? '/policies/documents?awaitingMyAcknowledgement=true&pageSize=50' : null,
    training: has('training') ? '/training/me' : null,
    sessions: has('training') ? '/training/sessions?mine=true' : null,
    actions: '/actions?view=mine&pageSize=50',
    checks: can('actions.manage') ? '/actions?view=unit&state=awaiting_check&pageSize=20' : null,
    approvals: has('policies') && can('policies.approve') ? '/policies/approvals' : null,
    assigned: incidents && quality ? '/incidents?assignedToMe=true&open=true&sort=due&pageSize=20' : null,
    toTriage: incidents && handles ? '/incidents?status=new&sort=due&pageSize=10' : null,
    toSignOff: incidents && can('incidents.sign_off') ? '/incidents?status=awaiting_sign_off&sort=due&pageSize=10' : null,
  };
  const answers = {
    documents: useData<DocumentList>(asks.documents),
    training: useData<{ items: Assignment[] }>(asks.training),
    sessions: useData<{ items: SessionInList[] }>(asks.sessions),
    actions: useData<ActionList>(asks.actions),
    checks: useData<ActionList>(asks.checks),
    approvals: useData<{ items: ApprovalItem[] }>(asks.approvals),
    assigned: useData<IncidentList>(asks.assigned),
    toTriage: useData<IncidentList>(asks.toTriage),
    toSignOff: useData<IncidentList>(asks.toSignOff),
  };
  const mine = useData<IncidentList>(incidents && !quality ? '/incidents?mine=true&pageSize=3' : null);
  const calendar = useData<CalendarAnswer>(`/calendar?from=${today}&to=${addDays(today, 14)}&scope=mine&locale=${lang}`);
  const asked = (Object.keys(asks) as (keyof TodayAnswers)[]).filter((k) => asks[k]).map((k) => answers[k]);
  const loading = asked.some((e) => !e.data && !e.error);
  const failed = asked.filter((e) => e.error && !e.data);
  const work = workOf(Object.fromEntries(Object.entries(answers).map(([k, e]) => [k, e.data])) as TodayAnswers, session!);
  const late = work.filter((w) => w.late).length;
  const signed = new Set((answers.sessions.data?.items ?? []).filter((s) => s.me?.attendance).map((s) => s.id));
  const dates = comingUp(calendar.data, 14).filter((d) => !signed.has(d.id)).slice(0, 4);

  const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', hour12: false }).format(new Date()));
  const first = name(session!.user.name).split(' ').filter((w) => !/^(dr|د)\.?$/i.test(w))[0];

  return (
    <Screen eyebrow={name(session!.tenant.name)} right={<HeaderTools />} refresh={() => store.refreshWatched()} deck={
      <View style={{ gap: 2 }}>
        <Txt size="display" header color="deckFg">
          {t(hour < 12 ? 'goodMorning' : hour < 18 ? 'goodAfternoon' : 'goodEvening', { name: first })}
        </Txt>
        <Txt size="label" weight={400} color="deckMuted">
          {dayText(today, lang, today, 'long')}
        </Txt>
        <Row gap={14} style={{ marginTop: 22, marginBottom: -20, alignItems: 'stretch' }}>
          <View style={{ width: 76, alignItems: 'center' }}>
            {/* The line starts here and goes on under the deck. */}
            <View style={{ position: 'absolute', top: 60, bottom: 0, start: RAIL / 2 - 1, width: 2, backgroundColor: theme.c.thread }} />
            <View style={{ width: 76, height: 76, borderRadius: 38, borderWidth: 3, borderColor: theme.c.thread, backgroundColor: theme.c.deck, alignItems: 'center', justifyContent: 'center' }}>
              {loading ? null : work.length ? (
                <Txt size="hero" color="deckFg" tabular style={{ lineHeight: 46 }}>
                  {numberText(work.length, lang)}
                </Txt>
              ) : (
                <Check size={36} color={theme.c.thread} strokeWidth={2.6} />
              )}
            </View>
            <View style={{ height: 22 }} />
          </View>
          <View style={{ flex: 1, justifyContent: 'center', paddingBottom: 22, minHeight: 98 }}>
            <Txt size="title" color="deckFg">
              {loading ? t('loading') : t(work.length ? 'waitingForYou' : 'allClear')}
            </Txt>
            {!loading && (
              <Txt size="label" weight={500} color={late ? 'deckFg' : 'deckMuted'}>
                {work.length === 0 ? t('allClearHelp') : late ? t('lateOfThese', { n: late }) : t('noneLate')}
              </Txt>
            )}
          </View>
        </Row>
      </View>
    }>
      <View style={{ marginTop: -20 }}>
        {loading ? (
          <View style={{ paddingTop: 20 }}>
            <Skeleton rows={3} height={84} />
          </View>
        ) : failed.length && !work.length ? (
          <Pending of={{ error: true, reload: async () => void failed.forEach((f) => void f.reload()) }} />
        ) : (
          work.map((w, i) => <WorkRow key={w.key} w={w} today={today} last={i === work.length - 1} />)
        )}
        {!loading && work.length === 0 && !failed.length && <View style={{ height: 6 }} />}
      </View>

      {quality && <Glance />}

      {mine.data && mine.data.items.length > 0 && (
        <Section title={t('yourReports')} action={t('seeAll')} onAction={() => go.navigate('Cases', { filter: 'mine' })}>
          {mine.data.items.map((i) => {
            const line = stagesOf(i, t);
            return (
              <Card key={i.id} onPress={() => go.navigate('Incident', { id: i.id })} style={{ gap: 14 }}>
                <Txt lines={2} weight={500}>
                  {i.descriptionExcerpt}
                </Txt>
                <StageLine {...line} />
              </Card>
            );
          })}
        </Section>
      )}

      {dates.length > 0 && (
        <Section title={t('next14')} action={t('seeAll')} onAction={() => go.navigate(quality ? 'Calendar' : 'Dates')}>
          <Card pad={4}>
            {dates.map((d, i) => (
              <Row key={`${d.kind}${d.id}${d.date}`} gap={14} style={{ paddingHorizontal: 12, paddingVertical: 12, borderTopWidth: i ? 1 : 0, borderColor: theme.c.line }}>
                <View style={{ width: 62 }}>
                  <Txt size="label" weight={600}>
                    {dayText(d.date, lang).replace(/,/g, '')}
                  </Txt>
                  {d.time && (
                    <Txt size="meta" color="muted" tabular>
                      {d.time}
                    </Txt>
                  )}
                </View>
                <View style={{ flex: 1 }}>
                  <Txt size="label" lines={2}>
                    {d.title}
                  </Txt>
                  <Txt size="meta" color="muted">
                    {t(`k_${d.kind}`)}
                  </Txt>
                </View>
              </Row>
            ))}
          </Card>
        </Section>
      )}
    </Screen>
  );
}

function WorkRow({ w, today, last }: { w: Work; today: string; last: boolean }) {
  const { t, name, theme } = useApp();
  const open = useOpen();
  const dayWord = useDayWord();
  const when = w.now ? t('whenNow') : w.due === null ? null : w.late ? (w.due === today ? t('overdue') : t('wasDue', { date: dayWord(w.due, today) })) : dayWord(w.due, today, true);
  const title = typeof w.title === 'string' ? w.title : name(w.title);
  return (
    <Node icon={icons[w.icon]} tone={w.now ? 'good' : w.late ? 'danger' : w.tone} last={last} gap={10} color={theme.c.accent}>
      <Press onPress={() => open(w.go)} label={`${t(w.what)}: ${title}. ${when ?? ''}`} style={{ backgroundColor: theme.c.panel, borderRadius: theme.radius.panel, paddingHorizontal: 15, paddingVertical: 13, gap: 3, borderWidth: 1, borderColor: w.now ? theme.c.accent : theme.dark ? theme.c.line : 'transparent', ...(!theme.dark && { boxShadow: '0px 1px 2px rgba(16, 24, 32, 0.06), 0px 6px 18px rgba(16, 24, 32, 0.05)' }) }}>
        <Txt size="meta" weight={600} color={w.now ? 'good' : w.late ? 'danger' : 'muted'}>
          {t(w.what)}
          {when ? ` · ${when}` : ''}
        </Txt>
        <Txt weight={600} lines={3}>
          {title}
        </Txt>
      </Press>
    </Node>
  );
}

/** The figures that matter today, for those who handle incidents or answer for a department. */
function Glance() {
  const { t, theme, has, can, lang, timeZone, session } = useApp();
  const go = useGo();
  const summary = useData<IncidentSummary>(has('incidents') ? '/incidents/summary' : null).data;
  const month = dayOf(new Date(), timeZone).slice(0, 7);
  const series = useData<MeasureSeries>(can('reports.view') ? `/reports/measures?from=${addMonths(month, -5)}&to=${month}${figuresOf(session!).query}` : null).data;
  const months = (code: string) => series?.measures.find((m: Measure) => m.code === code)?.months.map((m) => m.value).filter((v): v is number => v !== null) ?? [];
  if (!summary) return <Skeleton rows={1} height={150} />;
  const tiles = [
    { key: 'openCases', value: summary.open, filter: 'open', spark: months('incidents.reported') },
    { key: 'awaitingTriage', value: summary.awaitingTriage, filter: 'new' },
    { key: 'seriousOpen', value: summary.serious, filter: 'serious', alert: summary.serious > 0 },
    { key: 'overdueCases', value: summary.overdue, filter: 'overdue', alert: summary.overdue > 0 },
  ] as const;
  return (
    <Section title={t('atAGlance')} action={can('reports.view') ? t('figures') : undefined} onAction={() => go.navigate('Figures')}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
        {tiles.map((x) => (
          <View key={x.key} style={{ flexBasis: '46%', flexGrow: 1 }}>
            <Card onPress={() => go.navigate('Cases', { filter: x.filter })} label={`${t(x.key)}: ${x.value}`} style={{ minHeight: 104, justifyContent: 'space-between', gap: 8 }}>
              <Txt size="label" color="muted" lines={2}>
                {t(x.key)}
              </Txt>
              <Row style={{ justifyContent: 'space-between', alignItems: 'flex-end' }}>
                <Txt size="display" tabular color={'alert' in x && x.alert ? 'danger' : 'foreground'}>
                  {numberText(x.value, lang)}
                </Txt>
                {'spark' in x && <Spark values={x.spark} />}
                {'alert' in x && x.alert && <TriangleAlert size={20} color={theme.c.danger} />}
              </Row>
            </Card>
          </View>
        ))}
      </View>
    </Section>
  );
}
