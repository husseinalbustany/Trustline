import { CircleCheck, CircleX } from 'lucide-react-native';
import { useState } from 'react';
import { View } from 'react-native';
import type { Breakdown, BreakdownBy, HeatMap, Measure, MeasureSeries, OrgUnit, TrainingCompliance } from '../api/types';
import { addMonths, dayOf, monthText, numberText } from '../lib/format';
import { harmTone } from '../lib/incident';
import { figuresOf } from '../lib/today';
import { fieldOf } from '../light';
import { useGo } from '../nav';
import { useApp, useData } from '../state/app';
import { bandColors } from '../theme';
import { wordFor, type WordKey } from '../words';
import { Card, Pill, Press, Row, Section, Segments, Txt } from '../ui/base';
import { Bars, Meter, Spark, TrendLine } from '../ui/charts';
import { Picker } from '../ui/form';
import { HeaderTools } from '../ui/header';
import { Pending, Screen } from '../ui/screen';

const measureWord: Record<string, WordKey> = {
  'incidents.triaged_on_time': 'm_triaged',
  'incidents.time_to_report': 'm_time',
  'actions.overdue': 'm_actions',
  'policies.past_review': 'm_past_review',
  'policies.acknowledged': 'm_ack',
  'training.compliance': 'm_training',
  'risks.not_addressed': 'm_risks',
  'investigations.on_time': 'm_inv',
};

/** The manager's view: how reporting runs, how the hospital stands against its own targets, and where the risk is. */
export function Figures() {
  const { t, lang, name, timeZone, has, can, store, session } = useApp();
  const [asked, setAsked] = useState<string | null>(null);
  const scope = figuresOf(session!, asked);
  const units = useData<OrgUnit[]>('/org-units').data?.filter((u) => u.active && (!scope.units || scope.units.includes(u.id))) ?? [];
  const [span, setSpan] = useState<'3' | '6' | '12'>('6');
  const [by, setBy] = useState<'category' | 'unit' | 'harm'>('category');
  const month = dayOf(new Date(), timeZone).slice(0, 7);
  const range = `from=${addMonths(month, 1 - Number(span))}&to=${month}${scope.query}`;
  const incidents = has('incidents') && scope.incidents;
  const months = useData<Breakdown>(incidents ? `/reports/incidents?${range}&by=month` : null);
  const parts = useData<Breakdown>(incidents ? `/reports/incidents?${range}&by=${by}` : null);
  const series = useData<MeasureSeries>(`/reports/measures?${range}`);
  const training = useData<TrainingCompliance>(has('training') && can('training.view') ? '/training/compliance?by=unit' : null);
  const measures = (series.data?.measures ?? []).filter((m) => measureWord[m.code]);
  return (
    <Screen
      title={t('figures')}
      right={<HeaderTools />}
      refresh={() => store.refreshWatched()}
    >
      {units.length > 1 && <Picker label={t('department')} value={scope.unit} onChange={setAsked} none={scope.units ? undefined : t('wholeOrg')} options={units.map((u) => ({ value: u.id, label: name(u.name) }))} />}
      <Segments value={span} onChange={setSpan} options={[{ value: '3', label: t('months3') }, { value: '6', label: t('months6') }, { value: '12', label: t('months12') }]} />
      {incidents && (
        <Section title={t('reportsPerMonth')}>
          <Card pad={18}>
            {!months.data ? (
              <Pending of={months} rows={1} height={210} />
            ) : (
              <TrendLine
                key={span}
                points={months.data.rows.map((r) => ({ key: r.key, label: monthText(r.key, lang), value: r.count, partial: r.partial, said: r.partial ? t('soFar', { month: monthText(r.key, lang, 'long') }) : monthText(r.key, lang, 'long') }))}
              />
            )}
          </Card>
        </Section>
      )}
      {(measures.length > 0 || !series.data) && (
        <Section title={t('againstTargets')}>
          {!series.data ? <Pending of={series} rows={3} height={118} /> : measures.map((m) => <MeasureCard key={m.code} m={m} />)}
        </Section>
      )}
      {incidents && (
        <Section title={t('reportsInPeriod')}>
          <Segments<'category' | 'unit' | 'harm'> value={by} onChange={setBy} options={[{ value: 'category', label: t('category') }, ...(scope.unit ? [] : [{ value: 'unit' as const, label: t('department') }]), { value: 'harm', label: t('harmShort') }]} />
          <Card pad={18}>
            {!parts.data ? (
              <Pending of={parts} rows={1} height={200} />
            ) : (
              <Bars
                rows={parts.data.rows
                  .filter((r) => r.count > 0 || by === 'harm')
                  .slice(0, 8)
                  .map((r) => ({ key: r.key, label: rowWord(r, by, name, t), value: r.count, text: numberText(r.count, lang), tone: by === 'harm' ? harmTone(r.key) : undefined }))}
              />
            )}
          </Card>
        </Section>
      )}
      {has('risks') && can('risks.view') && <RiskMap />}
      {training.data && training.data.rows.length > 0 && (
        <Section title={t('trainingByUnit')}>
          <Card pad={18} style={{ gap: 15 }}>
            {training.data.rows.map((r) => {
              const share = r.share ?? 0;
              return (
                <View key={r.key ?? '-'} style={{ gap: 5 }} accessible accessibilityLabel={`${r.key ? name(training.data!.names[r.key]) : t('wholeOrg')}: ${share}%`}>
                  <Row style={{ justifyContent: 'space-between' }}>
                    <Txt size="label" style={{ flexShrink: 1 }}>
                      {r.key ? name(training.data!.names[r.key]) : t('wholeOrg')}
                    </Txt>
                    <Txt size="label" weight={600} tabular color={share < training.data!.measure.target ? 'danger' : 'foreground'}>
                      {numberText(share, lang)}%
                    </Txt>
                  </Row>
                  <Meter value={share} target={training.data!.measure.target} met={share >= training.data!.measure.target} />
                </View>
              );
            })}
            <Txt size="meta" color="muted">
              {t('target', { value: `${numberText(training.data.measure.target, lang)}%` })}
            </Txt>
          </Card>
        </Section>
      )}
    </Screen>
  );
}

const rowWord = (r: Breakdown['rows'][number], by: BreakdownBy, name: ReturnType<typeof useApp>['name'], t: ReturnType<typeof useApp>['t']) =>
  r.name ? name(r.name) : wordFor(t, by === 'harm' ? 'harm_' : 'type_', r.key, 'ev_other');

function MeasureCard({ m }: { m: Measure }) {
  const { t, theme, lang } = useApp();
  const now = m.current ?? m.months.at(-1) ?? null;
  const value = now?.value ?? null;
  const say = (v: number) => (m.valueUnit === 'percent' ? `${numberText(v, lang)}%` : m.valueUnit === 'seconds' ? `${numberText(v / 60, lang, 1)} ${t('minShort')}` : numberText(v, lang));
  const met = value === null ? null : (now?.met ?? null);
  const history = [...m.months.filter((x) => x.month !== now?.month).map((x) => x.value), value].filter((v): v is number => v !== null);
  return (
    <Card style={{ gap: 11 }}>
      <Row style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
        <Txt weight={600} style={{ flex: 1 }}>
          {t(measureWord[m.code])}
        </Txt>
        {met !== null && (
          <Pill tone={met ? 'good' : 'danger'} icon={met ? CircleCheck : CircleX}>
            {t(met ? 'met' : 'missed')}
          </Pill>
        )}
      </Row>
      {value === null ? (
        <Txt size="label" color="muted">
          {t('noFigure')}
        </Txt>
      ) : (
        <>
          <Row style={{ justifyContent: 'space-between', alignItems: 'flex-end' }}>
            <Txt size="display" tabular>
              {say(value)}
            </Txt>
            <Spark values={history} width={112} height={36} color={met === false ? theme.c.danger : undefined} />
          </Row>
          {m.valueUnit === 'percent' && <Meter value={value} target={m.target} met={met} />}
          {m.target !== null && (
            <Txt size="meta" color="muted">
              {t(m.direction === 'below' ? 'targetBelow' : 'target', { value: say(m.target) })}
            </Txt>
          )}
        </>
      )}
    </Card>
  );
}

/** The risk map as squares to tap: rows by likelihood, the most likely at the top; impact grows away from the start side. */
export function RiskMap() {
  const { t, theme, name, lang } = useApp();
  const go = useGo();
  const map = useData<HeatMap>('/risks/heat-map');
  if (!map.data) return <Pending of={map} rows={1} height={300} />;
  const { matrix, cells } = map.data;
  const rows = [...matrix.likelihood].sort((a, b) => b.level - a.level);
  return (
    <Section title={t('heatMap')} action={t('seeAll')} onAction={() => go.navigate('Risks')}>
      <View style={{ gap: 12, borderRadius: 26, padding: 16, backgroundColor: theme.c.deck, backgroundImage: `linear-gradient(170deg, ${theme.c.deck} 0%, ${fieldOf('calm', theme.look).mid} 55%, ${fieldOf('calm', theme.look).deep} 100%)` }}>
        <Txt size="meta" color="deckMuted">
          {t('heatHelp')}
        </Txt>
        <View style={{ gap: 5 }}>
          <Txt size="micro" color="deckMuted">
            {t('likelihood')}
          </Txt>
          {rows.map((l) => (
            <Row key={l.level} gap={5}>
              <Txt size="micro" color="deckMuted" center style={{ width: 16 }}>
                {l.level}
              </Txt>
              {matrix.impact.map((i) => {
                const cell = cells.find((c) => c.likelihood === l.level && c.impact === i.level);
                if (!cell) return null;
                const { bg, fg } = bandColors(theme, cell.band);
                const band = name(matrix.bands.find((b) => b.code === cell.band)?.name);
                return (
                  <View key={i.level} style={{ flex: 1 }}>
                    <Press disabled={!cell.count} onPress={() => go.navigate('Risks', { likelihood: l.level, impact: i.level })} label={`${name(l.label)}, ${name(i.label)}, ${band}: ${cell.count}`} style={{ height: 52, borderRadius: 13, alignItems: 'center', justifyContent: 'center', backgroundColor: bg, opacity: cell.count ? 1 : 0.34, ...(cell.count > 0 && { borderWidth: 2, borderColor: 'rgba(255, 255, 255, 0.75)', boxShadow: '0px 4px 16px rgba(0, 0, 0, 0.35)' }) }}>
                      <Txt weight={700} color={fg} tabular>
                        {cell.count ? numberText(cell.count, lang) : ''}
                      </Txt>
                    </Press>
                  </View>
                );
              })}
            </Row>
          ))}
          <Row gap={5}>
            <View style={{ width: 16 }} />
            {matrix.impact.map((i) => (
              <Txt key={i.level} size="micro" color="deckMuted" center style={{ flex: 1 }}>
                {i.level}
              </Txt>
            ))}
          </Row>
          <Txt size="micro" color="deckMuted" style={{ alignSelf: 'flex-end' }}>
            {t('impact')}
          </Txt>
        </View>
        <Row gap={12} style={{ flexWrap: 'wrap' }}>
          {matrix.bands.map((b) => (
            <Row key={b.code} gap={6}>
              <View style={{ width: 13, height: 13, borderRadius: 4, backgroundColor: bandColors(theme, b.code).bg }} />
              <Txt size="meta" color="deckMuted">
                {name(b.name)}
              </Txt>
            </Row>
          ))}
        </Row>
      </View>
    </Section>
  );
}
