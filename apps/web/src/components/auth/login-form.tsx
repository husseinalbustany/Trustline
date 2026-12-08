"use client";

import {
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
  type FormEvent,
} from "react";
import { Button } from "@/components/ui/button";
import { Field, inputClass } from "@/components/ui/field";
import { api, codeOf, statusOf } from "@/lib/api";
import { fill, numberFormat } from "@/lib/format";
import type { Dictionary } from "@/i18n/dictionaries";
import type { Locale } from "@/i18n/config";
import { handOffEmail, takeHandedEmail } from "@/lib/email-handoff";
import { AuthCard } from "./auth-card";
import { RecoveryCodes, SetupSecret, twoFactorRefusal } from "./two-factor-parts";
import { loadPage, returnPath } from "@/lib/navigate";
import { signedOutReasonIn } from "@/lib/signing";

/** The address does not change while the sign-in page is open. */
const noChange = () => () => {};

const ORG_KEY = "trustline.org";

export function LoginForm({
  lang,
  appName,
  t,
}: {
  lang: Locale;
  appName: string;
  t: Dictionary["auth"];
}) {
  // Sent here because the session ended while a page was open: said why,
  // for a reason this app knows. Read from the address as the page shows,
  // so the page itself stays the same for everyone.
  const reason = useSyncExternalStore(
    noChange,
    () => signedOutReasonIn(window.location.search),
    () => null,
  );
  // Back from setting a new password through a reset link.
  const changed = useSyncExternalStore(
    noChange,
    () => new URLSearchParams(window.location.search).get("changed") === "1",
    () => false,
  );
  const notice = reason ? t.login.signedOut[reason] : changed ? t.login.passwordChanged : null;
  const emailInput = useRef<HTMLInputElement>(null);
  const orgInput = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const errorId = useId();
  const [busy, setBusy] = useState(false);
  // An external reviewer's second step: the code sent by email. Only the
  // challenge is kept, never the password.
  const [challenge, setChallenge] = useState<{ org: string; challenge: string } | null>(
    null,
  );
  const [restartOrg, setRestartOrg] = useState<string | undefined>(undefined);
  // Two-factor sign-in: the code from an authenticator app (or a recovery code),
  // or, for those who must use it and have not yet, setting it up.
  const [second, setSecond] = useState<{ org: string; challenge: string; recovery: boolean } | null>(null);
  const [enrol, setEnrol] = useState<{ org: string; challenge: string; secret: string | null; uri: string | null } | null>(null);
  const [codes, setCodes] = useState<string[] | null>(null);
  const [left, setLeft] = useState<number | null>(null);
  const tf = t.twoFactor;

  // Prefill the organization from the link the hospital shares (?org=), or
  // from the last sign-in on this browser.
  useEffect(() => {
    const fromLink = new URLSearchParams(window.location.search).get("org");
    let remembered: string | null = null;
    try {
      remembered = window.localStorage.getItem(ORG_KEY);
    } catch {}
    const value = fromLink ?? remembered;
    if (value && orgInput.current && !orgInput.current.value) {
      orgInput.current.value = value;
    }
    // The address is given back after a reset, or from the forgot-password page.
    const email = takeHandedEmail();
    if (email && emailInput.current && !emailInput.current.value) emailInput.current.value = email;
  }, []);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const data = new FormData(form);
    const org = String(data.get("org")).trim();
    setBusy(true);
    setError(null);
    try {
      const answer = await api<{ code?: string; challenge?: string } | undefined>(
        "/auth/login",
        {
          method: "POST",
          body: {
            org,
            email: data.get("email"),
            password: data.get("password"),
          },
        },
      );
      try {
        window.localStorage.setItem(ORG_KEY, org);
      } catch {}
      // Visited pages stay mounted, so clear the password before leaving.
      form.reset();
      if (orgInput.current) orgInput.current.value = org;
      // An external reviewer: a code was emailed, and is asked for next.
      if (answer?.code === "one_time_code_sent" && answer.challenge) {
        setChallenge({ org, challenge: answer.challenge });
        setBusy(false);
        return;
      }
      if (answer?.code === "two_factor_required" && answer.challenge) {
        setSecond({ org, challenge: answer.challenge, recovery: false });
        setBusy(false);
        return;
      }
      if (answer?.code === "two_factor_enrolment_required" && answer.challenge) {
        await startEnrol(org, answer.challenge);
        setBusy(false);
        return;
      }
      enter();
      return;
    } catch (err) {
      const status = statusOf(err);
      // 400: something in the organization ID or the email that cannot be
      // in one, such as a control character pasted with it.
      setError(
        codeOf(err) === "code_not_sent"
          ? t.login.codeNotSent
          : status === 429
            ? t.login.tooMany
            : status === 401
              ? t.login.failed
              : status === 400
                ? t.login.invalid
                : t.login.error,
      );
    }
    setBusy(false);
  }

  // A full page load, so no page from an earlier session stays mounted.
  // To the page asked for before signing in, when it is a page of the
  // hospital's app in this language; otherwise to the dashboard.
  const enter = () =>
    loadPage(
      returnPath(
        `/${lang}`,
        [`/${lang}/login`, `/${lang}/invite`, `/${lang}/platform`],
        `/${lang}/dashboard`,
      ),
    );

  /** Asks for a new secret to set up: a new call voids the one before. */
  async function startEnrol(org: string, challenge: string) {
    setEnrol({ org, challenge, secret: null, uri: null });
    try {
      const made = await api<{ secret: string; otpauthUri: string }>("/auth/login/two-factor/enrol", { method: "POST", body: { org, challenge } });
      setEnrol({ org, challenge, secret: made.secret, uri: made.otpauthUri });
    } catch (err) {
      setError(twoFactorRefusal(tf, err, t.login.error));
    }
  }

  const backToPassword = (org: string) => {
    setRestartOrg(org);
    setSecond(null);
    setEnrol(null);
    setError(null);
  };

  async function sendSecond(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!second) return;
    const form = e.currentTarget;
    const code = String(new FormData(form).get("code") ?? "").trim();
    form.reset();
    if (!second.recovery && !/^\d{6}$/.test(code)) return setError(t.login.codeInvalid);
    setBusy(true);
    setError(null);
    try {
      const done = await api<{ recoveryCodesLeft?: number } | undefined>("/auth/login/two-factor", { method: "POST", body: { org: second.org, challenge: second.challenge, code } });
      setSecond(null);
      // A recovery code was used, and few are left: said before going on.
      if (typeof done?.recoveryCodesLeft === "number" && done.recoveryCodesLeft <= 3) {
        setLeft(done.recoveryCodesLeft);
        setBusy(false);
        return;
      }
      enter();
      return;
    } catch (err) {
      setError(statusOf(err) === 400 ? (second.recovery ? tf.login.recoveryInvalid : t.login.codeInvalid) : twoFactorRefusal(tf, err, t.login.error));
    }
    setBusy(false);
  }

  async function confirmEnrol(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!enrol) return;
    const form = e.currentTarget;
    const code = String(new FormData(form).get("code") ?? "").trim();
    form.reset();
    if (!/^\d{6}$/.test(code)) return setError(t.login.codeInvalid);
    setBusy(true);
    setError(null);
    try {
      const done = await api<{ recoveryCodes: string[] }>("/auth/login/two-factor/enrol/confirm", { method: "POST", body: { org: enrol.org, challenge: enrol.challenge, code } });
      setEnrol(null);
      setCodes(done.recoveryCodes);
    } catch (err) {
      setError(twoFactorRefusal(tf, err, t.login.error));
    }
    setBusy(false);
  }

  async function sendCode(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!challenge) return;
    const form = e.currentTarget;
    const code = String(new FormData(form).get("code") ?? "").trim();
    form.reset();
    if (!/^\d{6}$/.test(code)) return setError(t.login.codeInvalid);
    setBusy(true);
    setError(null);
    try {
      await api("/auth/login/code", { method: "POST", body: { ...challenge, code } });
      setChallenge(null);
      enter();
      return;
    } catch (err) {
      const status = statusOf(err);
      setError(
        status === 429
          ? t.login.tooMany
          : status === 401
            ? t.login.codeWrong
            : codeOf(err) === "code_not_sent"
              ? t.login.codeNotSent
              : status === 400
                ? t.login.codeInvalid
                : t.login.error,
      );
    }
    setBusy(false);
  }

  const alert = error && (
    <p role="alert" id={errorId} className="rounded-control border border-danger/40 bg-danger-soft px-3 py-2 text-sm text-danger">
      {error}
    </p>
  );
  const codeField = (label: string, recovery: boolean) => (
    <Field label={label} invalid={!!error} describedBy={error ? errorId : undefined}>
      {recovery ? (
        <input name="code" required maxLength={20} autoComplete="off" autoCapitalize="none" spellCheck={false} dir="ltr" className={inputClass} />
      ) : (
        <input name="code" required inputMode="numeric" pattern="[0-9]{6}" maxLength={6} autoComplete="one-time-code" dir="ltr" className={inputClass} />
      )}
    </Field>
  );

  if (codes) {
    return (
      <AuthCard eyebrow={appName} theme={t.theme} title={tf.recovery.title}>
        <RecoveryCodes t={tf} codes={codes} appName={appName} doneLabel={tf.login.continue} onDone={() => { setCodes(null); enter(); }} />
      </AuthCard>
    );
  }

  if (left !== null) {
    return (
      <AuthCard eyebrow={appName} theme={t.theme} title={tf.login.fewLeftTitle}>
        <p role="status" className="text-sm">
          {[tf.login.noneLeft, tf.login.oneLeft, tf.login.twoLeft][left] ?? fill(tf.login.fewLeft, { count: numberFormat(lang).format(left) })}
        </p>
        <Button onClick={enter} className="h-10">
          {tf.login.continue}
        </Button>
      </AuthCard>
    );
  }

  if (enrol) {
    return (
      <AuthCard eyebrow={appName} theme={t.theme} title={tf.setup.title}>
        <form key="enrol" onSubmit={confirmEnrol} className="flex flex-col gap-5">
          <p className="text-sm text-muted">{tf.login.enrolIntro}</p>
          {alert}
          {enrol.secret && enrol.uri ? (
            <>
              <SetupSecret t={tf} uri={enrol.uri} secret={enrol.secret} />
              {codeField(tf.setup.code, false)}
              <Button type="submit" disabled={busy} className="h-10">
                {tf.setup.confirm}
              </Button>
            </>
          ) : (
            !error && <p className="text-sm text-muted">{tf.setup.preparing}</p>
          )}
          <button type="button" onClick={() => backToPassword(enrol.org)} className="text-sm text-accent-text hover:underline">
            {t.login.restart}
          </button>
        </form>
      </AuthCard>
    );
  }

  if (second) {
    return (
      <AuthCard eyebrow={appName} theme={t.theme} title={second.recovery ? tf.login.recoveryTitle : tf.login.title}>
        <form key={second.recovery ? "recovery" : "totp"} onSubmit={sendSecond} className="flex flex-col gap-5">
          <p className="text-sm text-muted">{second.recovery ? tf.login.recoveryHelp : tf.login.help}</p>
          {alert}
          {codeField(second.recovery ? tf.login.recoveryCode : tf.login.code, second.recovery)}
          <Button type="submit" disabled={busy} className="h-10">
            {t.login.codeSubmit}
          </Button>
          <button
            type="button"
            onClick={() => {
              setSecond({ ...second, recovery: !second.recovery });
              setError(null);
            }}
            className="text-sm text-accent-text hover:underline"
          >
            {second.recovery ? tf.login.useApp : tf.login.useRecovery}
          </button>
          <button type="button" onClick={() => backToPassword(second.org)} className="text-sm text-accent-text hover:underline">
            {t.login.restart}
          </button>
        </form>
      </AuthCard>
    );
  }

  if (challenge) {
    return (
      <AuthCard eyebrow={appName} theme={t.theme} title={t.login.codeTitle}>
        {/* Its own form, never the password step's reused: the code field
            starts empty, not with what was typed in the field in its place. */}
        <form key="code" onSubmit={sendCode} className="flex flex-col gap-5">
          <p className="text-sm text-muted">{t.login.codeHelp}</p>
          {/* A refusal is said above the field it is about, and is that field's description. */}
          {error && (
            <p role="alert" id={errorId} className="rounded-control border border-danger/40 bg-danger-soft px-3 py-2 text-sm text-danger">
              {error}
            </p>
          )}
          <Field label={t.login.code} invalid={!!error} describedBy={error ? errorId : undefined}>
            <input
              name="code"
              required
              inputMode="numeric"
              pattern="[0-9]{6}"
              maxLength={6}
              autoComplete="one-time-code"
              dir="ltr"
              className={inputClass}
            />
          </Field>
          <Button type="submit" disabled={busy} className="h-10">
            {t.login.codeSubmit}
          </Button>
          <button
            type="button"
            onClick={() => {
              setRestartOrg(challenge.org);
              setChallenge(null);
              setError(null);
            }}
            className="text-sm text-accent-text hover:underline"
          >
            {t.login.restart}
          </button>
        </form>
      </AuthCard>
    );
  }

  return (
    <AuthCard eyebrow={appName} theme={t.theme} title={t.login.title}>
      <form key="password" onSubmit={submit} className="flex flex-col gap-5">
        {notice && (
          <p
            role="status"
            className={`rounded-md border px-3 py-2 text-sm ${reason ? "border-warn bg-warn-soft" : "border-good bg-good-soft"}`}
          >
            {notice}
          </p>
        )}
        {error && (
          <p role="alert" id={errorId} className="rounded-control border border-danger/40 bg-danger-soft px-3 py-2 text-sm text-danger">
            {error}
          </p>
        )}
        <Field label={t.login.org} help={t.login.orgHelp}>
          <input
            name="org"
            required
            // Back from the code step: the organization as it was typed.
            defaultValue={restartOrg}
            dir="ltr"
            autoCapitalize="none"
            ref={orgInput}
            className={inputClass}
          />
        </Field>
        <Field label={t.login.email}>
          <input
            name="email"
            type="email"
            autoComplete="username"
            required
            dir="ltr"
            ref={emailInput}
            className={inputClass}
          />
        </Field>
        <Field label={t.login.password} invalid={!!error} describedBy={error ? errorId : undefined}>
          <input
            name="password"
            type="password"
            autoComplete="current-password"
            required
            dir="ltr"
            className={inputClass}
          />
        </Field>
        <Button type="submit" disabled={busy} className="h-10">
          {t.login.submit}
        </Button>
        <a
          href={`/${lang}/forgot-password`}
          onClick={(e) => {
            // What is already typed goes along, so it need not be typed again.
            // The organization in the address; the email never (security review 40, M1).
            const org = orgInput.current?.value.trim();
            handOffEmail(emailInput.current?.value.trim());
            if (org) e.currentTarget.href = `/${lang}/forgot-password?${new URLSearchParams({ org })}`;
          }}
          className="text-center text-sm text-accent-text hover:underline"
        >
          {t.login.forgotLink}
        </a>
      </form>
    </AuthCard>
  );
}
