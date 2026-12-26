import { Bell, ChevronLeft, ChevronRight, KeyRound, ListChecks, LogOut, ShieldCheck } from 'lucide-react-native';
import { View } from 'react-native';
import { initials } from '../lib/format';
import { useGo } from '../nav';
import { useApp } from '../state/app';
import { langNames, langs } from '../words';
import { Avatar, Button, Card, Press, Row, Section, Segments, Txt, Glyph } from '../ui/base';
import { Toggle } from '../ui/form';
import { Screen } from '../ui/screen';
import { useSheet } from '../ui/sheet';
import { ThemePicker } from '../ui/themes';

export function Account() {
  const { t, theme, name, session, settings, change, signOut, waiting, returned, lock, rtl } = useApp();
  const go = useGo();
  const sheet = useSheet();
  const Forward = rtl ? ChevronLeft : ChevronRight;
  const leave = () =>
    sheet.open(t('signOut'), (close) => (
      <>
        {(waiting > 0 || returned.length > 0) && <Txt color="danger">{t('signOutWaiting')}</Txt>}
        <Button title={t('signOut')} kind="danger" icon={LogOut} onPress={() => { close(); void signOut(); }} />
        <Button title={t('cancel')} kind="secondary" onPress={close} />
      </>
    ));
  return (
    <Screen
      back
      deck={
        <Row gap={16}>
          <Avatar size={64} text={initials(name(session!.user.name))} bg={theme.c.thread} fg="#06201f" />
          <View style={{ flex: 1 }}>
            <Txt size="title" header color="deckFg">
              {name(session!.user.name)}
            </Txt>
            <Txt size="label" weight={400} color="deckMuted">
              {name(session!.tenant.name)}
            </Txt>
          </View>
        </Row>
      }
    >
      <Card pad={4}>
        {([[ListChecks, t('myActions'), 'Actions'], [Bell, t('notifications'), 'Notifications']] as const).map(([Icon, word, to], i) => (
          <Press key={to} onPress={() => go.navigate(to)} style={{ flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 14, minHeight: 56, borderTopWidth: i ? 1 : 0, borderColor: theme.c.line }}>
            <Glyph icon={Icon} size={21} color={theme.c.accentText} />
            <Txt weight={500} style={{ flex: 1 }}>
              {word}
            </Txt>
            <Forward size={18} color={theme.c.subtle} />
          </Press>
        ))}
      </Card>
      <Section title={t('language')}>
        <Segments value={settings.lang} onChange={(lang) => change({ lang })} options={langs.map((l) => ({ value: l, label: langNames[l] }))} />
      </Section>
      <Section title={t('myTheme')}>
        <Txt size="meta" color="muted">
          {t('myThemeHelp')}
        </Txt>
        <ThemePicker />
      </Section>
      <Section title={t('brightness')}>
        <Segments value={settings.theme} onChange={(x) => change({ theme: x })} options={(['system', 'light', 'dark'] as const).map((x) => ({ value: x, label: t(`th_${x}`) }))} />
      </Section>
      <Section title={t('textSize')}>
        <Segments value={settings.text} onChange={(text) => change({ text })} options={(['normal', 'large', 'larger'] as const).map((x) => ({ value: x, label: t(`ts_${x}`) }))} />
      </Section>
      <Section title={t('security')}>
        <Card pad={18} style={{ gap: 16 }}>
          <Toggle label={t('appLock')} help={t('appLockHelp')} value={settings.lock} onChange={(on) => change({ lock: on })} />
          <Button small kind="secondary" icon={KeyRound} title={t('lockNow')} onPress={lock} />
        </Card>
        <Row gap={12} style={{ alignItems: 'flex-start', paddingHorizontal: 4 }}>
          <ShieldCheck size={21} color={theme.c.accentText} />
          <View style={{ flex: 1, gap: 2 }}>
            <Txt size="label" weight={600}>
              {t('lostPhone')}
            </Txt>
            <Txt size="meta" color="muted">
              {t('lostPhoneHelp')}
            </Txt>
          </View>
        </Row>
      </Section>
      <Button kind="secondary" icon={LogOut} title={t('signOut')} onPress={leave} />
    </Screen>
  );
}
