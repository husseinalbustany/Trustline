"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useLayoutEffect, useState, type FormEvent, type ReactNode } from "react";
import { can, useSession } from "@/components/shell/session";
import { Button } from "@/components/ui/button";
import { DataList } from "@/components/ui/data-list";
import { Drawer } from "@/components/ui/drawer";
import { Field, inputClass } from "@/components/ui/field";
import { PageHeader } from "@/components/ui/page-header";
import { EmptyState, Panel } from "@/components/ui/panel";
import { Pill } from "@/components/ui/pill";
import type { Dictionary } from "@/i18n/dictionaries";
import { api, statusOf } from "@/lib/api";
import { dateTimeFormat, durationFormat, fill, languageNameIn, momentFrom, numberFormat } from "@/lib/format";
import { pick, type Localized } from "@/lib/localized";
import {
  readSentEmailQuery,
  sentEmailCategories,
  sentEmailQueryString,
  sentEmailStatuses,
  sentEmailTone,
  type SentEmailEntry,
  type SentEmailKinds,
  type SentEmailPage,
  type SentEmailQuery,
  type SentEmailStatus,
} from "@/lib/sent-email";
import { SettingsTabs } from "./settings-tabs";

export type SentEmailText = Dictionary["sentEmail"];

const PAGE_SIZE = 50;
/** What the API keeps the log for, until it says otherwise. */
const RETENTION_DAYS = 30;

/** The log as loaded for one set of filters: its pages so far, and where the next begins. */
type Loaded = { query: string; items: SentEmailEntry[]; next: string | null; retentionDays: number };

/**
 * The sent-email log, for whoever holds `email.log.view` for the whole
 * organization: every email Trustline sent, or tried to send, to the
 * organization's people in the last 30 days, newest first, filtered by
 * person, address, kind, status and days, all in the address. An entry
 * opens in a drawer with all it holds. Nothing here changes anything.
 */
export function SentEmailLog({
  lang,
  t,
  tabs,
}: {
  lang: string;
  t: SentEmailText;
  tabs: Dictionary["admin"]["settings"]["tabs"];
}) {
  const session = useSession();
  const allowed = session.scope?.["email.log.view"] === "all";
  // Held for some units only: the log is everyone's, so that opens nothing.
  const partly = !allowed && can(session, "email.log.view");
  const asked = readSentEmailQuery(useSearchParams());
  const query = sentEmailQueryString(asked);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [failed, setFailed] = useState<{ query: string; text: string; retry: boolean } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [more, setMore] = useState<"busy" | "failed" | null>(null);
  const [kinds, setKinds] = useState<SentEmailKinds | null>(null);
  const [kindsFailed, setKindsFailed] = useState(false);
  const [open, setOpen] = useState<SentEmailEntry | null>(null);
  // Visited pages stay mounted: the drawer is closed when this one is left.
  useLayoutEffect(() => () => setOpen(null), []);

  useEffect(() => {
    if (!allowed) return;
    let current = true;
    const q = new URLSearchParams(query);
    q.set("pageSize", String(PAGE_SIZE));
    api<SentEmailPage>(`/settings/email/sent?${q}`).then(
      (page) => {
        if (!current) return;
        setLoaded({ query, items: page.items, next: page.next, retentionDays: page.retentionDays });
        setFailed(null);
        setMore(null);
      },
      (err) => {
        if (!current) return;
        const status = statusOf(err);
        // Trying again changes nothing for a refusal, or for filters the API cannot use.
        setFailed({
          query,
          text: status === 403 ? t.noAccess : status === 400 ? t.invalid : t.loadError,
          retry: status !== 403 && status !== 400,
        });
      },
    );
    return () => {
      current = false;
    };
  }, [allowed, query, t, attempt]);

  useEffect(() => {
    if (!allowed) return;
    let current = true;
    api<SentEmailKinds>("/settings/email/sent/kinds").then(
      (answer) => {
        if (current) setKinds(answer);
      },
      () => {
        if (current) setKindsFailed(true);
      },
    );
    return () => {
      current = false;
    };
  }, [allowed]);

  const go = (next: Partial<SentEmailQuery>) => {
    const q = sentEmailQueryString({ ...asked, ...next });
    window.history.pushState(null, "", `${window.location.pathname}${q ? `?${q}` : ""}`);
  };
  const clear = () => go({ userId: "", address: "", kind: "", status: "", from: "", to: "" });

  async function loadMore() {
    if (!loaded?.next || loaded.query !== query) return;
    const from = loaded;
    setMore("busy");
    const q = new URLSearchParams(query);
    q.set("pageSize", String(PAGE_SIZE));
    q.set("before", from.next ?? "");
    try {
      const page = await api<SentEmailPage>(`/settings/email/sent?${q}`);
      setLoaded((was) => {
        // The filters changed meanwhile: this page belongs to the old ones.
        if (!was || was.query !== from.query || was.next !== from.next) return was;
        const seen = new Set(was.items.map((x) => x.id));
        return { ...was, items: [...was.items, ...page.items.filter((x) => !seen.has(x.id))], next: page.next };
      });
      setMore(null);
    } catch {
      setMore("failed");
    }
  }

  const page = loaded?.query === query ? loaded : null;
  const problem = !page && failed?.query === query ? failed : null;
  const filtered = Object.values(asked).some(Boolean);
  const days = page?.retentionDays ?? kinds?.retentionDays ?? RETENTION_DAYS;
  const period = durationFormat(lang)(days, "day");

  const header = (
    <>
      <PageHeader title={t.title} description={t.description} />
      <SettingsTabs lang={lang} t={tabs} current="sentEmail" />
    </>
  );

  if (!allowed) {
    return (
      <>
        {header}
        <div className="mt-6">
          <Panel>
            <EmptyState>{partly ? t.wholeOrganization : t.noAccess}</EmptyState>
          </Panel>
        </div>
      </>
    );
  }

  return (
    <>
      {header}
      <div className="mt-6 flex flex-col gap-6">
        <div className="flex flex-col gap-1 text-sm text-muted">
          <p>{fill(t.retention, { period })}</p>
          {/* "Sent" is the mail service's acceptance, not proof of delivery. */}
          <p>{t.sentMeaning}</p>
        </div>
        <Filters
          lang={lang}
          t={t}
          asked={asked}
          kinds={kinds}
          kindsFailed={kindsFailed}
          items={page?.items ?? []}
          onApply={go}
          onClear={clear}
        />
        <Panel>
          <EntryList
            lang={lang}
            t={t}
            items={page?.items ?? []}
            state={problem ? "error" : !page ? "loading" : "ready"}
            error={problem?.text ?? null}
            onRetry={
              problem?.retry
                ? () => {
                    setFailed(null);
                    setAttempt((n) => n + 1);
                  }
                : undefined
            }
            empty={
              filtered ? (
                <EmptyState kind="filtered" onClear={clear}>
                  {t.emptyFiltered}
                </EmptyState>
              ) : (
                <EmptyState kind="first">{fill(t.empty, { period })}</EmptyState>
              )
            }
            onOpen={setOpen}
          />
          {page && page.items.length > 0 && (page.next || more === "failed") && (
            <div className="flex flex-wrap items-center gap-3 border-t border-line px-4 py-3">
              {page.next && (
                <Button variant="secondary" busy={more === "busy"} onClick={() => void loadMore()}>
                  {more === "busy" ? t.list.loadingMore : t.list.loadMore}
                </Button>
              )}
              {more === "failed" && (
                <p role="alert" className="text-sm text-danger">
                  {t.list.moreError}
                </p>
              )}
            </div>
          )}
        </Panel>
      </div>
      <EntryDrawer
        lang={lang}
        t={t}
        entry={open}
        onClose={() => setOpen(null)}
        onPerson={(userId) => {
          setOpen(null);
          go({ userId });
        }}
      />
    </>
  );
}

/** The words for one entry's parts, shared by the list and the drawer. */
function useWording(lang: string, t: SentEmailText) {
  const session = useSession();
  const { defaultLocale, timeZone } = session.tenant;
  const kinds = t.kinds as Record<string, string>;
  const statuses = t.statuses as Record<string, string>;
  const reasons = t.reasons as Record<string, string>;
  const categories = t.categories as Record<string, string>;
  const r = t.routes;
  const moment = dateTimeFormat(lang, timeZone);
  return {
    when: (iso: string | null | undefined) => {
      const date = momentFrom(iso);
      return date ? moment.format(date) : null;
    },
    kind: (kind: string) => kinds[kind] ?? kind,
    status: (status: string) => statuses[status] ?? status,
    reason: (reason: string | null) => (reason ? (reasons[reason] ?? reason) : null),
    category: (category: string) => categories[category] ?? category,
    route: (e: SentEmailEntry) =>
      e.route === "connection"
        ? e.connectionKind === "sendgrid"
          ? r.connectionSendgrid
          : e.connectionKind === "smtp"
            ? r.connectionSmtp
            : r.connection
        : e.route === "deployment"
          ? r.deployment
          : e.route === "outbox"
            ? r.outbox
            : r.none,
    name: (e: SentEmailEntry) =>
      e.recipient.name
        ? pick(e.recipient.name, lang, defaultLocale)
        : e.recipient.userId
          ? t.recipient.formerUser
          : t.recipient.noPerson,
    tone: (status: string) => sentEmailTone[status as SentEmailStatus] ?? "neutral",
  };
}

/** An address: always left to right, in its own run of text. */
function Address({ t, address }: { t: SentEmailText; address: string | null }) {
  return address ? (
    <bdi dir="ltr" className="[overflow-wrap:anywhere]">
      {address}
    </bdi>
  ) : (
    <span>{t.recipient.noAddress}</span>
  );
}

/** Under the badge: why, the error's code, and when it is tried again. */
function StatusNotes({ lang, t, entry }: { lang: string; t: SentEmailText; entry: SentEmailEntry }) {
  const w = useWording(lang, t);
  const reason = w.reason(entry.reason);
  const next = w.when(entry.nextAttemptAt);
  if (!reason && !entry.error && !next) return null;
  return (
    <span className="mt-1 flex flex-col gap-0.5 text-meta text-muted">
      {reason && <span>{reason}</span>}
      {entry.error && <span>{fill(t.list.error, { code: entry.error })}</span>}
      {next && <span>{fill(t.list.nextAttempt, { when: next })}</span>}
    </span>
  );
}

/** The log: a table on a desktop, cards on a phone. Each entry opens in the drawer. */
function EntryList({
  lang,
  t,
  items,
  state,
  error,
  onRetry,
  empty,
  onOpen,
}: {
  lang: string;
  t: SentEmailText;
  items: SentEmailEntry[];
  state: "loading" | "error" | "ready";
  error: string | null;
  onRetry?: () => void;
  empty: ReactNode;
  onOpen: (entry: SentEmailEntry) => void;
}) {
  const w = useWording(lang, t);
  const c = t.list;
  // The subject as sent, in its own language's direction; the kind for one never written.
  const title = (e: SentEmailEntry) =>
    e.subject ? (
      <bdi dir="auto" className="break-words">
        {e.subject}
      </bdi>
    ) : (
      <span>{w.kind(e.kind)}</span>
    );
  return (
    <DataList
      caption={c.label}
      rows={items}
      rowKey={(e) => e.id}
      state={state}
      loadingLabel={t.loading}
      error={error}
      onRetry={onRetry}
      empty={empty}
      columns={[
        {
          key: "when",
          header: c.when,
          className: "whitespace-nowrap",
          cell: (e) => <time dateTime={e.queuedAt}>{w.when(e.queuedAt)}</time>,
        },
        {
          key: "recipient",
          header: c.recipient,
          cell: (e) => (
            <span className="flex flex-col">
              <bdi className="font-medium">{w.name(e)}</bdi>
              <span className="text-meta text-muted">
                <Address t={t} address={e.recipient.address} />
              </span>
            </span>
          ),
        },
        {
          key: "email",
          header: c.email,
          cell: (e) => (
            <span className="flex flex-col items-start">
              <button
                type="button"
                onClick={() => onOpen(e)}
                className="text-start font-medium text-accent-text hover:underline"
              >
                {title(e)}
              </button>
              {e.subject && <span className="text-meta text-muted">{w.kind(e.kind)}</span>}
            </span>
          ),
        },
        {
          key: "status",
          header: c.status,
          cell: (e) => (
            <span className="flex flex-col items-start">
              <Pill tone={w.tone(e.status)}>{w.status(e.status)}</Pill>
              <StatusNotes lang={lang} t={t} entry={e} />
            </span>
          ),
        },
        { key: "route", header: c.route, cell: (e) => w.route(e) },
      ]}
      card={(e) => (
        <button
          type="button"
          onClick={() => onOpen(e)}
          className="flex w-full flex-col items-start gap-1 text-start text-sm"
        >
          <span className="flex w-full flex-wrap items-start justify-between gap-x-3 gap-y-1">
            <span className="min-w-0 font-medium text-accent-text">{title(e)}</span>
            <Pill tone={w.tone(e.status)}>{w.status(e.status)}</Pill>
          </span>
          <span className="flex max-w-full flex-wrap gap-x-2 text-muted">
            <bdi className="text-foreground">{w.name(e)}</bdi>
            <span className="min-w-0">
              <Address t={t} address={e.recipient.address} />
            </span>
          </span>
          <span className="text-meta text-muted">
            {e.subject && <>{w.kind(e.kind)} · </>}
            <time dateTime={e.queuedAt}>{w.when(e.queuedAt)}</time>
            {" · "}
            {w.route(e)}
          </span>
          <StatusNotes lang={lang} t={t} entry={e} />
        </button>
      )}
    />
  );
}

/** The filters, in the address: the person, part of the address, the kind, the status and the days. */
function Filters({
  lang,
  t,
  asked,
  kinds,
  kindsFailed,
  items,
  onApply,
  onClear,
}: {
  lang: string;
  t: SentEmailText;
  asked: SentEmailQuery;
  kinds: SentEmailKinds | null;
  kindsFailed: boolean;
  items: SentEmailEntry[];
  onApply: (q: Partial<SentEmailQuery>) => void;
  onClear: () => void;
}) {
  const session = useSession();
  const f = t.filters;
  const w = useWording(lang, t);
  const statuses = kinds?.statuses ?? sentEmailStatuses;
  const [personName, setPersonName] = useState<{ id: string; name: string } | null>(null);

  // The chosen person's name: from an entry shown, or else from their page
  // when the reader may open it. Without either, "the chosen person".
  const shown = asked.userId ? items.find((x) => x.recipient.userId === asked.userId && x.recipient.name) : null;
  const mayReadUsers = !!session.scope?.["users.manage"];
  useEffect(() => {
    if (!asked.userId || shown || !mayReadUsers) return;
    let current = true;
    api<{ id: string; name: Localized }>(`/users/${asked.userId}`).then(
      (user) => {
        if (current) setPersonName({ id: user.id, name: pick(user.name, lang, session.tenant.defaultLocale) });
      },
      // Not named: the chip says "the chosen person".
      () => {},
    );
    return () => {
      current = false;
    };
  }, [asked.userId, shown, mayReadUsers, lang, session.tenant.defaultLocale]);
  const name = shown
    ? w.name(shown)
    : personName?.id === asked.userId
      ? personName.name
      : f.personUnnamed;

  function apply(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const read = (k: string) => String(data.get(k) ?? "").trim();
    onApply({
      address: read("address"),
      kind: read("kind"),
      status: read("status"),
      from: read("from"),
      to: read("to"),
    });
  }

  return (
    <Panel title={f.title}>
      <form key={sentEmailQueryString(asked)} onSubmit={apply} className="flex flex-col gap-4 p-4">
        {asked.userId && (
          <div className="flex flex-wrap gap-2">
            <span className="inline-flex items-center gap-2 rounded-full border border-line bg-sunken px-3 py-1 text-sm">
              {fill(f.person, { name })}
              <button
                type="button"
                onClick={() => onApply({ userId: "" })}
                className="text-meta text-accent-text hover:underline"
              >
                {f.remove}
              </button>
            </span>
          </div>
        )}
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Field label={f.address} help={f.addressHelp}>
            <input
              type="search"
              name="address"
              defaultValue={asked.address}
              maxLength={254}
              dir="ltr"
              autoComplete="off"
              spellCheck={false}
              className={inputClass}
            />
          </Field>
          <Field label={f.kind} help={kindsFailed ? f.kindsError : undefined}>
            <select name="kind" defaultValue={asked.kind} className={inputClass}>
              <option value="">{f.anyKind}</option>
              {/* Kept while the list loads, so the address's choice shows. */}
              {!kinds && asked.kind && <option value={asked.kind}>{w.kind(asked.kind)}</option>}
              {kinds &&
                sentEmailCategories.map((category) => {
                  const inIt = kinds.kinds.filter((k) => k.category === category);
                  if (inIt.length === 0) return null;
                  return (
                    <optgroup key={category} label={w.category(category)}>
                      {inIt
                        .map((k) => ({ kind: k.kind, label: w.kind(k.kind) }))
                        .sort((a, b) => a.label.localeCompare(b.label, lang))
                        .map((k) => (
                          <option key={k.kind} value={k.kind}>
                            {k.label}
                          </option>
                        ))}
                    </optgroup>
                  );
                })}
            </select>
          </Field>
          <Field label={f.status}>
            <select name="status" defaultValue={asked.status} className={inputClass}>
              <option value="">{f.anyStatus}</option>
              {statuses.map((s) => (
                <option key={s} value={s}>
                  {w.status(s)}
                </option>
              ))}
            </select>
          </Field>
          <Field label={f.from}>
            <input type="date" name="from" defaultValue={asked.from} dir="ltr" className={inputClass} />
          </Field>
          <Field label={f.to}>
            <input type="date" name="to" defaultValue={asked.to} dir="ltr" className={inputClass} />
          </Field>
        </div>
        <p className="text-meta text-muted">{f.datesHelp}</p>
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit">{f.apply}</Button>
          <button type="button" onClick={onClear} className="text-sm text-accent-text hover:underline">
            {f.clear}
          </button>
        </div>
      </form>
    </Panel>
  );
}

/**
 * One entry, with all it holds: read again when it opens, so an email
 * still being tried shows where it stands now.
 */
function EntryDrawer({
  lang,
  t,
  entry,
  onClose,
  onPerson,
}: {
  lang: string;
  t: SentEmailText;
  entry: SentEmailEntry | null;
  onClose: () => void;
  onPerson: (userId: string) => void;
}) {
  const session = useSession();
  const w = useWording(lang, t);
  const d = t.detail;
  const [fresh, setFresh] = useState<SentEmailEntry | null>(null);
  const [stale, setStale] = useState<{ id: string; gone: boolean } | null>(null);
  const id = entry?.id ?? null;

  useEffect(() => {
    if (!id) return;
    let current = true;
    api<SentEmailEntry>(`/settings/email/sent/${id}`).then(
      (answer) => {
        if (current) setFresh(answer);
      },
      (err) => {
        if (current) setStale({ id, gone: statusOf(err) === 404 });
      },
    );
    return () => {
      current = false;
    };
  }, [id]);

  const shown = fresh && fresh.id === id ? fresh : entry;
  const note = stale && stale.id === id && fresh?.id !== id ? (stale.gone ? d.gone : d.refreshError) : null;
  const language = languageNameIn(lang);
  const numbers = numberFormat(lang);
  const opensPerson =
    shown?.recipient.userId && session.scope?.["users.manage"] ? `/${lang}/admin/users/${shown.recipient.userId}` : null;

  const row = (label: string, value: ReactNode) => (
    <div className="flex flex-col gap-0.5 border-b border-line py-2.5 last:border-b-0 sm:grid sm:grid-cols-[10rem_minmax(0,1fr)] sm:gap-3">
      <dt className="text-meta text-muted">{label}</dt>
      <dd className="min-w-0 text-sm">{value}</dd>
    </div>
  );

  return (
    <Drawer
      open={!!entry}
      onClose={onClose}
      title={shown ? (shown.subject ? <bdi dir="auto">{shown.subject}</bdi> : w.kind(shown.kind)) : ""}
    >
      {shown && (
        <div className="flex flex-col gap-4">
          {note && (
            <p role="status" className="rounded-md border border-warn bg-warn-soft px-3 py-2 text-sm">
              {note}
            </p>
          )}
          <dl>
            {row(
              d.status,
              <span className="flex flex-col items-start gap-1">
                <Pill tone={w.tone(shown.status)}>{w.status(shown.status)}</Pill>
                {shown.status === "sent" && <span className="text-meta text-muted">{t.sentMeaning}</span>}
              </span>,
            )}
            {shown.reason && row(d.reason, w.reason(shown.reason))}
            {shown.error && row(d.error, <bdi dir="ltr">{shown.error}</bdi>)}
            {row(d.recipient, <bdi>{w.name(shown)}</bdi>)}
            {row(d.address, <Address t={t} address={shown.recipient.address} />)}
            {row(d.kind, w.kind(shown.kind))}
            {row(d.category, w.category(shown.category))}
            {row(d.subject, shown.subject ? <bdi dir="auto" className="break-words">{shown.subject}</bdi> : d.none)}
            {row(d.language, shown.locale ? language(shown.locale) : d.none)}
            {row(d.route, w.route(shown))}
            {row(d.queuedAt, <time dateTime={shown.queuedAt}>{w.when(shown.queuedAt)}</time>)}
            {row(d.sentAt, shown.sentAt ? <time dateTime={shown.sentAt}>{w.when(shown.sentAt)}</time> : d.notSent)}
            {row(d.attempts, numbers.format(shown.attempts))}
            {shown.nextAttemptAt &&
              row(d.nextAttemptAt, <time dateTime={shown.nextAttemptAt}>{w.when(shown.nextAttemptAt)}</time>)}
            {row(d.updatedAt, <time dateTime={shown.updatedAt}>{w.when(shown.updatedAt)}</time>)}
          </dl>
          <p className="text-meta text-muted">{d.kept}</p>
          {shown.recipient.userId && (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
              <button
                type="button"
                onClick={() => onPerson(shown.recipient.userId!)}
                className="text-accent-text hover:underline"
              >
                {d.onlyPerson}
              </button>
              {opensPerson && (
                <Link href={opensPerson} className="text-accent-text hover:underline">
                  {d.openPerson}
                </Link>
              )}
            </div>
          )}
        </div>
      )}
    </Drawer>
  );
}
