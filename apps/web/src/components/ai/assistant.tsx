"use client";

import { ErrorState, Skeleton } from "@/components/ui/states";
import { Plus, Send, Trash2 } from "lucide-react";
import Link from "next/link";
import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { useSession } from "@/components/shell/session";
import { hasModule, useSubscriptionRefusal } from "@/components/shell/subscription";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/page-header";
import { EmptyState, Panel } from "@/components/ui/panel";
import { Pill } from "@/components/ui/pill";
import type { Dictionary } from "@/i18n/dictionaries";
import type {
  AssistantAction,
  AssistantMessage,
  Conversation,
  ConversationHead,
  FigureSource,
} from "@/lib/ai";
import { api, codeOf, detailsOf, statusOf } from "@/lib/api";
import { dateTimeFormat, dayFormat, fill, momentFrom, numberFormat } from "@/lib/format";
import { isReviewer } from "@/lib/identity";
import { pick } from "@/lib/localized";
import { AiMark } from "./ai-mark";

export type AssistantText = Dictionary["assistant"];

function useExplain(t: AssistantText, lang: string) {
  const refusal = useSubscriptionRefusal();
  return (err: unknown) => {
    const said = refusal(err);
    if (said) return said;
    const code = codeOf(err);
    const d = detailsOf(err);
    const e = t.errors as Record<string, string>;
    if (code === "ai_allowance_reached" && typeof d.resetsOn === "string")
      return fill(t.errors.ai_allowance_reached_on, { date: dayFormat(lang)(d.resetsOn) ?? d.resetsOn });
    if (code === "ai_not_offered" && typeof d.reason === "string" && Object.hasOwn(t.notOffered, d.reason))
      return t.notOffered[d.reason as keyof typeof t.notOffered];
    if (code && Object.hasOwn(e, code)) return e[code];
    const status = statusOf(err);
    if (status === 404) return t.errors.notFound;
    if (status === 403) return t.errors.missing_permission;
    return status === 400 ? t.errors.invalid : t.errors.generic;
  };
}

/**
 * The chat assistant: a person's own conversations, newest first, and one
 * open. Everything it writes is shown as plain text, each answer with the
 * fixed notice and its sources. What it proposes to do is shown as the
 * system's own summary, done only when the person confirms it.
 */
export function AssistantView({ lang, t, types }: { lang: string; t: AssistantText; types: Record<string, string> }) {
  const session = useSession();
  const allowed = hasModule(session, "ai_assistant") && session.permissions.includes("assistant.use");
  const [heads, setHeads] = useState<ConversationHead[] | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [conversation, setConversation] = useState<Conversation | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [round, setRound] = useState(0);
  const box = useRef<HTMLTextAreaElement>(null);
  const explain = useExplain(t, lang);
  const moments = dateTimeFormat(lang, session.tenant.timeZone);
  const readOnly = isReviewer(session);
  useLayoutEffect(
    () => () => {
      setError(null);
      setDeleting(false);
      if (box.current) box.current.value = "";
    },
    [],
  );

  useEffect(() => {
    if (!allowed) return;
    let current = true;
    api<ConversationHead[]>("/ai/assistant/conversations")
      .then((next) => {
        if (!current) return;
        setHeads(next);
        setFailed(null);
      })
      .catch((err) => current && setFailed(explain(err)));
    return () => {
      current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allowed, round]);

  useEffect(() => {
    if (!openId) return;
    let current = true;
    api<Conversation>(`/ai/assistant/conversations/${openId}`)
      .then((next) => current && setConversation(next))
      .catch((err) => current && setError(explain(err)));
    return () => {
      current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openId]);

  if (!allowed) {
    return (
      <>
        <PageHeader title={t.title} />
        <div className="mt-6">
          <Panel>
            <EmptyState>{t.noAccess}</EmptyState>
          </Panel>
        </div>
      </>
    );
  }

  async function send(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const message = (box.current?.value ?? "").trim();
    if (!message) return;
    setBusy(true);
    setError(null);
    try {
      const next = conversation
        ? await api<Conversation>(`/ai/assistant/conversations/${conversation.id}/messages`, {
            method: "POST",
            body: { message },
          })
        : await api<Conversation>("/ai/assistant/conversations", {
            method: "POST",
            body: { message, locale: lang },
          });
      setConversation(next);
      setOpenId(next.id);
      if (box.current) box.current.value = "";
      setRound((n) => n + 1);
    } catch (err) {
      // Nothing was kept: the person's text stays in the box.
      setError(explain(err));
    }
    setBusy(false);
  }

  async function remove() {
    if (!conversation) return;
    setBusy(true);
    try {
      await api(`/ai/assistant/conversations/${conversation.id}`, { method: "DELETE" });
      setConversation(null);
      setOpenId(null);
      setDeleting(false);
      setRound((n) => n + 1);
    } catch (err) {
      setError(explain(err));
    }
    setBusy(false);
  }

  const shown = conversation && conversation.id === openId ? conversation : null;

  return (
    <>
      <PageHeader title={t.title} description={t.description} />
      <div className="mt-6 grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,3fr)]">
        <Panel title={t.conversations}>
          <div className="p-3">
            <Button
              variant="secondary"
              onClick={() => {
                setOpenId(null);
                setConversation(null);
                setError(null);
                box.current?.focus();
              }}
            >
              <Plus className="size-4" aria-hidden />
              {t.newConversation}
            </Button>
          </div>
          {failed ? (
            <ErrorState>{failed}</ErrorState>
          ) : !heads ? (
            <Skeleton label={t.loading} />
          ) : heads.length === 0 ? (
            <EmptyState>{t.noConversations}</EmptyState>
          ) : (
            <ul>
              {heads.map((h) => (
                <li key={h.id} className="border-t border-line">
                  <button
                    type="button"
                    aria-current={openId === h.id ? "true" : undefined}
                    onClick={() => {
                      setOpenId(h.id);
                      setError(null);
                    }}
                    className="flex w-full flex-col items-start gap-0.5 px-4 py-2 text-start hover:bg-hover aria-[current]:bg-accent-soft"
                  >
                    <span dir="auto" className="line-clamp-2 text-sm">{h.first}</span>
                    <span className="text-meta text-muted">{moments.format(momentFrom(h.lastActivityAt) ?? new Date())}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          <p className="border-t border-line px-4 py-3 text-meta text-muted">{t.privacy}</p>
        </Panel>

        <section aria-label={t.conversation} className="flex min-w-0 flex-col gap-4 rounded-panel border border-line border-s-4 border-s-ai bg-panel p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <AiMark>{t.mark}</AiMark>
            {shown && !readOnly && (
              <Button variant="secondary" onClick={() => setDeleting(true)} disabled={busy}>
                <Trash2 className="size-4" aria-hidden />
                {t.deleteConversation}
              </Button>
            )}
          </div>
          {deleting && (
            <div role="alertdialog" aria-label={t.deleteConversation} className="flex flex-col gap-2 rounded-control border border-warn bg-warn-soft p-3 text-sm">
              <p>{t.deleteConfirm}</p>
              <div className="flex flex-wrap gap-2">
                <Button onClick={() => void remove()} disabled={busy}>
                  {t.deleteConversation}
                </Button>
                <Button variant="secondary" onClick={() => setDeleting(false)}>
                  {t.cancel}
                </Button>
              </div>
            </div>
          )}
          {!shown && openId ? (
            <p className="text-sm text-muted">{t.loading}</p>
          ) : !shown ? (
            <p className="text-sm text-muted">{t.start}</p>
          ) : (
            <ol className="flex flex-col gap-4">
              {shown.messages.map((m) => (
                <MessageItem
                  key={m.id}
                  t={t}
                  lang={lang}
                  types={types}
                  m={m}
                  notice={shown.notice}
                  optionsNotice={shown.optionsNotice}
                  readOnly={readOnly}
                  onAction={(a) =>
                    setConversation({
                      ...shown,
                      messages: shown.messages.map((x) => (x.id === m.id ? { ...x, action: a } : x)),
                    })
                  }
                />
              ))}
            </ol>
          )}
          {!readOnly && (
            <form onSubmit={send} className="flex flex-col gap-2 border-t border-line pt-3">
              <label className="flex flex-col gap-1.5 text-sm font-medium">
                {t.message}
                <textarea
                  ref={box}
                  name="message"
                  required
                  rows={3}
                  maxLength={4000}
                  dir="auto"
                  placeholder={t.placeholder}
                  className="w-full rounded-control border border-line bg-panel px-3 py-2 text-sm font-normal placeholder-shown:[direction:inherit]"
                />
                <span className="text-meta font-normal text-muted">{t.messageHelp}</span>
              </label>
              {error && (
                <p role="alert" className="text-sm text-danger">
                  {error}
                </p>
              )}
              <div>
                <Button type="submit" disabled={busy}>
                  <Send className="size-4 rtl:-scale-x-100" aria-hidden />
                  {busy ? t.sending : t.send}
                </Button>
              </div>
            </form>
          )}
        </section>
      </div>
    </>
  );
}

/**
 * A figure in the reader's language, from the values the API counted:
 * types named by the dictionary, categories by their own name.
 */
function figureText(s: FigureSource, t: AssistantText, lang: string, types: Record<string, string>) {
  const f = t.figures;
  if (!s.values) return f.earlier;
  const numbers = numberFormat(lang);
  const list = (items: { name: string; count: number }[]) =>
    items.length === 0
      ? f.none
      : items.map((i) => fill(f.item, { name: i.name, count: numbers.format(i.count) })).join(f.separator);
  const month = (m: string) =>
    /^\d{4}-\d{2}$/.test(m)
      ? dateTimeFormat(lang, "UTC", { month: "long", year: "numeric" }).format(new Date(`${m}-01T00:00:00Z`))
      : m;
  const typed = (rows: { type: string; count: number }[]) =>
    list(rows.map((r) => ({ name: types[r.type] ?? r.type, count: r.count })));
  switch (s.key) {
    // Counts grouped as the reader's language groups them, like the lists below.
    case "open_by_status":
    case "overdue_triage":
    case "overdue_closure":
    case "assigned_to_me":
      return fill(
        f[s.key],
        Object.fromEntries(Object.entries(s.values).map(([k, v]) => [k, numbers.format(Number(v))])),
      );
    case "reported_this_month":
      return fill(f.reported_this_month, {
        from: dayFormat(lang)(s.values.from) ?? s.values.from,
        list: typed(s.values.byType),
      });
    case "reported_last_month":
      return fill(f.reported_last_month, { month: month(s.values.month), list: typed(s.values.byType) });
    case "last_month_by_category":
      return fill(f.last_month_by_category, {
        month: month(s.values.month),
        list: list(s.values.byCategory.map((c) => ({ name: pick(c.name, lang) || c.code, count: c.count }))),
      });
    case "by_unit_and_category_this_month":
    case "by_unit_and_category_six_months":
      return fill(f[s.key], {
        from: s.key === "by_unit_and_category_this_month" ? (dayFormat(lang)(s.values.from) ?? s.values.from) : month(s.values.from),
        list: list(
          s.values.cells.map((c) => ({ name: fill(f.cell, { unit: pick(c.unit, lang), category: pick(c.category, lang) }), count: c.count })),
        ),
      });
    case "risk_register": {
      const r = s.values;
      if (!r) return f.earlier;
      return fill(f.risk_register, {
        open: numbers.format(r.open),
        aboveTolerance: numbers.format(r.aboveToleranceNotAddressed),
        overdue: numbers.format(r.reviewsOverdue),
        committees: numbers.format(r.beforeCommittees),
      });
    }
  }
}

function MessageItem({
  t,
  lang,
  types,
  m,
  notice,
  optionsNotice,
  readOnly,
  onAction,
}: {
  t: AssistantText;
  lang: string;
  types: Record<string, string>;
  m: AssistantMessage;
  notice: string;
  optionsNotice: string;
  readOnly: boolean;
  onAction: (a: AssistantAction) => void;
}) {
  const mine = m.role === "user";
  return (
    <li className={`flex flex-col gap-2 ${mine ? "items-end" : "items-start"}`}>
      <p className="text-meta text-muted">{mine ? t.you : t.assistantName}</p>
      <p
        dir="auto"
        className={`max-w-full rounded-lg px-3 py-2 text-sm whitespace-pre-line break-words ${
          mine ? "bg-accent-soft" : "bg-sunken"
        }`}
      >
        {m.text}
      </p>
      {!mine && (
        <>
          {m.sources.length > 0 && (
            <div className="flex flex-col gap-1 text-meta">
              <p className="font-medium text-muted">{t.sources}</p>
              <ul className="flex flex-col gap-0.5">
                {m.sources.map((s, i) => (
                  <li key={i}>
                    {s.kind === "incident" ? (
                      <Link href={`/${lang}/incidents/${s.incidentId}`} className="text-accent-text hover:underline">
                        <bdi dir="ltr">{s.reference}</bdi>
                      </Link>
                    ) : s.kind === "document" ? (
                      <Link href={`/${lang}/policies/${s.documentId}`} className="text-accent-text hover:underline">
                        <bdi dir="ltr">{s.number}</bdi>
                      </Link>
                    ) : (
                      <span className="text-muted">{figureText(s, t, lang, types)}</span>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {m.options.length > 0 && (
            <div className="flex w-full flex-col gap-2">
              <p className="text-meta text-muted">{optionsNotice}</p>
              <ul className="flex flex-col gap-2">
                {m.options.map((o, i) => (
                  <li key={i} className="rounded-control border border-line p-3 text-sm">
                    <p className="flex flex-wrap items-center gap-2">
                      <Pill tone="neutral">{(t.options.kinds as Record<string, string>)[o.kind] ?? o.kind}</Pill>
                      <bdi className="font-medium">{o.title}</bdi>
                    </p>
                    <p dir="auto" className="mt-1">{o.change}</p>
                    <p dir="auto" className="mt-1 text-muted">{o.why}</p>
                    <p className="mt-1 text-meta text-muted">
                      {t.options.effort[o.effort]} · {t.options.strength[o.strength]}
                    </p>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {m.action && <ActionCard t={t} lang={lang} a={m.action} readOnly={readOnly} onAction={onAction} />}
          <p className="text-meta text-muted">{notice}</p>
        </>
      )}
    </li>
  );
}

/** A proposed action: the system's own summary, done only on Confirm. */
function ActionCard({
  t,
  lang,
  a,
  readOnly,
  onAction,
}: {
  t: AssistantText;
  lang: string;
  a: AssistantAction;
  readOnly: boolean;
  onAction: (a: AssistantAction) => void;
}) {
  const session = useSession();
  const explain = useExplain(t, lang);
  const [visibility, setVisibility] = useState<"internal" | "everyone">("internal");
  // The proposed comment, which the person may change before confirming
  // (quality review 4, A1).
  const proposed = typeof (a.summary as Record<string, unknown> | null)?.comment === "string" ? String((a.summary as Record<string, unknown>).comment) : "";
  const [text, setText] = useState(proposed);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const s = (a.summary ?? {}) as Record<string, unknown>;
  const incident = s.incident as { id: string; reference: string } | undefined;
  const type = s.documentType as { name: Record<string, string | undefined> } | undefined;
  const code = a.result && "code" in a.result ? a.result.code : null;

  async function decide(how: "confirm" | "cancel") {
    setBusy(true);
    setError(null);
    try {
      onAction(
        await api<AssistantAction>(`/ai/assistant/actions/${a.id}/${how}`, {
          method: "POST",
          body:
            how === "confirm" && a.kind === "comment_incident"
              ? { visibility, ...(text.trim() !== proposed ? { body: text.trim() } : {}) }
              : {},
        }),
      );
    } catch (err) {
      setError(explain(err));
    }
    setBusy(false);
  }

  return (
    <div className="flex w-full flex-col gap-2 rounded-control border border-accent p-3 text-sm">
      <p className="font-medium">
        {a.kind === "comment_incident" && incident ? (
          <>
            {t.proposal.comment_incident}{" "}
            <Link href={`/${lang}/incidents/${incident.id}`} className="text-accent-text hover:underline">
              <bdi dir="ltr">{incident.reference}</bdi>
            </Link>
          </>
        ) : a.kind === "start_draft" && type ? (
          fill(t.proposal.start_draft, {
            type: pick(type.name, lang, session.tenant.defaultLocale),
            request: String(s.request ?? ""),
          })
        ) : (
          <>{t.proposal.other} {typeof s.what === "string" && <bdi>{s.what}</bdi>}</>
        )}
      </p>
      {a.kind === "comment_incident" && typeof s.comment === "string" && (a.status !== "proposed" || readOnly) && (
        <p dir="auto" className="rounded-md bg-sunken px-3 py-2 whitespace-pre-line">{s.comment}</p>
      )}
      {a.kind === "comment_incident" && a.status === "proposed" && !readOnly && (
        <label className="flex flex-col gap-1">
          <span className="text-meta font-medium">{t.editComment}</span>
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            maxLength={2000}
            rows={4}
            dir="auto"
            className="rounded-control border border-line bg-sunken px-3 py-2"
          />
          <span className="text-meta text-muted">{t.draftedNote}</span>
        </label>
      )}
      <Pill tone={a.status === "done" ? "good" : a.status === "proposed" ? "info" : "neutral"}>{t.status[a.status]}</Pill>
      {a.status === "refused" && code && (
        <p>
          {(t.refused as Record<string, string>)[code] ?? t.refused.other}
          {code === "not_through_assistant" && incident && (
            <>
              {" "}
              <Link href={`/${lang}/incidents/${incident.id}`} className="text-accent-text hover:underline">
                {t.openScreen}
              </Link>
            </>
          )}
        </p>
      )}
      {a.status === "done" && a.result && "draftId" in a.result && (
        <Link href={`/${lang}/policies/drafts/${a.result.draftId}`} className="text-accent-text hover:underline">
          {t.openDraft}
        </Link>
      )}
      {a.status === "done" && a.result && "commentId" in a.result && incident && (
        <Link href={`/${lang}/incidents/${incident.id}`} className="text-accent-text hover:underline">
          {t.openIncident}
        </Link>
      )}
      {a.status === "proposed" && !readOnly && (
        <>
          {a.kind === "comment_incident" && (
            <fieldset className="flex flex-col gap-1">
              <legend className="mb-1 text-meta font-medium">{t.visibility}</legend>
              {(["internal", "everyone"] as const).map((v) => (
                <label key={v} className="flex min-h-9 items-center gap-2">
                  <input
                    type="radio"
                    name={`visibility-${a.id}`}
                    checked={visibility === v}
                    onChange={() => setVisibility(v)}
                    className="accent-accent"
                  />
                  {t.visibilities[v]}
                </label>
              ))}
            </fieldset>
          )}
          <p className="text-meta text-muted">{t.expires}</p>
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => void decide("confirm")} disabled={busy || (a.kind === "comment_incident" && text.trim() === "")}>
              {t.confirm}
            </Button>
            <Button variant="secondary" onClick={() => void decide("cancel")} disabled={busy}>
              {t.cancel}
            </Button>
          </div>
        </>
      )}
      {error && (
        <p role="alert" className="text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
