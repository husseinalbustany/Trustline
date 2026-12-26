import { LockKeyhole, ScanFace } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ApiError, wordsOf } from '../api/client';
import { useApp, type SignInStep } from '../state/app';
import { langNames, langs, type WordKey } from '../words';
import { Button, Field, Press, Row, Txt, useBottom } from '../ui/base';
import { wide } from '../ui/screen';
import { PasswordField } from '../ui/sign';
import { Mark } from '../ui/mark';

/** Codes and addresses are written left to right in every language. */
const ltr = { writingDirection: 'ltr' } as const;

export function SignIn() {
  const { t, theme, settings, change, signIn, signInCode, signedOutWhy, remembered } = useApp();
  const insets = useSafeAreaInsets();
  const bottom = useBottom(16);
  const [org, setOrg] = useState(remembered.org);
  const [email, setEmail] = useState(remembered.email);
  const [password, setPassword] = useState('');
  const [step, setStep] = useState<SignInStep | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<WordKey | null>(null);
  const go = async () => {
    setBusy(true);
    setError(null);
    try {
      if (step) await signInCode(step, code);
      else setStep(await signIn({ org, email, password }));
      setPassword('');
      setCode('');
    } catch (err) {
      const given = (err as { word?: WordKey }).word;
      // Any 401 before a session exists is a wrong sign-in, whatever its cause: the server does not say which part.
      setError(given ?? (err instanceof ApiError && err.status === 401 ? (step ? 'e_code' : 'e_signIn') : wordsOf(err)));
    } finally {
      setBusy(false);
    }
  };
  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1, backgroundColor: theme.c.canvas }}>
      <ScrollView contentContainerStyle={{ flexGrow: 1 }} keyboardShouldPersistTaps="handled">
        <View style={{ backgroundColor: theme.c.deck, paddingTop: insets.top + 44, paddingBottom: 40, borderBottomStartRadius: 34, borderBottomEndRadius: 34 }}>
          <View style={[wide, { maxWidth: 480, paddingHorizontal: 24, gap: 14 }]}>
            <Mark size={54} />
            <Txt size="hero" color="deckFg" header>
              Trustline
            </Txt>
            <Txt size="section" color="deckFg">
              {t('whatTitle')}
            </Txt>
            <Txt size="label" weight={400} color="deckMuted">
              {t('whatWhole')}
            </Txt>
          </View>
        </View>
        <View style={[wide, { maxWidth: 480, flexGrow: 1, paddingHorizontal: 24, paddingTop: 28, paddingBottom: bottom, gap: 18 }]}>
          {signedOutWhy && !error && (
            <View style={{ backgroundColor: theme.c.infoSoft, borderRadius: theme.radius.control, padding: 14 }}>
              <Txt size="label" color="info">
                {t(signedOutWhy)}
              </Txt>
            </View>
          )}
          {error && (
            <View accessibilityRole="alert" accessibilityLiveRegion="assertive" style={{ backgroundColor: theme.c.dangerSoft, borderRadius: theme.radius.control, padding: 14 }}>
              <Txt size="label" color="danger">
                {t(error)}
              </Txt>
            </View>
          )}
          {step ? (
            <Field label={t('code')} help={t(step.kind === 'email' ? 'codeEmail' : 'codeApp')} value={code} onChangeText={setCode} style={ltr} keyboardType="number-pad" autoComplete="one-time-code" textContentType="oneTimeCode" maxLength={6} autoFocus onSubmitEditing={() => void go()} />
          ) : (
            <>
              <Field style={ltr} label={t('orgId')} value={org} onChangeText={setOrg} autoCapitalize="none" autoCorrect={false} returnKeyType="next" />
              <Field style={ltr} label={t('email')} value={email} onChangeText={setEmail} autoCapitalize="none" autoCorrect={false} keyboardType="email-address" autoComplete="email" textContentType="username" />
              <PasswordField label={t('password')} value={password} onChange={setPassword} onSubmit={() => void go()} />
            </>
          )}
          <Button title={t(step ? 'confirm' : 'signIn')} busy={busy} disabled={step ? code.trim().length < 6 : !org.trim() || !email.trim() || !password} onPress={() => void go()} />
          {step && <Button kind="quiet" title={t('back')} onPress={() => { setStep(null); setCode(''); setError(null); }} />}
          <View style={{ flex: 1 }} />
          <Row gap={4} style={{ justifyContent: 'center' }}>
            {langs.map((l) => (
              <Press key={l} selected={settings.lang === l} onPress={() => change({ lang: l })} style={{ minHeight: 44, paddingHorizontal: 14, justifyContent: 'center' }}>
                <Txt size="label" weight={settings.lang === l ? 700 : 400} color={settings.lang === l ? 'accentText' : 'muted'}>
                  {langNames[l]}
                </Txt>
              </Press>
            ))}
          </Row>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

/** Over everything while the app is locked; the face or fingerprint is asked for at once. */
export function Lock() {
  const { t, theme, unlock, signOut, waiting, returned } = useApp();
  const [sure, setSure] = useState(false);
  const lost = waiting > 0 || returned.length > 0;
  const insets = useSafeAreaInsets();
  const bottom = useBottom(16);
  useEffect(() => {
    if (Platform.OS !== 'web') void unlock();
  }, [unlock]);
  return (
    <View style={{ position: 'absolute', top: 0, bottom: 0, start: 0, end: 0, backgroundColor: theme.c.deck, paddingTop: insets.top, paddingBottom: bottom, paddingHorizontal: 24 }}>
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 18 }}>
        <View style={{ width: 96, height: 96, borderRadius: 48, borderWidth: 3, borderColor: theme.c.thread, alignItems: 'center', justifyContent: 'center' }}>
          <LockKeyhole size={40} color={theme.c.thread} strokeWidth={1.8} />
        </View>
        <Txt size="title" header color="deckFg" center>
          {t('lockTitle')}
        </Txt>
      </View>
      <View style={[wide, { maxWidth: 480, gap: 10 }]}>
        <Button kind="deck" icon={ScanFace} title={t('unlock')} onPress={() => void unlock()} />
        {sure && (
          <Txt size="label" center color="deckFg" live>
            {t('signOutWaiting')}
          </Txt>
        )}
        <Button kind="deckQuiet" title={t(sure ? 'signOutAnyway' : 'signOut')} onPress={() => (lost && !sure ? setSure(true) : void signOut())} />
      </View>
    </View>
  );
}
