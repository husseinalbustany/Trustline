import { useNavigation } from '@react-navigation/native';
import { ArrowLeft, ArrowRight, CloudOff, LockKeyhole, RefreshCw, TriangleAlert, type LucideIcon } from 'lucide-react-native';
import { useEffect, useMemo, useRef, useState, type ReactNode, type Ref } from 'react';
import { Animated, KeyboardAvoidingView, Platform, RefreshControl, View, type NativeScrollEvent, type NativeSyntheticEvent, type ScrollViewProps } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useApp } from '../state/app';
import { soft } from '../light';
import { useGo } from '../nav';
import { ApiError } from '../api/client';
import { Button, IconButton, Press, Row, Txt, useBottom, type IconType } from './base';
import { HeadLight, WIDEST } from './light';
import { ProgressLine } from './line';
import { Ring, type RecordRing } from './ring';
import { isStill } from './motion';

export const MAX = WIDEST;
/** What a page asks of its own list, to go to a place in it. */
export type Scroller = { scrollTo(to: { y: number; animated?: boolean }): void };
export const wide = { width: '100%', maxWidth: MAX, alignSelf: 'center' } as const;

export function BackIcon(props: { size?: number; color?: string; strokeWidth?: number }) {
  const { rtl } = useApp();
  const Icon = rtl ? ArrowRight : ArrowLeft;
  return <Icon {...props} />;
}

/**
 * A screen: the dark deck at the top, on every page the same, and what the
 * page holds under it. The deck's own content (`deck`) scrolls with the
 * page, so a long title is never cut and never covers anything.
 */
export function Screen({ title, eyebrow, deck, head, children, back, right, footer, refresh, scroll, onEnd, reading, moving }: {
  title?: string;
  eyebrow?: string;
  deck?: ReactNode;
  /** The one thing this page is about, in the light: its ring, and what stands beside it. */
  head?: Head;
  children: ReactNode;
  back?: boolean | (() => void);
  right?: ReactNode;
  /** Stays at the bottom: the page's one main act. */
  footer?: ReactNode;
  refresh?: () => Promise<unknown>;
  scroll?: ScrollViewProps;
  /** Called once the end of the page has been seen. */
  onEnd?: () => void;
  /** Shows on the deck how much of the page has been read. */
  reading?: boolean;
  /** For a page whose parts move with the finger: how far it is scrolled, what lies behind its deck and over all of it, and where its paper starts. */
  moving?: { at: Animated.Value; list: Ref<Scroller>; behind: ReactNode; over: ReactNode; onPaper: (y: number) => void; onRoom: (page: number, view: number) => void };
}) {
  const { theme, t, online, waiting, returned } = useApp();
  const insets = useSafeAreaInsets();
  const navigation = useNavigation();
  const [busy, setBusy] = useState(false);
  const [read, setRead] = useState(0);
  const bottom = useBottom();
  const [headAt, setHeadAt] = useState<number | null>(null);
  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { contentOffset, contentSize, layoutMeasurement } = e.nativeEvent;
    if (contentOffset.y + layoutMeasurement.height > contentSize.height - 90) onEnd?.();
    if (reading) setRead(Math.round(50 * Math.min(1, (contentOffset.y + layoutMeasurement.height) / Math.max(1, contentSize.height))) / 50);
  };
  const at = moving?.at;
  const follow = useMemo(() => (at ? Animated.event([{ nativeEvent: { contentOffset: { y: at } } }], { useNativeDriver: true }) : null), [at]);
  const size = useRef({ page: 0, view: 0 });
  const room = () => size.current.page > 0 && size.current.view > 0 && moving?.onRoom(size.current.page, size.current.view);
  const seen = () => size.current.page > 0 && size.current.view > 0 && size.current.page <= size.current.view + 24 && onEnd?.();
  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1, backgroundColor: theme.c.canvas }}>
      <View style={{ backgroundColor: theme.c.deck, paddingTop: insets.top }}>
        <Row style={[wide, { minHeight: 52, paddingHorizontal: 8 }]}>
          {back ? (
            <IconButton icon={BackIcon} label={t('back')} color={theme.c.deckFg} onPress={typeof back === 'function' ? back : () => navigation.goBack()} />
          ) : (
            <View />
          )}
          <View style={{ flex: 1 }}>
            {eyebrow ? (
              <Txt size="label" color="deckMuted" lines={1}>
                {eyebrow}
              </Txt>
            ) : null}
          </View>
          {right}
        </Row>
        {reading && (
          <View style={[wide, { paddingHorizontal: 16, paddingBottom: 10 }]}>
            <ProgressLine share={read} />
          </View>
        )}
      </View>
      <Animated.ScrollView
        ref={moving?.list as never}
        style={{ flex: 1 }}
        contentContainerStyle={{ flexGrow: 1 }}
        keyboardShouldPersistTaps="handled"
        scrollEventThrottle={moving ? 16 : 64}
        onLayout={(e) => {
          size.current.view = e.nativeEvent.layout.height;
          seen();
          room();
        }}
        onContentSizeChange={(_, h) => {
          size.current.page = h;
          seen();
          room();
        }}
        onScroll={follow ?? onScroll}
        refreshControl={
          refresh ? (
            <RefreshControl
              refreshing={busy}
              tintColor={theme.c.thread}
              onRefresh={() => {
                setBusy(true);
                void refresh().finally(() => setBusy(false));
              }}
            />
          ) : undefined
        }
        {...scroll}
      >
        {/* The deck's colour goes on above the page when it is pulled down. */}
        <View style={{ position: 'absolute', top: -600, start: 0, end: 0, height: 600, backgroundColor: theme.c.deck }} />
        <View style={{ backgroundColor: theme.c.deck, paddingBottom: deck || title || head ? 20 : 0 }}>
          {moving?.behind}
          {head && <HeadLight mood={head.ring.mood} middle={headAt === null ? null : headAt + RING / 2} size={RING} />}
          <View style={[wide, { paddingHorizontal: 16, gap: 12 }]}>
            {title ? (
              <Txt size="display" header color="deckFg">
                {title}
              </Txt>
            ) : null}
            {deck}
            {head && (
              <View onLayout={(e) => setHeadAt(e.nativeEvent.layout.y)} style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 18, minHeight: RING, marginTop: 6 }}>
                <Ring ring={head.ring} size={RING} />
                <View style={{ flex: 1, gap: 3, minHeight: RING, justifyContent: 'center' }}>
                  <Txt size="section" color="#ffffff">
                    {head.title}
                  </Txt>
                  {head.lines?.filter(Boolean).map((line) => (
                    <Txt key={line as string} size="label" weight={400} color={soft}>
                      {line}
                    </Txt>
                  ))}
                </View>
              </View>
            )}
          </View>
        </View>
        {(!online || waiting > 0) && <Connection />}
        {returned.length > 0 && <Returned id={returned[0].body.submissionId} />}
        <View onLayout={moving && ((e) => moving.onPaper(e.nativeEvent.layout.y))} style={[wide, { flexGrow: 1, paddingHorizontal: 16, paddingTop: 20, paddingBottom: footer ? 24 : bottom + 20, gap: 26 }]}>{children}</View>
        {moving?.over}
      </Animated.ScrollView>
      {footer && (
        <View style={{ backgroundColor: theme.c.panel, borderTopWidth: 1, borderColor: theme.c.line, paddingBottom: bottom, paddingTop: 12 }}>
          <View style={[wide, { paddingHorizontal: 16, gap: 10 }]}>{footer}</View>
        </View>
      )}
    </KeyboardAvoidingView>
  );
}

/** What a page says beside its ring. */
export type Head = { ring: RecordRing; title: string; lines?: (string | null | undefined | false)[] };
const RING = 112;

function Connection() {
  const { theme, t, online, waiting } = useApp();
  return (
    <View accessibilityLiveRegion="polite" style={{ backgroundColor: theme.c.warnSoft }}>
      <Row gap={10} style={[wide, { paddingHorizontal: 16, paddingVertical: 11, alignItems: 'flex-start' }]}>
        <CloudOff size={19} color={theme.c.warn} style={{ marginTop: 1 }} />
        <View style={{ flex: 1 }}>
          {!online && (
            <Txt size="label" weight={600} color="warn">
              {t('offline')}
            </Txt>
          )}
          <Txt size="meta" color="warn">
            {waiting > 0 ? t('outboxWaiting', { n: waiting }) : t('offlineHelp')}
          </Txt>
        </View>
      </Row>
    </View>
  );
}

/** A report the server would not take is never lost quietly: it is opened again, as it was written. */
function Returned({ id }: { id: string }) {
  const { theme, t } = useApp();
  const go = useGo();
  return (
    <Press onPress={() => go.navigate('Report', { again: id })} style={{ backgroundColor: theme.c.dangerSoft }}>
      <Row gap={10} style={[wide, { paddingHorizontal: 16, paddingVertical: 12 }]}>
        <TriangleAlert size={19} color={theme.c.danger} />
        <Txt size="label" color="danger" style={{ flex: 1 }}>
          {t('outboxReturned')}
        </Txt>
      </Row>
    </Press>
  );
}

/** Loading: the shape of what is coming, breathing gently. */
export function Skeleton({ rows = 3, height = 92 }: { rows?: number; height?: number }) {
  const { theme, t } = useApp();
  const glow = useRef(new Animated.Value(0.45)).current;
  useEffect(() => {
    if (isStill()) return;
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(glow, { toValue: 1, duration: 700, useNativeDriver: true }),
        Animated.timing(glow, { toValue: 0.45, duration: 700, useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [glow]);
  return (
    <View accessibilityLabel={t('loading')} accessibilityRole="progressbar" style={{ gap: 12 }}>
      {Array.from({ length: rows }, (_, i) => (
        <Animated.View key={i} style={{ height, borderRadius: theme.radius.panel, backgroundColor: theme.c.hover, opacity: glow }} />
      ))}
    </View>
  );
}

export function Empty({ icon: Icon, title, help, action, onAction }: { icon: IconType | LucideIcon; title: string; help?: string; action?: string; onAction?: () => void }) {
  const { theme } = useApp();
  return (
    <View style={{ alignItems: 'center', gap: 8, paddingVertical: 36, paddingHorizontal: 20 }}>
      <View style={{ width: 64, height: 64, borderRadius: 32, borderWidth: 2, borderColor: theme.c.accent, alignItems: 'center', justifyContent: 'center', marginBottom: 6 }}>
        <Icon size={28} color={theme.c.accentText} strokeWidth={1.8} />
      </View>
      <Txt size="section" center>
        {title}
      </Txt>
      {help && (
        <Txt size="label" weight={400} color="muted" center>
          {help}
        </Txt>
      )}
      {action && onAction && <Button small kind="secondary" title={action} onPress={onAction} style={{ marginTop: 8 }} />}
    </View>
  );
}

/** What stands in for a page's data while there is none: loading, or why it could not come. */
export function Pending({ of, rows, height }: { of: { data?: unknown; error?: unknown; reload: () => Promise<void> }; rows?: number; height?: number }) {
  const { t, online } = useApp();
  if (of.error instanceof ApiError && (of.error.status === 403 || of.error.status === 404)) return <Empty icon={LockKeyhole} title={t('e_permission')} />;
  if (of.error) return <Empty icon={online ? RefreshCw : CloudOff} title={t(online ? 'loadFailed' : 'offline')} help={t(online ? 'loadFailedHelp' : 'offlineHelp')} action={t('retry')} onAction={() => void of.reload()} />;
  return <Skeleton rows={rows} height={height} />;
}
