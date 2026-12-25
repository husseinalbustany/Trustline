import { createBottomTabNavigator, type BottomTabBarProps } from '@react-navigation/bottom-tabs';
import { DefaultTheme, NavigationContainer } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { CalendarDays, ChartLine, House, LibraryBig, Plus, TriangleAlert } from 'lucide-react-native';
import { useEffect, useRef, type ReactNode } from 'react';
import { Animated, Easing, Platform, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { useGo, type Routes } from './nav';
import { Account } from './screens/account';
import { Actions, ActionScreen } from './screens/actions';
import { CalendarScreen } from './screens/calendar';
import { Approval, DocumentScreen } from './screens/document';
import { Figures } from './screens/figures';
import { IncidentScreen } from './screens/incident';
import { Incidents } from './screens/incidents';
import { Library } from './screens/library';
import { Notifications } from './screens/notifications';
import { Report } from './screens/report';
import { Risks, RiskScreen } from './screens/risks';
import { Lock, SignIn } from './screens/signin';
import { Today } from './screens/today';
import { CourseScreen, Quiz, Scan, SessionScreen } from './screens/training';
import { AppProvider, useApp } from './state/app';
import { Press, Txt, useBottom, type IconType } from './ui/base';
import { useFaces } from './ui/fonts';
import { isStill, ms } from './ui/motion';
import { SheetHost } from './ui/sheet';

const Stack = createNativeStackNavigator<Routes>();
const Tab = createBottomTabNavigator<Routes>();

const MyDates = () => <CalendarScreen tab />;
const AllDates = () => <CalendarScreen />;

function Tabs() {
  const { can, has } = useApp();
  return (
    <Tab.Navigator tabBar={(p) => <Bar {...p} />} screenOptions={{ headerShown: false, lazy: true }}>
      <Tab.Screen name="Today" component={Today} />
      {has('incidents') && <Tab.Screen name="Cases" component={Incidents} />}
      {(has('policies') || has('training')) && <Tab.Screen name="Library" component={Library} />}
      {can('reports.view') ? <Tab.Screen name="Figures" component={Figures} /> : <Tab.Screen name="Dates" component={MyDates} />}
    </Tab.Navigator>
  );
}

const tabs: Record<string, [IconType, 'today' | 'cases' | 'library' | 'figures' | 'dates']> = {
  Today: [House, 'today'],
  Cases: [TriangleAlert, 'cases'],
  Library: [LibraryBig, 'library'],
  Figures: [ChartLine, 'figures'],
  Dates: [CalendarDays, 'dates'],
};

/** Five things under the thumb; reporting is the one in the middle, on every tab, at any time. */
function Bar({ state, navigation }: BottomTabBarProps) {
  const { t, theme, can, has } = useApp();
  const go = useGo();
  const bottom = useBottom(-4);
  const items = state.routes.map((r, i) => {
    const [Icon, word] = tabs[r.name];
    const on = i === state.index;
    return (
      <View key={r.key} style={{ flex: 1 }}>
        <Press role="tab" selected={on} label={t(word)} onPress={() => navigation.navigate(r.name)} style={{ alignItems: 'center', gap: 3, paddingTop: 10, minHeight: 54 }}>
          {on && <View style={{ position: 'absolute', top: -1, width: 34, height: 3, borderBottomStartRadius: 3, borderBottomEndRadius: 3, backgroundColor: theme.c.accent }} />}
          <Icon size={23} color={on ? theme.c.accentText : theme.c.muted} strokeWidth={on ? 2.3 : 1.8} />
          <Txt size="micro" weight={on ? 700 : 500} color={on ? 'accentText' : 'muted'} lines={1} style={{ fontSize: 11.5, lineHeight: 16 }}>
            {t(word)}
          </Txt>
        </Press>
      </View>
    );
  });
  const report = has('incidents') && can('incidents.report') && (
    <View key="report" style={{ flex: 1, alignItems: 'center' }}>
      <Press label={t('reportShort')} onPress={() => go.navigate('Report')} style={{ alignItems: 'center', marginTop: -20, gap: 3 }}>
        <View style={{ width: 58, height: 58, borderRadius: 29, backgroundColor: theme.c.accent, alignItems: 'center', justifyContent: 'center', borderWidth: 4, borderColor: theme.c.panel, boxShadow: '0px 6px 16px rgba(6, 32, 31, 0.28)' }}>
          <Plus size={28} color={theme.c.accentFg} strokeWidth={2.6} />
        </View>
        <Txt size="micro" weight={600} color="accentText" lines={1} style={{ fontSize: 11.5, lineHeight: 16 }}>
          {t('reportShort')}
        </Txt>
      </Press>
    </View>
  );
  const middle = Math.ceil(items.length / 2);
  return (
    <View accessibilityRole="tablist" style={{ backgroundColor: theme.c.panel, borderTopWidth: 1, borderColor: theme.c.line, paddingBottom: Math.max(4, bottom - 6) }}>
      <View style={{ flexDirection: 'row', width: '100%', maxWidth: 560, alignSelf: 'center' }}>
        {items.slice(0, middle)}
        {report}
        {items.slice(middle)}
      </View>
    </View>
  );
}

/** A browser has no screen transitions of its own: the preview slides screens in as a phone does. */
function Enter({ children, up }: { children: ReactNode; up?: boolean }) {
  const { rtl } = useApp();
  const at = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    Animated.timing(at, { toValue: 0, duration: ms(280), easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
  }, [at]);
  const from = at.interpolate({ inputRange: [0, 1], outputRange: [0, up ? 90 : rtl ? -70 : 70] });
  return <Animated.View style={{ flex: 1, opacity: at.interpolate({ inputRange: [0, 1], outputRange: [1, 0] }), transform: [up ? { translateY: from } : { translateX: from }] }}>{children}</Animated.View>;
}

function Screens() {
  const { ready, session, locked, theme, t } = useApp();
  const faces = useFaces(theme);
  const shown = ready && faces;
  useEffect(() => {
    if (shown) void SplashScreen.hideAsync().catch(() => {});
  }, [shown]);
  if (!shown) return <View accessibilityLabel={t('loading')} style={{ flex: 1, backgroundColor: theme.c.deck }} />;
  // Report and Scan are pushed, not presented as iOS modals: those are drawn over the whole app, the sheets and the lock included.
  const under = !!session && locked;
  return (
    <>
      <View style={{ flex: 1 }} aria-hidden={under} accessibilityElementsHidden={under} importantForAccessibility={under ? 'no-hide-descendants' : 'auto'}>
    <SheetHost key={session?.user.id ?? 'signed out'}>
      <StatusBar style="light" />
      {session ? (
        <NavigationContainer documentTitle={{ enabled: false }} theme={{ ...DefaultTheme, dark: theme.dark, colors: { ...DefaultTheme.colors, background: theme.c.canvas, card: theme.c.panel, text: theme.c.foreground, border: theme.c.line, primary: theme.c.accent } }}>
          <Stack.Navigator
            screenOptions={{ headerShown: false, contentStyle: { backgroundColor: theme.c.canvas }, ...(isStill() && { animation: 'fade' as const }) }}
            screenLayout={Platform.OS === 'web' ? ({ children, route }) => (route.name === 'Tabs' ? <>{children}</> : <Enter up={route.name === 'Report' || route.name === 'Scan'}>{children}</Enter>) : undefined}
          >
            <Stack.Screen name="Tabs" component={Tabs} />
            <Stack.Screen name="Report" component={Report} options={{ animation: 'slide_from_bottom', gestureEnabled: false }} />
            <Stack.Screen name="Incident" component={IncidentScreen} />
            <Stack.Screen name="Document" component={DocumentScreen} />
            <Stack.Screen name="Approval" component={Approval} />
            <Stack.Screen name="Course" component={CourseScreen} />
            <Stack.Screen name="Quiz" component={Quiz} />
            <Stack.Screen name="Scan" component={Scan} options={{ animation: 'slide_from_bottom' }} />
            <Stack.Screen name="Session" component={SessionScreen} />
            <Stack.Screen name="Actions" component={Actions} />
            <Stack.Screen name="Action" component={ActionScreen} />
            <Stack.Screen name="Risks" component={Risks} />
            <Stack.Screen name="Risk" component={RiskScreen} />
            <Stack.Screen name="Calendar" component={AllDates} />
            <Stack.Screen name="Notifications" component={Notifications} />
            <Stack.Screen name="Account" component={Account} />
          </Stack.Navigator>
        </NavigationContainer>
      ) : (
        <SignIn />
      )}
    </SheetHost>
      </View>
      {under && <Lock />}
    </>
  );
}

/** The app inside whatever holds it: a phone, or the preview's frame. */
export const Inside = () => (
  <SafeAreaProvider>
    <Screens />
  </SafeAreaProvider>
);

export const App = () => (
  <AppProvider>
    <Inside />
  </AppProvider>
);
