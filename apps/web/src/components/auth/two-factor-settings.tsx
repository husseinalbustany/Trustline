"use client";

import { useEffect, useId, useState, type FormEvent } from "react";
import { useSession } from "@/components/shell/session";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, inputClass } from "@/components/ui/field";
import { Panel } from "@/components/ui/panel";
import { Pill } from "@/components/ui/pill";
import { api, codeOf, statusOf } from "@/lib/api";
import { dateTimeFormat, fill, numberFormat } from "@/lib/format";
import { RecoveryCodes, SetupSecret, twoFactorRefusal, type TwoFactorText } from "./two-factor-parts";

type Status = { enabled: boolean; required: boolean; enrolledAt: string | null; recoveryCodesLeft: number };
type Step =
  | { mode: "enrol"; at: "password" }
  | { mode: "enrol"; at: "scan"; secret: string; uri: string }
  | { mode: "renew"; at: "password" }
  | { mode: "enrol" | "renew"; at: "codes"; codes: string[] };

/**
 * One's own two-factor sign-in (two-factor contract, "Signed in"): whether
 * it is on, turning it on when it is optional, and new recovery codes.
 * Nobody turns their own off: another administrator resets it.
 */
export function TwoFactorSettings({ lang, t, appName }: { lang: string; t: TwoFactorText; appName: string }) {
  const session = useSession();
  const s = t.settings;
  const [status, setStatus] = useState<Status | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [round, setRound] = useState(0);
  const [step, setStep] = useState<Step | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const errorId = useId();
  const n = numberFormat(lang);
  const when = dateTimeFormat(lang, session.tenant.timeZone, { dateStyle: "medium" });

  useEffect(() => {
    let current = true;
    api<Status>("/auth/two-factor").then(
      (x) => {
        if (!current) return;
        setStatus(x);
        setProblem(null);
      },
      (err) => current && setProblem(twoFactorRefusal(t, err, s.loadError)),
    );
    return () => {
      current = false;
    };
  }, [round, t, s.loadError]);

  const close = () => {
    setStep(null);
    setError(null);
    setRound((r) => r + 1);
  };
  const refuse = (err: unknown) =>
    setError(codeOf(err) === "wrong_password" || (statusOf(err) === 401 && !codeOf(err)) ? s.wrongPassword : twoFactorRefusal(t, err, s.error));

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!step) return;
    const form = e.currentTarget;
    const data = new FormData(form);
    const password = String(data.get("password") ?? "");
    const code = String(data.get("code") ?? "").trim();
    // A password is never left in a form, accepted or refused.
    form.reset();
    if ((step.at === "scan" || step.mode === "renew") && !/^\d{6}$/.test(code)) return setError(s.codeInvalid);
    setBusy(true);
    setError(null);
    try {
      if (step.mode === "enrol" && step.at === "password") {
        const made = await api<{ secret: string; otpauthUri: string }>("/auth/two-factor/enrol", { method: "POST", body: { password } });
        setStep({ mode: "enrol", at: "scan", secret: made.secret, uri: made.otpauthUri });
      } else if (step.at === "scan") {
        const done = await api<{ recoveryCodes: string[] }>("/auth/two-factor/confirm", { method: "POST", body: { code } });
        setStep({ mode: "enrol", at: "codes", codes: done.recoveryCodes });
      } else if (step.mode === "renew" && step.at === "password") {
        const done = await api<{ recoveryCodes: string[] }>("/auth/two-factor/recovery-codes", { method: "POST", body: { password, code } });
        setStep({ mode: "renew", at: "codes", codes: done.recoveryCodes });
      }
    } catch (err) {
      refuse(err);
    }
    setBusy(false);
  }

  const alert = error && (
    <p role="alert" id={errorId} className="rounded-control border border-danger/40 bg-danger-soft px-3 py-2 text-sm text-danger">
      {error}
    </p>
  );
  const passwordField = (
    <Field label={s.password}>
      <input type="password" name="password" required autoComplete="current-password" dir="ltr" className={inputClass} />
    </Field>
  );
  const codeField = (
    <Field label={t.setup.code} invalid={!!error} describedBy={error ? errorId : undefined}>
      <input name="code" required inputMode="numeric" pattern="[0-9]{6}" maxLength={6} autoComplete="one-time-code" dir="ltr" className={`${inputClass} sm:max-w-40`} />
    </Field>
  );

  return (
    <Panel title={s.title}>
      <div className="flex flex-col items-start gap-3 p-4 text-sm">
        {problem ? (
          <p role="alert" className="text-danger">
            {problem}
          </p>
        ) : !status ? (
          <p role="status" className="text-muted">
            {s.loading}
          </p>
        ) : status.enabled ? (
          <>
            <span className="flex flex-wrap items-center gap-2">
              <Pill tone="good">{s.on}</Pill>
              {status.enrolledAt && <span className="text-muted">{fill(s.since, { date: when.format(new Date(status.enrolledAt)) })}</span>}
            </span>
            <p className={status.recoveryCodesLeft <= 3 ? "font-medium text-warn" : "text-muted"}>
              {[s.noCodesLeft, s.oneCodeLeft, s.twoCodesLeft][status.recoveryCodesLeft] ?? fill(s.codesLeft, { count: n.format(status.recoveryCodesLeft) })}
            </p>
            <p className="text-muted">{s.noTurnOff}</p>
            <Button variant="secondary" aria-haspopup="dialog" onClick={() => setStep({ mode: "renew", at: "password" })}>
              {s.renew}
            </Button>
          </>
        ) : (
          <>
            <Pill tone={status.required ? "warn" : "neutral"}>{s.off}</Pill>
            <p className="text-muted">{status.required ? s.requiredHelp : s.optionalHelp}</p>
            <Button aria-haspopup="dialog" onClick={() => setStep({ mode: "enrol", at: "password" })}>
              {s.turnOn}
            </Button>
          </>
        )}
      </div>

      <Dialog
        open={!!step}
        onClose={() => (step?.at === "codes" ? undefined : close())}
        locked={busy || step?.at === "codes"}
        title={step?.at === "codes" ? t.recovery.title : step?.mode === "renew" ? s.renew : t.setup.title}
      >
        {step?.at === "codes" ? (
          <RecoveryCodes t={t} codes={step.codes} appName={appName} doneLabel={s.done} onDone={close} />
        ) : (
          <form onSubmit={submit} className="flex flex-col gap-4">
            {step?.at === "scan" ? (
              <>
                <SetupSecret t={t} uri={step.uri} secret={step.secret} />
                {alert}
                {codeField}
                <Button type="submit" disabled={busy}>
                  {t.setup.confirm}
                </Button>
              </>
            ) : (
              <>
                <p className="text-sm text-muted">{step?.mode === "renew" ? s.renewIntro : s.enrolIntro}</p>
                {alert}
                {passwordField}
                {step?.mode === "renew" && codeField}
                <div className="flex flex-wrap justify-end gap-2">
                  <Button type="button" variant="secondary" onClick={close}>
                    {s.cancel}
                  </Button>
                  <Button type="submit" disabled={busy}>
                    {step?.mode === "renew" ? s.renewSubmit : s.next}
                  </Button>
                </div>
              </>
            )}
          </form>
        )}
      </Dialog>
    </Panel>
  );
}
