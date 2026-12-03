"use client";

import { Copy, ExternalLink, Sparkles } from "lucide-react";
import Link from "next/link";
import { useEffect, useId, useState } from "react";
import { useSession } from "@/components/shell/session";
import { Banner } from "@/components/ui/banner";
import { Button } from "@/components/ui/button";
import { Pill } from "@/components/ui/pill";
import { api, statusOf } from "@/lib/api";
import { dateTimeFormat, fill, numberFormat } from "@/lib/format";
import { wordFor, type DuplicateCandidate, type DuplicateOf, type DuplicateReason, type DuplicateReport } from "@/lib/incidents";
import { pick, type Localized } from "@/lib/localized";
import { IncidentPills } from "./pills";
import type { IncidentsText } from "./types";

const reasonOrder: DuplicateReason[] = ["ai", "same_unit", "same_category", "within_48h"];

/**
 * In the triage drawer (spec 7): reports that may be of the same event, the
 * same unit and category within 48 hours, and the AI's hint where the client
 * has it. Each opens in a new tab, so the triage being written is kept, and
 * can be offered as the report this one duplicates (`onMark`, the marking
 * dialog). Draws nothing for a reader the API does not answer.
 */
export function PossibleDuplicates({
  lang,
  t,
  incidentId,
  onMark,
}: {
  lang: string;
  t: IncidentsText;
  incidentId: string;
  onMark?: (candidate: DuplicateCandidate) => void;
}) {
  const session = useSession();
  const inLang = (x: Localized | null | undefined) => pick(x, lang, session.tenant.defaultLocale);
  const w = t.duplicates;
  const [answer, setAnswer] = useState<{ id: string; items: DuplicateCandidate[] } | null>(null);
  const [failed, setFailed] = useState<{ id: string; refused: boolean } | null>(null);
  const [retry, setRetry] = useState(0);
  const heading = useId();

  useEffect(() => {
    let current = true;
    api<{ items: DuplicateCandidate[] }>(`/incidents/${incidentId}/duplicates/candidates`).then(
      (r) => current && setAnswer({ id: incidentId, items: r.items }),
      (err) => current && setFailed({ id: incidentId, refused: statusOf(err) === 403 || statusOf(err) === 404 }),
    );
    return () => {
      current = false;
    };
  }, [incidentId, retry]);

  const error = failed?.id === incidentId ? failed : null;
  // Not someone who may mark duplicates: nothing to show.
  if (error?.refused) return null;
  const items = answer?.id === incidentId ? answer.items : null;
  const when = dateTimeFormat(lang, session.tenant.timeZone);

  return (
    <section aria-labelledby={heading} className="flex flex-col gap-3 rounded-panel border border-line bg-sunken p-3">
      <h3 id={heading} className="flex items-center gap-2 text-sm font-semibold">
        <Copy className="size-4 text-muted" aria-hidden />
        {items && items.length > 0 ? fill(w.possibleCount, { count: numberFormat(lang).format(items.length) }) : w.possible}
      </h3>
      <p className="text-meta text-muted">{w.possibleHelp}</p>
      {error ? (
        <div className="flex flex-wrap items-center gap-2">
          <p role="alert" className="text-sm text-danger">
            {w.loadError}
          </p>
          <Button variant="secondary" size="sm" onClick={() => setRetry((n) => n + 1)}>
            {w.retry}
          </Button>
        </div>
      ) : !items ? (
        <p role="status" className="text-sm text-muted">
          {w.loading}
        </p>
      ) : items.length === 0 ? (
        <p className="text-sm text-muted">{w.none}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {items.map((c) => (
            <li key={c.id} className="flex flex-col gap-2 rounded-control border border-line bg-panel p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Link
                  href={`/${lang}/incidents/${c.id}`}
                  target="_blank"
                  rel="noopener"
                  aria-label={fill(w.openNewTab, { reference: c.reference })}
                  className="inline-flex items-center gap-1 text-sm font-semibold text-accent-text hover:underline"
                >
                  <bdi dir="ltr">{c.reference}</bdi>
                  <ExternalLink className="size-3.5 rtl:-scale-x-100" aria-hidden />
                </Link>
                <IncidentPills t={t} status={c.status} harmLevel={c.harmLevel} isSentinel={c.isSentinel} />
              </div>
              <p className="text-meta text-muted">
                {t.type[c.type]} · <bdi>{inLang(c.category.name)}</bdi> · <bdi>{inLang(c.orgUnit.name)}</bdi>
              </p>
              <p className="text-meta text-muted">{fill(w.occurred, { date: when.format(new Date(c.occurredAt)) })}</p>
              <p dir="auto" className="line-clamp-3 text-sm break-words">
                {c.descriptionExcerpt}
              </p>
              <ul aria-label={w.whyLabel} className="flex flex-wrap gap-1.5">
                {reasonOrder
                  .filter((r) => c.why.includes(r))
                  .map((r) => (
                    <li key={r}>
                      <Pill tone={r === "ai" ? "info" : "neutral"} icon={r === "ai" ? <Sparkles className="size-3" aria-hidden /> : undefined}>
                        {w.why[r]}
                      </Pill>
                    </li>
                  ))}
              </ul>
              {onMark &&
                (c.blocked ? (
                  <p className="text-meta text-muted">{(w.blocked as Record<string, string>)[c.blocked] ?? w.blocked.other}</p>
                ) : (
                  <div>
                    <Button variant="secondary" size="sm" aria-haspopup="dialog" onClick={() => onMark(c)}>
                      {fill(w.mark, { reference: c.reference })}
                    </Button>
                  </div>
                ))}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/**
 * On the kept incident (spec 1): "Also reported as", each joined report with
 * its own time, description and reporter as this reader may see them, who
 * joined it and why, and an undo where allowed (`onUndo`, the undo dialog).
 */
export function AlsoReportedAs({
  lang,
  t,
  reports,
  onUndo,
}: {
  lang: string;
  t: IncidentsText;
  reports: DuplicateReport[];
  onUndo?: (report: DuplicateReport) => void;
}) {
  const session = useSession();
  const inLang = (x: Localized | null | undefined) => pick(x, lang, session.tenant.defaultLocale);
  const w = t.duplicates;
  const when = dateTimeFormat(lang, session.tenant.timeZone);
  if (reports.length === 0) return null;
  const reporterOf = (r: DuplicateReport) => (!r.reporterShown ? null : r.reporter ? inLang(r.reporter.name) : w.anonymous);

  return (
    <section className="rounded-panel border border-line bg-panel">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3 lg:px-5">
        <h2 className="text-section font-semibold">{fill(w.alsoTitle, { count: numberFormat(lang).format(reports.length) })}</h2>
      </div>
      <p className="px-4 pt-3 text-meta text-muted lg:px-5">{w.alsoHelp}</p>
      <ul className="flex flex-col divide-y divide-line">
        {reports.map((r) => (
          <li key={r.id} className="flex flex-col gap-2 px-4 py-3 lg:px-5">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <Link href={`/${lang}/incidents/${r.id}`} className="text-sm font-semibold text-accent-text hover:underline">
                <bdi dir="ltr">{r.reference}</bdi>
              </Link>
              <span className="text-meta text-muted">{fill(w.reported, { date: when.format(new Date(r.reportedAt)) })}</span>
            </div>
            <dl className="grid gap-x-4 gap-y-1 text-meta sm:grid-cols-[auto_1fr]">
              <dt className="text-muted">{w.occurredLabel}</dt>
              <dd>{when.format(new Date(r.occurredAt))}</dd>
              {reporterOf(r) !== null && (
                <>
                  <dt className="text-muted">{w.reporterLabel}</dt>
                  <dd>
                    <bdi>{reporterOf(r)}</bdi>
                  </dd>
                </>
              )}
              <dt className="text-muted">{w.joinedLabel}</dt>
              <dd>
                {r.markedBy
                  ? fill(w.joinedBy, { name: inLang(r.markedBy.name), date: when.format(new Date(r.markedAt)) })
                  : when.format(new Date(r.markedAt))}
              </dd>
              {r.reason && (
                <>
                  <dt className="text-muted">{w.reasonLabel}</dt>
                  <dd dir="auto" className="break-words">
                    {r.reason}
                  </dd>
                </>
              )}
            </dl>
            <p dir="auto" className="text-sm break-words whitespace-pre-line">
              {r.description}
            </p>
            {onUndo && r.canUndo && (
              <div>
                <Button variant="secondary" size="sm" aria-haspopup="dialog" onClick={() => onUndo(r)}>
                  {fill(w.undo, { reference: r.reference })}
                </Button>
              </div>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * On a report marked as a duplicate, at the top: the incident it was joined
 * to and how that one stands, which is what its reporter now follows; the
 * kept incident's closing words once it is closed. Staff get a link to it
 * and, where the API allows, the undo. A reporter is told in plain words
 * and given no link: the other report is not theirs to open.
 */
export function DuplicateOfNotice({
  lang,
  t,
  kept,
  reporter = false,
  onUndo,
}: {
  lang: string;
  /** The wording for this reader: the reporter's plain words for a status, or the office's. */
  t: IncidentsText;
  kept: DuplicateOf;
  /** Read as its reporter (signed in, or with a follow-up code). */
  reporter?: boolean;
  onUndo?: () => void;
}) {
  const w = t.duplicates;
  const status = wordFor(t.status, kept.status, t.statusOther);
  return (
    <Banner tone="info" className="mt-4">
      {reporter ? (
        <p>{w.reporterJoined}</p>
      ) : (
        <p>
          {w.joinedTo}{" "}
          {kept.id && kept.reference ? (
            // The reference in one piece: never broken at its hyphens.
            <Link href={`/${lang}/incidents/${kept.id}`} className="font-medium whitespace-nowrap text-accent-text hover:underline">
              <bdi dir="ltr">{kept.reference}</bdi>
            </Link>
          ) : (
            kept.reference && (
              <bdi dir="ltr" className="whitespace-nowrap">
                {kept.reference}
              </bdi>
            )
          )}
        </p>
      )}
      <p>{fill(reporter ? w.reporterKeptStatus : w.keptStatus, { status })}</p>
      {kept.closureSummary && (
        <div>
          <p className="font-medium">{w.keptClosure}</p>
          <p dir="auto" className="break-words whitespace-pre-line">
            {kept.closureSummary}
          </p>
        </div>
      )}
      {onUndo && (
        <div>
          {/* Long in some languages: it wraps on a phone, and never pushes the page wider. */}
          <Button variant="secondary" size="sm" aria-haspopup="dialog" onClick={onUndo} className="h-auto! min-h-8 py-1 text-start whitespace-normal!">
            {w.undoHere}
          </Button>
        </div>
      )}
    </Banner>
  );
}
