import { CircleAlert, CircleCheck, X } from 'lucide-react-native';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AccessibilityInfo, Animated, BackHandler, Easing, KeyboardAvoidingView, PanResponder, Platform, Pressable, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useApp } from '../state/app';
import type { T } from '../words';
import { IconButton, Row, Txt, useBottom } from './base';
import { MAX } from './screen';
import { isStill, ms } from './motion';

/** A sheet comes up over the page, which does not move; dragging it down, the back button or a tap beside it closes it. */
type Title = string | ((t: T) => string);
type Sheets = { open(title: Title, body: (close: () => void) => ReactNode): void; close(): void };
const Context = createContext<Sheets>({ open: () => {}, close: () => {} });
export const useSheet = () => useContext(Context);

export function SheetHost({ children }: { children: ReactNode }) {
  const { theme, t } = useApp();
  const [sheet, setSheet] = useState<{ title: Title; body: (close: () => void) => ReactNode } | null>(null);
  // Its own height, not the window's: the preview holds the app in a frame.
  const [height, setHeight] = useState(800);
  const insets = useSafeAreaInsets();
  const bottom = useBottom(8);
  const y = useRef(new Animated.Value(1)).current;

  const close = useCallback(() => {
    Animated.timing(y, { toValue: 1, duration: ms(190), easing: Easing.in(Easing.cubic), useNativeDriver: true }).start(() => setSheet(null));
  }, [y]);
  const open = useCallback<Sheets['open']>(
    (title, body) => {
      setSheet({ title, body });
      y.setValue(1);
      Animated.timing(y, { toValue: 0, duration: ms(300), easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
      AccessibilityInfo.announceForAccessibility?.(typeof title === 'string' ? title : title(t));
    },
    [y, t],
  );
  useEffect(() => {
    if (!sheet || Platform.OS !== 'android') return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => (close(), true));
    return () => subscription.remove();
  }, [sheet, close]);

  const drag = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_, g) => g.dy > 6,
        onPanResponderMove: (_, g) => y.setValue(Math.max(0, g.dy) / height),
        onPanResponderRelease: (_, g) => (g.dy > 110 || g.vy > 0.9 ? close() : Animated.spring(y, { toValue: 0, useNativeDriver: true, bounciness: isStill() ? 0 : 3 }).start()),
      }),
    [y, height, close],
  );
  const value = useMemo(() => ({ open, close }), [open, close]);
  return (
    <Context.Provider value={value}>
      <View style={{ flex: 1 }} onLayout={(e) => setHeight(e.nativeEvent.layout.height)} aria-hidden={!!sheet} importantForAccessibility={sheet ? 'no-hide-descendants' : 'auto'} accessibilityElementsHidden={!!sheet}>
        {children}
      </View>
      {sheet && (
        <View style={{ position: 'absolute', top: 0, bottom: 0, start: 0, end: 0, justifyContent: 'flex-end' }} accessibilityViewIsModal>
          <Animated.View style={{ position: 'absolute', top: 0, bottom: 0, start: 0, end: 0, backgroundColor: theme.dark ? 'rgba(0,0,0,0.6)' : 'rgba(16,24,32,0.45)', opacity: y.interpolate({ inputRange: [0, 1], outputRange: [1, 0] }) }}>
            <Pressable accessibilityRole="button" accessibilityLabel={t('close')} style={{ flex: 1 }} onPress={close} />
          </Animated.View>
          <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} pointerEvents="box-none">
            <Animated.View
              style={{
                alignSelf: 'center',
                width: '100%',
                maxWidth: MAX,
                maxHeight: height - insets.top - 28,
                backgroundColor: theme.dark ? theme.c.raised : theme.c.panel,
                borderTopStartRadius: 26,
                borderTopEndRadius: 26,
                transform: [{ translateY: y.interpolate({ inputRange: [0, 1], outputRange: [0, height] }) }],
              }}
            >
              <View {...drag.panHandlers} style={{ paddingTop: 10 }}>
                <View style={{ width: 40, height: 5, borderRadius: 3, backgroundColor: theme.c.line, alignSelf: 'center' }} />
                <Row style={{ paddingStart: 20, paddingEnd: 8, paddingTop: 6, paddingBottom: 4 }}>
                  <Txt size="title" header style={{ flex: 1 }}>
                    {typeof sheet.title === 'string' ? sheet.title : sheet.title(t)}
                  </Txt>
                  <IconButton icon={X} label={t('close')} onPress={close} />
                </Row>
              </View>
              <ScrollView keyboardShouldPersistTaps="handled" style={{ flexGrow: 0 }} contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 6, paddingBottom: bottom + 8, gap: 18 }}>
                {sheet.body(close)}
              </ScrollView>
            </Animated.View>
          </KeyboardAvoidingView>
        </View>
      )}
      <ToastView />
    </Context.Provider>
  );
}

function ToastView() {
  const { toast, theme } = useApp();
  const insets = useSafeAreaInsets();
  if (!toast) return null;
  const Icon = toast.bad ? CircleAlert : CircleCheck;
  const bg = theme.dark ? '#e6ecf0' : '#0e1318';
  const fg = theme.dark ? '#0e1318' : '#eef2f5';
  return (
    <View pointerEvents="none" style={{ position: 'absolute', top: insets.top + 10, start: 16, end: 16, alignItems: 'center' }}>
      <View accessibilityRole="alert" accessibilityLiveRegion="assertive" style={{ flexDirection: 'row', gap: 10, alignItems: 'center', maxWidth: 520, borderRadius: 16, backgroundColor: bg, paddingHorizontal: 16, paddingVertical: 13, boxShadow: '0px 8px 28px rgba(0, 0, 0, 0.28)' }}>
        <Icon size={20} color={toast.bad ? (theme.dark ? '#a3221b' : '#f59088') : theme.dark ? '#0b6650' : '#5dd3b0'} strokeWidth={2.4} />
        <Txt size="label" color={fg} style={{ flexShrink: 1 }}>
          {toast.text}
        </Txt>
      </View>
    </View>
  );
}
