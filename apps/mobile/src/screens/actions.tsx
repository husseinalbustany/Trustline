import { CircleCheck, CircleX, ListChecks, Play, SearchCheck } from 'lucide-react-native';
import { useRings } from '../ui/rings';
import { useState } from 'react';
import { View } from 'react-native';
import type { ActionDetail, ActionList, ActionListItem } from '../api/types';
import { dayOf, momentText } from '../lib/format';
import { screenFor, useGo, useOpen, useParams } from '../nav';
import { useApp, useData } from '../state/app';
import type { Tone } from '../theme';
import { wordFor, type T } from '../words';
import { Button, Card, Field, Pill, Row, Txt } from '../ui/base';
import { Choice, Facts } from '../ui/form';
import { Empty, Pending, Screen } from '../ui/screen';
import { useSheet } from '../ui/sheet';
import { useDayWord } from '../ui/words';

const stateOf = (a: Pick<ActionListItem, 'status' | 'overdue' | 'awaitingCheck' | 'effectiveness'>, t: T): [Tone, string] =>
  a.effectiveness === 'not_effective' ? ['danger', t('act_notEffective')] : a.overdue ? ['danger', t('overdue')] : a.awaitingCheck ? ['warn', t('act_awaiting')] : [a.status === 'verified' || a.status === 'completed' ? 'good' : a.status === 'in_progress' ? 'info' : 'neutral', wordFor(t, 'act_', a.status, 'act_open')];

export function Actions() {
  const { t } = useApp();
  const list = useData<ActionList>('/actions?view=mine&pageSize=50');
  return (
    <Screen back title={t('myActions')} refresh={list.reload}>
      {!list.data ? <Pending of={list} rows={4} height={100} /> : list.data.items.length ? <View style={{ gap: 12 }}>{list.data.items.map((a) => <ActionCard key={a.id} a={a} />)}</View> : <Empty icon={ListChecks} title={t('noActions')} help={t('allClearHelp')} />}
    </Screen>
  );
}

function ActionCard({ a }: { a: ActionListItem }) {
  const { t, name, timeZone } = useApp();
  const go = useGo();
  const dayWord = useDayWord();
  const [tone, word] = stateOf(a, t);
  return (
    <Card onPress={() => go.navigate('Action', { id: a.id })} style={{ gap: 8 }}>
      <Txt weight={600} lines={3}>
        {name(a.title)}
      </Txt>
      <Row gap={8} style={{ flexWrap: 'wrap' }}>
        <Pill tone={tone}>{word}</Pill>
        <Txt size="meta" color="muted">
          {[a.reference, t('due', { date: dayWord(a.dueOn, dayOf(new Date(), timeZone)) })].join(' · ')}
        </Txt>
      </Row>
    </Card>
  );
}

/** An action, from open to checked, and the one thing its owner or its checker can do next. */
export function ActionScreen() {
  const { id } = useParams<'Action'>();
  const { t, name, lang, timeZone, session, send, say, sayError } = useApp();
  const open = useOpen();
  const sheet = useSheet();
  const dayWord = useDayWord();
  const rings = useRings();
  const [busy, setBusy] = useState(false);
  const page = useData<ActionDetail>(`/actions/${id}`);
  const a = page.data;
  if (!a)
    return (
      <Screen back>
        <Pending of={page} rows={4} height={110} />
      </Screen>
    );
  const [tone, word] = stateOf(a, t);
  const checked = a.checkRequired || a.awaitingCheck || a.status === 'verified';
  const stages = [
    { key: 'open', label: t('act_open') },
    { key: 'in_progress', label: t('act_in_progress') },
    { key: 'completed', label: t('act_completed') },
    ...(checked ? [{ key: 'verified', label: t('checkedShort') }] : []),
  ];
  const at = Math.max(0, stages.findIndex((s) => s.key === a.status));
  const running = a.status === 'open' || a.status === 'in_progress';
  const mine = a.ownerId === session!.user.id;
  const canDo = a.moves.includes('complete');
  const start = async () => {
    setBusy(true);
    try {
      await send(`/actions/${id}`, { method: 'PATCH', body: { revision: a.revision, status: 'in_progress' } });
      say(t('actionStarted'));
    } catch (err) {
      sayError(err);
    } finally {
      setBusy(false);
    }
  };
  const target = a.source ? screenFor(`/${{ incident: 'incidents', risk: 'risks' }[a.source.type as string] ?? '-'}/${a.source.id}`) : null;
  return (
    <Screen
      back
      eyebrow={a.reference}
      refresh={page.reload}
      deck={
        <Txt size="title" header color="deckFg">
          {name(a.title)}
        </Txt>
      }
      head={
        a.status === 'cancelled'
          ? undefined
          : {
              ring: running ? rings.time({ from: a.createdAt, due: a.dueOn, mine: canDo }) : at === stages.length - 1 ? rings.done : rings.stages({ at, of: stages.length, mine: a.moves.includes('verify') }),
              title: word,
              lines: [t('stageOf', { n: at + 1, of: stages.length }), running && t(a.overdue ? 'wasDue' : 'due', { date: dayWord(a.dueOn, dayOf(new Date(), timeZone)) })],
            }
      }
      footer={
        canDo ? (
          <Row gap={10}>
            {a.status === 'open' && a.editable && <Button kind="secondary" icon={Play} title={t('startAction')} busy={busy} onPress={() => void start()} />}
            <View style={{ flex: 1 }}>
              <Button icon={CircleCheck} title={t('completeAction')} onPress={() => sheet.open(t('completeAction'), (close) => <CompleteSheet a={a} close={close} />)} />
            </View>
          </Row>
        ) : a.moves.includes('verify') ? (
          <Button icon={SearchCheck} title={t('verifyAsk')} onPress={() => sheet.open(t('verifyAsk'), (close) => <VerifySheet a={a} close={close} />)} />
        ) : undefined
      }
    >
      <Row gap={8} style={{ flexWrap: 'wrap' }}>
        {a.status === 'cancelled' && <Pill tone={tone}>{word}</Pill>}
        <Pill tone={a.strength === 'weaker' ? 'warn' : 'neutral'}>{t(`strength_${a.strength}`)}</Pill>
      </Row>
      {a.description && <Txt>{name(a.description)}</Txt>}
      <Card pad={18}>
        <Facts
          rows={[
            [t('owner'), mine ? `${name(session!.user.name)}` : name(a.people[a.ownerId])],
            a.orgUnitId ? [t('handling'), name(a.units[a.orgUnitId])] : null,
            a.source ? [t('comesFrom'), `${t(`src_${a.source.type}`)} ${a.source.reference}`] : null,
            a.completionNote ? [t('whatDone'), a.completionNote] : null,
            a.evidenceReference ? [t('evidenceWhere'), a.evidenceReference] : null,
            a.completedAt ? [t('act_completed'), momentText(a.completedAt, lang, timeZone)] : null,
            a.verificationNote ? [t('verifyNote'), a.verificationNote] : null,
          ]}
        />
      </Card>
      {target && <Button kind="secondary" title={`${t('open')} ${a.source!.reference}`} onPress={() => open(target)} />}
    </Screen>
  );
}

function CompleteSheet({ a, close }: { a: ActionDetail; close: () => void }) {
  const { t, send, say, sayError } = useApp();
  const [note, setNote] = useState('');
  const [where, setWhere] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <>
      <Field label={t('whatDone')} help={t('completeHelp')} multiline value={note} onChangeText={setNote} maxLength={2000} />
      <Field label={`${t('evidenceWhere')} (${t('optional')})`} value={where} onChangeText={setWhere} maxLength={200} />
      <Button
        title={t('completeAction')}
        busy={busy}
        disabled={!note.trim()}
        onPress={async () => {
          setBusy(true);
          try {
            await send(`/actions/${a.id}/complete`, { body: { revision: a.revision, note: note.trim(), ...(where.trim() && { evidenceReference: where.trim() }) } });
            close();
            say(t('actionDone'));
          } catch (err) {
            sayError(err);
          } finally {
            setBusy(false);
          }
        }}
      />
    </>
  );
}

function VerifySheet({ a, close }: { a: ActionDetail; close: () => void }) {
  const { t, send, say, sayError } = useApp();
  const [outcome, setOutcome] = useState<'effective' | 'not_effective' | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <>
      <Choice label={t('verifyAsk')} value={outcome} onChange={setOutcome} options={[{ value: 'effective', label: t('effective_yes'), icon: CircleCheck }, { value: 'not_effective', label: t('effective_no'), icon: CircleX }]} />
      {outcome === 'not_effective' && <Txt color="muted">{t('backToOwner')}</Txt>}
      <Field label={t('verifyNote')} multiline style={{ minHeight: 84 }} value={note} onChangeText={setNote} maxLength={2000} />
      <Button
        title={t('confirm')}
        busy={busy}
        disabled={!outcome || (outcome === 'not_effective' && !note.trim())}
        onPress={async () => {
          setBusy(true);
          try {
            await send(`/actions/${a.id}/verify`, { body: { revision: a.revision, outcome, ...(note.trim() && { note: note.trim() }), ...(outcome === 'not_effective' && { next: 'reopen' }) } });
            close();
            say(t('verified'));
          } catch (err) {
            sayError(err);
          } finally {
            setBusy(false);
          }
        }}
      />
    </>
  );
}
