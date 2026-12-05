"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Field, inputClass } from "@/components/ui/field";
import { api, codeOf, statusOf } from "@/lib/api";
import type { Dictionary } from "@/i18n/dictionaries";
import type { Locale } from "@/i18n/config";
import { handOffEmail, takeHandedEmail } from "@/lib/email-handoff";
import { AuthCard } from "./auth-card";

const ORG_KEY = "trustline.org";

/**
 * Asks for a set-password link by email (forgot-password contract). The
 * answer is the same whether or not the address exists, so the page says
 * the same thing every time, and keeps the address on screen.
 */
export function ForgotForm({ lang, appName, t }: { lang: Locale; appName: string; t: Dictionary["auth"] }) {
  const f = t.forgot;
  const orgInput = useRef<HTMLInputElement>(null);
  const emailInput = useRef<HTMLInputElement>(null);
  const [sent, setSent] = useState<{ org: string; email: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const errorId = useId();
  const [busy, setBusy] = useState(false);
  // Back to the form for another address: the organization stays as it was.
  const [lastOrg, setLastOrg] = useState<string | undefined>(undefined);

  // The organization as given by the sign-in page (?org=), else the last one used here.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    let remembered: string | null = null;
    try {
      remembered = window.localStorage.getItem(ORG_KEY);
    } catch {}
    const org = params.get("org") ?? remembered;
    if (org && orgInput.current && !orgInput.current.value) orgInput.current.value = org;
    const email = takeHandedEmail();
    if (email && emailInput.current && !emailInput.current.value) emailInput.current.value = email;
  }, []);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const org = String(data.get("org") ?? "").trim();
    const email = String(data.get("email") ?? "").trim();
    setBusy(true);
    setError(null);
    try {
      await api("/auth/password/forgot", { method: "POST", body: { org, email } });
      setSent({ org, email });
    } catch (err) {
      const status = statusOf(err);
      setError(
        status === 429 || codeOf(err) === "too_many_requests"
          ? f.tooMany
          : codeOf(err) === "link_not_sent"
            ? f.notSent
            : status === 400
              ? f.invalid
              : f.error,
      );
    }
    setBusy(false);
  }

  // The organization in the address; the email never (security review 40, M1).
  const loginHref = (org?: string) => `/${lang}/login${org ? `?${new URLSearchParams({ org })}` : ""}`;

  if (sent) {
    return (
      <AuthCard eyebrow={appName} theme={t.theme} title={f.sentTitle}>
        <p role="status" className="text-sm">
          {f.sent}
        </p>
        <p className="text-sm text-muted">
          {f.sentTo}{" "}
          <bdi dir="ltr" className="break-all font-medium text-foreground">
            {sent.email}
          </bdi>
        </p>
        <div className="flex flex-col gap-2">
          <Link
            href={loginHref(sent.org)}
            onClick={() => handOffEmail(sent.email)}
            className="inline-flex h-10 items-center justify-center rounded-md bg-accent px-3 text-sm font-medium text-accent-fg hover:bg-accent-hover"
          >
            {f.back}
          </Link>
          <button
            type="button"
            onClick={() => {
              setLastOrg(sent.org);
              setSent(null);
              setError(null);
            }}
            className="text-sm text-accent-text hover:underline"
          >
            {f.again}
          </button>
        </div>
      </AuthCard>
    );
  }

  return (
    <AuthCard eyebrow={appName} theme={t.theme} title={f.title}>
      <form onSubmit={submit} className="flex flex-col gap-5">
        <p className="text-sm text-muted">{f.intro}</p>
        {error && (
          <p role="alert" id={errorId} className="rounded-control border border-danger/40 bg-danger-soft px-3 py-2 text-sm text-danger">
            {error}
          </p>
        )}
        <Field label={t.login.org} help={t.login.orgHelp}>
          <input name="org" required maxLength={100} dir="ltr" autoCapitalize="none" defaultValue={lastOrg} ref={orgInput} className={inputClass} />
        </Field>
        <Field label={t.login.email} invalid={!!error} describedBy={error ? errorId : undefined}>
          <input name="email" type="email" required maxLength={320} autoComplete="username" dir="ltr" ref={emailInput} className={inputClass} />
        </Field>
        <Button type="submit" disabled={busy} className="h-10">
          {busy ? f.sending : f.submit}
        </Button>
        <Link href={loginHref()} className="text-center text-sm text-accent-text hover:underline">
          {f.back}
        </Link>
      </form>
    </AuthCard>
  );
}
