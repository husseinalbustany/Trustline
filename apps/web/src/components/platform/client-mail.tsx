"use client";

import Link from "next/link";
import { useEffect, useLayoutEffect, useState, type FormEvent } from "react";
import { Banner } from "@/components/ui/banner";
import { Button } from "@/components/ui/button";
import { Field, inputClass } from "@/components/ui/field";
import { Panel } from "@/components/ui/panel";
import { Pill } from "@/components/ui/pill";
import { ErrorState, Skeleton } from "@/components/ui/states";
import { useToast } from "@/components/ui/toast";
import { codeOf, statusOf } from "@/lib/api";
import { fill } from "@/lib/format";
import { platformApi } from "@/lib/platform-api";
import {
  kindName,
  mailFailure,
  mailRefusal,
  senderOf,
  type ClientMailSettings,
  type MailConnection,
  type MailTest,
} from "./mail-shared";
import type { PlatformProps, PlatformText } from "./types";

/** An address as the API takes it for a mail header: the plain form. */
const ADDRESS_PATTERN = "[A-Za-z0-9.!#$%&'*+\\/=?\\^_`\\{\\|\\}~\\-]+@[A-Za-z0-9\\-]+(\\.[A-Za-z0-9\\-]+)+";
/** A sender's name, as the API takes it: one line, without < > or ". */
const NAME_PATTERN = '[^<>"]{1,100}';

/**
 * How a client's email is sent, for Trustline's staff: through Trustline's
 * own service and sender, or through one of the mail connections with a
 * sender of the client's own; how its email goes out now; and a test
 * message to an address typed here.
 */
export function ClientMail({ lang, t, tenantId }: PlatformProps & { tenantId: string }) {
  const m = t.mail.client;
  const toast = useToast();
  const [settings, setSettings] = useState<ClientMailSettings | null>(null);
  const [connections, setConnections] = useState<MailConnection[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const [round, setRound] = useState(0);
  const [chosen, setChosen] = useState("");
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Visited pages stay mounted: a refusal said here does not wait for the next visit.
  useLayoutEffect(() => () => setError(null), []);

  useEffect(() => {
    let current = true;
    Promise.all([
      platformApi<ClientMailSettings>(`/tenants/${tenantId}/mail`),
      platformApi<MailConnection[]>("/mail/connections"),
    ]).then(
      ([s, list]) => {
        if (!current) return;
        setSettings(s);
        setConnections(list);
        setChosen(s.connection?.id ?? "");
        setProblem(null);
      },
      (err) => {
        if (current) setProblem(statusOf(err) === 404 ? t.notFound : t.loadError);
      },
    );
    return () => {
      current = false;
    };
  }, [tenantId, t, round]);

  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const text = (name: string) => String(data.get(name) ?? "").trim();
    const replyTo = text("replyTo");
    const body = chosen
      ? { connectionId: chosen, fromAddress: text("fromAddress"), fromName: text("fromName"), replyTo: replyTo || null }
      : { connectionId: null };
    setBusy(true);
    setError(null);
    try {
      const saved = await platformApi<ClientMailSettings>(`/tenants/${tenantId}/mail`, { method: "PUT", body });
      setSettings(saved);
      setChosen(saved.connection?.id ?? "");
      setRevision((n) => n + 1);
      toast(m.saved);
    } catch (err) {
      // A refusal without a code is the addresses or the name.
      setError(statusOf(err) === 400 && !codeOf(err) ? m.invalid : mailRefusal(t, lang, err));
    }
    setBusy(false);
  }

  if (problem) {
    return (
      <Panel title={m.title}>
        <ErrorState onRetry={() => setRound((n) => n + 1)}>{problem}</ErrorState>
      </Panel>
    );
  }
  if (!settings) {
    return (
      <Panel title={m.title}>
        <Skeleton label={t.loading} rows={3} />
      </Panel>
    );
  }

  const current = settings.connection;
  // Only an active connection can be given; the one in use stays listed, deactivated or not.
  const choices = connections.filter((c) => c.active || c.id === current?.id);
  const picked = connections.find((c) => c.id === chosen);

  return (
    <Panel title={m.title}>
      <div className="flex flex-col gap-5 p-4 text-sm">
        <p className="text-muted">{m.help}</p>
        <Delivery t={t} settings={settings} />

        <form key={revision} onSubmit={(e) => void save(e)} className="flex flex-col gap-4">
          <Field label={m.service}>
            <select name="connectionId" value={chosen} onChange={(e) => setChosen(e.target.value)} className={inputClass}>
              <option value="">{m.trustline}</option>
              {choices.map((c) => (
                <option key={c.id} value={c.id}>
                  {fill(c.active ? m.connectionOption : m.inactiveOption, { name: c.name, kind: kindName(t, c.kind) })}
                </option>
              ))}
            </select>
          </Field>
          {choices.length === 0 && (
            <p className="text-muted">
              {m.noConnections}{" "}
              <Link href={`/${lang}/platform/mail`} className="text-accent-text underline">
                {m.connectionsLink}
              </Link>
            </p>
          )}
          {chosen === "" ? (
            <p className="text-muted">{m.trustlineHelp}</p>
          ) : (
            <>
              {picked && pickedProblem(m, picked) && <Banner tone="warn">{pickedProblem(m, picked)}</Banner>}
              <Field label={m.fromAddress} help={m.fromAddressHelp}>
                <input
                  name="fromAddress"
                  type="email"
                  required
                  maxLength={254}
                  pattern={ADDRESS_PATTERN}
                  autoComplete="off"
                  spellCheck={false}
                  defaultValue={settings.fromAddress ?? ""}
                  dir="ltr"
                  className={inputClass}
                />
              </Field>
              <Field label={m.fromName} help={m.fromNameHelp}>
                <input
                  name="fromName"
                  required
                  maxLength={100}
                  pattern={NAME_PATTERN}
                  autoComplete="off"
                  defaultValue={settings.fromName ?? ""}
                  dir="auto"
                  className={inputClass}
                />
              </Field>
              <Field label={m.replyTo} help={m.replyToHelp} optional>
                <input
                  name="replyTo"
                  type="email"
                  maxLength={254}
                  pattern={ADDRESS_PATTERN}
                  autoComplete="off"
                  spellCheck={false}
                  defaultValue={settings.replyTo ?? ""}
                  dir="ltr"
                  className={inputClass}
                />
              </Field>
            </>
          )}
          {error && (
            <p role="alert" className="rounded-control border border-danger/40 bg-danger-soft px-3 py-2 text-danger">
              {error}
            </p>
          )}
          <div>
            <Button type="submit" busy={busy}>
              {busy ? m.saving : m.save}
            </Button>
          </div>
        </form>

        <TestMessage lang={lang} t={t} tenantId={tenantId} />
      </div>
    </Panel>
  );
}

/** How the client's email goes out now, and from whom. */
function Delivery({ t, settings: s }: Pick<PlatformProps, "t"> & { settings: ClientMailSettings }) {
  const m = t.mail.client;
  const tone = s.delivery === "smtp" ? "good" : s.delivery === "held" ? "danger" : "warn";
  const state = (m.delivery as Record<string, string>)[s.delivery] ?? s.delivery;
  return (
    <div className="flex flex-col gap-2 rounded-md border border-line p-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium">{m.now}</span>
        <Pill tone={tone}>{state}</Pill>
      </div>
      <dl className="grid gap-x-4 gap-y-1 text-muted sm:grid-cols-[max-content_1fr]">
        <dt>{m.service}</dt>
        <dd className="text-foreground">
          {s.connection ? fill(m.connectionOption, { name: s.connection.name, kind: kindName(t, s.connection.kind) }) : m.trustline}
        </dd>
        <dt>{m.sender}</dt>
        <dd className="text-foreground">
          <bdi dir="ltr">{senderOf(s.from)}</bdi>
        </dd>
        {s.replyTo && (
          <>
            <dt>{m.replyTo}</dt>
            <dd className="text-foreground">
              <bdi dir="ltr">{s.replyTo}</bdi>
            </dd>
          </>
        )}
      </dl>
      {s.delivery === "held" && (
        <Banner tone="danger" title={m.heldTitle}>
          <p>{(s.held && (m.held as Record<string, string>)[s.held]) || m.held.other}</p>
        </Banner>
      )}
      {s.delivery === "outbox" && <p className="text-muted">{m.outboxHelp}</p>}
    </div>
  );
}

/** Why a test could not be sent (409), by the API's code. */
const HELD_TEST = {
  credentials_missing: "credentials_missing",
  credential_host_mismatch: "credential_host_mismatch",
  host_not_allowed: "host_not_allowed",
  login_required: "login_required",
  connection_inactive: "connection_inactive",
} as const satisfies Record<string, keyof PlatformText["mail"]["client"]["test"]>;

/** What will stop the chosen connection from sending, if anything. */
function pickedProblem(m: PlatformText["mail"]["client"], c: MailConnection): string | null {
  if (c.hostAllowed === false) return m.pickedHostNotAllowed;
  if (c.credentialEnv !== null && !c.credentialsPresent) return m.pickedMissing;
  if (c.credentialHostMatches === false) return m.pickedOtherHost;
  return null;
}

/** One test message, through the client's service, to an address typed here. */
function TestMessage({ lang, t, tenantId }: PlatformProps & { tenantId: string }) {
  const m = t.mail.client.test;
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean | null; text: string } | null>(null);
  useLayoutEffect(() => () => setResult(null), []);

  async function send(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const to = String(new FormData(form).get("to") ?? "").trim();
    setBusy(true);
    setResult(null);
    try {
      const r = await platformApi<MailTest>(`/tenants/${tenantId}/mail/test`, { method: "POST", body: { to } });
      if (r.sent === null) setResult({ ok: null, text: m.kept });
      else if (r.sent) {
        setResult({ ok: true, text: fill(r.via === "connection" ? m.sentConnection : m.sentDeployment, { to }) });
        form.reset();
      } else setResult({ ok: false, text: `${m.failed} ${mailFailure(t, r.code)}` });
    } catch (err) {
      const code = codeOf(err);
      // 409: the client's connection cannot send now, and nothing was tried.
      const held = statusOf(err) === 409 && code && Object.hasOwn(HELD_TEST, code) ? m[HELD_TEST[code as keyof typeof HELD_TEST]] : null;
      setResult({
        ok: false,
        text: held ?? (statusOf(err) === 400 ? m.invalid : mailRefusal(t, lang, err, "tests")),
      });
    }
    setBusy(false);
  }

  return (
    <form onSubmit={(e) => void send(e)} className="flex flex-col gap-3 border-t border-line pt-4">
      <p className="font-medium">{m.title}</p>
      <p className="text-muted">{m.help}</p>
      <Field label={m.to}>
        <input
          name="to"
          type="email"
          required
          maxLength={254}
          pattern={ADDRESS_PATTERN}
          autoComplete="off"
          spellCheck={false}
          dir="ltr"
          className={inputClass}
        />
      </Field>
      {result && (
        <p
          role={result.ok === false ? "alert" : "status"}
          className={result.ok === false ? "text-danger" : result.ok ? "text-good" : "text-muted"}
        >
          {result.text}
        </p>
      )}
      <div>
        <Button type="submit" variant="secondary" busy={busy}>
          {busy ? m.sending : m.send}
        </Button>
      </div>
    </form>
  );
}
