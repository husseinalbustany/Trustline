import { Award, BookOpenCheck, CalendarClock, FileText, GraduationCap, QrCode, Search } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import type { Assignment, DocumentList, DocumentListItem, SessionInList } from '../api/types';
import { dayOf, momentText } from '../lib/format';
import { useGo, useParams } from '../nav';
import { useApp, useData } from '../state/app';
import type { Tone } from '../theme';
import { Button, Card, Field, Pill, Row, Section, Segments, Txt, type IconType } from '../ui/base';
import { HeaderTools } from '../ui/header';
import { useRings } from '../ui/rings';
import { Empty, Pending, Screen } from '../ui/screen';
import { useDayWord } from '../ui/words';

/** What the hospital asks people to know: its documents, and their training. */
export function Library() {
  const { t, has, store } = useApp();
  const given = useParams<'Library'>()?.tab;
  const [tab, setTab] = useState<'documents' | 'training'>(given ?? (has('policies') ? 'documents' : 'training'));
  useEffect(() => {
    if (given) setTab(given);
  }, [given]);
  const rings = useRings();
  const training = useData<{ today: string; items: Assignment[] }>(tab === 'training' ? '/training/me' : null);
  const mine = (training.data?.items ?? []).filter((x) => x.state !== 'withdrawn');
  return (
    <Screen title={t('library')} right={<HeaderTools />} refresh={() => store.refreshWatched()} head={mine.length ? { ring: rings.count({ items: mine.map((x) => x.state === 'completed'), late: mine.some((x) => x.state === 'overdue' || x.state === 'expired') }), title: t('myTraining'), lines: [t('doneOf', { n: mine.filter((x) => x.state === 'completed').length, of: mine.length })] } : undefined}>
      {has('policies') && has('training') && (
        <Segments value={tab} onChange={setTab} options={[{ value: 'documents', label: t('documents') }, { value: 'training', label: t('training') }]} />
      )}
      {tab === 'documents' ? <Documents /> : <Training />}
    </Screen>
  );
}

function Documents() {
  const { t, theme } = useApp();
  const [q, setQ] = useState('');
  const [asked, setAsked] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setAsked(q.trim()), 350);
    return () => clearTimeout(timer);
  }, [q]);
  const mine = useData<DocumentList>('/policies/documents?awaitingMyAcknowledgement=true&pageSize=50');
  const all = useData<DocumentList>(`/policies/documents?pageSize=50${asked ? `&q=${encodeURIComponent(asked)}` : ''}`);
  const toRead = asked ? [] : (mine.data?.items ?? []);
  const rest = (all.data?.items ?? []).filter((d) => d.version !== null && !toRead.some((x) => x.id === d.id));
  return (
    <>
      <Field label={t('search')} placeholder={t('searchDocs')} value={q} onChangeText={setQ} returnKeyType="search" trailing={<View style={{ paddingEnd: 14 }}><Search size={20} color={theme.c.muted} /></View>} />
      {toRead.length > 0 && (
        <Section title={t('toAcknowledge')}>
          {toRead.map((d) => (
            <DocumentCard key={d.id} d={d} />
          ))}
        </Section>
      )}
      <Section title={t('allDocuments')}>
        {!all.data ? <Pending of={all} rows={4} height={96} /> : rest.length ? rest.map((d) => <DocumentCard key={d.id} d={d} />) : <Empty icon={FileText} title={t('noMatch')} help={t('noMatchHelp')} />}
      </Section>
    </>
  );
}

function DocumentCard({ d }: { d: DocumentListItem }) {
  const { t, name, theme, timeZone } = useApp();
  const go = useGo();
  const dayWord = useDayWord();
  const mine = d.myAcknowledgement;
  const Icon: IconType = mine ? BookOpenCheck : FileText;
  return (
    <Card onPress={() => go.navigate('Document', { id: d.id })}>
      <Row gap={14} style={{ alignItems: 'flex-start' }}>
        <View style={{ width: 44, height: 44, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.c.accentSoft }}>
          <Icon size={22} color={theme.c.accentText} strokeWidth={1.9} />
        </View>
        <View style={{ flex: 1, gap: 5 }}>
          <Txt weight={600} lines={3}>
            {name(d.title)}
          </Txt>
          <Txt size="meta" color="muted">
            {[d.number, name(d.type.name), d.version ? t('version', { n: d.version }) : ''].filter(Boolean).join(' · ')}
          </Txt>
          {mine?.dueOn && <Pill tone={mine.overdue ? 'danger' : 'info'}>{t(mine.overdue ? 'wasDue' : 'due', { date: dayWord(mine.dueOn, dayOf(new Date(), timeZone)) })}</Pill>}
        </View>
      </Row>
    </Card>
  );
}

const stateTone: Record<string, Tone> = { due: 'info', overdue: 'danger', expired: 'danger', completed: 'good', withdrawn: 'neutral' };

function Training() {
  const { t, name, theme, lang, timeZone } = useApp();
  const go = useGo();
  const dayWord = useDayWord();
  const mine = useData<{ today: string; items: Assignment[] }>('/training/me');
  const sessions = useData<{ items: SessionInList[] }>('/training/sessions?mine=true');
  const items = mine.data?.items ?? [];
  const open = items.filter((x) => ['due', 'overdue', 'expired'].includes(x.state));
  const done = items.filter((x) => x.state === 'completed');
  const today = dayOf(new Date(), timeZone);
  const coming = (sessions.data?.items ?? []).filter((s) => s.status !== 'cancelled' && s.status !== 'held' && dayOf(s.endsAt, timeZone) >= today);
  const row = (x: Assignment) => (
    <Card key={x.id} onPress={() => go.navigate('Course', { id: x.course.id })}>
      <Row gap={14} style={{ alignItems: 'flex-start' }}>
        <View style={{ width: 44, height: 44, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.c.accentSoft }}>
          {x.state === 'completed' ? <Award size={22} color={theme.c.accentText} strokeWidth={1.9} /> : <GraduationCap size={22} color={theme.c.accentText} strokeWidth={1.9} />}
        </View>
        <View style={{ flex: 1, gap: 5 }}>
          <Txt weight={600} lines={3}>
            {name(x.course.name)}
          </Txt>
          <Txt size="meta" color="muted">
            {t(`dl_${x.course.delivery}`)}
          </Txt>
          <Pill tone={stateTone[x.state]}>
            {x.state === 'due' ? t('due', { date: dayWord(x.dueOn, today) }) : x.state === 'overdue' ? t('wasDue', { date: dayWord(x.dueOn, today) }) : t(`tr_${x.state}`)}
          </Pill>
        </View>
      </Row>
    </Card>
  );
  return (
    <>
      <Button kind="secondary" icon={QrCode} title={t('scan')} onPress={() => go.navigate('Scan')} />
      <Section title={t('myTraining')}>{!mine.data ? <Pending of={mine} rows={3} height={96} /> : open.length ? open.map(row) : <Empty icon={GraduationCap} title={t('allClear')} help={t('allClearHelp')} />}</Section>
      {coming.length > 0 && (
        <Section title={t('sessions')}>
          {coming.map((s) => (
            <Card key={s.id} onPress={() => go.navigate('Session', { id: s.id })} style={{ gap: 6 }}>
              <Row gap={8}>
                <CalendarClock size={18} color={theme.c.accentText} />
                <Txt size="label" weight={600} color={s.status === 'signing' ? 'good' : 'accentText'}>
                  {s.status === 'signing' ? t('whenNow') : momentText(s.startsAt, lang, timeZone)}
                </Txt>
              </Row>
              <Txt weight={600}>{name(s.course.name)}</Txt>
              <Txt size="meta" color="muted">
                {name(s.place)}
              </Txt>
            </Card>
          ))}
        </Section>
      )}
      {done.length > 0 && <Section title={t('certificates')}>{done.map(row)}</Section>}
    </>
  );
}
