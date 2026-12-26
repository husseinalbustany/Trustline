import { CameraView, useCameraPermissions } from 'expo-camera';
import { Award, CalendarClock, Check, CircleX, ListChecks, MapPin, PenLine, QrCode, UserRound } from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ApiError } from '../api/client';
import type { Assignment, Attempt, AttemptResult, Course, QuizState, TrainingSession } from '../api/types';
import { isPreview, sampleCode } from '../config';
import { countRing, stagesRing } from '../lib/ring';
import { dayOf, dayText, momentText, numberText, timeText } from '../lib/format';
import { device } from '../native/device';
import { useGo, useParams } from '../nav';
import { useApp, useData } from '../state/app';
import { Button, Card, Press, Row, Txt, useBottom } from '../ui/base';
import { Facts } from '../ui/form';
import { Prose } from '../ui/prose';
import { Empty, Pending, Screen } from '../ui/screen';
import { useRings } from '../ui/rings';
import { useSign } from '../ui/sign';
import { useDayWord } from '../ui/words';

function useComplete(id: string, title: string, after?: () => void) {
  const { t, send } = useApp();
  const sign = useSign();
  return () =>
    sign({ title: t('signTitle'), says: t('signCourse', { name: title }), confirm: t('completeCourse'), submit: (password) => send(`/training/courses/${id}/complete`, { body: { password } }), done: t('courseDone'), after });
}

/** One course: read it, take its quiz, sign that it is done; or, for a classroom one, where to go. */
export function CourseScreen() {
  const { id } = useParams<'Course'>();
  const { t, name, lang } = useApp();
  const go = useGo();
  const dayWord = useDayWord();
  const rings = useRings();
  const [seen, setSeen] = useState(false);
  const page = useData<Course>(`/training/courses/${id}`);
  const mine = useData<{ today: string; items: Assignment[] }>('/training/me');
  const quiz = useData<QuizState>(`/training/courses/${id}/quiz`);
  const c = page.data;
  const complete = useComplete(id, c ? name(c.name) : '', () => go.goBack());
  if (!c)
    return (
      <Screen back>
        <Pending of={page} rows={4} height={110} />
      </Screen>
    );
  const task = mine.data?.items.find((x) => x.course.id === id && x.state !== 'withdrawn');
  const open = !!task && task.state !== 'completed';
  const online = c.delivery === 'online' || c.delivery === 'blended';
  const q = quiz.data?.published;
  const passed = !!quiz.data?.mine?.passed;
  const v = c.published;
  const left = quiz.data?.mine?.left ?? 0;
  return (
    <Screen
      back
      eyebrow={c.code}
      title={name(c.name)}
      reading
      onEnd={() => !seen && setSeen(true)}
      head={{
        ring: open ? rings.time({ from: task.assignedAt, due: task.dueOn, mine: true }) : rings.done,
        title: open ? t(task.state === 'due' ? 'due' : 'wasDue', { date: dayWord(task.dueOn, mine.data!.today) }) : t(task ? 'tr_completed' : `dl_${c.delivery}`),
        lines: [[t(`dl_${c.delivery}`), t('minutes', { n: c.durationMinutes })].join(' · '), task?.completedAt && dayText(task.completedAt.slice(0, 10), lang, mine.data!.today)],
      }}
      footer={
        !open ? undefined : !online ? (
          <>
            <Txt size="meta" color="muted" center>
              {t('classroomHelp')}
            </Txt>
            <Button icon={QrCode} title={t('scan')} onPress={() => go.navigate('Scan')} />
          </>
        ) : q && !passed ? (
          <>
            <Txt size="meta" color="muted" center>
              {t('quizRules', { n: q.questionsPerAttempt ?? q.questionCount, mark: q.passMark, left })}
            </Txt>
            <Button icon={ListChecks} title={t('startQuiz')} disabled={left < 1} onPress={() => go.navigate('Quiz', { id })} />
          </>
        ) : (
          <Button icon={PenLine} title={seen || passed ? t('completeCourse') : t('readToEnd')} disabled={!seen && !passed} onPress={complete} />
        )
      }
    >
      {c.description && <Txt color="muted">{name(c.description)}</Txt>}
      {(v?.content ?? []).map((part, n) => (
        <View key={n} style={{ gap: 10 }}>
          {part.heading && (
            <Txt size="section" header>
              {name(part.heading)}
            </Txt>
          )}
          <Prose text={name(part.text)} />
        </View>
      ))}
    </Screen>
  );
}

/** The quiz, one question at a time; answers are checked by the server alone. */
export function Quiz() {
  const { id } = useParams<'Quiz'>();
  const { t, name, theme, send, sayError, lang } = useApp();
  const go = useGo();
  const course = useData<Course>(`/training/courses/${id}`).data;
  const state = useData<QuizState>(`/training/courses/${id}/quiz`);
  const [attempt, setAttempt] = useState<Attempt | null>(null);
  const [at, setAt] = useState(0);
  const [answers, setAnswers] = useState<Record<string, string[]>>({});
  const [result, setResult] = useState<AttemptResult | null>(null);
  const [busy, setBusy] = useState(false);
  const complete = useComplete(id, course ? name(course.name) : '', () => { go.goBack(); go.goBack(); });
  const q = state.data?.published;

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    try {
      await work();
    } catch (err) {
      sayError(err);
    } finally {
      setBusy(false);
    }
  };
  const start = () =>
    run(async () => {
      setAttempt(await send<Attempt>(`/training/courses/${id}/attempts`, { method: 'POST' }));
      setAnswers({});
      setAt(0);
      setResult(null);
    });
  const submit = () =>
    run(async () => {
      const answer = await send<AttemptResult>(`/training/attempts/${attempt!.id}/submit`, { body: { answers } });
      device.feel(answer.passed ? 'success' : 'warning');
      setResult(answer);
    });

  if (result) {
    const Icon = result.passed ? Award : CircleX;
    return (
      <Screen back={() => go.goBack()} footer={result.passed ? <Button icon={PenLine} title={t('completeCourse')} onPress={complete} /> : <Button title={t('finish')} onPress={() => go.goBack()} />}>
        <View style={{ alignItems: 'center', gap: 14, paddingTop: 34 }}>
          <View style={{ width: 128, height: 128, borderRadius: 64, borderWidth: 4, borderColor: result.passed ? theme.c.accent : theme.c.warn, alignItems: 'center', justifyContent: 'center' }}>
            <Txt size="hero" tabular>
              {numberText(result.score, lang)}%
            </Txt>
          </View>
          <Row gap={8}>
            <Icon size={24} color={result.passed ? theme.c.accentText : theme.c.warn} />
            <Txt size="title" header live>
              {t(result.passed ? 'passed' : 'failed')}
            </Txt>
          </Row>
          <Txt color="muted" center>
            {t(result.passed ? 'signCourseNext' : 'failedHelp')}
          </Txt>
        </View>
      </Screen>
    );
  }
  if (!attempt || !q)
    return (
      <Screen back title={course ? name(course.name) : ''} footer={q ? <Button title={t('startQuiz')} busy={busy} onPress={() => void start()} /> : undefined}>
        {q ? (
          <Card pad={18}>
            <Facts rows={[[t('questionsWord'), numberText(q.questionsPerAttempt ?? q.questionCount, lang)], [t('passMark'), `${numberText(q.passMark, lang)}%`], [t('attemptsLeft'), numberText(state.data?.mine?.left ?? 0, lang)]]} />
          </Card>
        ) : (
          <Pending of={state} rows={2} />
        )}
      </Screen>
    );
  const question = attempt.questions[at];
  const chosen = answers[question.id] ?? [];
  const many = question.kind === 'multiple';
  const last = at === attempt.questions.length - 1;
  return (
    <Screen
      back={() => (at ? setAt(at - 1) : go.goBack())}
      eyebrow={t('question', { n: at + 1, of: attempt.questions.length })}
      head={{
        ring: { mood: 'calm', arcs: countRing(attempt.questions.map((x) => !!answers[x.id]?.length)), big: numberText(at + 1, lang), small: t('ofMost', { n: attempt.questions.length }) },
        title: name(question.prompt),
        lines: [many && t('chooseAll')],
      }}
      footer={<Button title={last ? t('submitQuiz') : t('next')} busy={busy} disabled={!chosen.length} onPress={() => (last ? void submit() : setAt(at + 1))} />}
    >
      <View style={{ gap: 11 }}>
        {question.options.map((o) => {
          const on = chosen.includes(o.key);
          return (
            <Press key={o.key} role={many ? 'checkbox' : 'radio'} checked={on} onPress={() => setAnswers({ ...answers, [question.id]: many ? (on ? chosen.filter((k) => k !== o.key) : [...chosen, o.key]) : [o.key] })} style={{ flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: 60, borderRadius: theme.radius.panel, padding: 16, backgroundColor: on ? theme.c.accentSoft : theme.c.panel, borderWidth: 2, borderColor: on ? theme.c.accent : theme.c.line }}>
              <View style={{ width: 26, height: 26, borderRadius: many ? 8 : 13, borderWidth: 2, borderColor: on ? theme.c.accent : theme.c.lineStrong, backgroundColor: on ? theme.c.accent : 'transparent', alignItems: 'center', justifyContent: 'center' }}>{on && <Check size={16} color={theme.c.accentFg} strokeWidth={3.4} />}</View>
              <Txt style={{ flex: 1 }} weight={on ? 600 : 400}>
                {name(o.label)}
              </Txt>
            </Press>
          );
        })}
      </View>
    </Screen>
  );
}

/** The session's code as the trainer's screen shows it: the web app's check-in address. Null for any other code. */
export function readCode(text: string): { id: string; code: string } | null {
  const m = /\/training\/check-in\/([0-9a-f-]{36})\?(?:.*&)?c=([A-Za-z0-9_-]{1,64})(?:&|$)/.exec(text);
  return m && { id: m[1], code: m[2] };
}

export function Scan() {
  const { t, theme, say } = useApp();
  const go = useGo();
  const insets = useSafeAreaInsets();
  const bottom = useBottom(8);
  const [granted, setGranted] = useState(isPreview);
  const done = useRef(0);
  const read = (text: string) => {
    if (Date.now() - done.current < 2500) return;
    done.current = Date.now();
    const found = readCode(text);
    if (!found) return say(t('scanWrong'), true);
    device.feel('success');
    go.goBack();
    go.navigate('Session', found);
  };
  return (
    <View style={{ flex: 1, backgroundColor: '#05090c' }}>
      {!isPreview && <Eyes read={read} granted={setGranted} />}
      <View style={{ flex: 1, paddingTop: insets.top + 24, paddingBottom: bottom, paddingHorizontal: 24, alignItems: 'center', justifyContent: 'space-between', gap: 24 }}>
        <View style={{ gap: 6, borderRadius: 18, paddingHorizontal: 18, paddingVertical: 12, backgroundColor: 'rgba(5, 9, 12, 0.66)' }}>
          <Txt size="title" header color="#ffffff" center>
            {t('scan')}
          </Txt>
          <Txt color="#cfd9e0" center>
            {t(granted ? 'scanHelp' : 'scanPermission')}
          </Txt>
        </View>
        <View accessible={false} style={{ width: 236, height: 236 }}>
          {([['top', 'start'], ['top', 'end'], ['bottom', 'start'], ['bottom', 'end']] as const).map(([v, h]) => (
            <View key={v + h} style={{ position: 'absolute', [v]: 0, [h]: 0, width: 52, height: 52, [v === 'top' ? 'borderTopWidth' : 'borderBottomWidth']: 4, [h === 'start' ? 'borderStartWidth' : 'borderEndWidth']: 4, borderColor: theme.c.thread, [`border${v === 'top' ? 'Top' : 'Bottom'}${h === 'start' ? 'Start' : 'End'}Radius`]: 22 }} />
          ))}
          <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>{(isPreview || !granted) && <QrCode size={96} color="#5b6d78" strokeWidth={1.2} />}</View>
        </View>
        <View style={{ alignSelf: 'stretch', gap: 10 }}>
          {isPreview && <Button kind="deck" icon={QrCode} title={t('scanDemo')} onPress={() => read(sampleCode)} />}
          <Button kind="deckQuiet" title={t('close')} onPress={() => go.goBack()} />
        </View>
      </View>
    </View>
  );
}

/** The camera itself, asked for when this screen opens and used for nothing else. */
function Eyes({ read, granted }: { read: (text: string) => void; granted: (yes: boolean) => void }) {
  const [permission, ask] = useCameraPermissions();
  const yes = !!permission?.granted;
  useEffect(() => granted(yes), [granted, yes]);
  useEffect(() => {
    if (permission && !permission.granted && permission.canAskAgain) void ask();
  }, [permission, ask]);
  if (!yes) return null;
  return <CameraView style={{ position: 'absolute', top: 0, bottom: 0, start: 0, end: 0 }} facing="back" barcodeScannerSettings={{ barcodeTypes: ['qr'] }} onBarcodeScanned={(e) => read(e.data)} />;
}

/** A training session: when and where, and the signature of whoever is in the room. */
export function SessionScreen() {
  const { id, code } = useParams<'Session'>();
  const { t, name, lang, theme, timeZone, send } = useApp();
  const go = useGo();
  const sign = useSign();
  const rings = useRings();
  const page = useData<TrainingSession>(`/training/sessions/${id}`);
  const s = page.data;
  const signed = s?.me?.attendance;
  const attend = () =>
    sign({ title: t('signTitle'), says: t('signSession', { name: name(s!.course.name) }), confirm: t('signAttendance'), submit: (password) => send('/training/check-in', { body: { sessionId: id, code, password } }).catch((err: unknown) => {
        // The trainer's code changes every half minute: an old one is not found.
        if (err instanceof ApiError && err.status === 404) throw Object.assign(new Error('old code'), { word: 'e_codeOld' });
        throw err;
      }),
      done: t('attended'),
    });
  // Straight from the camera to the signature: the code does not wait.
  const asked = useRef(false);
  const ready = !!code && !signed && s?.status === 'signing';
  useEffect(() => {
    if (ready && !asked.current) {
      asked.current = true;
      attend();
    }
  });
  if (!s)
    return (
      <Screen back>
        <Pending of={page} rows={3} height={110} />
      </Screen>
    );
  return (
    <Screen
      back
      eyebrow={s.reference}
      title={name(s.course.name)}
      head={
        s.status === 'cancelled'
          ? undefined
          : {
              ring: signed ? rings.done : s.status === 'planned' ? rings.stages({ at: 0, of: 3, due: s.startsAt, mine: false }) : { mood: s.status === 'signing' ? 'waiting' : 'calm', arcs: stagesRing(s.status === 'signing' ? 1 : 2, 3), big: timeText(s.startsAt, lang, timeZone) },
              title: signed ? t('attended') : s.status === 'signing' ? t('whenNow') : dayText(dayOf(s.startsAt, timeZone), lang),
              lines: [`${timeText(s.startsAt, lang, timeZone)} – ${timeText(s.endsAt, lang, timeZone)}`, name(s.place)],
            }
      }
      refresh={page.reload}
      footer={signed || s.status !== 'signing' ? undefined : code ? <Button icon={PenLine} title={t('signAttendance')} onPress={attend} /> : <Button icon={QrCode} title={t('scan')} onPress={() => go.navigate('Scan')} />}
    >
      {signed ? (
        <Card style={{ alignItems: 'center', gap: 8, paddingVertical: 26 }}>
          <View style={{ width: 72, height: 72, borderRadius: 36, backgroundColor: theme.c.accent, alignItems: 'center', justifyContent: 'center' }}>
            <Check size={38} color={theme.c.accentFg} strokeWidth={2.8} />
          </View>
          <Txt size="section" live>
            {t('attended')}
          </Txt>
          <Txt color="muted">{t('attendedOn', { time: timeText(signed.signedAt, lang, timeZone) })}</Txt>
        </Card>
      ) : (
        s.status === 'cancelled' && <Empty icon={CircleX} title={t('sessionCancelled')} />
      )}
      <Card style={{ gap: 14 }}>
        {(
          [
            [CalendarClock, `${momentText(s.startsAt, lang, timeZone)} – ${timeText(s.endsAt, lang, timeZone)}`],
            [MapPin, name(s.place)],
            [UserRound, s.trainers.map((x) => name(x.name)).join(', ')],
          ] as const
        )
          .filter(([, text]) => text)
          .map(([Icon, text]) => (
            <Row key={text} gap={14}>
              <Icon size={21} color={theme.c.accentText} />
              <Txt style={{ flex: 1 }}>{text}</Txt>
            </Row>
          ))}
      </Card>
    </Screen>
  );
}
