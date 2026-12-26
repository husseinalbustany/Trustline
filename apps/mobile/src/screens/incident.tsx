import { Camera, Lock, MessageSquare, OctagonAlert, Play, Send, SquareCheckBig, Undo2, Users, type LucideIcon } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { Image, View } from 'react-native';
import type { AssignableUser, AttachmentList, HarmLevel, Incident, IncidentEvent, OrgUnit, StatusMove } from '../api/types';
import { agoText, initials, momentText } from '../lib/format';
import { deadlineOf, harmTone, isSerious, stagesOf, statusWord } from '../lib/incident';
import { device } from '../native/device';
import { useGo, useParams } from '../nav';
import { useApp, useData } from '../state/app';
import type { Tone } from '../theme';
import { times, wordFor, type WordKey } from '../words';
import { Avatar, Button, Card, Field, IconButton, Pill, Row, Section, Txt } from '../ui/base';
import { Choice, Facts, Picker, Toggle } from '../ui/form';
import { Node } from '../ui/line';
import { useRings } from '../ui/rings';
import { Pending, Screen } from '../ui/screen';
import { useSheet } from '../ui/sheet';

/** A longer account is a page's text, not its title: the start stands on top, the whole of it below. */
const LONG = 200;
const harms: HarmLevel[] = ['none', 'mild', 'moderate', 'severe', 'death'];

/** One incident, whole: where it stands on its line, what was said, and everything that happened to it since. */
export function IncidentScreen() {
  const { id } = useParams<'Incident'>();
  const { t, theme, name, lang, timeZone, send, say, sayError, has } = useApp();
  const go = useGo();
  const sheet = useSheet();
  const rings = useRings();
  const { upload } = useUpload();
  const page = useData<Incident>(`/incidents/${id}`);
  const i = page.data;
  const full = i?.access === 'full';
  const files = useData<AttachmentList>(full ? `/attachments?recordType=incident&recordId=${id}` : null);
  const actions = useData<{ items: { id: string; reference: string; title: Record<string, string>; status: string; overdue: boolean }[] }>(full ? `/incidents/${id}/actions` : null);

  if (!i)
    return (
      <Screen back>
        <Pending of={page} rows={4} height={120} />
      </Screen>
    );

  const long = i.description.length > LONG + 40;
  const line = stagesOf(i, t);
  const due = deadlineOf(i);
  const main = mainMove(i);
  const others = i.moves.filter((m) => m !== main);
  const move = (m: StatusMove) => sheet.open(wordFor(t, 'move_', m.kind, 'ev_changed'), (close) => <MoveSheet i={i} move={m} close={close} />);
  const triage = () => sheet.open(t('triage'), (close) => <TriageSheet i={i} close={close} />);
  const needsTriage = i.canRetriage && i.status === 'new';

  const addPhoto = async () => {
    const photo = await device.photo('camera').catch(() => null);
    if (!photo) return;
    try {
      await photoUp(photo);
    } catch (err) {
      sayError(err);
    }
  };
  const photoUp = (photo: { uri: string; name: string }) => upload(`/attachments?recordType=incident&recordId=${id}&purpose=evidence`, photo);

  return (
    <Screen
      back
      eyebrow={i.reference}
      refresh={page.reload}
      deck={
        <Txt size="title" header color="deckFg">
          {long ? `${i.description.slice(0, LONG).replace(/\s+\S*$/, '')}…` : i.description}
        </Txt>
      }
      head={{
        ring: rings.stages({ at: line.at, of: line.stages.length, due: due?.due, mine: needsTriage || !!main }),
        title: statusWord(i, t),
        lines: [
          t('stageOf', { n: line.at + 1, of: line.stages.length }),
          due && t(due.kind === 'triage' ? (due.late ? 'triageLate' : 'triageDue') : due.late ? 'closeLate' : 'closeDue', { when: agoText(due.due, lang) }),
          !due && !line.ended && t('nextStage', { stage: line.stages[line.at + 1].label }),
        ],
      }}
      footer={
        needsTriage ? (
          <Button title={t('triage')} icon={SquareCheckBig} onPress={triage} />
        ) : main ? (
          <Row gap={10}>
            {others.length > 0 && <Button kind="secondary" title="•••" onPress={() => sheet.open(statusWord(i, t), (close) => <MoreMoves moves={others} pick={(m) => (close(), setTimeout(() => move(m), 230))} />)} style={{ minWidth: 56 }} />}
            <View style={{ flex: 1 }}>
              <Button title={wordFor(t, 'move_', main.kind, 'ev_changed')} icon={iconOf[main.kind]} onPress={() => move(main)} />
            </View>
          </Row>
        ) : i.status === 'awaiting_sign_off' && full ? (
          <Row gap={10}>
            <Users size={20} color={theme.c.info} />
            <Txt size="label" color="info" style={{ flex: 1 }}>
              {t('waitingSecond')}
            </Txt>
          </Row>
        ) : undefined
      }
    >
      <Row gap={8} style={{ flexWrap: 'wrap' }}>
        {i.isSentinel && (
          <Pill tone="critical" icon={OctagonAlert}>
            {t('sentinel')}
          </Pill>
        )}
        <Pill tone={i.type === 'incident' ? harmTone(i.harmLevel) : 'neutral'} icon={i.type === 'incident' && isSerious(i) ? OctagonAlert : undefined}>
          {i.type === 'incident' ? t(`harm_${i.harmLevel}`) : t(`type_${i.type}`)}
        </Pill>
      </Row>

      {i.closureSummary && (
        <Card style={{ gap: 6, borderColor: theme.c.accent, borderWidth: 1 }}>
          <Txt size="meta" weight={600} color="accentText">
            {t(i.status === 'awaiting_sign_off' ? 'proposedSummary' : 'closureSummary')}
          </Txt>
          <Txt>{i.closureSummary}</Txt>
          {i.closureRequestedBy && (
            <Txt size="meta" color="muted">
              {name(i.closureRequestedBy.name)}
              {i.closureRequestedAt ? ` · ${momentText(i.closureRequestedAt, lang, timeZone)}` : ''}
            </Txt>
          )}
        </Card>
      )}

      <Card pad={18}>
        <Facts
          rows={[
            long ? [t('whatHappened'), i.description] : null,
            i.immediateAction ? [t('doneAtOnce'), i.immediateAction] : null,
            [t('where'), name(i.orgUnit.name)],
            [t('when'), momentText(i.occurredAt, lang, timeZone)],
            [t('category'), name(i.category.name)],
            full ? [t('reportedBy'), i.reporterShown ? (i.reporter ? name(i.reporter.name) : t('anonymousWord')) : t('reporterHidden')] : null,
            [t('handling'), i.ownerUnit ? name(i.ownerUnit.name) : t('nobodyYet')],
            full ? [t('assignedTo'), i.assignedTo ? name(i.assignedTo.name) : t('nobodyYet')] : null,
          ]}
        />
      </Card>

      {files.data && (files.data.items.some((f) => !f.removed) || files.data.canAdd) && (
        <Section title={t('photos')}>
          <Row gap={10} style={{ flexWrap: 'wrap' }}>
            {files.data.items
              .filter((f) => !f.removed)
              .map((f) => (
                <FileTile key={f.id} id={f.id} name={f.fileName} image={f.contentType.startsWith('image/')} />
              ))}
            {files.data.canAdd && <Button kind="secondary" small icon={Camera} title={t('addPhoto')} onPress={() => void addPhoto()} />}
          </Row>
        </Section>
      )}

      {has('actions') && !!actions.data?.items.length && (
        <Section title={t('actionsArising')}>
          {actions.data.items.map((a) => (
            <Card key={a.id} onPress={() => go.navigate('Action', { id: a.id })} style={{ gap: 6 }}>
              <Txt weight={600}>{name(a.title)}</Txt>
              <Row gap={8}>
                <Pill tone={a.overdue ? 'danger' : 'neutral'}>{a.overdue ? t('overdue') : wordFor(t, 'act_', a.status, 'act_open')}</Pill>
                <Txt size="meta" color="muted">
                  {a.reference}
                </Txt>
              </Row>
            </Card>
          ))}
        </Section>
      )}

      <Section title={t('history')}>
        <View style={{ marginTop: -14 }}>
          {[...i.events].reverse().map((e, n, all) => (
            <EventRow key={e.id} e={e} i={i} first={n === 0} last={n === all.length - 1} since={all[n + 1]?.occurredAt} />
          ))}
        </View>
      </Section>

      <Comments i={i} post={(body, visibility) => send(`/incidents/${i.id}/comments`, { body: { body, visibility } }).then(() => say(t('ev_commented')), (err) => { sayError(err); throw err; })} />
    </Screen>
  );
}

function useUpload() {
  const { store, uploadPhoto } = useApp();
  return { upload: (path: string, photo: { uri: string; name: string }) => uploadPhoto(path, photo).then(() => store.changed()) };
}

const iconOf: Record<string, LucideIcon> = { start: Play, close: SquareCheckBig, request_sign_off: Send, sign_off: SquareCheckBig, send_back: Undo2, withdraw: Undo2, reopen: Undo2, reject: Undo2 };
/** The next step on the line, before the ways off it. */
const order = ['sign_off', 'start', 'request_sign_off', 'close'];
const mainMove = (i: Incident) => order.map((k) => i.moves.find((m) => m.kind === k)).find(Boolean) ?? i.moves[0];

function MoreMoves({ moves, pick }: { moves: StatusMove[]; pick: (m: StatusMove) => void }) {
  const { t } = useApp();
  return (
    <View style={{ gap: 10 }}>
      {moves.map((m) => (
        <Button key={m.kind} kind="secondary" icon={iconOf[m.kind]} title={wordFor(t, 'move_', m.kind, 'ev_changed')} onPress={() => pick(m)} />
      ))}
    </View>
  );
}

function MoveSheet({ i, move, close }: { i: Incident; move: StatusMove; close: () => void }) {
  const { t, send, say, sayError } = useApp();
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const inward = ['send_back', 'withdraw'].includes(move.kind);
  return (
    <>
      {move.kind === 'sign_off' && i.closureSummary && (
        <Card style={{ gap: 4 }}>
          <Txt size="meta" weight={600} color="muted">
            {t('proposedSummary')}
          </Txt>
          <Txt>{i.closureSummary}</Txt>
        </Card>
      )}
      <Field label={wordFor(t, 'note_', move.kind, 'note_start')} help={`${inward ? '' : `${t('reporterReads')} `}${t('noPersonal')}`} multiline value={note} onChangeText={setNote} maxLength={2000} />
      <Button
        title={wordFor(t, 'move_', move.kind, 'confirm')}
        busy={busy}
        disabled={move.noteRequired && !note.trim()}
        kind={move.kind === 'reject' ? 'danger' : 'primary'}
        onPress={async () => {
          setBusy(true);
          try {
            await send(`/incidents/${i.id}/status`, { body: { to: move.to, kind: move.kind, ...(note.trim() && { note: note.trim() }), revision: i.revision } });
            close();
            say(t(move.kind === 'sign_off' ? 'signedOffDone' : 'statusChanged'));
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

function TriageSheet({ i, close }: { i: Incident; close: () => void }) {
  const { t, name, send, say, sayError } = useApp();
  const units = useData<OrgUnit[]>('/org-units').data ?? [];
  const people = useData<AssignableUser[]>('/incidents/assignable-users').data ?? [];
  const harmful = i.type === 'incident';
  const [harm, setHarm] = useState<HarmLevel>(i.harmLevel);
  const [sentinel, setSentinel] = useState(i.isSentinel);
  const [unit, setUnit] = useState(i.ownerUnit?.id ?? i.orgUnit.id);
  const [person, setPerson] = useState<string | null>(i.assignedTo?.id ?? null);
  const [busy, setBusy] = useState(false);
  const grave = harm === 'severe' || harm === 'death';
  return (
    <>
      <Txt size="label" weight={400} color="muted">
        {t('triageHelp')}
      </Txt>
      {harmful && <Choice label={t('harmLevel')} value={harm} onChange={setHarm} options={harms.map((h) => ({ value: h, label: t(`harm_${h}`), help: t(`harmHelp_${h}`) }))} />}
      {harmful && grave && <Toggle label={t('sentinelAsk')} help={t('sentinelHelp')} value={sentinel} onChange={setSentinel} />}
      <Picker label={t('handling')} value={unit} onChange={(v) => v && setUnit(v)} options={units.filter((u) => u.active).map((u) => ({ value: u.id, label: name(u.name) }))} />
      <Picker label={`${t('assignedTo')} (${t('optional')})`} value={person} onChange={setPerson} none={t('nobodyYet')} options={people.map((p) => ({ value: p.id, label: name(p.name) }))} />
      <Button
        title={t('saveTriage')}
        busy={busy}
        onPress={async () => {
          setBusy(true);
          try {
            await send(`/incidents/${i.id}/triage`, { body: { harmLevel: harmful ? harm : 'none', isSentinel: harmful && grave && sentinel, ownerUnitId: unit, assignedTo: person, revision: i.revision } });
            close();
            say(t('triageSaved'));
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

const eventLook: Record<string, [WordKey, Tone]> = {
  reported: ['ev_reported', 'info'],
  triaged: ['ev_triaged', 'info'],
  assigned: ['ev_assigned', 'info'],
  sign_off_requested: ['ev_sign_off_requested', 'info'],
  signed_off: ['ev_signed_off', 'good'],
  sent_back: ['ev_sent_back', 'warn'],
  closed: ['ev_closed', 'good'],
  rejected: ['ev_rejected', 'neutral'],
  reopened: ['ev_reopened', 'warn'],
  commented: ['ev_commented', 'neutral'],
};

/** One thing that happened. The line down to the one before it is longer where more time went by, and says how much. */
function EventRow({ e, i, first, last, since }: { e: IncidentEvent; i: Incident; first: boolean; last: boolean; since?: string }) {
  const { t, name, lang, timeZone } = useApp();
  const [word, tone] = e.kind === 'status_changed' ? ([e.toStatus === 'in_progress' ? 'ev_started' : 'ev_changed', 'info'] as [WordKey, Tone]) : (eventLook[e.kind] ?? ['ev_other', 'neutral']);
  const who = e.actor ? name(e.actor.name) : t(e.byReporter ? 'theReporter' : 'someone');
  const details = e.details as { note?: string | null; ownerUnitId?: string; assignedTo?: string | null } | null;
  const to = e.kind === 'assigned' && details ? [details.ownerUnitId && name(i.units[details.ownerUnitId]), details.assignedTo && name(i.people[details.assignedTo])].filter(Boolean).join(' · ') : null;
  const days = since ? (new Date(e.occurredAt).getTime() - new Date(since).getTime()) / 86_400_000 : 0;
  return (
    <Node tone={tone} first={first} last={last} size={18} solid gap={days >= 1 ? 14 + Math.min(30, days * 5) : 16}>
      <View style={{ paddingTop: 12, gap: 2 }}>
        <Txt weight={600}>{t(word)}</Txt>
        {to ? <Txt size="label" weight={400}>{to}</Txt> : null}
        {details?.note ? <Txt size="label" weight={400}>{details.note}</Txt> : null}
        <Txt size="meta" color="muted">
          {who} · {momentText(e.occurredAt, lang, timeZone)}
        </Txt>
        {days >= 1 && (
          <Txt size="meta" weight={600} color="accentText" style={{ marginTop: 10 + Math.min(20, days * 3) }}>
            {t('later', { time: times[lang].count(Math.floor(days), 'day') })}
          </Txt>
        )}
      </View>
    </Node>
  );
}

function Comments({ i, post }: { i: Incident; post: (body: string, visibility: 'everyone' | 'internal') => Promise<void> }) {
  const { t, theme, name, lang, session } = useApp();
  const full = i.access === 'full';
  const [text, setText] = useState('');
  const [internal, setInternal] = useState(full);
  const [busy, setBusy] = useState(false);
  return (
    <Section title={t('comments')}>
      {i.comments.length === 0 && (
        <Txt size="label" weight={400} color="muted">
          {t('noComments')}
        </Txt>
      )}
      {i.comments.map((c) => {
        const who = c.author ? name(c.author.name) : t(c.byReporter ? 'theReporter' : 'someone');
        const own = c.author?.id === session!.user.id;
        return (
          <Row key={c.id} gap={10} style={{ alignItems: 'flex-end', flexDirection: own ? 'row-reverse' : 'row' }}>
            <Avatar size={32} text={c.author ? initials(who) : '–'} />
            <View style={{ flexShrink: 1, maxWidth: '82%', gap: 4, backgroundColor: own ? theme.c.accentSoft : theme.c.panel, borderRadius: 18, borderBottomStartRadius: own ? 18 : 5, borderBottomEndRadius: own ? 5 : 18, paddingHorizontal: 14, paddingVertical: 11, borderWidth: 1, borderColor: own ? theme.c.accentSoft : theme.c.line }}>
              <Txt>{c.body}</Txt>
              <Row gap={6} style={{ flexWrap: 'wrap' }}>
                <Txt size="meta" color="muted">
                  {who} · {agoText(c.createdAt, lang)}
                </Txt>
                {c.visibility === 'internal' && (
                  <Row gap={3}>
                    <Lock size={12} color={theme.c.muted} />
                    <Txt size="meta" color="muted">
                      {t('internal')}
                    </Txt>
                  </Row>
                )}
              </Row>
            </View>
          </Row>
        );
      })}
      {i.status !== 'duplicate' && (
        <View style={{ gap: 12, marginTop: 4 }}>
          <Field
            label={t('addComment')}
            help={t('noPersonal')}
            multiline
            style={{ minHeight: 64 }}
            value={text}
            onChangeText={setText}
            maxLength={2000}
            trailing={
              <IconButton
                icon={busy ? MessageSquare : Send}
                label={t('send')}
                color={text.trim() ? theme.c.accentText : theme.c.subtle}
                onPress={() => {
                  if (!text.trim() || busy) return;
                  setBusy(true);
                  post(text.trim(), full && internal ? 'internal' : 'everyone').then(() => setText(''), () => {}).finally(() => setBusy(false));
                }}
              />
            }
          />
          {full && <Toggle label={t('internal')} help={t(internal ? 'internalHelp' : 'everyoneHelp')} value={internal} onChange={setInternal} />}
        </View>
      )}
    </Section>
  );
}

function FileTile({ id, name, image }: { id: string; name: string; image: boolean }) {
  const { theme, picture } = useApp();
  const [uri, setUri] = useState<string | null>(null);
  useEffect(() => {
    let on = true;
    if (image) picture(id).then((found) => on && setUri(found), () => {});
    return () => {
      on = false;
    };
  }, [id, image, picture]);
  return uri ? (
    <Image accessibilityLabel={name} source={{ uri }} style={{ width: 104, height: 104, borderRadius: theme.radius.control, backgroundColor: theme.c.sunken }} />
  ) : (
    <View style={{ width: 104, height: 104, borderRadius: theme.radius.control, backgroundColor: theme.c.sunken, padding: 10, justifyContent: 'flex-end' }}>
      <Txt size="meta" lines={3}>
        {name}
      </Txt>
    </View>
  );
}
