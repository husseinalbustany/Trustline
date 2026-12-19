"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useSession } from "@/components/shell/session";
import { PageHeader } from "@/components/ui/page-header";
import { Pagination } from "@/components/ui/pagination";
import { Pill } from "@/components/ui/pill";
import { EmptyState, ErrorState, Skeleton } from "@/components/ui/states";
import { api } from "@/lib/api";
import { dateTimeFormat, fill, numberFormat } from "@/lib/format";
import { pick } from "@/lib/localized";
import { whatsappStatuses, type WhatsAppList, type WhatsAppStatus } from "@/lib/whatsapp";
import type { Dictionary } from "@/i18n/dictionaries";

type Text = Dictionary["whatsapp"]["inbox"];

/**
 * Reports sent on WhatsApp (docs/specs/whatsapp-reporting.md, "Review"):
 * those waiting to be checked first, then those still arriving, confirmed
 * and rejected. For whoever triages incidents for the whole organization.
 */
export function WhatsAppInbox({ lang, t }: { lang: string; t: Text }) {
  const session = useSession();
  const [status, setStatus] = useState<WhatsAppStatus>("pending_review");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [round, setRound] = useState(0);
  // What came back, with the query it answers: anything else is loading.
  const [result, setResult] = useState<{ key: string; list?: WhatsAppList; problem?: boolean } | null>(null);
  const query = new URLSearchParams({ status, page: String(page), pageSize: String(pageSize) }).toString();
  const key = `${query}#${round}`;
  const list = result?.key === key ? (result.list ?? null) : null;
  const problem = result?.key === key && result.problem === true;
  const n = numberFormat(lang);
  const when = dateTimeFormat(lang, session.tenant.timeZone, { dateStyle: "medium", timeStyle: "short" });

  useEffect(() => {
    let current = true;
    api<WhatsAppList>(`/whatsapp/reports?${query}`).then(
      (x) => current && setResult({ key, list: x }),
      () => current && setResult({ key, problem: true }),
    );
    return () => {
      current = false;
    };
  }, [query, key]);

  const choose = (next: WhatsAppStatus) => {
    setStatus(next);
    setPage(1);
  };
  const chip = (on: boolean) =>
    `inline-flex h-9 items-center gap-2 rounded-full border px-3 text-sm ${
      on ? "border-accent bg-accent-soft font-medium text-accent-text" : "border-line-strong bg-panel text-muted hover:bg-hover hover:text-foreground"
    }`;

  return (
    <>
      <PageHeader title={t.title} description={t.description} />

      <div role="group" aria-label={t.title} className="mt-6 flex flex-wrap gap-2">
        {whatsappStatuses.map((s) => (
          <button key={s} type="button" aria-pressed={status === s} onClick={() => choose(s)} className={chip(status === s)}>
            {t.statuses[s]}
            {list?.counts[s] ? <span className="tabular-nums">{n.format(list.counts[s] ?? 0)}</span> : null}
          </button>
        ))}
      </div>

      <div className="mt-4 rounded-panel border border-line bg-panel">
        {problem ? (
          <ErrorState onRetry={() => setRound((r) => r + 1)}>{t.error}</ErrorState>
        ) : !list ? (
          <Skeleton label={t.loading} />
        ) : list.items.length === 0 ? (
          <EmptyState>{t.empty}</EmptyState>
        ) : (
          <ul className="divide-y divide-line">
            {list.items.map((item) => (
              <li key={item.id}>
                <Link href={`/${lang}/incidents/whatsapp/${item.id}`} className="flex flex-col gap-1 px-4 py-3 hover:bg-hover">
                  <span className="flex flex-wrap items-center gap-2">
                    <bdi dir="ltr" className="font-mono text-sm font-medium">
                      {item.code}
                    </bdi>
                    {item.anonymous ? (
                      <Pill tone="neutral">{t.anonymous}</Pill>
                    ) : (
                      item.reporter && <span className="text-sm">{pick(item.reporter.name, lang, session.tenant.defaultLocale)}</span>
                    )}
                    {item.incidentReference && (
                      <Pill tone="good">
                        {fill(t.incident, { reference: item.incidentReference })}
                      </Pill>
                    )}
                  </span>
                  <span dir="auto" className="line-clamp-2 text-sm">
                    {item.summary ?? <span className="text-muted">{t.noSummary}</span>}
                  </span>
                  <span className="text-meta text-muted">
                    {item.messages === 1 ? t.oneMessage : fill(t.messages, { count: n.format(item.messages) })}
                    {" · "}
                    {fill(t.lastMessage, { time: when.format(new Date(item.lastMessageAt)) })}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>

      {list && (
        <div className="mt-3">
          <Pagination
            lang={lang}
            page={page}
            pageSize={pageSize}
            total={list.total}
            onPage={setPage}
            onPageSize={(size) => {
              setPageSize(size);
              setPage(1);
            }}
          />
        </div>
      )}
    </>
  );
}
