import { Camera, CloudOff, Images, Mic, Square, TriangleAlert, ShieldAlert, Eye, X, CircleCheck } from 'lucide-react-native';
import { useEffect, useRef, useState, type ComponentRef } from 'react';
import { Animated, BackHandler, Easing, Image, KeyboardAvoidingView, Platform, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { Photo } from '../api/client';
import type { HarmLevel, IncidentCategory, IncidentType, OrgUnit } from '../api/types';
import { dayOf, momentText, timeText } from '../lib/format';
import { device } from '../native/device';
import { useGo, useParams } from '../nav';
import { useApp, useData } from '../state/app';
import type { ReportBody, Sent } from '../state/outbox';
import { Button, Card, Chips, Field, IconButton, Press, Row, Txt, useBottom } from '../ui/base';
import { Choice, Picker, Toggle } from '../ui/form';
import { ProgressLine, StageLine } from '../ui/line';
import { BackIcon, Pending, wide } from '../ui/screen';
import { useSheet } from '../ui/sheet';
import { isStill, ms } from '../ui/motion';

const typeIcons = { incident: TriangleAlert, near_miss: Eye, hazard: ShieldAlert };
const harms: HarmLevel[] = ['none', 'mild', 'moderate', 'severe', 'death'];
const HOUR = 3_600_000;
const MAX_PHOTOS = 4;

/**
 * Reporting, in four short steps, each with one question. It opens with the
 * person's own unit and the time now already chosen, takes speech instead
 * of typing, and works without a connection.
 */
export function Report() {
  const app = useApp();
  const { t, theme, name, lang, timeZone, session, report, sayError, online } = app;
  const go = useGo();
  const sheet = useSheet();
  const insets = useSafeAreaInsets();
  const bottom = useBottom();
  const categories = useData<IncidentCategory[]>('/incident-categories');
  const units = useData<OrgUnit[]>('/org-units');

  // One the server would not take, opened again as it was written.
  const again = useParams<'Report'>()?.again;
  const [old] = useState(() => app.returned.find((w) => w.body.submissionId === again));
  const [step, setStep] = useState(old ? 1 : 0);
  const [type, setType] = useState<IncidentType | null>((old?.body.type as IncidentType) ?? null);
  const [text, setText] = useState(old?.body.description ?? '');
  const [photos, setPhotos] = useState<Photo[]>(old?.photos ?? []);
  const [unit, setUnit] = useState<string | null>(old?.body.orgUnitId ?? session!.user.orgUnitId);
  const [category, setCategory] = useState<string | null>(old?.body.categoryId ?? null);
  const [at, setAt] = useState<Date | null>(old ? new Date(old.body.occurredAt) : null);
  const [harm, setHarm] = useState<HarmLevel | null>((old?.body.harmLevel as HarmLevel) ?? null);
  const [done, setDone] = useState(old?.body.immediateAction ?? '');
  const [anonymous, setAnonymous] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Sent | 'kept' | null>(null);
  const [opened] = useState(() => new Date());
  // One number for this report, whatever happens on the way: sent twice, it is filed once.
  const [submissionId] = useState(() => old?.body.submissionId ?? device.uuid());
  const scroller = useRef<ComponentRef<typeof ScrollView>>(null);
  const slide = useRef(new Animated.Value(0)).current;

  const to = (next: number) => {
    slide.setValue(next > step ? 1 : -1);
    setStep(next);
    scroller.current?.scrollTo({ y: 0, animated: false });
    Animated.timing(slide, { toValue: 0, duration: ms(260), easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
  };
  const started = !!(type || text || photos.length);
  const leave = () => {
    if (!started || result) return go.goBack();
    sheet.open(t('leaveReport'), (close) => (
      <>
        <Txt color="muted">{t('leaveReportHelp')}</Txt>
        <Button title={t('stay')} onPress={close} />
        <Button title={t('leave')} kind="danger" onPress={() => { close(); if (old) void app.dropReport(submissionId); go.goBack(); }} />
      </>
    ));
  };
  const back = () => (step > 0 && !result ? to(step - 1) : leave());
  const backRef = useRef(back);
  backRef.current = back;
  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => (backRef.current(), true));
    return () => subscription.remove();
  }, []);

  if (result) return <Done result={result} code={result !== 'kept' ? result.report.followUpCode : undefined} />;

  const harmful = type === 'incident';
  const steps = 4;
  const can = [!!type, text.trim().length > 0, !!unit && !!category, !harmful || !!harm][step];
  const send = async () => {
    setBusy(true);
    const body: ReportBody = {
      submissionId,
      type: type!,
      categoryId: category!,
      orgUnitId: unit!,
      occurredAt: (at ?? opened).toISOString(),
      description: text.trim(),
      ...(done.trim() && { immediateAction: done.trim() }),
      harmLevel: harmful ? harm! : 'none',
      startedAt: opened.toISOString(),
      anonymous,
    };
    try {
      setResult(await report(body, anonymous ? [] : photos));
      device.feel('success');
    } catch (err) {
      sayError(err);
    } finally {
      setBusy(false);
    }
  };

  const titles = [t('reportWhat'), t('reportTell'), t('reportWhereWhen'), harmful ? t('reportHarm') : t('reportLast')];
  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1, backgroundColor: theme.c.canvas }}>
      <View style={{ backgroundColor: theme.c.deck, paddingTop: insets.top, paddingBottom: 18 }}>
        <View style={[wide, { gap: 12 }]}>
          <Row style={{ minHeight: 52, paddingHorizontal: 8, justifyContent: 'space-between' }}>
            {step > 0 ? <IconButton icon={BackIcon} label={t('back')} color={theme.c.deckFg} onPress={back} /> : <View style={{ width: 44 }} />}
            <Txt size="label" color="deckMuted">
              {t('step', { n: step + 1, of: steps })}
            </Txt>
            <IconButton icon={X} label={t('close')} color={theme.c.deckFg} onPress={leave} />
          </Row>
          <View style={{ paddingHorizontal: 16, gap: 14 }}>
            <ProgressLine share={(step + 1) / steps} />
            <Txt size="display" header color="deckFg" live>
              {titles[step]}
            </Txt>
          </View>
        </View>
      </View>
      {!online && (
        <Row gap={8} style={{ backgroundColor: theme.c.warnSoft, paddingHorizontal: 16, paddingVertical: 10 }}>
          <CloudOff size={18} color={theme.c.warn} />
          <Txt size="meta" color="warn" style={{ flex: 1 }}>
            {t('offlineHelp')}
          </Txt>
        </Row>
      )}
      <ScrollView ref={scroller} keyboardShouldPersistTaps="handled" contentContainerStyle={{ flexGrow: 1 }}>
        <Animated.View style={[wide, { padding: 16, paddingTop: 20, gap: 22, transform: [{ translateX: slide.interpolate({ inputRange: [-1, 1], outputRange: app.rtl ? [46, -46] : [-46, 46] }) }], opacity: slide.interpolate({ inputRange: [-1, 0, 1], outputRange: [0, 1, 0] }) }]}>
          {step === 0 && (
            <>
              <Txt color="muted">{t('reportIntro')}</Txt>
              <View style={{ gap: 12 }}>
                {(['incident', 'near_miss', 'hazard'] as const).map((k) => {
                  const Icon = typeIcons[k];
                  const on = type === k;
                  return (
                    <Press key={k} role="radio" checked={on} label={`${t(`type_${k}`)}. ${t(`typeHelp_${k}`)}`} onPress={() => { setType(k); setTimeout(() => to(1), 140); }} style={{ flexDirection: 'row', alignItems: 'center', gap: 16, minHeight: 104, borderRadius: theme.radius.panel, padding: 18, backgroundColor: on ? theme.c.accentSoft : theme.c.panel, borderWidth: 2, borderColor: on ? theme.c.accent : theme.dark ? theme.c.line : 'transparent', ...(!theme.dark && { boxShadow: '0px 1px 2px rgba(16, 24, 32, 0.06), 0px 6px 18px rgba(16, 24, 32, 0.05)' }) }}>
                      <View style={{ width: 54, height: 54, borderRadius: 27, borderWidth: 2, borderColor: theme.c.accent, alignItems: 'center', justifyContent: 'center' }}>
                        <Icon size={26} color={theme.c.accentText} strokeWidth={1.9} />
                      </View>
                      <View style={{ flex: 1, gap: 2 }}>
                        <Txt size="section">{t(`type_${k}`)}</Txt>
                        <Txt size="label" weight={400} color="muted">
                          {t(`typeHelp_${k}`)}
                        </Txt>
                      </View>
                    </Press>
                  );
                })}
              </View>
            </>
          )}
          {step === 1 && (
            <>
              <Tell value={text} onChange={setText} />
              <Photos photos={photos} onChange={setPhotos} />
            </>
          )}
          {step === 2 &&
            (!categories.data || !units.data ? (
              <Pending of={categories.data ? units : categories} rows={3} height={70} />
            ) : (
              <>
                <Picker label={t('where')} value={unit} onChange={(v) => v && setUnit(v)} options={units.data.filter((u) => u.active).map((u) => ({ value: u.id, label: name(u.name) }))} />
                <When at={at ?? opened} set={setAt} now={opened} text={momentText(at ?? opened, lang, timeZone)} />
                <View style={{ gap: 10 }}>
                  <Txt size="label" weight={600}>
                    {t('category')}
                  </Txt>
                  <View accessibilityRole="radiogroup" style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 9 }}>
                    {categories.data.map((c) => {
                      const on = c.id === category;
                      return (
                        <Press key={c.id} role="radio" checked={on} onPress={() => setCategory(c.id)} style={{ minHeight: 44, justifyContent: 'center', borderRadius: 99, paddingHorizontal: 16, paddingVertical: 8, backgroundColor: on ? theme.c.accent : theme.c.panel, borderWidth: 1, borderColor: on ? theme.c.accent : theme.c.lineStrong }}>
                          <Txt size="label" color={on ? 'accentFg' : 'foreground'}>
                            {name(c.name)}
                          </Txt>
                        </Press>
                      );
                    })}
                  </View>
                </View>
              </>
            ))}
          {step === 3 && (
            <>
              {harmful && <Choice label={t('harmLevel')} value={harm} onChange={setHarm} options={harms.map((h) => ({ value: h, label: t(`harm_${h}`), help: t(`harmHelp_${h}`) }))} />}
              {(harm === 'severe' || harm === 'death') && harmful && (
                <View accessibilityRole="alert" style={{ flexDirection: 'row', gap: 12, backgroundColor: theme.c.dangerSoft, borderRadius: theme.radius.panel, padding: 15 }}>
                  <TriangleAlert size={22} color={theme.c.danger} />
                  <Txt size="label" color="danger" style={{ flex: 1 }}>
                    {t('reportSerious')}
                  </Txt>
                </View>
              )}
              <Field label={`${t('immediate')} (${t('optional')})`} multiline style={{ minHeight: 84 }} value={done} onChangeText={setDone} maxLength={2000} />
              <Card>
                <Toggle label={t('anonymous')} help={t(anonymous ? 'anonymousOn' : 'anonymousOff')} value={anonymous} onChange={setAnonymous} />
                {anonymous && photos.length > 0 && (
                  <Txt size="meta" color="warn" style={{ marginTop: 10 }}>
                    {t('photoAnonymous')}
                  </Txt>
                )}
              </Card>
            </>
          )}
        </Animated.View>
      </ScrollView>
      {step > 0 && (
        <View style={{ backgroundColor: theme.c.panel, borderTopWidth: 1, borderColor: theme.c.line, paddingTop: 12, paddingBottom: bottom }}>
          <View style={[wide, { paddingHorizontal: 16 }]}>
            {step < 3 ? <Button title={t('next')} disabled={!can} onPress={() => to(step + 1)} /> : <Button title={busy ? t('sending') : t('sendReport')} busy={busy} disabled={!can} onPress={() => void send()} />}
          </View>
        </View>
      )}
    </KeyboardAvoidingView>
  );
}

function Tell({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const { t, theme, lang, say } = useApp();
  const [stop, setStop] = useState<(() => void) | null>(null);
  const wave = useRef(new Animated.Value(0)).current;
  const before = useRef('');
  useEffect(() => {
    if (!stop || isStill()) return;
    const loop = Animated.loop(Animated.sequence([Animated.timing(wave, { toValue: 1, duration: 620, useNativeDriver: true }), Animated.timing(wave, { toValue: 0, duration: 620, useNativeDriver: true })]));
    loop.start();
    return () => loop.stop();
  }, [stop, wave]);
  const stopRef = useRef(stop);
  stopRef.current = stop;
  useEffect(() => () => stopRef.current?.(), []);
  const listen = async () => {
    if (stop) return stop();
    before.current = value.trim() ? `${value.trim()} ` : '';
    const stopper = await device.listen(lang, (heard) => onChange((before.current + heard).slice(0, 5000)), () => setStop(null));
    if (stopper) setStop(() => stopper);
    else say(t('speechOff'), true);
  };
  return (
    <View style={{ gap: 14 }}>
      <Field label={t('whatHappened')} placeholder={t('reportTellPlaceholder')} help={t('noPersonal')} multiline value={value} onChangeText={onChange} maxLength={5000} style={{ minHeight: 168 }} />
      <Press onPress={() => void listen()} label={t(stop ? 'listening' : 'speak')} style={{ flexDirection: 'row', alignItems: 'center', gap: 14, borderRadius: theme.radius.panel, padding: 13, backgroundColor: stop ? theme.c.accent : theme.c.accentSoft }}>
        <View style={{ width: 46, height: 46, alignItems: 'center', justifyContent: 'center' }}>
          {stop && <Animated.View style={{ position: 'absolute', width: 46, height: 46, borderRadius: 23, backgroundColor: theme.c.accentFg, opacity: wave.interpolate({ inputRange: [0, 1], outputRange: [0.12, 0.34] }), transform: [{ scale: wave.interpolate({ inputRange: [0, 1], outputRange: [0.85, 1.2] }) }] }} />}
          {stop ? <Square size={20} color={theme.c.accentFg} fill={theme.c.accentFg} /> : <Mic size={26} color={theme.c.accentText} />}
        </View>
        <Txt weight={600} color={stop ? 'accentFg' : 'accentText'} style={{ flex: 1 }}>
          {t(stop ? 'listening' : 'speak')}
        </Txt>
      </Press>
    </View>
  );
}

function Photos({ photos, onChange }: { photos: Photo[]; onChange: (p: Photo[]) => void }) {
  const { t, theme } = useApp();
  const add = (from: 'camera' | 'library') => device.photo(from).then((p) => p && onChange([...photos, p].slice(0, MAX_PHOTOS)), () => {});
  return (
    <View style={{ gap: 12 }}>
      <Txt size="label" weight={600}>
        {t('photos')} ({t('optional')})
      </Txt>
      {photos.length > 0 && (
        <Row gap={10} style={{ flexWrap: 'wrap' }}>
          {photos.map((p, i) => (
            <View key={p.name + i}>
              <Image source={{ uri: p.uri }} accessibilityLabel={`${t('photos')} ${i + 1}`} style={{ width: 100, height: 100, borderRadius: theme.radius.control, backgroundColor: theme.c.sunken }} />
              <View style={{ position: 'absolute', top: -10, end: -10 }}>
                <Press label={t('removePhoto')} onPress={() => onChange(photos.filter((_, n) => n !== i))} style={{ width: 32, height: 32, borderRadius: 16, backgroundColor: theme.c.foreground, alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: theme.c.canvas }}>
                  <X size={16} color={theme.c.panel} strokeWidth={2.8} />
                </Press>
              </View>
            </View>
          ))}
        </Row>
      )}
      {photos.length < MAX_PHOTOS && (
        <Row gap={10}>
          <View style={{ flex: 1 }}>
            <Button kind="secondary" small icon={Camera} title={t('takePhoto')} onPress={() => void add('camera')} style={{ minHeight: 48 }} />
          </View>
          <View style={{ flex: 1 }}>
            <Button kind="secondary" small icon={Images} title={t('choosePhoto')} onPress={() => void add('library')} style={{ minHeight: 48 }} />
          </View>
        </Row>
      )}
      <Txt size="meta" color="muted">
        {t('photoHelp')}
      </Txt>
    </View>
  );
}

type Preset = 'now' | 'hour' | 'four' | 'yesterday' | 'other';

/** When it happened: near guesses first, then hour by hour and day by day, never past now. */
function When({ at, set, now, text }: { at: Date; set: (d: Date) => void; now: Date; text: string }) {
  const { t, lang, timeZone, theme } = useApp();
  const [preset, setPreset] = useState<Preset>('now');
  const move = (ms: number) => set(new Date(Math.min(Date.now(), at.getTime() + ms)));
  const pick = (p: Preset) => {
    setPreset(p);
    const ago = { now: 0, hour: HOUR, four: 4 * HOUR, yesterday: 24 * HOUR, other: 48 * HOUR }[p];
    set(new Date(now.getTime() - ago));
  };
  const adjust = preset !== 'now';
  return (
    <View style={{ gap: 10 }}>
      <Txt size="label" weight={600}>
        {t('when')}
      </Txt>
      <Chips label={t('when')} value={preset} onChange={pick} options={[{ value: 'now', label: t('justNow') }, { value: 'hour', label: t('hourAgo') }, { value: 'four', label: t('earlierToday') }, { value: 'yesterday', label: t('yesterdayTime') }, { value: 'other', label: t('earlier') }]} />
      {adjust ? (
        <Card pad={6}>
          <Stepper label={dayWords(at, lang, timeZone)} less={() => move(-24 * HOUR)} more={() => move(24 * HOUR)} lessLabel={t('minusDay')} moreLabel={t('plusDay')} end={dayOf(at, timeZone) >= dayOf(new Date(), timeZone)} />
          <View style={{ height: 1, backgroundColor: theme.c.line }} />
          <Stepper label={timeText(at, lang, timeZone)} less={() => move(-HOUR)} more={() => move(HOUR)} lessLabel={t('minusHour')} moreLabel={t('plusHour')} end={at.getTime() + HOUR > Date.now()} />
        </Card>
      ) : (
        <Txt size="meta" color="muted">
          {text}
        </Txt>
      )}
    </View>
  );
}
const dayWords = (at: Date, lang: 'en' | 'ar' | 'fr', timeZone: string) => new Intl.DateTimeFormat({ en: 'en-GB', ar: 'ar-u-nu-latn', fr: 'fr-FR' }[lang], { timeZone, weekday: 'long', day: 'numeric', month: 'long' }).format(at);

function Stepper({ label, less, more, lessLabel, moreLabel, end }: { label: string; less: () => void; more: () => void; lessLabel: string; moreLabel: string; end: boolean }) {
  const { theme } = useApp();
  const button = (sign: string, name: string, act: () => void, off = false) => (
    <Press label={name} onPress={act} disabled={off} style={{ width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.c.sunken, opacity: off ? 0.4 : 1 }}>
      <Txt size="title" weight={500}>
        {sign}
      </Txt>
    </Press>
  );
  return (
    <Row style={{ justifyContent: 'space-between', padding: 6 }}>
      {button('−', lessLabel, less)}
      <Txt weight={600} center style={{ flexShrink: 1 }} live>
        {label}
      </Txt>
      {button('+', moreLabel, more, end)}
    </Row>
  );
}

/** Sent, or kept until there is a connection: where the report is on its line from here. */
function Done({ result, code }: { result: Sent | 'kept'; code?: string }) {
  const { t, theme } = useApp();
  const go = useGo();
  const insets = useSafeAreaInsets();
  const bottom = useBottom(8);
  const kept = result === 'kept';
  const sent = kept ? null : result.report;
  const rise = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.spring(rise, { toValue: 1, useNativeDriver: true, bounciness: isStill() ? 0 : 9, speed: isStill() ? 100 : 9 }).start();
  }, [rise]);
  const Icon = kept ? CloudOff : CircleCheck;
  return (
    <ScrollView style={{ backgroundColor: theme.c.deck }} contentContainerStyle={{ flexGrow: 1, paddingTop: insets.top + 24, paddingBottom: bottom }}>
      <View style={[wide, { flexGrow: 1, paddingHorizontal: 20, justifyContent: 'space-between', gap: 28 }]}>
        <View style={{ alignItems: 'center', gap: 16, marginTop: 34 }}>
          <Animated.View style={{ width: 104, height: 104, borderRadius: 52, borderWidth: 3, borderColor: theme.c.thread, alignItems: 'center', justifyContent: 'center', transform: [{ scale: rise.interpolate({ inputRange: [0, 1], outputRange: [0.6, 1] }) }] }}>
            <Icon size={50} color={theme.c.thread} strokeWidth={1.7} />
          </Animated.View>
          <Txt size="display" header color="deckFg" center live>
            {t(kept ? 'reportKept' : 'reportSent')}
          </Txt>
          <Txt color="deckMuted" center>
            {t(kept ? 'reportKeptHelp' : 'reportSentHelp')}
          </Txt>
          {sent?.reference && (
            <Txt size="title" color="deckFg" tabular>
              {sent.reference}
            </Txt>
          )}
          {!kept && result.photosFailed && (
            <Txt size="label" color="thread" center>
              {t('e_photo')}
            </Txt>
          )}
        </View>
        {code ? (
          <View style={{ backgroundColor: theme.c.deckLift, borderRadius: theme.radius.panel, padding: 18, gap: 8 }}>
            <Txt size="label" weight={600} color="deckFg">
              {t('followCode')}
            </Txt>
            <Txt size="title" color="deckFg" tabular style={{ letterSpacing: 1 }}>
              {code}
            </Txt>
            <Txt size="meta" color="deckMuted">
              {t('followCodeHelp')}
            </Txt>
          </View>
        ) : (
          !kept && (
            <StageLine
              onDeck
              at={0}
              stages={[
                { key: '1', label: t('plain_new') },
                { key: '2', label: t('plain_triaged') },
                { key: '3', label: t('plain_in_progress') },
                { key: '4', label: t('plain_closed') },
              ]}
            />
          )
        )}
        <View style={{ gap: 10 }}>
          {sent?.id && <Button kind="deck" title={t('viewReport')} onPress={() => { go.goBack(); go.navigate('Incident', { id: sent.id! }); }} />}
          <Button kind={sent?.id ? 'deckQuiet' : 'deck'} title={t('finish')} onPress={() => go.goBack()} />
        </View>
      </View>
    </ScrollView>
  );
}
