import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppState, useColorScheme } from 'react-native';
import { getLocales } from 'expo-localization';
import { liveTransport, OfflineError, sessionOver, wordsOf, type Transport } from '../api/client';
import { Store, useEntry } from '../api/store';
import type { HospitalLook, Localized, Session } from '../api/types';
import { apiUrl, isPreview } from '../config';
import { device } from '../native/device';
import { makeTheme, type Theme } from '../theme';
import { langs, translate, type Lang, type T, type WordKey } from '../words';
import { pick } from '../lib/format';
import { Outbox, sendReport, type ReportBody, type Sent, type Waiting } from './outbox';
import type { Photo } from '../api/client';

export type ThemeChoice = 'system' | 'light' | 'dark';
export type TextSize = 'normal' | 'large' | 'larger';
export type Toast = { id: number; text: string; bad?: boolean };
/** `looks`: the look each person chose for themselves, by their id: a ward's phone is shared. */
type Settings = { lang: Lang; theme: ThemeChoice; text: TextSize; lock: boolean; looks?: Record<string, HospitalLook> };
export type SignInStep = { kind: 'app' | 'email'; challenge: string; org: string };

const LOCK_AFTER_MS = 60_000;
const basicPaths = ['/incident-categories', '/org-units'];
const scaleOf: Record<TextSize, number> = { normal: 1, large: 1.15, larger: 1.3 };

export type App = {
  ready: boolean;
  session: Session | null;
  signedOutWhy: WordKey | null;
  signIn(input: { org: string; email: string; password: string }): Promise<SignInStep | null>;
  signInCode(step: SignInStep, code: string): Promise<void>;
  signOut(why?: WordKey): Promise<void>;
  /** The last organization and email used here, to save typing them. Never the password. */
  remembered: { org: string; email: string };

  settings: Settings;
  change(next: Partial<Settings>): void;
  theme: Theme;
  scale: number;
  lang: Lang;
  rtl: boolean;
  /** The hospital's look, which each person sees until they choose their own on this phone. */
  hospitalLook: HospitalLook;
  chooseLook(look: HospitalLook): void;
  t: T;
  name(text: Localized | null | undefined): string;
  can(...permissions: string[]): boolean;
  has(module: string): boolean;
  timeZone: string;

  store: Store;
  /** Sends a change and refreshes what is on screen. Refusals are thrown for the screen to say. */
  send<R>(path: string, init: { method?: 'POST' | 'PUT' | 'PATCH' | 'DELETE'; body?: unknown }): Promise<R>;
  uploadPhoto(path: string, photo: Photo): Promise<void>;
  picture(id: string): Promise<string>;
  report(body: ReportBody, photos: Photo[]): Promise<Sent | 'kept'>;
  waiting: number;
  /** Reports the server would not take, for their writer to correct. */
  returned: Waiting[];
  dropReport(submissionId: string): Promise<void>;
  online: boolean;

  locked: boolean;
  lock(): void;
  unlock(): Promise<void>;
  toast: Toast | null;
  say(text: string, bad?: boolean): void;
  sayError(err: unknown): void;
};

const Context = createContext<App | null>(null);
export const useApp = () => useContext(Context)!;
export const useData = <R,>(path: string | null) => useEntry<R>(useApp().store, path);

const phoneLang = (): Lang => {
  const code = getLocales()[0]?.languageCode as Lang | undefined;
  return code && langs.includes(code) ? code : 'en';
};

export function AppProvider({ children, transport: given, start, look }: {
  children: ReactNode;
  /** The preview and the tests bring their own server and session. */
  transport?: Transport;
  start?: { token: string; settings?: Partial<Settings> };
  look?: HospitalLook;
}) {
  const system = useColorScheme();
  const token = useRef<string | null>(start?.token ?? null);
  const [settings, setSettings] = useState<Settings>({ lang: 'en', theme: 'system', text: 'normal', lock: true, ...start?.settings });
  const [ready, setReady] = useState(false);
  const [session, setSession] = useState<Session | null>(null);
  const [why, setWhy] = useState<WordKey | null>(null);
  const [remembered, setRemembered] = useState({ org: '', email: '' });
  const [locked, setLocked] = useState(false);
  const [online, setOnline] = useState(true);
  const [waiting, setWaiting] = useState(0);
  const [returned, setReturned] = useState<Waiting[]>([]);
  const [toast, setToast] = useState<Toast | null>(null);

  const transport = useMemo(() => given ?? liveTransport(apiUrl, () => token.current), [given]);
  const store = useMemo(() => new Store(() => transport), [transport]);
  const outbox = useMemo(() => new Outbox(device.sealed('waiting')), []);
  const recount = useCallback(
    async (owner: string) => {
      setWaiting(await outbox.count(owner));
      setReturned(await outbox.returned(owner));
    },
    [outbox],
  );
  const t = useMemo(() => translate(settings.lang), [settings.lang]);
  const rtl = settings.lang === 'ar';

  const say = useCallback((text: string, bad = false) => {
    device.feel(bad ? 'warning' : 'success');
    setToast({ id: Date.now(), text, bad });
  }, []);
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), toast.bad ? 5200 : 2800);
    return () => clearTimeout(timer);
  }, [toast]);

  // Whose session it is, and whether the server has said so since the app opened.
  const who = useRef<string | null>(null);
  const confirmed = useRef(false);

  const signOut = useCallback(
    async (reason?: WordKey) => {
      const had = token.current;
      // Told first, so that the session ends on the server too; signing out here never waits on it.
      if (had && !reason) await Promise.race([transport.request('/auth/logout', { method: 'POST' }).catch(() => {}), new Promise((r) => setTimeout(r, 2500))]);
      token.current = null;
      await device.secret.remove('trustline.token').catch(() => {});
      // Reports still waiting are the person's own: a session that ended by itself keeps them, signing out does not.
      if (!reason && who.current) await outbox.clear(who.current).catch(() => {});
      who.current = null;
      if (!reason) await device.sealed('basics').clear().catch(() => {});
      store.clear();
      setSession(null);
      setLocked(false);
      setWaiting(0);
      setReturned([]);
      setWhy(reason ?? null);
    },
    [transport, outbox, store],
  );

  useEffect(() => {
    store.onError = (err) => {
      if (sessionOver(err)) void signOut('sessionEnded');
    };
  }, [store, signOut]);

  // Who is signed in. The report form's lists are kept beside it, encrypted, so that an app opened without a
  // connection can still take a report: the hospital's departments and categories, never a record.
  const begin = useCallback(async () => {
    const basics = device.sealed('basics');
    let me: Session;
    try {
      me = await transport.request<Session>('/auth/me');
      confirmed.current = true;
      void Promise.all(basicPaths.map((path) => transport.request(path))).then(
        (lists) => {
          lists.forEach((data, i) => store.prime(basicPaths[i], data));
          return basics.write(JSON.stringify({ me, lists }));
        },
      ).catch(() => {});
    } catch (err) {
      const kept = err instanceof OfflineError ? await basics.read().catch(() => null) : null;
      if (!kept) throw err;
      const saved = JSON.parse(kept) as { me: Session; lists: unknown[] };
      saved.lists.forEach((data, i) => store.prime(basicPaths[i], data));
      me = saved.me;
      confirmed.current = false;
      setOnline(false);
    }
    who.current = me.user.id;
    setSession(me);
    setWhy(null);
    await recount(me.user.id);
  }, [transport, recount, store]);

  // Opening the app: settings first, then the session it was left with, behind the lock.
  const opened = useRef(false);
  const lockable = useRef(false);
  useEffect(() => {
    if (opened.current) return;
    opened.current = true;
    void (async () => {
      device.protectScreen();
      try {
        const saved = JSON.parse((await device.secret.get('trustline.settings')) ?? '{}') as Partial<Settings> & { org?: string; email?: string };
        const { org = '', email = '', ...rest } = saved;
        const next = { lang: phoneLang(), theme: 'system' as const, text: 'normal' as const, lock: true, ...rest, ...start?.settings };
        setSettings(next);
        setRemembered({ org, email });
        if (device.setDirection(next.lang === 'ar')) return device.restart();
        token.current ??= await device.secret.get('trustline.token');
        if (token.current) {
          lockable.current = await device.biometrics.available();
          if (!start && next.lock && lockable.current) setLocked(true);
          await begin();
        }
      } catch (err) {
        if (sessionOver(err)) await signOut('sessionEnded');
      } finally {
        setReady(true);
      }
    })();
  }, [begin, signOut, start]);

  const persist = useCallback((next: Settings, who: { org: string; email: string }) => {
    void device.secret.set('trustline.settings', JSON.stringify({ ...next, ...who })).catch(() => {});
  }, []);

  const change = useCallback(
    (part: Partial<Settings>) => {
      const next = { ...settings, ...part };
      setSettings(next);
      persist(next, remembered);
      if (part.lang && device.setDirection(part.lang === 'ar')) setTimeout(device.restart, 400);
      if (part.theme && session) void transport.request('/me/theme', { method: 'PUT', body: { theme: part.theme } }).catch(() => {});
    },
    [settings, remembered, persist, session, transport],
  );

  const keepSession = useCallback(
    async (answer: { token?: string }, who: { org: string; email: string }) => {
      if (!answer.token) throw new Error('no session');
      // Someone may have been signed in before, on a shared phone: what was kept of them must not stand in for this person.
      await device.sealed('basics').clear().catch(() => {});
      token.current = answer.token;
      await device.secret.set('trustline.token', answer.token);
      setRemembered(who);
      persist(settings, who);
      await begin();
    },
    [begin, persist, settings],
  );

  const pendingWho = useRef({ org: '', email: '' });
  const signIn = useCallback<App['signIn']>(
    async ({ org, email, password }) => {
      const who = { org: org.trim(), email: email.trim() };
      pendingWho.current = who;
      const answer = await transport.request<{ token?: string; code?: string; challenge?: string }>('/auth/login', {
        method: 'POST',
        body: { ...who, password, client: 'mobile' },
      });
      if (answer.token) return keepSession(answer, who).then(() => null);
      if (answer.code === 'two_factor_enrolment_required') throw Object.assign(new Error('enrol'), { word: 'enrolOnWeb' as WordKey });
      return { kind: answer.code === 'one_time_code_sent' ? 'email' : 'app', challenge: answer.challenge!, org: who.org };
    },
    [transport, keepSession],
  );
  const signInCode = useCallback<App['signInCode']>(
    async (step, code) => {
      const path = step.kind === 'email' ? '/auth/login/code' : '/auth/login/two-factor';
      const answer = await transport.request<{ token?: string }>(path, { method: 'POST', body: { org: step.org, challenge: step.challenge, code: code.trim() } });
      await keepSession(answer, pendingWho.current);
    },
    [transport, keepSession],
  );

  const send = useCallback<App['send']>(
    async (path, init) => {
      try {
        const answer = await transport.request(path, { method: 'POST', ...init });
        store.changed();
        return answer as never;
      } catch (err) {
        if (sessionOver(err)) await signOut('sessionEnded');
        // Changed by someone else: what is shown is asked for again, so that it can be checked.
        else if (wordsOf(err) === 'e_stale') store.changed();
        throw err;
      }
    },
    [transport, store, signOut],
  );

  const flush = useCallback(async () => {
    if (!session) return;
    // Opened without a connection, on what was kept: the server says who this is before anything is sent as them.
    if (!confirmed.current) {
      try {
        const me = await transport.request<Session>('/auth/me');
        confirmed.current = true;
        who.current = me.user.id;
        setSession(me);
        if (me.user.id !== session.user.id) return;
      } catch (err) {
        if (sessionOver(err)) await signOut('sessionEnded');
        return;
      }
    }
    const { sent } = await outbox.flush(session.user.id, transport).catch(() => ({ sent: [] }));
    await recount(session.user.id);
    if (sent.length) {
      store.changed();
      say(t(sent.some((s) => s.photosFailed) ? 'e_photo' : 'outboxSent'));
    }
  }, [session, outbox, recount, transport, store, say, t, signOut]);

  const dropReport = useCallback(
    async (submissionId: string) => {
      await outbox.drop(submissionId);
      if (session) await recount(session.user.id);
    },
    [outbox, recount, session],
  );

  const report = useCallback<App['report']>(
    async (body, photos) => {
      const keep = async () => {
        // Written again after it was refused: this one takes its place.
        await outbox.drop(body.submissionId);
        await outbox.add({ owner: session!.user.id, body, photos });
        await recount(session!.user.id);
        return 'kept' as const;
      };
      // An anonymous report's follow-up code is shown once: it is never sent unseen, behind the person's back.
      if (!online && !body.anonymous) return keep();
      try {
        const sent = await sendReport(transport, body, photos);
        await dropReport(body.submissionId);
        store.changed();
        return sent;
      } catch (err) {
        if (wordsOf(err) === 'e_network' && !body.anonymous) return keep();
        if (sessionOver(err)) {
          // The session ended while it was being written: it waits for its writer to sign in again.
          const kept = body.anonymous ? null : await keep();
          await signOut('sessionEnded');
          if (kept) return kept;
        }
        throw err;
      }
    },
    [online, outbox, recount, dropReport, session, transport, store, signOut],
  );

  useEffect(() => device.onConnection(setOnline), []);
  useEffect(() => {
    if (!online || !session) return;
    void flush();
    void store.refreshWatched();
  }, [online, session, flush, store]);

  // Away for a minute: locked again. Back sooner: what is on screen is refreshed.
  const left = useRef<number | null>(null);
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'background') {
        left.current = Date.now();
        void device.biometrics.available().then((yes) => (lockable.current = yes), () => {});
      }
      if (state === 'active' && left.current !== null) {
        const away = Date.now() - left.current;
        left.current = null;
        // At once, before anything is drawn.
        if (!isPreview && token.current && settings.lock && lockable.current && away > LOCK_AFTER_MS) setLocked(true);
        void store.refreshWatched();
        void flush();
      }
    });
    return () => subscription.remove();
  }, [settings.lock, store, flush]);

  const unlock = useCallback(async () => {
    if (await device.biometrics.ask(t('unlockReason'), t('cancel'))) setLocked(false);
  }, [t]);

  const dark = settings.theme === 'system' ? system === 'dark' : settings.theme === 'dark';
  const hospitalLook = look ?? session?.tenant.look ?? 'calm';
  const theLook = (session && settings.looks?.[session.user.id]) || hospitalLook;
  const chooseLook = useCallback<App['chooseLook']>(
    (chosen) => {
      if (!session) return;
      const { [session.user.id]: _, ...others } = settings.looks ?? {};
      // The hospital's own is no choice: whoever takes it follows the hospital if it changes. The keychain holds
      // little, so a shared phone remembers the last twenty people.
      const kept = Object.entries(others).slice(-19);
      change({ looks: Object.fromEntries(chosen === hospitalLook ? kept : [...kept, [session.user.id, chosen]]) });
    },
    [session, settings.looks, hospitalLook, change],
  );
  // Under the night look, "system" means dark, as on the web.
  const theme = useMemo(() => makeTheme(theLook, dark || (theLook === 'night' && settings.theme === 'system'), rtl), [theLook, dark, rtl, settings.theme]);

  const value: App = {
    ready,
    session,
    signedOutWhy: why,
    signIn,
    signInCode,
    signOut,
    remembered,
    settings,
    change,
    theme,
    scale: scaleOf[settings.text],
    lang: settings.lang,
    rtl,
    hospitalLook,
    chooseLook,
    t,
    name: (text) => pick(text, settings.lang, session?.tenant.defaultLocale),
    can: (...p) => !!session && p.some((x) => session.permissions.includes(x)),
    has: (m) => !!session && (session.tenant.modules as string[]).includes(m),
    timeZone: session?.tenant.timeZone ?? 'UTC',
    store,
    send,
    uploadPhoto: (path, photo) => transport.upload(path, photo),
    picture: transport.picture,
    report,
    waiting,
    returned,
    dropReport,
    online,
    locked,
    lock: () => setLocked(true),
    unlock,
    toast,
    say,
    sayError: (err) => say(t((err as { word?: WordKey })?.word ?? wordsOf(err)), true),
  };
  return <Context.Provider value={value}>{children}</Context.Provider>;
}
