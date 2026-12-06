"use client";

import Link from "next/link";
import { useEffect, useLayoutEffect, useState, type FormEvent } from "react";
import { Banner } from "@/components/ui/banner";
import { Button } from "@/components/ui/button";
import { Drawer } from "@/components/ui/drawer";
import { Field, inputClass } from "@/components/ui/field";
import { PageHeader } from "@/components/ui/page-header";
import { EmptyState, Panel } from "@/components/ui/panel";
import { Pill } from "@/components/ui/pill";
import { ErrorState, Skeleton } from "@/components/ui/states";
import { useToast } from "@/components/ui/toast";
import { codeOf, detailsOf } from "@/lib/api";
import { numberFormat } from "@/lib/format";
import { pick } from "@/lib/localized";
import { platformApi, type Client } from "@/lib/platform-api";
import {
  CREDENTIAL_ENV_PATTERN,
  kindName,
  mailFailure,
  mailKinds,
  mailRefusal,
  mailTls,
  senderOf,
  tlsName,
  type MailConnection,
  type MailDefault,
  type MailKind,
  type MailVerify,
} from "./mail-shared";
import type { PlatformProps } from "./types";

/** A refusal to deactivate: the words, and the clients that keep it in use. */
type Refusal = { text: string; clients: { id: string; name: string }[] };

const without = <T,>(record: Record<string, T>, key: string) =>
  Object.fromEntries(Object.entries(record).filter(([k]) => k !== key));

/**
 * Trustline's mail, for its staff: the deployment's own mail service and
 * what is wrong with it, and the mail connections a client can send through
 * instead, with their checks. A connection's credential is never typed or
 * shown here, only the name of the server's variable that holds it and
 * whether that is set.
 */
export function MailOverview({ lang, t }: PlatformProps) {
  const m = t.mail;
  const c = m.connections;
  const numbers = numberFormat(lang);
  const toast = useToast();
  const [deployment, setDeployment] = useState<MailDefault | null>(null);
  const [connections, setConnections] = useState<MailConnection[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [round, setRound] = useState(0);
  const [editing, setEditing] = useState<MailConnection | "new" | null>(null);
  const [checked, setChecked] = useState<Record<string, { ok: boolean | null; text: string }>>({});
  const [checking, setChecking] = useState<string | null>(null);
  const [switching, setSwitching] = useState<string | null>(null);
  const [refused, setRefused] = useState<Record<string, Refusal>>({});

  // Visited pages stay mounted: what was said here does not wait for the next visit.
  useLayoutEffect(
    () => () => {
      setEditing(null);
      setChecked({});
      setRefused({});
    },
    [],
  );

  useEffect(() => {
    let current = true;
    Promise.all([platformApi<MailDefault>("/mail/default"), platformApi<MailConnection[]>("/mail/connections")]).then(
      ([d, list]) => {
        if (!current) return;
        setDeployment(d);
        setConnections(list);
        setProblem(null);
      },
      () => {
        if (current) setProblem(t.loadError);
      },
    );
    return () => {
      current = false;
    };
  }, [round, t]);

  const reload = () => setRound((n) => n + 1);

  async function verify(x: MailConnection) {
    setChecking(x.id);
    setChecked((was) => without(was, x.id));
    try {
      const r = await platformApi<MailVerify>(`/mail/connections/${x.id}/verify`, { method: "POST", body: {} });
      const said =
        r.works === null
          ? { ok: null, text: m.verify.notChecked }
          : r.works
            ? { ok: true, text: m.verify.works }
            : { ok: false, text: `${m.verify.fails} ${mailFailure(t, r.code)}` };
      setChecked((was) => ({ ...was, [x.id]: said }));
      // The credential may have been set or removed since the list was read.
      if (r.credentialsPresent !== x.credentialsPresent) {
        setConnections((list) => list?.map((y) => (y.id === x.id ? { ...y, credentialsPresent: r.credentialsPresent } : y)) ?? list);
      }
    } catch (err) {
      setChecked((was) => ({ ...was, [x.id]: { ok: false, text: mailRefusal(t, lang, err, "checks") } }));
    }
    setChecking(null);
  }

  async function setActive(x: MailConnection, active: boolean) {
    setSwitching(x.id);
    setRefused((was) => without(was, x.id));
    try {
      const updated = await platformApi<MailConnection>(`/mail/connections/${x.id}`, { method: "PATCH", body: { active } });
      setConnections((list) => list?.map((y) => (y.id === x.id ? updated : y)) ?? list);
      toast(active ? c.activated : c.deactivated);
    } catch (err) {
      let refusal: Refusal = { text: mailRefusal(t, lang, err), clients: [] };
      if (codeOf(err) === "connection_in_use") {
        const ids = detailsOf(err).tenantIds;
        const tenantIds = Array.isArray(ids) ? ids.map(String) : [];
        // The clients by name, to open each; by its id where the list cannot be read.
        const names = await platformApi<Client[]>("/tenants").catch(() => [] as Client[]);
        refusal = {
          text: m.errors.connection_in_use,
          clients: tenantIds.map((id) => {
            const client = names.find((n) => n.id === id);
            return { id, name: client ? pick(client.name, lang, client.defaultLocale) : id };
          }),
        };
      }
      setRefused((was) => ({ ...was, [x.id]: refusal }));
    }
    setSwitching(null);
  }

  return (
    <>
      <PageHeader title={m.title} description={m.description} />
      {problem ? (
        <ErrorState onRetry={reload}>{problem}</ErrorState>
      ) : !deployment || !connections ? (
        <Skeleton label={t.loading} />
      ) : (
        <div className="mt-6 flex flex-col gap-6">
          <Deployment t={t} deployment={deployment} />

          <Panel
            title={c.title}
            actions={
              connections.length > 0 && (
                <Button variant="secondary" size="sm" onClick={() => setEditing("new")}>
                  {c.add}
                </Button>
              )
            }
          >
            <div className="flex flex-col gap-3 p-4">
              <p className="text-sm text-muted">{c.help}</p>
              {connections.length === 0 ? (
                <EmptyState kind="first" action={<Button onClick={() => setEditing("new")}>{c.add}</Button>}>
                  {c.empty}
                </EmptyState>
              ) : (
                <ul className="flex flex-col gap-3">
                  {connections.map((x) => {
                    const result = checked[x.id];
                    const refusal = refused[x.id];
                    return (
                      <li key={x.id} className="flex flex-col gap-2 rounded-md border border-line p-3 text-sm">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-medium">
                            <bdi dir="auto">{x.name}</bdi>
                          </span>
                          <span className="flex flex-wrap gap-1">
                            <Pill tone={x.active ? "good" : "neutral"}>{x.active ? c.active : c.inactive}</Pill>
                            {x.credentialEnv === null ? (
                              <Pill tone="neutral">{c.noLogin}</Pill>
                            ) : (
                              <Pill tone={x.credentialsPresent ? "good" : "danger"}>
                                {x.credentialsPresent ? c.credentialPresent : c.credentialMissing}
                              </Pill>
                            )}
                            {x.credentialHostMatches === false && <Pill tone="danger">{c.credentialOtherHost}</Pill>}
                            {x.hostAllowed === false && <Pill tone="danger">{c.hostNotAllowed}</Pill>}
                          </span>
                        </div>
                        {(x.credentialHostMatches === false || x.hostAllowed === false) && (
                          <p className="text-danger">
                            {x.hostAllowed === false ? mailFailure(t, "host_not_allowed") : mailFailure(t, "credential_host_mismatch")}{" "}
                            {x.clients > 0 && c.cannotSend}
                          </p>
                        )}
                        <dl className="grid gap-x-4 gap-y-1 text-muted sm:grid-cols-[max-content_1fr]">
                          <dt>{c.kind}</dt>
                          <dd className="text-foreground">{kindName(t, x.kind)}</dd>
                          <dt>{c.server}</dt>
                          <dd className="text-foreground">
                            <bdi dir="ltr">
                              {x.host}:{x.port}
                            </bdi>
                            {" · "}
                            {tlsName(t, x.tls)}
                          </dd>
                          {x.username !== null && (
                            <>
                              <dt>{c.username}</dt>
                              <dd>
                                <code dir="ltr" className="text-meta text-foreground">
                                  {x.username}
                                </code>
                              </dd>
                            </>
                          )}
                          <dt>{c.credential}</dt>
                          <dd>
                            {x.credentialEnv === null ? (
                              <span className="text-foreground">{c.noCredential}</span>
                            ) : (
                              <code dir="ltr" className="text-meta break-all text-foreground">
                                {x.credentialEnv}
                              </code>
                            )}
                          </dd>
                          <dt>{c.clientsLabel}</dt>
                          <dd className="text-foreground tabular-nums">{numbers.format(x.clients)}</dd>
                        </dl>
                        <div className="flex flex-wrap gap-2">
                          <Button variant="secondary" busy={checking === x.id} onClick={() => void verify(x)}>
                            {checking === x.id ? c.verifying : c.verify}
                          </Button>
                          <Button variant="secondary" onClick={() => setEditing(x)}>
                            {c.edit}
                          </Button>
                          <Button
                            variant="quiet"
                            busy={switching === x.id}
                            onClick={() => void setActive(x, !x.active)}
                          >
                            {x.active ? c.deactivate : c.activate}
                          </Button>
                        </div>
                        {result && (
                          <p
                            role="status"
                            className={result.ok === false ? "text-danger" : result.ok ? "text-good" : "text-muted"}
                          >
                            {result.text}
                          </p>
                        )}
                        {refusal && (
                          <div role="alert" className="flex flex-col gap-1 rounded-control border border-danger/40 bg-danger-soft px-3 py-2 text-danger">
                            <p>{refusal.text}</p>
                            {refusal.clients.length > 0 && (
                              <ul className="list-disc ps-5">
                                {refusal.clients.map((client) => (
                                  <li key={client.id}>
                                    <Link href={`/${lang}/platform/clients/${client.id}`} className="underline">
                                      <bdi>{client.name}</bdi>
                                    </Link>
                                  </li>
                                ))}
                              </ul>
                            )}
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </Panel>
        </div>
      )}
      <ConnectionForm
        lang={lang}
        t={t}
        connection={editing === "new" ? null : editing}
        open={editing !== null}
        onClose={() => setEditing(null)}
        onSaved={(created) => {
          setEditing(null);
          toast(created ? m.form.created : m.form.saved);
          reload();
        }}
      />
    </>
  );
}

/** The deployment's own mail service, as the server is configured. */
function Deployment({ t, deployment: d }: Pick<PlatformProps, "t"> & { deployment: MailDefault }) {
  const w = t.mail.deployment;
  return (
    <Panel title={w.title}>
      <div className="flex flex-col gap-3 p-4 text-sm">
        <p className="text-muted">{w.help}</p>
        <div className="flex flex-wrap gap-1">
          <Pill tone={d.delivery === "smtp" ? "good" : "warn"}>{d.delivery === "smtp" ? w.smtp : w.outbox}</Pill>
          <Pill tone={d.ownConnectionsSend ? "good" : "warn"}>{d.ownConnectionsSend ? w.ownSend : w.ownHeld}</Pill>
        </div>
        {d.delivery !== "smtp" && <p>{w.outboxHelp}</p>}
        <dl className="grid gap-x-4 gap-y-1 text-muted sm:grid-cols-[max-content_1fr]">
          <dt>{w.server}</dt>
          <dd className="text-foreground">
            {d.host ? (
              <>
                <bdi dir="ltr">
                  {d.host}
                  {d.port !== null && `:${d.port}`}
                </bdi>
                {d.tls && ` · ${tlsName(t, d.tls)}`}
              </>
            ) : (
              w.noServer
            )}
          </dd>
          <dt>{w.sender}</dt>
          <dd className="text-foreground">
            <bdi dir="ltr">{senderOf(d.from)}</bdi>
          </dd>
        </dl>
        {d.problems.length > 0 && (
          <Banner tone="warn" title={w.problems}>
            <Problems items={d.problems} />
          </Banner>
        )}
        {!d.ownConnectionsSend && d.ownConnectionProblems.length > 0 && (
          <Banner tone="warn" title={w.ownHeldHelp}>
            <Problems items={d.ownConnectionProblems} />
          </Banner>
        )}
      </div>
    </Panel>
  );
}

/** The server's own words about its settings: variable names, kept as they are. */
function Problems({ items }: { items: string[] }) {
  return (
    <ul dir="ltr" lang="en" className="list-disc ps-5 text-start font-mono text-meta">
      {items.map((p) => (
        <li key={p}>{p}</li>
      ))}
    </ul>
  );
}

/**
 * The lines to add to the server's mail credentials secret: the credential,
 * and for an SMTP server the host it is pinned to (a SendGrid key belongs to
 * smtp.sendgrid.net without one). Placed by plain replacement, not `fill`:
 * the text is copied into the secret, and must carry no invisible marks.
 */
function secretLines(f: PlatformProps["t"]["mail"]["form"], kind: MailKind, env: string, host: string) {
  const typed = env.trim();
  const name = new RegExp(`^${CREDENTIAL_ENV_PATTERN}$`).test(typed) ? typed : f.secretName;
  const lines = [f.secretLine.replace("{name}", name)];
  if (kind !== "sendgrid") {
    lines.push(f.secretHostLine.replace("{name}", name).replace("{host}", host.trim().toLowerCase() || f.secretHost));
  }
  return lines;
}

/**
 * A mail connection, new or edited, in a drawer. SendGrid's server, port,
 * TLS and user name are fixed and not asked. The credential is never typed:
 * only the name of the variable that holds it.
 */
function ConnectionForm({
  open,
  onClose,
  connection: x,
  ...props
}: PlatformProps & {
  connection: MailConnection | null;
  open: boolean;
  onClose: () => void;
  onSaved: (created: boolean) => void;
}) {
  const f = props.t.mail.form;
  const [busy, setBusy] = useState(false);
  // The fields mount with each opening, so each starts from the connection's own values.
  return (
    <Drawer open={open} onClose={() => !busy && onClose()} title={x ? f.editTitle : f.newTitle}>
      <ConnectionFields {...props} connection={x} onClose={onClose} busy={busy} setBusy={setBusy} />
    </Drawer>
  );
}

function ConnectionFields({
  lang,
  t,
  connection: x,
  onClose,
  onSaved,
  busy,
  setBusy,
}: PlatformProps & {
  connection: MailConnection | null;
  onClose: () => void;
  onSaved: (created: boolean) => void;
  busy: boolean;
  setBusy: (busy: boolean) => void;
}) {
  const f = t.mail.form;
  const [kind, setKind] = useState<MailKind>(x?.kind === "sendgrid" ? "sendgrid" : "smtp");
  const [tls, setTls] = useState<string>(x?.tls ?? "starttls");
  // What is typed, for the lines to add on the server.
  const [host, setHost] = useState(x?.host ?? "");
  const [env, setEnv] = useState(x?.credentialEnv ?? "");
  const [error, setError] = useState<string | null>(null);

  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const text = (name: string) => String(data.get(name) ?? "").trim();
    const name = text("name");
    const credentialEnv = text("credentialEnv");
    let body: Record<string, unknown>;
    if (kind === "sendgrid") {
      body = { name, credentialEnv };
    } else {
      const port = text("port");
      const username = text("username");
      body = {
        name,
        host: text("host"),
        tls,
        // Empty: the usual port for the TLS chosen, as the API takes it.
        ...(port ? { port: Number(port) } : x ? { port: tls === "implicit" ? 465 : 587 } : {}),
        username: username || null,
        credentialEnv: credentialEnv || null,
      };
    }
    if (!x) body = { kind, ...body, active: data.get("active") === "on" };
    setBusy(true);
    setError(null);
    try {
      await platformApi(x ? `/mail/connections/${x.id}` : "/mail/connections", {
        method: x ? "PATCH" : "POST",
        body,
      });
      setBusy(false);
      onSaved(!x);
    } catch (err) {
      setError(mailRefusal(t, lang, err));
      setBusy(false);
    }
  }

  return (
    <form onSubmit={(e) => void save(e)} className="flex flex-col gap-5">
      <Field label={f.kind} help={x ? f.kindFixed : undefined}>
        <select
          value={kind}
          disabled={!!x}
          onChange={(e) => setKind(e.target.value as MailKind)}
          className={inputClass}
        >
          {mailKinds.map((k) => (
            <option key={k} value={k}>
              {kindName(t, k)}
            </option>
          ))}
        </select>
      </Field>
      <Field label={f.name} help={f.nameHelp}>
        <input name="name" required maxLength={100} defaultValue={x?.name ?? ""} dir="auto" className={inputClass} />
      </Field>
      {kind === "sendgrid" ? (
        <Banner tone="info" title={f.sendgridFixedTitle}>
          <p>{f.sendgridFixed}</p>
        </Banner>
      ) : (
        <>
          <Field label={f.host} help={f.hostHelp}>
            <input
              name="host"
              required
              maxLength={253}
              pattern="[A-Za-z0-9]([A-Za-z0-9.\-]*[A-Za-z0-9])?"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              defaultValue={x?.host ?? ""}
              onChange={(e) => setHost(e.target.value)}
              dir="ltr"
              className={inputClass}
            />
          </Field>
          <div className="grid gap-5 sm:grid-cols-2">
            <Field label={f.tls} help={f.tlsHelp}>
              <select name="tls" value={tls} onChange={(e) => setTls(e.target.value)} className={inputClass}>
                {mailTls.map((v) => (
                  <option key={v} value={v}>
                    {tlsName(t, v)}
                  </option>
                ))}
              </select>
            </Field>
            <Field label={f.port} help={f.portHelp} optional>
              <input
                name="port"
                type="number"
                min={1}
                max={65535}
                inputMode="numeric"
                placeholder={tls === "implicit" ? "465" : "587"}
                defaultValue={x?.port ?? ""}
                dir="ltr"
                className={`${inputClass} max-w-32`}
              />
            </Field>
          </div>
          <Field label={f.username} help={f.usernameHelp} optional>
            <input
              name="username"
              maxLength={200}
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              defaultValue={x?.username ?? ""}
              dir="ltr"
              className={inputClass}
            />
          </Field>
        </>
      )}
      <Field
        label={f.credentialEnv}
        help={kind === "sendgrid" ? f.credentialEnvHelpSendgrid : f.credentialEnvHelp}
        optional={kind !== "sendgrid"}
      >
        <input
          name="credentialEnv"
          required={kind === "sendgrid"}
          maxLength={66}
          pattern={CREDENTIAL_ENV_PATTERN}
          placeholder="MAIL_CREDENTIAL_"
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          defaultValue={x?.credentialEnv ?? ""}
          onChange={(e) => setEnv(e.target.value)}
          dir="ltr"
          className={`${inputClass} font-mono`}
        />
      </Field>
      <div className="flex flex-col gap-2 rounded-control border border-line bg-sunken px-3 py-2 text-meta text-muted">
        <p>{f.secretNote}</p>
        <code dir="ltr" className="flex flex-col text-start break-all text-foreground">
          {secretLines(f, kind, env, host).map((line) => (
            <span key={line}>{line}</span>
          ))}
        </code>
        <p>{f.hostNote}</p>
        {kind === "sendgrid" && <p>{f.hostNoteSendgrid}</p>}
      </div>
      {!x && (
        <div className="flex flex-col gap-1">
          <label className="flex min-h-11 items-center gap-3 text-sm font-medium">
            <input type="checkbox" name="active" defaultChecked className="size-4 accent-accent" />
            {f.active}
          </label>
          <p className="text-meta text-muted">{f.activeHelp}</p>
        </div>
      )}
      {error && (
        <p role="alert" className="rounded-control border border-danger/40 bg-danger-soft px-3 py-2 text-sm text-danger">
          {error}
        </p>
      )}
      <div className="sticky bottom-0 -mx-5 flex flex-wrap gap-2 border-t border-line bg-raised px-5 py-3">
        <Button type="submit" busy={busy}>
          {busy ? f.saving : x ? f.save : f.create}
        </Button>
        <Button variant="secondary" onClick={onClose} disabled={busy}>
          {f.cancel}
        </Button>
      </div>
    </form>
  );
}
