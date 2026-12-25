import { MapPin, OctagonAlert, Search, TriangleAlert } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import type { IncidentList, IncidentListItem } from '../api/types';
import { agoText } from '../lib/format';
import { deadlineOf, harmTone, isSerious, stagesOf, statusWord } from '../lib/incident';
import { useGo, useParams, type CaseFilter } from '../nav';
import { useApp, useData } from '../state/app';
import { Card, Chips, Field, Pill, Row, Txt } from '../ui/base';
import { HeaderTools } from '../ui/header';
import { StageLine } from '../ui/line';
import { Empty, Pending, Screen } from '../ui/screen';

const query: Record<CaseFilter, string> = {
  all: 'sort=newest',
  open: 'open=true&sort=newest',
  mine: 'mine=true&sort=newest',
  assigned: 'assignedToMe=true&open=true&sort=due',
  new: 'status=new&sort=due',
  serious: 'open=true&serious=true&sort=harm',
  overdue: 'overdue=true&sort=due',
};

export function Incidents() {
  const { t, can, store } = useApp();
  const handles = can('incidents.view', 'incidents.triage');
  const given = useParams<'Cases'>()?.filter;
  const [filter, setFilter] = useState<CaseFilter>(given ?? (handles ? 'open' : 'mine'));
  const [q, setQ] = useState('');
  useEffect(() => {
    if (given) setFilter(given);
  }, [given]);
  const list = useData<IncidentList>(`/incidents?${query[filter]}&pageSize=60`);
  const words = q.trim().toLowerCase();
  const items = (list.data?.items ?? []).filter((i) => !words || `${i.reference} ${i.descriptionExcerpt} ${Object.values(i.orgUnit.name).join(' ')} ${Object.values(i.category.name).join(' ')}`.toLowerCase().includes(words));
  const options: [CaseFilter, Parameters<typeof t>[0]][] = handles
    ? [['open', 'openOnes'], ['new', 'awaitingTriage'], ['assigned', 'assigned'], ['serious', 'serious'], ['overdue', 'overdueOnes'], ['mine', 'mine'], ['all', 'all']]
    : [['mine', 'mine'], ['open', 'openOnes'], ['all', 'all']];
  return (
    <Screen title={t('cases')} right={<HeaderTools />} refresh={() => store.refreshWatched()}>
      <View style={{ gap: 14 }}>
        <Field label={t('search')} placeholder={t('searchCases')} value={q} onChangeText={setQ} returnKeyType="search" trailing={<View style={{ paddingEnd: 14 }}><SearchMark /></View>} />
        <Chips label={t('cases')} value={filter} onChange={setFilter} options={options.map(([value, word]) => ({ value, label: t(word) }))} />
      </View>
      {!list.data ? (
        <Pending of={list} rows={4} height={150} />
      ) : items.length === 0 ? (
        words ? <Empty icon={Search} title={t('noMatch')} help={t('noMatchHelp')} /> : <Empty icon={TriangleAlert} title={t('noCases')} help={t('noCasesHelp')} />
      ) : (
        <View style={{ gap: 12 }}>
          {items.map((i) => (
            <IncidentCard key={i.id} i={i} />
          ))}
        </View>
      )}
    </Screen>
  );
}

function SearchMark() {
  const { theme } = useApp();
  return <Search size={20} color={theme.c.muted} />;
}

export function IncidentCard({ i }: { i: IncidentListItem }) {
  const { t, theme, name, lang } = useApp();
  const go = useGo();
  const due = deadlineOf(i);
  const line = stagesOf(i, t);
  return (
    <Card onPress={() => go.navigate('Incident', { id: i.id })} style={{ gap: 11 }}>
      <Row style={{ justifyContent: 'space-between' }}>
        <Txt size="meta" weight={600} color="muted" tabular>
          {i.reference}
        </Txt>
        <Txt size="meta" color="muted">
          {agoText(i.reportedAt, lang)}
        </Txt>
      </Row>
      <Txt weight={600} lines={3}>
        {i.descriptionExcerpt}
      </Txt>
      <Row gap={6} style={{ flexWrap: 'wrap' }}>
        {i.isSentinel && (
          <Pill tone="critical" icon={OctagonAlert}>
            {t('sentinel')}
          </Pill>
        )}
        {i.type === 'incident' ? <Pill tone={harmTone(i.harmLevel)} icon={isSerious(i) ? OctagonAlert : undefined}>{t(`harm_${i.harmLevel}`)}</Pill> : <Pill>{t(`type_${i.type}`)}</Pill>}
        {due?.late && (
          <Pill tone="danger" icon={TriangleAlert}>
            {t('overdue')}
          </Pill>
        )}
      </Row>
      <View style={{ gap: 7, borderTopWidth: 1, borderColor: theme.c.line, paddingTop: 11 }}>
        <StageLine {...line} labels={false} />
        <Row style={{ justifyContent: 'space-between' }}>
          <Txt size="meta" weight={600} style={{ flexShrink: 1 }}>
            {statusWord(i, t)}
          </Txt>
          <Row gap={4} style={{ flexShrink: 1 }}>
            <MapPin size={14} color={theme.c.muted} />
            <Txt size="meta" color="muted" lines={1} style={{ flexShrink: 1 }}>
              {name(i.orgUnit.name)}
            </Txt>
          </Row>
        </Row>
      </View>
    </Card>
  );
}
