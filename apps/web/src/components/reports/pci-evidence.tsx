"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useSession } from "@/components/shell/session";
import { Banner } from "@/components/ui/banner";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/page-header";
import { Panel } from "@/components/ui/panel";
import { EmptyState, ErrorState, Skeleton } from "@/components/ui/states";
import type { Dictionary } from "@/i18n/dictionaries";
import { api, codeOf, download } from "@/lib/api";
import { checkPath } from "@/lib/compliance";
import { dayFormat, fill } from "@/lib/format";
import { pick, type Localized } from "@/lib/localized";
import { documentPath } from "@/lib/policies";
import { providerPath } from "@/lib/providers";
import { riskPath } from "@/lib/risks";
import { coursePath } from "@/lib/training";

type EvidenceText = Dictionary["pciEvidence"];
type MatrixText = Dictionary["providers"]["matrix"];
type Kind = "document" | "check" | "course" | "risk" | "provider" | "incident";
type EvidenceRecord = {
  kind: Kind;
  id: string;
  reference: string;
  title: Localized;
  status: string;
  nextDueOn?: string | null;
  /** A check's latest performance, signed or not (decision 6); null when none has been. */
  lastPerformed?: {
    occurrenceId: string;
    dueOn: string;
    performedOn: string | null;
    recordedAt: string | null;
    recordedOn: string | null;
    recordedLate: boolean;
    onTime: boolean | null;
    signed: boolean;
  } | null;
  responsibility?: string;
  major?: boolean;
  notices?: { sent: number; pending: number; overdue: number; notRequired: number };
};
type Evidence = {
  available: boolean;
  hidden: Kind[];
  truncated: boolean;
  requirements: { number: string; items: { ref: string; records: EvidenceRecord[] }[] }[];
};

/** Where each kind of record is opened. */
const pathOf: Record<Kind, (lang: string, id: string) => string> = {
  document: documentPath,
  check: checkPath,
  course: coursePath,
  risk: riskPath,
  provider: providerPath,
  incident: (lang, id) => `/${lang}/incidents/${id}`,
};

/**
 * The PCI DSS evidence view (docs/specs/pci-evidence-view.md): the twelve
 * requirements, their numbered parts, and under each the records that name
 * it. Read only. The API decides what there is and which kinds of record
 * this reader sees; the page only lays it out.
 */
export function PciEvidence({
  lang,
  t,
  matrix,
  incidentStatus,
}: {
  lang: string;
  t: EvidenceText;
  matrix: MatrixText;
  incidentStatus: Record<string, string>;
}) {
  const session = useSession();
  const [round, setRound] = useState(0);
  const [answer, setAnswer] = useState<{ round: number; data: Evidence } | null>(null);
  const [failed, setFailed] = useState<{ round: number; code?: string } | null>(null);
  const [onlyWith, setOnlyWith] = useState(false);
  const [saving, setSaving] = useState<"csv" | "pdf" | null>(null);
  const [saveError, setSaveError] = useState(false);

  useEffect(() => {
    let current = true;
    api<Evidence>("/pci-evidence").then(
      (data) => current && setAnswer({ round, data }),
      (err) => current && setFailed({ round, code: codeOf(err) }),
    );
    return () => {
      current = false;
    };
  }, [round]);

  // The file is written in a language the client uses: the page's own when it is one of them.
  const fileLocale = session.tenant.locales.includes(lang) ? lang : session.tenant.defaultLocale;
  const save = (format: "csv" | "pdf") => {
    setSaving(format);
    setSaveError(false);
    download(`/pci-evidence/export?format=${format}&locale=${fileLocale}`).then(
      () => setSaving(null),
      () => {
        setSaving(null);
        setSaveError(true);
      },
    );
  };
  const header = (
    <PageHeader
      title={t.title}
      description={t.description}
      actions={
        answer?.data.available ? (
          <>
            <Button variant="secondary" disabled={saving !== null} onClick={() => save("csv")}>
              {t.export.csv}
            </Button>
            <Button variant="secondary" disabled={saving !== null} onClick={() => save("pdf")}>
              {saving === "pdf" ? t.export.making : t.export.pdf}
            </Button>
          </>
        ) : undefined
      }
    />
  );
  if (failed?.round === round) {
    return (
      <>
        {header}
        {failed.code === "missing_permission" ? <EmptyState>{t.noAccess}</EmptyState> : <ErrorState onRetry={() => setRound((n) => n + 1)}>{t.loadError}</ErrorState>}
      </>
    );
  }
  if (!answer) {
    return (
      <>
        {header}
        <Skeleton label={t.loading} rows={8} />
      </>
    );
  }
  const { data } = answer;
  if (!data.available) {
    return (
      <>
        {header}
        <EmptyState>{t.notAvailable}</EmptyState>
      </>
    );
  }

  const inLang = (x: Localized) => pick(x, lang, session.tenant.defaultLocale);
  const day = dayFormat(lang);
  const total = data.requirements.reduce((n, r) => n + r.items.reduce((m, i) => m + i.records.length, 0), 0);
  const requirementNames = matrix.requirements as Record<string, string>;
  const responsibilities = matrix.values as Record<string, string>;

  const state = (r: EvidenceRecord) => {
    if (r.kind === "incident") {
      // A major incident says so first; then its state, then who outside was told, as counts.
      const n = r.notices ?? { sent: 0, pending: 0, overdue: 0, notRequired: 0 };
      const incident = [incidentStatus[r.status] ?? r.status];
      if (r.major) incident.unshift(t.incident.major);
      if (n.sent + n.pending + n.notRequired > 0) incident.push(fill(t.incident.notices, { sent: n.sent, pending: n.pending, notRequired: n.notRequired }));
      if (n.overdue > 0) incident.push(fill(t.incident.overdue, { n: n.overdue }));
      return incident.join(t.separator);
    }
    const words = t.status[r.kind] as Record<string, string>;
    const parts = [words[r.status] ?? r.status];
    if (r.kind === "check" && r.nextDueOn && r.status === "active") parts.push(fill(t.nextDue, { date: day(r.nextDueOn) ?? r.nextDueOn }));
    if (r.kind === "provider" && r.responsibility) parts[0] = fill(t.responsible, { who: responsibilities[r.responsibility] ?? r.responsibility });
    return parts.join(t.separator);
  };

  // "Last performed: Oct 5, 2026 · recorded later, on Dec 6, 2026 · waiting for its review": what was brought in is said so.
  const lastPerformed = (r: EvidenceRecord) => {
    const p = r.kind === "check" ? r.lastPerformed : null;
    if (!p?.performedOn) return null;
    const parts = [fill(t.lastPerformed, { date: day(p.performedOn) ?? p.performedOn })];
    if (p.recordedLate && p.recordedOn) parts.push(fill(t.recordedLater, { date: day(p.recordedOn) ?? p.recordedOn }));
    if (!p.signed) parts.push(t.awaitingReview);
    return parts.join(t.separator);
  };

  return (
    <>
      {header}
      <div className="mt-5 flex flex-col gap-4">
        {saveError && <Banner tone="danger">{t.export.error}</Banner>}
        <p className="max-w-3xl text-sm text-muted">{t.how}</p>
        {data.hidden.length > 0 && (
          <Banner tone="info" title={t.hiddenTitle}>
            <p>{fill(t.hiddenText, { kinds: data.hidden.map((k) => t.kinds[k]).join(t.listSeparator) })}</p>
          </Banner>
        )}
        {data.truncated && (
          <Banner tone="warn" title={t.truncatedTitle}>
            <p>{t.truncatedText}</p>
          </Banner>
        )}
        {total === 0 ? (
          <Banner tone="info">
            <p>{t.noneYet}</p>
          </Banner>
        ) : (
          <label className="flex items-center gap-2 text-sm font-medium">
            <input type="checkbox" className="size-4 accent-accent" checked={onlyWith} onChange={(e) => setOnlyWith(e.target.checked)} />
            {t.onlyWithRecords}
          </label>
        )}
        {data.requirements.map((requirement) => {
          const count = requirement.items.reduce((n, i) => n + i.records.length, 0);
          const items = onlyWith ? requirement.items.filter((i) => i.records.length > 0) : requirement.items;
          if (onlyWith && count === 0) return null;
          return (
            <Panel
              key={requirement.number}
              title={requirementNames[requirement.number] ?? requirement.number}
              actions={<span className="text-sm text-muted">{fill(t.count, { n: count })}</span>}
            >
              <ul className="divide-y divide-line">
                {items.map((item) => (
                  <li key={item.ref} className="grid gap-x-4 gap-y-1 px-4 py-3 sm:grid-cols-[6rem_1fr] lg:px-5">
                    <span className="text-sm font-medium">
                      <span className="sr-only">{t.requirement} </span>
                      <bdi dir="ltr" className="tabular-nums">
                        {item.ref}
                      </bdi>
                    </span>
                    {item.records.length === 0 ? (
                      <span className="text-sm text-muted">{t.nothing}</span>
                    ) : (
                      <ul className="flex flex-col gap-2">
                        {item.records.map((r) => {
                          return (
                            <li key={`${r.kind}-${r.id}`} className="flex flex-col gap-0.5 text-sm">
                              <span className="flex flex-wrap items-baseline gap-x-2">
                                <span className="text-meta text-muted">{t.kind[r.kind]}</span>
                                <Link href={pathOf[r.kind](lang, r.id)} className="font-medium text-accent-text hover:underline">
                                  <bdi dir="ltr" className="whitespace-nowrap">
                                    {r.reference}
                                  </bdi>
                                </Link>
                                <bdi>{inLang(r.title)}</bdi>
                              </span>
                              <span className="text-meta text-muted">{state(r)}</span>
                              {lastPerformed(r) && <span className="text-meta text-muted">{lastPerformed(r)}</span>}
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </li>
                ))}
              </ul>
            </Panel>
          );
        })}
      </div>
    </>
  );
}
