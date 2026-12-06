"use client";

import { Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { useSession } from "@/components/shell/session";
import { Button } from "@/components/ui/button";
import { DataList } from "@/components/ui/data-list";
import { inputClass } from "@/components/ui/field";
import { PageHeader } from "@/components/ui/page-header";
import { Pagination } from "@/components/ui/pagination";
import { EmptyState } from "@/components/ui/states";
import { api } from "@/lib/api";
import { checkPath, type CheckListItem } from "@/lib/compliance";
import { dayFormat } from "@/lib/format";
import { pick, type Localized } from "@/lib/localized";
import { CheckDialog } from "./check-dialog";
import { ComplianceMeasures } from "./measures";
import { CheckState, complianceRights, everyText, PerformanceTags, type ComplianceText } from "./parts";

const PAGE_SIZE = 20;
type View = "all" | "overdue" | "due" | "awaiting_review" | "mine" | "ended";
const views: View[] = ["all", "overdue", "due", "awaiting_review", "mine", "ended"];

/**
 * The calendar (contract: "Compliance calendar"): every recurring control
 * check, with quick views for what is overdue, due within 14 days, waiting
 * for the reviewer's signature, or one's own. A performer or reviewer
 * without the right to read every check sees only their own.
 */
export function ComplianceCalendar({ lang, t }: { lang: string; t: ComplianceText }) {
  const session = useSession();
  const router = useRouter();
  const rights = complianceRights(session);
  const inLang = (x: Localized | null | undefined) => pick(x, lang, session.tenant.defaultLocale);
  const day = dayFormat(lang);
  const [view, setView] = useState<View>(rights.view ? "all" : "mine");
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [round, setRound] = useState(0);
  const [answer, setAnswer] = useState<{ key: string; items: CheckListItem[]; total: number } | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  const term = q.trim();
  const key = JSON.stringify([view, term, page, round]);
  useEffect(() => {
    let current = true;
    const params = new URLSearchParams({ page: String(page) });
    if (view === "ended") params.set("status", "ended");
    else if (view === "mine") params.set("mine", "true");
    else if (view !== "all") {
      params.set("state", view);
      params.set("status", "active");
    } else params.set("status", "active");
    if (term) params.set("q", term);
    const timer = setTimeout(
      () =>
        api<{ items: CheckListItem[]; total: number }>(`/compliance/checks?${params}`).then(
          (r) => current && setAnswer({ key, items: r.items, total: r.total }),
          () => current && setFailed(key),
        ),
      term ? 250 : 0,
    );
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [view, term, page, key]);

  const filtered = view !== "all" || !!term;
  const state = failed === key ? "error" : !answer ? "loading" : "ready";

  return (
    <>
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
      {/* On-time performance, for whoever reads the whole calendar (decision 13). */}
      {rights.view && (
        <div className="mt-5">
          <ComplianceMeasures lang={lang} t={t} />
        </div>
      )}
      <div className="mt-5 flex flex-wrap items-end gap-3">
        {/* Quick views: one choice at a time, so a group of radio-like buttons. */}
        <div role="group" aria-label={t.filters.label} className="flex flex-wrap gap-1.5">
          {(rights.view ? views : (["mine"] as View[])).map((v) => (
            <button
              key={v}
              type="button"
              aria-pressed={view === v}
              onClick={() => {
                setView(v);
                setPage(1);
              }}
              className={`inline-flex min-h-9 items-center rounded-full border px-3 text-sm ${
                view === v ? "border-accent bg-accent-soft font-medium text-accent-text" : "border-line-strong hover:bg-hover"
              }`}
            >
              {t.filters[v]}
            </button>
          ))}
        </div>
        <label className="ms-auto flex flex-col gap-1 text-sm font-medium">
          {t.filters.search}
          <input
            type="search"
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setPage(1);
            }}
            dir="auto"
            maxLength={100}
            className={`${inputClass} w-64 max-w-full`}
          />
        </label>
      </div>
      <div className={`mt-4 rounded-panel border border-line bg-panel ${answer && answer.key !== key ? "opacity-60" : ""}`} aria-busy={(answer && answer.key !== key) || undefined}>
        <DataList
          caption={t.title}
          rows={answer?.items ?? []}
          rowKey={(r) => r.id}
          rowHref={(r) => checkPath(lang, r.id)}
          state={state}
          loadingLabel={t.loading}
          error={t.loadError}
          onRetry={() => setRound((r) => r + 1)}
          empty={
            filtered ? (
              <EmptyState
                kind="filtered"
                onClear={() => {
                  setView(rights.view ? "all" : "mine");
                  setQ("");
                }}
              >
                {t.emptyFiltered}
              </EmptyState>
            ) : (
              <EmptyState kind="first" action={rights.manage && <Button onClick={() => setAdding(true)}>{t.add}</Button>}>
                {rights.view ? t.empty : t.emptyMine}
              </EmptyState>
            )
          }
          columns={[
            { key: "reference", header: t.col.reference, cell: (r) => <bdi dir="ltr">{r.reference}</bdi> },
            { key: "title", header: t.col.title, cell: (r) => <bdi>{inLang(r.title)}</bdi> },
            { key: "requirements", header: t.col.requirements, cell: (r) => <bdi dir="ltr">{r.requirements.join(t.listSeparator)}</bdi> },
            { key: "every", header: t.col.every, cell: (r) => everyText(t, r.frequencyMonths, lang) },
            {
              key: "people",
              header: t.col.people,
              cell: (r) => (
                <>
                  <bdi>{inLang(r.performer.name)}</bdi> · <bdi>{inLang(r.reviewer.name)}</bdi>
                </>
              ),
            },
            {
              key: "next",
              header: t.col.next,
              cell: (r) => (
                <span className="flex flex-col items-start gap-1">
                  <CheckState t={t} item={r} day={day} />
                  {r.current && <PerformanceTags t={t} p={r.current} day={day} />}
                </span>
              ),
            },
          ]}
          card={(r) => (
            <div className="flex flex-col gap-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-medium">
                  <bdi>{inLang(r.title)}</bdi>
                </span>
                <CheckState t={t} item={r} day={day} />
              </div>
              <span className="text-meta text-muted">
                <bdi dir="ltr">{r.reference}</bdi> · {everyText(t, r.frequencyMonths, lang)}
              </span>
              <span className="text-meta text-muted">
                <bdi>{inLang(r.performer.name)}</bdi> · <bdi>{inLang(r.reviewer.name)}</bdi>
              </span>
              {r.current && <PerformanceTags t={t} p={r.current} day={day} />}
            </div>
          )}
        />
        {answer && answer.total > PAGE_SIZE && <Pagination lang={lang} page={page} pageSize={PAGE_SIZE} total={answer.total} onPage={setPage} />}
      </div>
      {adding && <CheckDialog lang={lang} t={t} onClose={() => setAdding(false)} onSaved={(c) => router.push(checkPath(lang, c.id))} />}
    </>
  );
}
