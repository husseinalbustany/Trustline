import { Eye, EyeOff, PenLine } from 'lucide-react-native';
import { useState, type ReactNode } from 'react';
import { View } from 'react-native';
import { isPreview } from '../config';
import { useApp } from '../state/app';
import { Button, Field, IconButton, Txt } from './base';
import { useSheet } from './sheet';

/**
 * A signature: the person types their password, or their signing PIN, again,
 * for this one act. It lives in the field alone, is emptied whatever the
 * answer, and a face or a fingerprint never stands in for it: that is the
 * server's rule, and what the audit trail says of a signature.
 */
export function useSign() {
  const sheet = useSheet();
  return (what: { title: string; says: string; confirm: string; comment?: { label: string; required?: boolean }; extra?: ReactNode; submit: (password: string, comment: string) => Promise<unknown>; done: string; after?: () => void }) =>
    sheet.open(what.title, (close) => <SignForm {...what} close={close} />);
}

function SignForm({ says, confirm, comment, submit, done, after, close }: Parameters<ReturnType<typeof useSign>>[0] & { close: () => void }) {
  const { t, say, sayError, session } = useApp();
  const [password, setPassword] = useState(isPreview ? 'preview' : '');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const pin = session?.signingMethod === 'pin';
  return (
    <>
      <Txt>{says}</Txt>
      {comment && <Field label={comment.label} multiline style={{ minHeight: 76 }} value={note} onChangeText={setNote} maxLength={2000} />}
      {isPreview ? (
        <Txt size="meta" color="muted">
          {t('signDemo')}
        </Txt>
      ) : (
        <PasswordField label={t(pin ? 'pin' : 'password')} help={t('passwordHelp')} value={password} onChange={setPassword} number={pin} />
      )}
      <Button
        title={busy ? t('signing') : confirm}
        icon={PenLine}
        busy={busy}
        disabled={!password || (comment?.required && !note.trim())}
        onPress={async () => {
          setBusy(true);
          try {
            await submit(password, note.trim());
            close();
            say(done);
            after?.();
          } catch (err) {
            sayError(err);
          } finally {
            if (!isPreview) setPassword('');
            setBusy(false);
          }
        }}
      />
    </>
  );
}

export function PasswordField({ label, help, value, onChange, number, onSubmit }: { label: string; help?: string; value: string; onChange: (v: string) => void; number?: boolean; onSubmit?: () => void }) {
  const { t, theme } = useApp();
  const [shown, setShown] = useState(false);
  return (
    <View>
      <Field
        label={label}
        help={help}
        value={value}
        onChangeText={onChange}
        secureTextEntry={!shown}
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="current-password"
        textContentType="password"
        keyboardType={number ? 'number-pad' : 'default'}
        onSubmitEditing={onSubmit}
        trailing={<IconButton icon={shown ? EyeOff : Eye} color={theme.c.muted} label={t(shown ? 'hidePassword' : 'showPassword')} onPress={() => setShown(!shown)} />}
      />
    </View>
  );
}
