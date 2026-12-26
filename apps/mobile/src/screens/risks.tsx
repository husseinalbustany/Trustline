import { CalendarClock, ShieldAlert, ShieldCheck, TriangleAlert } from 'lucide-react-native';
import { View } from 'react-native';
import type { HeatMap, RiskPage, RiskRegister } from '../api/types';
import { dayOf, dayText, numberText } from '../lib/format';
import { scoreRing } from '../lib/ring';
import { useGo, useParams } from '../nav';
import { useApp, useData } from '../state/app';
import { bandColors, type Band } from '../theme';
import { wordFor } from '../words';
import { Card, Pill, Row, Section, Txt } from '../ui/base';
import { Facts } from '../ui/form';
import { Node } from '../ui/line';
import { Empty, Pending, Screen } from '../ui/screen';

const useBandName = () => {
  const { name } = useApp();
  const bands = useData<HeatMap>('/risks/heat-map').data?.matrix.bands;
  return (band: Band) => name(bands?.find((b) => b.code === band)?.name);
};

export function Risks() {
  const cell = useParams<'Risks'>();
  const { t, name, theme, lang, timeZone } = useApp();
  const go = useGo();
  const bandName = useBandName();
  const list = useData<RiskRegister>(`/risks?pageSize=50${cell?.likelihood ? `&likelihood=${cell.likelihood}&impact=${cell.impact}` : ''}`);
  return (
    <Screen back title={t('risks')} eyebrow={cell?.likelihood ? t('cellIs', { l: cell.likelihood, i: cell.impact ?? '' }) : t('allRisks')} refresh={list.reload}>
      {!list.data ? (
        <Pending of={list} rows={4} height={104} />
      ) : list.data.items.length ? (
        <View style={{ gap: 12 }}>
          {list.data.items.map((r) => (
            <Card key={r.id} onPress={() => go.navigate('Risk', { id: r.id })}>
              <Row gap={14} style={{ alignItems: 'flex-start' }}>
                {r.current && (
                  <View style={{ width: 48, height: 48, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: bandColors(theme, r.current.band).bg }}>
                    <Txt size="section" weight={700} tabular color={bandColors(theme, r.current.band).fg}>
                      {numberText(r.current.score, lang)}
                    </Txt>
                  </View>
                )}
                <View style={{ flex: 1, gap: 5 }}>
                  <Txt weight={600} lines={3}>
                    {name(r.title)}
                  </Txt>
                  <Txt size="meta" color="muted">
                    {[r.reference, r.current ? bandName(r.current.band) : '', r.orgUnitId ? name(list.data!.units[r.orgUnitId]) : t('wholeOrg')].filter(Boolean).join(' · ')}
                  </Txt>
                  {r.standing === 'above_not_addressed' && (
                    <Pill tone="danger" icon={TriangleAlert}>
                      {t('st_notAddressed')}
                    </Pill>
                  )}
                  {r.nextReviewOn && r.nextReviewOn < dayOf(new Date(), timeZone) && <Pill tone="danger">{t('wasDue', { date: dayText(r.nextReviewOn, lang) })}</Pill>}
                </View>
              </Row>
            </Card>
          ))}
        </View>
      ) : (
        <Empty icon={ShieldCheck} title={t('noRisks')} />
      )}
    </Screen>
  );
}

/** One risk: its rating without controls, today and as aimed for, on one line; then why, and what holds it. */
export function RiskScreen() {
  const { id } = useParams<'Risk'>();
  const { t, name, lang, theme, timeZone, rtl } = useApp();
  const go = useGo();
  const bandName = useBandName();
  const page = useData<RiskPage>(`/risks/${id}`);
  const r = page.data;
  if (!r)
    return (
      <Screen back>
        <Pending of={page} rows={4} height={110} />
      </Screen>
    );
  const ratings = ([['inherent', r.inherent], ['current', r.current], ['targetRating', r.target]] as const).filter(([, x]) => x);
  return (
    <Screen back eyebrow={r.reference} title={name(r.title)} refresh={page.reload} head={
      r.current
        ? {
            ring: { mood: r.current.band === 'extreme' ? 'late' : r.current.band === 'high' ? 'waiting' : 'calm', arcs: scoreRing({ was: r.inherent?.score ?? null, now: r.current.score, goal: r.target?.score ?? null }, 25), big: numberText(r.current.score, lang), small: t('ofMost', { n: 25 }) },
            title: bandName(r.current.band),
            lines: [r.inherent && `${t('inherent')}: ${numberText(r.inherent.score, lang)}`, r.target && `${t('targetRating')}: ${numberText(r.target.score, lang)}`],
          }
        : undefined
    }>
      <Card pad={18}>
        <View style={{ flexDirection: 'row' }}>
          <View style={{ position: 'absolute', top: 27, start: '16%', end: '16%', height: 8, marginTop: -2, borderRadius: 4, backgroundImage: `linear-gradient(${rtl ? 270 : 90}deg, ${bandColors(theme, 'extreme').bg}, ${bandColors(theme, 'high').bg} 34%, ${bandColors(theme, 'medium').bg} 66%, ${bandColors(theme, 'low').bg})` }} />
          {ratings.map(([word, x]) => {
            const { bg, fg } = bandColors(theme, x!.band);
            return (
              <View key={word} style={{ flex: 1, alignItems: 'center', gap: 6 }} accessible accessibilityLabel={`${t(word)}: ${x!.score}, ${bandName(x!.band)}`}>
                <View style={{ width: 56, height: 56, borderRadius: 28, backgroundColor: bg, borderWidth: word === 'current' ? 3 : 0, borderColor: theme.c.foreground, alignItems: 'center', justifyContent: 'center' }}>
                  <Txt size="title" tabular color={fg}>
                    {numberText(x!.score, lang)}
                  </Txt>
                </View>
                <Txt size="meta" weight={600} center>
                  {bandName(x!.band)}
                </Txt>
                <Txt size="micro" weight={500} color="muted" center>
                  {t(word)}
                </Txt>
              </View>
            );
          })}
        </View>
      </Card>
      <Card pad={18}>
        <Facts
          rows={[
            r.cause ? [t('cause'), name(r.cause)] : null,
            r.event ? [t('event'), name(r.event)] : null,
            r.consequence ? [t('consequence'), name(r.consequence)] : null,
            [t('owner'), name(r.people[r.ownerId])],
            [t('where'), r.orgUnitId ? name(r.units[r.orgUnitId]) : t('wholeOrg')],
          ]}
        />
      </Card>
      {r.controls.filter((c) => c.active !== false).length > 0 && (
        <Section title={t('controls')}>
          <View style={{ marginTop: -12 }}>
            {r.controls
              .filter((c) => c.active !== false)
              .map((c, n, all) => (
                <Node key={c.id} icon={ShieldCheck} tone="good" first={n === 0} last={n === all.length - 1}>
                  <Txt style={{ paddingTop: 16 }}>{name(c.description)}</Txt>
                </Node>
              ))}
          </View>
        </Section>
      )}
      {r.actions.length > 0 && (
        <Section title={t('actionsArising')}>
          {r.actions.map((a) => (
            <Card key={a.id} onPress={() => go.navigate('Action', { id: a.id })} style={{ gap: 6 }}>
              <Txt weight={600}>{name(a.title)}</Txt>
              <Row gap={8} style={{ flexWrap: 'wrap' }}>
                <Pill tone={a.overdue ? 'danger' : 'neutral'}>{a.overdue ? t('overdue') : wordFor(t, 'act_', a.status, 'act_open')}</Pill>
                <Txt size="meta" color="muted">
                  {t('due', { date: dayText(a.dueOn, lang) })}
                </Txt>
              </Row>
            </Card>
          ))}
        </Section>
      )}
      {r.nextReviewOn && (
        <Row gap={10}>
          {r.nextReviewOn < dayOf(new Date(), timeZone) ? <ShieldAlert size={20} color={theme.c.danger} /> : <CalendarClock size={20} color={theme.c.muted} />}
          <Txt size="label" color="muted">
            {t('nextReview', { date: dayText(r.nextReviewOn, lang, dayOf(new Date(), timeZone), 'long') })}
          </Txt>
        </Row>
      )}
    </Screen>
  );
}
