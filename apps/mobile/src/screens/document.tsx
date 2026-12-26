import { BadgeCheck, Check, CircleDot, PenLine, Undo2, UserRound } from 'lucide-react-native';
import { useRings } from '../ui/rings';
import { useState } from 'react';
import { View } from 'react-native';
import type { DocumentVersion, PolicyDocument } from '../api/types';
import { dayText, momentText } from '../lib/format';
import { useGo, useParams } from '../nav';
import { useApp, useData } from '../state/app';
import { Button, Card, Field, Pill, Row, Section, Segments, Txt } from '../ui/base';
import { Node } from '../ui/line';
import { Prose } from '../ui/prose';
import { Pending, Screen } from '../ui/screen';
import { useSheet } from '../ui/sheet';
import { useSign } from '../ui/sign';
import { useDayWord } from '../ui/words';

/** The language a document is read in here: the reader's, or the first it was written in. */
const textIn = (v: DocumentVersion, lang: string) => ({ ...v.content[v.languages[0]], ...Object.fromEntries(Object.entries(v.content[lang] ?? {}).filter(([, text]) => text.trim())) });
const minutes = (v: DocumentVersion, lang: string) => Math.max(1, Math.round(Object.values(textIn(v, lang)).join(' ').split(/\s+/).length / 190));

/** A document in force, set for reading; its acknowledgement is offered once the end has been seen. */
export function DocumentScreen() {
  const { id } = useParams<'Document'>();
  const { t, name, lang, send } = useApp();
  const sign = useSign();
  const go = useGo();
  const dayWord = useDayWord();
  const rings = useRings();
  const [seen, setSeen] = useState(false);
  const page = useData<PolicyDocument>(`/policies/documents/${id}`);
  const d = page.data;
  const text = useData<DocumentVersion>(d?.published ? `/policies/documents/${id}/versions/${d.published.id}` : null);
  const v = text.data;
  const mine = d?.myAcknowledgement ?? null;
  const owed = !!mine && !mine.acknowledgedAt;
  if (!d)
    return (
      <Screen back>
        <Pending of={page} rows={4} height={120} />
      </Screen>
    );
  return (
    <Screen
      back
      eyebrow={d.number}
      title={name(d.title)}
      reading={!!v}
      onEnd={() => v && !seen && setSeen(true)}
      head={{
        ring: owed && mine.dueOn
          ? rings.time({ from: d.acknowledgementRoundOn ?? d.published?.effectiveOn, due: mine.dueOn, mine: true })
          : d.nextReviewOn && d.nextReviewOn >= d.today
            ? rings.time({ from: d.lastReviewedOn ?? d.published?.effectiveOn, due: d.nextReviewOn, mine: false, small: t('toReview') })
            : rings.done,
        title: owed ? t('toAcknowledge') : name(d.type.name),
        lines: [
          [owed && name(d.type.name), d.published && t('version', { n: d.published.version }), v && t('minutesRead', { n: minutes(v, lang) })].filter(Boolean).join(' · '),
          d.published?.effectiveOn && t('effective', { date: dayText(d.published.effectiveOn, lang, d.today) }),
        ],
      }}
      footer={
        owed && v ? (
          seen ? (
            <Button
              title={t('acknowledge')}
              icon={PenLine}
              onPress={() =>
                sign({
                  title: t('signTitle'),
                  says: `${t('understood')} ${t('signDocument', { number: d.number, version: v.version })}`,
                  confirm: t('acknowledge'),
                  submit: (password) => send(`/policies/documents/${id}/versions/${v.id}/acknowledge`, { body: { password } }),
                  done: t('acknowledged'),
                  after: () => go.goBack(),
                })
              }
            />
          ) : (
            <Button title={t('readToEnd')} disabled onPress={() => {}} />
          )
        ) : undefined
      }
    >
      {mine && (
        <View style={{ marginBottom: -6 }}>
          {mine.acknowledgedAt ? (
            <Pill tone="good" icon={Check}>
              {t('acknowledgedOn', { date: dayText(mine.acknowledgedAt.slice(0, 10), lang, d.today) })}
            </Pill>
          ) : (
            mine.dueOn && <Pill tone={mine.overdue ? 'danger' : 'info'}>{t(mine.overdue ? 'wasDue' : 'due', { date: dayWord(mine.dueOn, d.today) })}</Pill>
          )}
        </View>
      )}
      {!d.published ? <Txt color="muted">{t('notOpenHere')}</Txt> : !v ? <Pending of={text} rows={4} height={110} /> : <Sections v={v} />}
    </Screen>
  );
}

function Sections({ v }: { v: DocumentVersion }) {
  const { name, lang } = useApp();
  const text = textIn(v, lang);
  return (
    <>
      {v.sections
        .filter((s) => text[s.key]?.trim())
        .map((s) => (
          <View key={s.key} style={{ gap: 10 }}>
            <Txt size="section" header>
              {name(s.name)}
            </Txt>
            <Prose text={text[s.key]} />
          </View>
        ))}
    </>
  );
}

/** A version waiting for this person's decision: what changed first, then the whole text, then sign or return. */
export function Approval() {
  const { id, versionId, kind } = useParams<'Approval'>();
  const { t, name, lang, theme, timeZone, send, say, sayError } = useApp();
  const go = useGo();
  const sign = useSign();
  const sheet = useSheet();
  const dayWord = useDayWord();
  const page = useData<DocumentVersion>(`/policies/documents/${id}/versions/${versionId}`);
  const v = page.data;
  const [tab, setTab] = useState<'changes' | 'text'>('changes');
  if (!v)
    return (
      <Screen back>
        <Pending of={page} rows={4} height={120} />
      </Screen>
    );
  const changed = (v.comparison ?? []).filter((c) => c.changed);
  const compared = v.comparison !== null;
  const path = `/policies/documents/${id}/versions/${versionId}`;
  const approve = kind === 'approve';
  return (
    <Screen
      back
      eyebrow={v.number}
      title={name(v.title)}
      refresh={page.reload}
      deck={
        <Txt size="label" weight={400} color="deckMuted">
          {[t('version', { n: v.version }), v.preparedBy ? t('preparedBy', { name: name(v.preparedBy.name) }) : ''].filter(Boolean).join(' · ')}
        </Txt>
      }
      footer={
        v.myStep ? (
          <Row gap={10}>
            <Button
              kind="secondary"
              icon={Undo2}
              title={t('returnIt')}
              onPress={() =>
                sheet.open(t('returnIt'), (close) => (
                  <ReturnSheet
                    submit={async (comment) => {
                      try {
                        await send(`${path}/return`, { body: { comment, revision: v.revision } });
                        close();
                        say(t('returned'));
                        go.goBack();
                      } catch (err) {
                        sayError(err);
                      }
                    }}
                  />
                ))
              }
            />
            <View style={{ flex: 1 }}>
              <Button
                icon={PenLine}
                title={t(approve ? 'approve' : 'confirmReview')}
                onPress={() =>
                  sign({
                    title: t('signTitle'),
                    says: t(approve ? 'signApprove' : 'signReview', { number: v.number, version: v.version }),
                    confirm: t(approve ? 'approve' : 'confirmReview'),
                    comment: { label: t('note_start') },
                    submit: (password, comment) => send(`${path}/approve`, { body: { password, ...(comment && { comment }), revision: v.revision } }),
                    done: t(approve ? 'approved' : 'reviewSigned'),
                    after: () => go.goBack(),
                  })
                }
              />
            </View>
          </Row>
        ) : undefined
      }
    >
      {v.myStep?.dueAt && <Pill tone="info">{t('due', { date: dayWord(v.myStep.dueAt.slice(0, 10), v.today) })}</Pill>}
      {v.changeSummary && (
        <Card style={{ borderColor: theme.c.accent, borderWidth: 1, gap: 5 }}>
          <Txt size="meta" weight={600} color="accentText">
            {t('changes')}
          </Txt>
          <Txt>{name(v.changeSummary)}</Txt>
        </Card>
      )}
      {compared && <Segments value={tab} onChange={setTab} options={[{ value: 'changes', label: t('changes') }, { value: 'text', label: t('fullText') }]} />}
      {tab === 'changes' && compared ? (
        changed.length ? (
          changed.map((c) => {
            const lines = (c.locales[lang] ?? c.locales[v.languages[0]] ?? Object.values(c.locales)[0])?.lines ?? [];
            return (
              <View key={c.key} style={{ gap: 10 }}>
                <Txt size="section" header>
                  {name(c.name)}
                </Txt>
                <Card pad={0} style={{ overflow: 'hidden' }}>
                  {lines
                    .filter((l) => l.text.trim())
                    .map((l, n) => {
                      const on = l.op !== 'same';
                      const added = l.op === 'added';
                      return (
                        <View key={n} accessible accessibilityLabel={`${on ? `${t(added ? 'added' : 'removed')}: ` : ''}${l.text}`} style={{ flexDirection: 'row', gap: 10, paddingHorizontal: 14, paddingVertical: 9, backgroundColor: on ? (added ? theme.c.goodSoft : theme.c.dangerSoft) : 'transparent' }}>
                          <Txt weight={700} color={on ? (added ? 'good' : 'danger') : 'subtle'} style={{ width: 14 }} center>
                            {on ? (added ? '+' : '−') : ''}
                          </Txt>
                          <Txt size="label" weight={400} color={on ? 'foreground' : 'muted'} style={[{ flex: 1 }, l.op === 'removed' && { textDecorationLine: 'line-through' }]}>
                            {l.text.replace(/^[-•]\s+/, '')}
                          </Txt>
                        </View>
                      );
                    })}
                </Card>
              </View>
            );
          })
        ) : (
          <Txt color="muted">{t('noChange')}</Txt>
        )
      ) : (
        <Sections v={v} />
      )}
      {v.run && (
        <Section title={t('routeTitle')}>
          <View style={{ marginTop: -12 }}>
            {v.run.steps.map((s, n, all) => {
              const who = s.decidedBy ? name(s.decidedBy.name) : name(s.assignee.type === 'user' ? s.assignee.user?.name : s.assignee.role.name) || t('someone');
              return (
                <Node key={s.position} icon={s.status === 'approved' ? BadgeCheck : s.status === 'pending' ? CircleDot : UserRound} tone={s.status === 'approved' ? 'good' : s.status === 'pending' ? 'info' : 'neutral'} first={n === 0} last={n === all.length - 1}>
                  <View style={{ paddingTop: 16, gap: 1 }}>
                    <Txt weight={600}>{who}</Txt>
                    <Txt size="meta" color="muted">
                      {[t(s.kind === 'approve' ? 'stepApprove' : 'stepReview'), s.decidedAt ? momentText(s.decidedAt, lang, timeZone) : ''].filter(Boolean).join(' · ')}
                    </Txt>
                  </View>
                </Node>
              );
            })}
          </View>
        </Section>
      )}
    </Screen>
  );
}

function ReturnSheet({ submit }: { submit: (comment: string) => Promise<void> }) {
  const { t } = useApp();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <>
      <Field label={t('returnWhy')} multiline value={text} onChangeText={setText} maxLength={2000} />
      <Button title={t('returnIt')} busy={busy} disabled={!text.trim()} onPress={() => { setBusy(true); void submit(text.trim()).finally(() => setBusy(false)); }} />
    </>
  );
}
