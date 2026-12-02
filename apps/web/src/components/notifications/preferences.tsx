"use client";

import { MailWarning } from "lucide-react";
import Link from "next/link";
import {
  useEffect,
  useLayoutEffect,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { useRefreshSession, useSession } from "@/components/shell/session";
import { hasModule } from "@/components/shell/subscription";
import { ThemeControl } from "@/components/shell/theme";
import { Button } from "@/components/ui/button";
import { Field, inputClass } from "@/components/ui/field";
import { PageHeader } from "@/components/ui/page-header";
import { Panel } from "@/components/ui/panel";
import { ErrorState, Skeleton } from "@/components/ui/states";
import { useToast } from "@/components/ui/toast";
import { hasLocale, localeNames, type Locale } from "@/i18n/config";
import type { Dictionary } from "@/i18n/dictionaries";
import { api, codeOf, statusOf } from "@/lib/api";
import { fill, languageNameIn } from "@/lib/format";
import { afterSigningRefusal } from "@/lib/signing";
import { isReviewer } from "@/lib/identity";
import { Words } from "@/components/policies/sentence";

/** A person's email preferences, as the API gives them. */
type Preferences = {
  immediate: boolean;
  digest: boolean;
  /** Null: the organization's default language. */
  language: string | null;
  /** Whether the organization sends email at all. */
  organizationEnabled: boolean;
  /** Whether others count on this person's emails: approval steps, triage. */
  reliedOn?: { approves: boolean; triages: boolean };
  /** Emails others rely on this person for: sent whatever the switch says. */
  alwaysOn?: { emails: string; reason: string }[];
};

type Text = Dictionary["notifications"]["preferences"];

/** A language's own name, as a choice of language is offered. */
const ownName = (locale: string) =>
  hasLocale(locale) ? localeNames[locale] : locale;

/**
 * The signed-in person's email: whether they receive the immediate emails
 * and the morning summary, and in which language. What each sends is
 * listed, for the modules the organization has. Their own, open to
 * everyone and while the subscription is suspended.
 */
export function NotificationPreferences({
  lang,
  t,
}: {
  lang: Locale;
  t: Text;
}) {
  const session = useSession();
  const [saved, setSaved] = useState<Preferences | null>(null);
  const [problem, setProblem] = useState(false);

  useEffect(() => {
    let current = true;
    api<Preferences>("/me/notification-preferences")
      .then((loaded) => {
        if (!current) return;
        setSaved(loaded);
        setProblem(false);
      })
      .catch(() => current && setProblem(true));
    return () => {
      current = false;
    };
  }, []);

  const manages = session.scope?.["settings.manage"] === "all";

  return (
    <>
      <PageHeader title={t.title} description={t.description} />
      <div className="mt-6 flex max-w-3xl flex-col gap-6">
        {/* Kept in this browser (ui-refresh, step 1a). */}
        <Panel title={t.appearance}>
          <div className="p-4">
            <ThemeControl t={t.theme} />
          </div>
        </Panel>
        {problem ? (
          <Panel>
            <ErrorState>{t.loadError}</ErrorState>
          </Panel>
        ) : !saved ? (
          <Panel>
            <Skeleton label={t.loading} />
          </Panel>
        ) : (
          <>
            {!saved.organizationEnabled && (
              <div
                role="note"
                className="flex items-start gap-2 rounded-lg border border-warn bg-warn-soft px-4 py-3 text-sm"
              >
                <MailWarning
                  className="mt-0.5 size-4 shrink-0 text-warn"
                  aria-hidden
                />
                <div className="flex flex-col gap-1">
                  <p className="font-medium">{t.organizationOff}</p>
                  <p>{manages ? t.organizationOffManager : t.organizationOffHelp}</p>
                  {manages && (
                    <p>
                      <Link
                        href={`/${lang}/admin/settings`}
                        className="font-medium text-accent-text hover:underline"
                      >
                        {t.openSettings}
                      </Link>
                    </p>
                  )}
                </div>
              </div>
            )}
            <PreferencesForm
              lang={lang}
              t={t}
              saved={saved}
              onSaved={setSaved}
            />
          </>
        )}
        {/* For those who sign with a PIN: their own, set after signing in. */}
        {session.signingMethod && session.signingMethod !== "password" && (
          <SigningPin lang={lang} t={t} />
        )}
        <p className="text-sm">
          <Link
            href={`/${lang}/notifications`}
            className="text-accent-text hover:underline"
          >
            {t.back}
          </Link>
        </p>
      </div>
    </>
  );
}

function PreferencesForm({
  lang,
  t,
  saved,
  onSaved,
}: {
  lang: Locale;
  t: Text;
  saved: Preferences;
  onSaved: (preferences: Preferences) => void;
}) {
  const session = useSession();
  const { locales, defaultLocale } = session.tenant;
  const named = languageNameIn(lang);
  const [immediate, setImmediate] = useState(saved.immediate);
  const [digest, setDigest] = useState(saved.digest);
  const [language, setLanguage] = useState(saved.language ?? "");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(
    null,
  );
  const toast = useToast();
  // Visited pages stay mounted: "Saved." does not wait there.
  useLayoutEffect(() => () => setMessage(null), []);

  const incidents = hasModule(session, "incidents");
  const policies = hasModule(session, "policies");
  const risks = hasModule(session, "risks");
  const changed =
    immediate !== saved.immediate ||
    digest !== saved.digest ||
    (language || null) !== saved.language;

  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setMessage(null);
    try {
      const answer = await api<Preferences>("/me/notification-preferences", {
        method: "PATCH",
        body: { immediate, digest, language: language || null },
      });
      onSaved(answer);
      setImmediate(answer.immediate);
      setDigest(answer.digest);
      setLanguage(answer.language ?? "");
      setMessage(null);
      toast(t.saved);
    } catch (err) {
      setMessage({
        ok: false,
        text:
          codeOf(err) === "language_mismatch" ? t.languageMismatch : t.saveError,
      });
    }
    setBusy(false);
  }

  const immediateItems = [
    ...(incidents
      ? [t.immediateItems.serious, t.immediateItems.sentinel, t.immediateItems.assigned, t.immediateItems.signOff]
      : []),
    ...(policies ? [t.immediateItems.step] : []),
    ...(risks ? [t.immediateItems.riskExtreme, t.immediateItems.riskStep] : []),
  ];
  const digestItems = [
    ...(policies
      ? [t.digestItems.acknowledge, t.digestItems.approve, t.digestItems.reviews]
      : []),
    ...(incidents ? [t.digestItems.incidents] : []),
    ...(risks ? [t.digestItems.risks] : []),
  ];

  return (
    <form onSubmit={save} className="flex flex-col gap-6">
      {/* An external reviewer's session changes nothing. */}
      <fieldset disabled={isReviewer(session)} className="contents">
      <Panel title={t.emailTitle}>
        <div className="flex flex-col gap-4 p-4">
          <p className="text-sm text-muted">
            <Words
              text={t.sentTo}
              values={{
                email: (
                  <span dir="ltr" className="font-medium text-foreground [overflow-wrap:anywhere]">
                    {session.user.email}
                  </span>
                ),
              }}
            />
          </p>
          <Switch
            checked={immediate}
            onChange={setImmediate}
            label={t.immediate}
            state={immediate ? t.on : t.off}
          >
            <p>{t.immediateHelp}</p>
            <Items items={immediateItems} />
            {/* What others rely on this person for: always sent. */}
            {(saved.alwaysOn?.length ?? 0) > 0 && (
              <div
                role="note"
                className="mt-1 flex flex-col gap-1 rounded-md border border-line bg-sunken px-3 py-2 text-sm text-foreground"
              >
                <p className="font-medium">{t.alwaysOnTitle}</p>
                <ul className="flex list-disc flex-col gap-0.5 ps-5">
                  {saved.alwaysOn!.map((x) => (
                    <li key={x.emails}>
                      {fill(t.alwaysOnItem, {
                        emails: Object.hasOwn(t.alwaysOn, x.emails)
                          ? t.alwaysOn[x.emails as keyof typeof t.alwaysOn]
                          : x.emails,
                        reason: Object.hasOwn(t.alwaysOnReason, x.reason)
                          ? t.alwaysOnReason[x.reason as keyof typeof t.alwaysOnReason]
                          : x.reason,
                      })}
                    </li>
                  ))}
                </ul>
                <p className="text-muted">{t.alwaysOnHelp}</p>
              </div>
            )}
          </Switch>
          <Switch
            checked={digest}
            onChange={setDigest}
            label={t.digest}
            state={digest ? t.on : t.off}
          >
            <p>{t.digestHelp}</p>
            <Items items={digestItems} />
            {policies && <p>{t.weekly}</p>}
          </Switch>
          <p className="text-meta text-muted">{t.noDetails}</p>
        </div>
      </Panel>

      <Panel title={t.languageTitle}>
        <div className="flex flex-col gap-3 p-4">
          {locales.length > 1 ? (
            <div className="max-w-xs">
              <Field label={t.language} help={t.languageHelp}>
                <select
                  name="language"
                  value={language}
                  onChange={(e) => setLanguage(e.target.value)}
                  className={inputClass}
                >
                  <option value="">
                    {fill(t.languageDefault, { language: named(defaultLocale) })}
                  </option>
                  {locales.map((l) => (
                    <option key={l} value={l} lang={l}>
                      {ownName(l)}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
          ) : (
            <p className="text-sm text-muted">
              {fill(t.languageOnly, { language: named(defaultLocale) })}
            </p>
          )}
        </div>
      </Panel>

      {message && (
        <p
          role={message.ok ? "status" : "alert"}
          className={`text-sm ${message.ok ? "text-accent-text" : "text-danger"}`}
        >
          {message.text}
        </p>
      )}
      <div>
        <Button type="submit" disabled={busy || !changed}>
          {busy ? t.saving : t.save}
        </Button>
      </div>
      </fieldset>
    </form>
  );
}

/** A switch with what it covers under it; the label is the control's name. */
function Switch({
  checked,
  onChange,
  label,
  state,
  children,
}: {
  checked: boolean;
  onChange: (on: boolean) => void;
  label: string;
  /** "On" or "Off", said beside it. */
  state: string;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-2 rounded-panel border border-line p-4">
      <label className="flex cursor-pointer items-center justify-between gap-4">
        <span className="text-sm font-medium">{label}</span>
        <span className="flex shrink-0 items-center gap-2 text-sm text-muted">
          <span aria-hidden>{state}</span>
          <input
            type="checkbox"
            role="switch"
            checked={checked}
            onChange={(e) => onChange(e.target.checked)}
            className="peer sr-only"
          />
          <span
            aria-hidden
            className="relative inline-flex h-6 w-11 shrink-0 rounded-full bg-line transition-colors peer-checked:bg-accent peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-accent after:absolute after:top-0.5 after:start-0.5 after:size-5 after:rounded-full after:bg-panel after:shadow after:transition-transform peer-checked:after:translate-x-5 rtl:peer-checked:after:-translate-x-5"
          />
        </span>
      </label>
      <div className="flex flex-col gap-1 text-sm text-muted">{children}</div>
    </div>
  );
}

function Items({ items }: { items: string[] }) {
  if (items.length === 0) return null;
  return (
    <ul className="flex list-disc flex-col gap-0.5 ps-5">
      {items.map((item) => (
        <li key={item}>{item}</li>
      ))}
    </ul>
  );
}

/**
 * The signing PIN of someone with no password (single sign-on): set or
 * changed within a few minutes of signing in, as the API requires. The
 * PIN lives only in the inputs, which are emptied whatever the answer.
 */
function SigningPin({ lang, t }: { lang: Locale; t: Text }) {
  const session = useSession();
  const refreshSession = useRefreshSession();
  const has = session.signingMethod === "pin";
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const toast = useToast();
  // Locked after too many wrong PINs, until an administrator resets it.
  const [locked, setLocked] = useState(false);
  // Visited pages stay mounted: nothing typed, and no message, waits there.
  useLayoutEffect(() => () => setMessage(null), []);

  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const data = new FormData(form);
    const pin = String(data.get("pin") ?? "");
    const again = String(data.get("pinAgain") ?? "");
    // To change a PIN, the current one, checked as a signature.
    const currentPin = has ? String(data.get("currentPin") ?? "") : "";
    form.reset();
    if (pin !== again) return setMessage({ ok: false, text: t.pinMismatch });
    setBusy(true);
    setMessage(null);
    try {
      await api("/me/signing-pin", {
        method: "PUT",
        body: has ? { pin, currentPin } : { pin },
      });
      setMessage(null);
      toast(has ? t.pinChanged : t.pinSaved);
      await refreshSession();
    } catch (err) {
      const refusal = await afterSigningRefusal(err, lang);
      // Signed out: on the way to the sign-in page, which says why.
      if (refusal === "gone") return;
      if (refusal === "locked") setLocked(true);
      const code = codeOf(err);
      // Changed or reset meanwhile: how they sign now decides what is asked.
      if (code === "stale_signing_pin" || code === "current_pin_required") {
        void refreshSession();
      }
      setMessage({
        ok: false,
        text:
          code === "pin_too_simple"
            ? t.pinTooSimple
            : code === "fresh_sign_in_required"
              ? t.pinFresh
              : code === "signs_with_password"
                ? t.pinNotYours
                : code === "current_pin_required"
                  ? t.pinCurrentRequired
                  : code === "wrong_password"
                    ? t.pinCurrentWrong
                    : code === "password_locked"
                      ? t.pinCurrentLocked
                      : code === "signing_pin_locked"
                        ? t.pinLocked
                        : code === "stale_signing_pin"
                          ? t.pinStale
                          : code === "signing_pin_unavailable"
                            ? t.pinUnavailable
                            : statusOf(err) === 400
                              ? t.pinRules
                              : t.saveError,
      });
    }
    setBusy(false);
  }

  return (
    <section id="signing-pin" className="scroll-mt-20">
      <Panel title={t.pinTitle}>
        <form onSubmit={save} className="flex flex-col gap-4 p-4">
          <p className="text-sm text-muted">{has ? t.pinHelpSet : t.pinHelpNone}</p>
          <p className="text-sm text-muted">{t.pinWhen}</p>
          <p className="text-sm text-muted">{t.pinEmailed}</p>
          {has && !locked && (
            <div className="max-w-md">
              <Field label={t.pinCurrent} help={t.pinCurrentHelp}>
                <input
                  name="currentPin"
                  type="password"
                  required
                  inputMode="numeric"
                  pattern="[0-9]{6,12}"
                  minLength={6}
                  maxLength={12}
                  autoComplete="off"
                  dir="ltr"
                  className={inputClass}
                />
              </Field>
            </div>
          )}
          {!locked && (
          <div className="grid max-w-md gap-4 sm:grid-cols-2">
            <Field label={has ? t.pinNew : t.pin} help={t.pinRules}>
              <input
                name="pin"
                type="password"
                required
                inputMode="numeric"
                pattern="[0-9]{6,12}"
                minLength={6}
                maxLength={12}
                autoComplete="new-password"
                dir="ltr"
                className={inputClass}
              />
            </Field>
            <Field label={t.pinAgain}>
              <input
                name="pinAgain"
                type="password"
                required
                inputMode="numeric"
                pattern="[0-9]{6,12}"
                minLength={6}
                maxLength={12}
                autoComplete="new-password"
                dir="ltr"
                className={inputClass}
              />
            </Field>
          </div>
          )}
          {message && (
            <p
              role={message.ok ? "status" : "alert"}
              className={`text-sm ${message.ok ? "text-accent-text" : "text-danger"}`}
            >
              {message.text}
            </p>
          )}
          <div>
            <Button type="submit" disabled={busy || locked}>
              {has ? t.pinChange : t.pinSet}
            </Button>
          </div>
        </form>
      </Panel>
    </section>
  );
}
