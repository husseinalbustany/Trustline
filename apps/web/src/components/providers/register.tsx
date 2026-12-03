"use client";

import { Plus } from "lucide-react";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useSession } from "@/components/shell/session";
import { Button } from "@/components/ui/button";
import { DataList } from "@/components/ui/data-list";
import { inputClass } from "@/components/ui/field";
import { PageHeader } from "@/components/ui/page-header";
import { Pagination } from "@/components/ui/pagination";
import { Pill } from "@/components/ui/pill";
import { EmptyState } from "@/components/ui/states";
import { api } from "@/lib/api";
import { dayFormat } from "@/lib/format";
import { pick, type Localized } from "@/lib/localized";
import { todayIn } from "@/lib/policies";
import {
  providerPath,
  providerRelations,
  providerStatuses,
  type ProviderListItem,
} from "@/lib/providers";
import { ProviderDialog } from "./provider-dialog";
import { providerRights, StandingPills, statusTone, type ProvidersText } from "./parts";

const PAGE_SIZE = 20;
type Filters = { status: string; relation: string; aoc: string; review: string; q: string };
const none: Filters = { status: "", relation: "", aoc: "", review: "", q: "" };

/**
 * The register (spec 3): every provider, filtered by status, relation to
 * account data, attestation and review standing, with its reminders as
 * pills. Whole-organization readers only.
 */
export function ProviderRegister({ lang, t }: { lang: string; t: ProvidersText }) {
  const session = useSession();
  const router = useRouter();
  const rights = providerRights(session);
  const inLang = (x: Localized | null | undefined) => pick(x, lang, session.tenant.defaultLocale);
  const day = dayFormat(lang);
  const today = todayIn(session.tenant.timeZone);
  const [filters, setFilters] = useState<Filters>(none);
  const [page, setPage] = useState(1);
  const [round, setRound] = useState(0);
  const [answer, setAnswer] = useState<{ key: string; items: ProviderListItem[] } | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  // The API filters by status and words; the rest is read from the whole register here,
  // which is small (one line per provider), so every page of it is loaded.
  const term = filters.q.trim();
  const key = JSON.stringify([filters.status, term, round]);
  useEffect(() => {
    if (!rights.view) return;
    let current = true;
    const timer = setTimeout(
      () =>
        (async () => {
          const all: ProviderListItem[] = [];
          for (let at = 1; at <= 50; at++) {
            const params = new URLSearchParams({ page: String(at) });
            if (filters.status) params.set("status", filters.status);
            if (term) params.set("q", term);
            const r = await api<{ items: ProviderListItem[]; total: number; pageSize: number }>(`/providers?${params}`);
            all.push(...r.items);
            if (r.items.length === 0 || all.length >= r.total) break;
          }
          return all;
        })().then(
          (items) => current && setAnswer({ key, items }),
          () => current && setFailed(key),
        ),
      term ? 250 : 0,
    );
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [rights.view, filters.status, term, key]);

  const header = (
    <PageHeader
      title={t.title}
      description={t.description}
      actions={
        rights.manage && (
          <Button onClick={() => setAdding(true)} aria-haspopup="dialog">
            <Plus className="size-4" aria-hidden />
            {t.add}
          </Button>
        )
      }
    />
  );
  if (!rights.view) {
    return (
      <>
        {header}
        <EmptyState>{t.noAccess}</EmptyState>
      </>
    );
  }

  const set = (k: keyof Filters, v: string) => {
    setFilters((f) => ({ ...f, [k]: v }));
    setPage(1);
  };
  const filtered = JSON.stringify(filters) !== JSON.stringify(none);
  const select = (k: keyof Filters, label: string, options: [string, string][]) => (
    <label className="flex flex-col gap-1 text-sm font-medium">
      {label}
      <select value={filters[k]} onChange={(e) => set(k, e.target.value)} className={inputClass}>
        {options.map(([value, text]) => (
          <option key={value} value={value}>
            {text}
          </option>
        ))}
      </select>
    </label>
  );
  const f = t.filters;
  const state = failed === key ? "error" : !answer ? "loading" : "ready";
  const matching = (answer?.items ?? []).filter(
    (r) =>
      (!filters.relation || r.accountData === filters.relation) &&
      (!filters.aoc || (filters.aoc === "expired" ? r.standing.aoc === "past" : r.standing.aoc === "due")) &&
      (!filters.review || (filters.review === "overdue" ? r.standing.review === "past" : r.standing.review === "due")),
  );
  const rows = matching.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  return (
    <>
      {header}
      <div role="search" className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <label className="flex flex-col gap-1 text-sm font-medium lg:col-span-1">
          {f.search}
          <input type="search" value={filters.q} onChange={(e) => set("q", e.target.value)} dir="auto" maxLength={100} className={inputClass} />
        </label>
        {select("status", f.status, [["", f.allStatuses], ...providerStatuses.map((s) => [s, t.status[s]] as [string, string])])}
        {select("relation", f.relation, [["", f.allRelations], ...providerRelations.map((r) => [r, t.relation[r]] as [string, string])])}
        {select("aoc", f.aoc, [["", f.aocAny], ["expiring", f.aocExpiring], ["expired", f.aocExpired]])}
        {select("review", f.review, [["", f.reviewAny], ["due", f.reviewDue], ["overdue", f.reviewOverdue]])}
      </div>
      {filtered && (
        <p className="mt-2">
          <button type="button" onClick={() => setFilters(none)} className="text-sm font-medium text-accent-text hover:underline">
            {f.clear}
          </button>
        </p>
      )}
      <div className={`mt-4 rounded-panel border border-line bg-panel ${answer?.key !== key && answer ? "opacity-60" : ""}`} aria-busy={answer?.key !== key || undefined}>
        <DataList
          caption={t.title}
          rows={rows}
          rowKey={(r) => r.id}
          rowHref={(r) => providerPath(lang, r.id)}
          state={state}
          loadingLabel={t.loading}
          error={t.loadError}
          onRetry={() => setRound((n) => n + 1)}
          empty={
            filtered ? (
              <EmptyState kind="filtered" onClear={() => setFilters(none)}>
                {t.emptyFiltered}
              </EmptyState>
            ) : (
              <EmptyState kind="first" action={rights.manage && <Button onClick={() => setAdding(true)}>{t.add}</Button>}>
                {t.empty}
              </EmptyState>
            )
          }
          columns={[
            { key: "reference", header: t.col.reference, cell: (r) => <bdi dir="ltr">{r.reference}</bdi> },
            { key: "name", header: t.col.name, cell: (r) => <bdi>{inLang(r.name)}</bdi> },
            { key: "relation", header: t.col.relation, cell: (r) => t.relation[r.accountData] },
            { key: "status", header: t.col.status, cell: (r) => <Pill tone={statusTone[r.status]}>{t.status[r.status]}</Pill> },
            { key: "owner", header: t.col.owner, cell: (r) => (r.owner ? <bdi>{inLang(r.owner.name)}</bdi> : t.none) },
            {
              key: "standing",
              header: t.col.aoc,
              cell: (r) => <StandingPills lang={lang} t={t} item={r} today={today} day={day} />,
            },
            { key: "review", header: t.col.review, cell: (r) => (r.nextReviewOn ? day(r.nextReviewOn) : t.none) },
          ]}
          card={(r) => (
            <div className="flex flex-col gap-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-medium">
                  <bdi>{inLang(r.name)}</bdi>
                </span>
                <Pill tone={statusTone[r.status]}>{t.status[r.status]}</Pill>
              </div>
              <span className="text-meta text-muted">
                <bdi dir="ltr">{r.reference}</bdi> · {t.relation[r.accountData]}
              </span>
              <StandingPills lang={lang} t={t} item={r} today={today} day={day} />
            </div>
          )}
        />
        {matching.length > PAGE_SIZE && <Pagination lang={lang} page={page} pageSize={PAGE_SIZE} total={matching.length} onPage={setPage} />}
      </div>
      {rights.manage && adding && (
        <ProviderDialog
          lang={lang}
          t={t}
          open
          onClose={() => setAdding(false)}
          onSaved={(id) => router.push(providerPath(lang, id))}
        />
      )}
    </>
  );
}
