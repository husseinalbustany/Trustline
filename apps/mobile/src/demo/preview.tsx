import { RotateCcw, SlidersHorizontal } from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import { useWindowDimensions, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { Inside } from '../App';
import type { HospitalLook } from '../api/types';
import { initials } from '../lib/format';
import { previewConnection } from '../native/device.web';
import { AppProvider, useApp, type App } from '../state/app';
import { langNames, langs } from '../words';
import { Avatar, Button, Press, Row, Segments, Txt } from '../ui/base';
import { Toggle } from '../ui/form';
import { SheetHost, useSheet } from '../ui/sheet';
import { people, roles, type Role } from './data';
import { DemoServer } from './server';

/**
 * The preview: the app itself on the invented server, with what a phone
 * cannot show by itself beside it: whose phone it is, which look, no
 * connection. One server for every role, so that a report sent by one
 * person is there for the next to triage.
 */
const WORD = { youssef: 'role_nurse', sara: 'role_manager', rami: 'role_quality', hana: 'role_director' } as const;
const PHONE = 900;
type Hot = { data?: unknown; snapshot?: (state: () => unknown) => void };
const hot = () => (globalThis as { claude?: { hot?: Hot } }).claude?.hot;

export function Preview() {
  const server = useRef<DemoServer>(null as never);
  server.current ??= new DemoServer();
  const [run, setRun] = useState(0);
  // A new version of the page reloads it: whose phone it was, and how it was set, are put back.
  const [before] = useState(() => (hot()?.data ?? {}) as { role?: Role; look?: HospitalLook; settings?: Partial<App['settings']> });
  const [role, setRole] = useState<Role>(before.role ?? 'youssef');
  const [look, setLook] = useState<HospitalLook>(before.look ?? 'calm');
  const settings = useRef<Partial<App['settings']>>({ lang: 'en', theme: 'system', text: 'normal', lock: true, ...before.settings });
  const kept = useRef({});
  kept.current = { role, look, settings: settings.current };
  useEffect(() => hot()?.snapshot?.(() => ({ ...kept.current, settings: settings.current })), []);
  const [offline, setOffline] = useState(false);
  server.current.role = role;
  server.current.look = look;
  server.current.lang = () => settings.current.lang ?? 'en';
  const connect = (on: boolean) => {
    server.current.offline = !on;
    setOffline(!on);
    previewConnection(on);
  };
  const controls = {
    role,
    setRole,
    look,
    setLook,
    offline,
    connect,
    restart: () => {
      server.current = new DemoServer();
      connect(true);
      setRole('youssef');
      setRun(run + 1);
    },
  };
  return (
    <AppProvider key={`${run}${role}`} transport={server.current} start={{ token: 'preview', settings: settings.current }} look={look}>
      <Shell controls={controls} settings={settings} />
    </AppProvider>
  );
}
type Controls = { role: Role; setRole: (r: Role) => void; look: HospitalLook; setLook: (l: HospitalLook) => void; offline: boolean; connect: (on: boolean) => void; restart: () => void };

function Shell({ controls, settings }: { controls: Controls; settings: { current: Partial<App['settings']> } }) {
  const app = useApp();
  const { theme, rtl, t, lang } = app;
  settings.current = app.settings;
  const { width, height } = useWindowDimensions();
  const roomy = width >= PHONE;
  const root = { dir: rtl ? 'rtl' : 'ltr', lang } as object;
  if (!roomy)
    return (
      <View {...root} style={{ flex: 1, backgroundColor: theme.c.deck }}>
        <SafeAreaProvider>
          <SheetHost>
            <OptionsBar controls={controls} />
            <View style={{ flex: 1 }}>
              <Inside />
            </View>
          </SheetHost>
        </SafeAreaProvider>
      </View>
    );
  const tall = Math.min(844, height - 48);
  return (
    <View {...root} style={{ flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 64, backgroundColor: theme.c.sunken }}>
      <View style={{ width: 340, gap: 22 }}>
        <View style={{ gap: 8 }}>
          <Txt size="display" header>
            {t('pv_title')}
          </Txt>
          <Txt color="muted">{t('pv_intro')}</Txt>
        </View>
        <Options controls={controls} />
      </View>
      <View style={{ width: 414, height: tall + 24, borderRadius: 56, padding: 12, backgroundColor: '#0b0f12', boxShadow: '0px 30px 70px rgba(6, 20, 26, 0.35)' }}>
        <View style={{ flex: 1, borderRadius: 44, overflow: 'hidden', backgroundColor: theme.c.deck }}>
          <Inside />
        </View>
      </View>
    </View>
  );
}

function OptionsBar({ controls }: { controls: Controls }) {
  const { t } = useApp();
  const sheet = useSheet();
  return (
    <Row style={{ backgroundColor: '#05090c', paddingStart: 16, paddingEnd: 6, minHeight: 40, justifyContent: 'space-between' }}>
      <Txt size="micro" weight={500} color="#b8c6ce" lines={1} style={{ flexShrink: 1 }}>
        {t('pv_bar')}
      </Txt>
      <Press onPress={() => sheet.open((w) => w('pv_options'), (close) => <Options controls={controls} picked={close} />)} style={{ flexDirection: 'row', gap: 7, alignItems: 'center', minHeight: 40, paddingHorizontal: 12 }}>
        <SlidersHorizontal size={16} color="#ffffff" />
        <Txt size="label" weight={600} color="#ffffff">
          {t('pv_options')}
        </Txt>
      </Press>
    </Row>
  );
}

function Options({ controls, picked }: { controls: Controls; picked?: () => void }) {
  const { t, theme, name, settings, change } = useApp();
  // A sheet keeps the function it was opened with: what is chosen here is remembered here too.
  const [offline, setOffline] = useState(controls.offline);
  const [look, setLook] = useState(controls.look);
  const label = (word: Parameters<typeof t>[0]) => (
    <Txt size="label" weight={600}>
      {t(word)}
    </Txt>
  );
  return (
    <View style={{ gap: 18 }}>
      <View style={{ gap: 8 }}>
        {label('pv_role')}
        <View style={{ backgroundColor: theme.c.panel, borderRadius: theme.radius.panel, borderWidth: 1, borderColor: theme.c.line, overflow: 'hidden' }}>
          {roles.map((r, i) => {
            const on = r === controls.role;
            const who = name(people[r].name);
            return (
              <Press key={r} role="radio" checked={on} label={`${who}, ${t(WORD[r])}`} onPress={() => { picked?.(); setTimeout(() => controls.setRole(r), picked ? 210 : 0); }} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 13, minHeight: 56, borderTopWidth: i ? 1 : 0, borderColor: theme.c.line, backgroundColor: on ? theme.c.accentSoft : 'transparent' }}>
                <Avatar size={34} text={initials(who)} bg={on ? theme.c.accent : undefined} fg={on ? theme.c.accentFg : undefined} />
                <View style={{ flex: 1 }}>
                  <Txt size="label" weight={600}>
                    {who}
                  </Txt>
                  <Txt size="meta" color="muted">
                    {t(WORD[r])}
                  </Txt>
                </View>
              </Press>
            );
          })}
        </View>
      </View>
      <View style={{ gap: 8 }}>
        {label('language')}
        <Segments value={settings.lang} onChange={(l) => change({ lang: l })} options={langs.map((l) => ({ value: l, label: langNames[l] }))} />
      </View>
      <View style={{ gap: 8 }}>
        {label('pv_look')}
        <Segments value={look} onChange={(l) => { setLook(l); controls.setLook(l); }} options={(['calm', 'bright', 'night'] as const).map((l) => ({ value: l, label: t(`lookShort_${l}`) }))} />
      </View>
      <View style={{ gap: 8 }}>
        {label('appearance')}
        <Segments value={settings.theme} onChange={(x) => change({ theme: x })} options={(['system', 'light', 'dark'] as const).map((x) => ({ value: x, label: t(`th_${x}`) }))} />
      </View>
      <Toggle label={t('pv_offline')} value={offline} onChange={(on) => { setOffline(on); controls.connect(!on); }} />
      <Button small kind="secondary" icon={RotateCcw} title={t('pv_restart')} onPress={() => { picked?.(); controls.restart(); }} />
    </View>
  );
}
