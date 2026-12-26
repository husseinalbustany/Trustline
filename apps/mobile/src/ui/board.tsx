import { BookOpenCheck, CalendarDays, Check, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, ClipboardCheck, FileSignature, GraduationCap, ListChecks, OctagonAlert, Plus, QrCode, SearchCheck, TriangleAlert } from 'lucide-react-native';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ActivityIndicator, Animated, AppState, View, type LayoutChangeEvent, type ViewStyle } from 'react-native';
import { numberText } from '../lib/format';
import type { Line, Range } from '../lib/ring';
import { moodOf, moodOfAll, type Work } from '../lib/today';
import { glass, lit, soft, type Mood } from '../light';
import { useGo, useOpen } from '../nav';
import { useApp } from '../state/app';
import { Press, Row, Segments, Txt, type IconType } from './base';
import { Light, WIDEST } from './light';
import { isStill } from './motion';
import { MovingRing } from './ring';
import type { Scroller } from './screen';
import { dueMoment, PAD, spanOf, TimeLines, type OnLine } from './timeline';
import { useDayWord } from './words';

const icons: Record<Work['icon'], IconType> = {
  read: BookOpenCheck,
  learn: GraduationCap,
  action: ListChecks,
  check: SearchCheck,
  approve: FileSignature,
  incident: TriangleAlert,
  sign: ClipboardCheck,
  session: QrCode,
  calendar: CalendarDays,
};
/** More than this and a ring is no longer a ring: the lines below hold the rest. */
const SHOWN = 24;
/** The paper lies over the end of the light by this much. */
const OVER = 26;

/** The time, a minute at a time, and again when the app comes back to the front. */
export function useMinute() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const again = () => setNow(new Date());
    const timer = setInterval(again, 60_000);
    const back = AppState.addEventListener('change', (s) => s === 'active' && again());
    return () => {
      clearInterval(timer);
      back.remove();
    };
  }, []);
  return now;
}

/**
 * The ring in the light and the lines on paper, as the parts a Screen puts
 * in their places: what waits for this person, one thing at a time above,
 * everything at once below. Everything is measured when the page is laid
 * out, never while it moves.
 */
export function useBoard({ work, today, now, state }: { work: Work[]; today: string; now: Date; state: 'loading' | 'failed' | 'ready' }) {
  const { t, name, rtl } = useApp();
  const open = useOpen();
  const dayWord = useDayWord();
  const [chosen, setChosen] = useState<string | null>(null);
  const [range, setRange] = useState<Range>('week');
  const [width, setWidth] = useState(0);
  const [dialAt, setDialAt] = useState<{ y: number; height: number } | null>(null);
  /** Where the page's content starts; where the paper starts in it; where its lines start in that. */
  const [content, setContent] = useState(0);
  const [sheet, setSheet] = useState<{ y: number; field: number } | null>(null);
  const [room, setRoom] = useState(0);
  const [rowsAt, setRowsAt] = useState<Map<string, number>>(new Map());
  const scroll = useRef(new Animated.Value(0)).current;
  const list = useRef<Scroller>(null);

  // What a thing is made of, so that a new answer with the same things in it turns nothing.
  const same = JSON.stringify(work.map((w) => [w.key, moodOf(w, today)]));
  const items = useMemo(() => (JSON.parse(same) as [string, Mood][]).slice(0, SHOWN).map(([key, mood]) => ({ key, mood })), [same]);
  const at = Math.max(0, items.findIndex((i) => i.key === chosen));
  const w = work[at];
  const r = Math.min(width, 420) * 0.4;
  const middle = Math.round(width / 2);
  const inner = Math.min(width, WIDEST);

  const words = (x: Work) => {
    const when = x.now ? t('whenNow') : x.due === null ? null : x.late ? (x.due === today ? t('overdue') : t('wasDue', { date: dayWord(x.due, today) })) : dayWord(x.due, today, true);
    const title = typeof x.title === 'string' ? x.title : name(x.title);
    return { when, title, what: t(x.what), label: `${t(x.what)}: ${title}. ${when ?? ''}` };
  };
  const rows: OnLine[] = work.map((x) => ({ key: x.key, mood: moodOf(x, today), icon: icons[x.icon], ...words(x), born: x.born ? new Date(x.born) : null, due: dueMoment(x), open: () => open(x.go) }));

  const paperTop = content + (sheet?.y ?? 0);
  const field = sheet?.field ?? 0;
  // Where each line lies, in the page's own measure from its left edge.
  const spans = JSON.stringify(rows.slice(0, SHOWN).map((x) => { const s = spanOf(x, range, now); return [x.key, Math.round(s.from * 10) / 10, Math.round(s.to * 10) / 10]; }));
  const lines = useMemo(() => {
    const out = new Map<string, Line>();
    const left = (width - inner) / 2 + PAD;
    const along = (share: number) => (rtl ? width - left - ((inner - PAD * 2) * share) / 100 : left + ((inner - PAD * 2) * share) / 100);
    for (const [key, from, to] of JSON.parse(spans) as [string, number, number][]) {
      const y = rowsAt.get(key);
      if (y !== undefined) out.set(key, { from: along(from), to: along(to), y: paperTop + field + y });
    }
    return out;
  }, [spans, rowsAt, paperTop, field, width, inner, rtl]);
  const circle = useMemo(() => ({ x: middle, y: dialAt ? dialAt.y + dialAt.height / 2 : 0, r }), [middle, dialAt, r]);

  // The way the page has to go for the ring to become the lines: less where the page ends sooner, none where it hardly scrolls.
  const from = dialAt ? dialAt.y : 0;
  const to = Math.min(paperTop - 8, room);
  const still = isStill();
  const goes = !still && !!dialAt && !!sheet && content > 0 && lines.size === items.length && items.length > 0 && to - from > 180;
  const way = useMemo(() => (goes ? { from, to } : null), [goes, from, to]);
  const shown = way ? scroll.interpolate({ inputRange: [way.from + 0.93 * (way.to - way.from), way.to], outputRange: [0, 1], extrapolate: 'clamp' }) : 1;

  const mood = moodOfAll(work, today);
  const late = work.filter((x) => x.late).length;
  const goTo = useCallback((y: number) => list.current?.scrollTo({ y: Math.max(0, y), animated: !isStill() }), []);
  const onRow = useCallback((next: Map<string, number>) => setRowsAt((old) => (old.size === next.size && [...next].every(([k, y]) => Math.abs((old.get(k) ?? -9) - y) < 1) ? old : next)), []);

  const dial = (
    <>
      <Dial leaving={way && { scroll, way }} state={state} count={work.length} late={late} r={r} onLayout={(e) => { const { y, height } = e.nativeEvent.layout; setDialAt((old) => (old && Math.abs(old.y - y) < 1 && Math.abs(old.height - height) < 1 ? old : { y, height })); }} />
      {w && state === 'ready' ? <Chosen icon={icons[w.icon]} mood={moodOf(w, today)} {...words(w)} step={items.length > 1 ? (by) => setChosen(items[(at + by + items.length) % items.length].key) : undefined} toLines={() => goTo(paperTop)} open={() => open(w.go)} /> : null}
      {!w && state === 'ready' ? <Nothing /> : null}
    </>
  );

  return {
    toRing: () => goTo(from),
    dial,
    moving: {
      at: scroll,
      list,
      onPaper: setContent,
      onRoom: (page: number, view: number) => setRoom(Math.max(0, page - view)),
      behind: (
        <View pointerEvents="none" onLayout={(e) => setWidth(e.nativeEvent.layout.width)} style={{ position: 'absolute', top: 0, bottom: 0, start: 0, end: 0 }}>
          <Light mood={state === 'ready' ? mood : 'calm'} at={width > 0 && dialAt ? circle : null} />
        </View>
      ),
      over: state === 'ready' && width > 0 && dialAt && items.length > 0 ? <MovingRing items={items} chosen={items[at].key} circle={circle} lines={lines} way={way} scroll={scroll} /> : null,
    },
    paper: rows.length > 0 && (
      <Paper late={late} range={range} setRange={setRange} toRing={() => goTo(from)} onPlace={setSheet}>
        <TimeLines rows={rows} range={range} now={now} width={inner} shown={shown} onRow={onRow} />
      </Paper>
    ),
  };
}

/** The room the ring turns in, and what stands in its middle: how many things wait. */
function Dial({ leaving, state, count, late, r, onLayout }: { leaving: { scroll: Animated.Value; way: { from: number; to: number } } | null; state: 'loading' | 'failed' | 'ready'; count: number; late: number; r: number; onLayout: (e: LayoutChangeEvent) => void }) {
  const { t, theme, lang } = useApp();
  const whole = state !== 'ready' || count === 0;
  return (
    <View onLayout={onLayout} style={{ height: r * 2 + 64, alignItems: 'center', justifyContent: 'center' }}>
      {whole && r > 0 && <View style={{ position: 'absolute', width: r * 2 + 8, height: r * 2 + 8, borderRadius: r + 4, borderWidth: 8, borderColor: state === 'ready' ? lit('calm', theme.look) : 'rgba(255, 255, 255, 0.16)' }} />}
      {state === 'loading' ? (
        <ActivityIndicator color="#ffffff" accessibilityLabel={t('loading')} />
      ) : state === 'failed' ? (
        <Txt color="#ffffff" center style={{ maxWidth: r * 1.4 }}>
          {t('loadFailed')}
        </Txt>
      ) : count === 0 ? (
        <Check size={r * 0.7} color={lit('calm', theme.look)} strokeWidth={1.6} />
      ) : (
        // The words make room for the arcs as they leave the ring.
        <Animated.View accessible accessibilityRole="header" accessibilityLabel={`${t('waitingForYou')}: ${count}. ${late ? t('lateOfThese', { n: late }) : t('noneLate')}`} style={{ alignItems: 'center', ...(leaving && { opacity: leaving.scroll.interpolate({ inputRange: [leaving.way.from, leaving.way.from + 0.4 * (leaving.way.to - leaving.way.from)], outputRange: [1, 0], extrapolate: 'clamp' }) }) }}>
          <Txt weight={400} tabular color="#ffffff" style={{ fontSize: r * 0.74, lineHeight: r * 0.84 }}>
            {numberText(count, lang)}
          </Txt>
          <Txt size="section" weight={500} color="#ffffff" center style={{ maxWidth: r * 1.6 }}>
            {t('waitingForYou')}
          </Txt>
          <Txt size="label" color={late ? '#ffc4b5' : soft}>
            {late ? t('lateOfThese', { n: late }) : t('noneLate')}
          </Txt>
        </Animated.View>
      )}
    </View>
  );
}

function Nothing() {
  const { t, can, has } = useApp();
  const go = useGo();
  return (
    <View style={{ alignItems: 'center', gap: 6 }}>
      <Txt size="title" color="#ffffff" center>
        {t('allClear')}
      </Txt>
      <Txt color={soft} center>
        {t('allClearHelp')}
      </Txt>
      {has('incidents') && can('incidents.report') && (
        <White icon={Plus} title={t('reportShort')} onPress={() => go.navigate('Report')} style={{ marginTop: 14, alignSelf: 'stretch' }} />
      )}
    </View>
  );
}

/** The one main act in the light: white, whatever the look. */
function White({ title, label, icon: Icon, onPress, style }: { title: string; label?: string; icon?: IconType; onPress: () => void; style?: ViewStyle }) {
  return (
    <Press onPress={onPress} label={label ?? title} style={[{ flexDirection: 'row', gap: 9, minHeight: 52, borderRadius: 26, paddingHorizontal: 18, alignItems: 'center', justifyContent: 'center', backgroundColor: '#ffffff' }, style]}>
      {Icon && <Icon size={20} color="#0b2425" strokeWidth={2.4} />}
      <Txt weight={600} color="#0b2425" center>
        {title}
      </Txt>
    </Press>
  );
}
const Round = ({ icon: Icon, label, onPress }: { icon: IconType; label: string; onPress: () => void }) => (
  <Press onPress={onPress} label={label} style={{ width: 52, height: 52, borderRadius: 26, alignItems: 'center', justifyContent: 'center', backgroundColor: glass.lift }}>
    <Icon size={22} color="#ffffff" strokeWidth={2.2} />
  </Press>
);

/** The thing the ring's thick arc points at: what it is, by when, and the way into it. */
function Chosen({ icon: Icon, mood, what, when, title, step, toLines, open }: { icon: IconType; mood: Mood; what: string; when: string | null; title: string; step?: (by: number) => void; toLines: () => void; open: () => void }) {
  const { t, theme, rtl } = useApp();
  const Mark = mood === 'late' ? OctagonAlert : Icon;
  const said = mood === 'late' ? '#ffc4b5' : mood === 'waiting' ? '#ffe0a3' : lit('calm', theme.look);
  return (
    <View style={{ gap: 10, borderRadius: 26, borderWidth: 1, borderColor: 'rgba(255, 255, 255, 0.27)', backgroundColor: 'rgba(4, 14, 16, 0.36)', padding: 18 }}>
      <Row gap={8}>
        <Mark size={18} color={said} strokeWidth={2.2} />
        <Txt size="label" color={said} style={{ flex: 1 }}>
          {what}
          {when ? ` · ${when}` : ''}
        </Txt>
      </Row>
      <Txt size="section" color="#ffffff" lines={3} live>
        {title}
      </Txt>
      <Row gap={10} style={{ marginTop: 4 }}>
        <View style={{ flex: 1 }}>
          <White title={t('open')} label={`${t('open')}: ${title}`} onPress={open} />
        </View>
        {step && <Round icon={rtl ? ChevronRight : ChevronLeft} label={t('previousOne')} onPress={() => step(-1)} />}
        {step && <Round icon={rtl ? ChevronLeft : ChevronRight} label={t('nextOne')} onPress={() => step(1)} />}
        <Round icon={ChevronDown} label={t('toLines')} onPress={toLines} />
      </Row>
    </View>
  );
}

/** The sheet the lines are drawn on. It covers the end of the light, as paper laid over it. */
function Paper({ late, range, setRange, toRing, onPlace, children }: { late: number; range: Range; setRange: (r: Range) => void; toRing: () => void; onPlace: (at: { y: number; field: number }) => void; children: ReactNode }) {
  const { t, theme } = useApp();
  const at = useRef({ y: 0, field: 0 });
  const place = (part: Partial<typeof at.current>) => {
    at.current = { ...at.current, ...part };
    onPlace(at.current);
  };
  return (
    <View onLayout={(e) => place({ y: e.nativeEvent.layout.y })} style={{ marginTop: -20 - OVER, marginHorizontal: -16, borderTopStartRadius: OVER, borderTopEndRadius: OVER, backgroundColor: theme.c.panel, overflow: 'hidden' }}>
      <Row gap={12} style={{ paddingHorizontal: 16, paddingTop: 20, paddingBottom: 14 }}>
        <Txt size="title" header color={late ? 'danger' : 'foreground'} style={{ flex: 1 }}>
          {late ? t('lateOfThese', { n: late }) : t('noneLate')}
        </Txt>
        <Press onPress={toRing} label={t('toLines')} style={{ width: 46, height: 46, borderRadius: 23, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.c.accentSoft }}>
          <ChevronUp size={21} color={theme.c.accentText} strokeWidth={2.2} />
        </Press>
      </Row>
      <View style={{ paddingHorizontal: 16, paddingBottom: 12 }}>
        <Segments value={range} onChange={setRange} options={(['day', 'week', 'month'] as const).map((k) => ({ value: k, label: t(`rg_${k}`) }))} />
      </View>
      <View onLayout={(e) => place({ field: e.nativeEvent.layout.y })}>{children}</View>
    </View>
  );
}
