import { TriangleAlert } from 'lucide-react-native';
import { View } from 'react-native';
import type { ActionList, ApprovalItem, Assignment, CalendarAnswer, DocumentList, IncidentList, IncidentSummary, Measure, MeasureSeries, SessionInList } from '../api/types';
import { addDays, addMonths, dayOf, dayText, numberText } from '../lib/format';
import { stagesOf } from '../lib/incident';
import { comingUp, figuresOf, workOf, type TodayAnswers } from '../lib/today';
import { soft } from '../light';
import { useGo } from '../nav';
import { useApp, useData } from '../state/app';
import { Card, Row, Section, Txt } from '../ui/base';
import { useBoard, useMinute } from '../ui/board';
import { Spark } from '../ui/charts';
import { HeaderTools } from '../ui/header';
import { StageLine } from '../ui/line';
import { Pending, Screen, Skeleton } from '../ui/screen';
import { What } from '../ui/what';

/**
 * The first screen: what Trustline is and what it does, then what waits for
 * this person as a ring in the light, which unrolls into lines on one time
 * axis as the page is scrolled.
 */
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
  const signed = new Set((answers.sessions.data?.items ?? []).filter((s) => s.me?.attendance).map((s) => s.id));
  const dates = comingUp(calendar.data, 14).filter((d) => !signed.has(d.id)).slice(0, 4);

  const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', hour12: false }).format(new Date()));
  const first = name(session!.user.name).split(' ').filter((w) => !/^(dr|د)\.?$/i.test(w))[0];
  const greeting = t(hour < 12 ? 'goodMorning' : hour < 18 ? 'goodAfternoon' : 'goodEvening', { name: first });
  const now = useMinute();
  const board = useBoard({ work, today, now, state: loading ? 'loading' : failed.length && !work.length ? 'failed' : 'ready' });

  return (
    <Screen
      eyebrow={name(session!.tenant.name)}
      right={<HeaderTools />}
      refresh={() => store.refreshWatched()}
      moving={board.moving}
      deck={
        <View style={{ paddingBottom: 26 }}>
          <What work={loading ? null : work} toRing={board.toRing} />
          <View style={{ marginTop: 34 }}>
            <Txt size="title" header color="#ffffff" center>
              {greeting}
            </Txt>
            <Txt size="label" weight={400} color={soft} center>
              {dayText(today, lang, today, 'long')}
            </Txt>
            {work.length > 1 && (
              <Txt size="label" weight={400} color="#ffffff" center style={{ marginTop: 8, maxWidth: 320, alignSelf: 'center' }}>
                {t('ringHelp')}
              </Txt>
            )}
          </View>
          {board.dial}
        </View>
      }
    >
      {loading || (failed.length > 0 && !work.length) ? (
        <View style={{ gap: 12 }}>{loading ? <Skeleton rows={3} height={84} /> : <Pending of={{ error: true, reload: async () => void failed.forEach((f) => void f.reload()) }} />}</View>
      ) : (
        board.paper
      )}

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
