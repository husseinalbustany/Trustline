"use client";

import { Plus } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { useSession } from "@/components/shell/session";
import { Button } from "@/components/ui/button";
import { DataList, type Column } from "@/components/ui/data-list";
import { inputClass } from "@/components/ui/field";
import { PageHeader } from "@/components/ui/page-header";
import { Pagination } from "@/components/ui/pagination";
import { Pill } from "@/components/ui/pill";
import { EmptyState } from "@/components/ui/states";
import { api } from "@/lib/api";
import { dayFormat, fill } from "@/lib/format";
import {
  componentKinds,
  componentPath,
  cryptoKinds,
  cryptoPath,
  scopes,
  type ComponentItem,
  type CryptoItem,
  type Page,
} from "@/lib/inventory";
import { pick, type Localized } from "@/lib/localized";
import { ComponentDialog } from "./component-dialog";
import { CryptoDialog } from "./crypto-dialog";
import { CryptoPills, InventoryTabs, inventoryRights, scopeTone, type InventoryText } from "./parts";

type Filters = Record<string, string>;

/**
 * One page of a register from the API, which filters, orders and pages
 * (20 at a time). Words are asked a moment after the last key.
 */
function useRegister<T>(path: string, filters: Filters, page: number, round: number, on: boolean) {
  const params = new URLSearchParams({ page: String(page) });
  for (const [k, v] of Object.entries(filters)) if (v.trim()) params.set(k, v.trim());
  const key = `${path}?${params}#${round}`;
  const [answer, setAnswer] = useState<{ key: string; page: Page<T> } | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const typing = Boolean(filters.q?.trim());
  useEffect(() => {
    if (!on) return;
    let current = true;
    const timer = setTimeout(
      () =>
        api<Page<T>>(key.split("#")[0]).then(
          (r) => current && setAnswer({ key, page: r }),
          () => current && setFailed(key),
        ),
      typing ? 250 : 0,
    );
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [key, on, typing]);
  const state: "error" | "loading" | "ready" = failed === key ? "error" : !answer ? "loading" : "ready";
  return { state, page: answer?.page ?? null, stale: Boolean(answer && answer.key !== key) };
}

function Register<T extends { id: string }>({
  lang,
  t,
  current,
  title,
  description,
  addLabel,
  path,
  blank,
  selects,
  rowHref,
  columns,
  card,
  empty,
  emptyFiltered,
  dialog,
}: {
  lang: string;
  t: InventoryText;
  current: "components" | "crypto";
  title: string;
  description: string;
  addLabel: string;
  path: string;
  blank: Filters;
  selects: { key: string; label: string; options: [string, string][] }[];
  rowHref: (r: T) => string;
  columns: Column<T>[];
  card: (r: T) => ReactNode;
  empty: string;
  emptyFiltered: string;
  dialog: (close: () => void) => ReactNode;
}) {
  const session = useSession();
  const rights = inventoryRights(session);
  const [filters, setFilters] = useState<Filters>(blank);
  const [page, setPage] = useState(1);
  const [round, setRound] = useState(0);
  const [adding, setAdding] = useState(false);
  const list = useRegister<T>(path, filters, page, round, rights.view);

  const header = (
    <>
      <PageHeader
        title={t.title}
        description={t.description}
        actions={
          rights.manage && (
            <Button onClick={() => setAdding(true)} aria-haspopup="dialog">
              <Plus className="size-4" aria-hidden />
              {addLabel}
            </Button>
          )
        }
      />
      <InventoryTabs lang={lang} t={t} current={current} />
    </>
  );
  if (!rights.view) {
    return (
      <>
        {header}
        <EmptyState>{t.noAccess}</EmptyState>
      </>
    );
  }

  const set = (k: string, v: string) => {
    setFilters((f) => ({ ...f, [k]: v }));
    setPage(1);
  };
  const clear = () => {
    setFilters(blank);
    setPage(1);
  };
  const filtered = JSON.stringify(filters) !== JSON.stringify(blank);
  const f = t.filters;

  return (
    <>
      {header}
      <h2 className="sr-only">{title}</h2>
      <p className="mt-4 text-sm text-muted">{description}</p>
      <div role="search" className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <label className="flex flex-col gap-1 text-sm font-medium">
          {f.search}
          <input type="search" value={filters.q} onChange={(e) => set("q", e.target.value)} dir="auto" maxLength={100} className={inputClass} />
        </label>
        {selects.map((s) => (
          <label key={s.key} className="flex flex-col gap-1 text-sm font-medium">
            {s.label}
            <select value={filters[s.key]} onChange={(e) => set(s.key, e.target.value)} className={inputClass}>
              {s.options.map(([value, text]) => (
                <option key={value} value={value}>
                  {text}
                </option>
              ))}
            </select>
          </label>
        ))}
      </div>
      {filtered && (
        <p className="mt-2">
          <button type="button" onClick={clear} className="text-sm font-medium text-accent-text hover:underline">
            {f.clear}
          </button>
        </p>
      )}
      <div className={`mt-4 rounded-panel border border-line bg-panel ${list.stale ? "opacity-60" : ""}`} aria-busy={list.stale || undefined}>
        <DataList
          caption={title}
          rows={list.page?.items ?? []}
          rowKey={(r) => r.id}
          rowHref={rowHref}
          state={list.state}
          loadingLabel={t.loading}
          error={t.loadError}
          onRetry={() => setRound((n) => n + 1)}
          empty={
            filtered ? (
              <EmptyState kind="filtered" onClear={clear}>
                {emptyFiltered}
              </EmptyState>
            ) : (
              <EmptyState kind="first" action={rights.manage && <Button onClick={() => setAdding(true)}>{addLabel}</Button>}>
                {empty}
              </EmptyState>
            )
          }
          columns={columns}
          card={card}
        />
        {list.page && list.page.total > list.page.pageSize && (
          <Pagination lang={lang} page={page} pageSize={list.page.pageSize} total={list.page.total} onPage={setPage} />
        )}
      </div>
      {rights.manage && adding && dialog(() => setAdding(false))}
    </>
  );
}

const statusOptions = (t: InventoryText): [string, string][] => [
  ["", t.filters.allStatuses],
  ["active", t.status.active],
  ["retired", t.status.retired],
];

/** The system components in scope (12.5.1), by reference. */
export function ComponentsRegister({ lang, t }: { lang: string; t: InventoryText }) {
  const session = useSession();
  const router = useRouter();
  const inLang = (x: Localized | null | undefined) => pick(x, lang, session.tenant.defaultLocale);
  const c = t.components;
  const status = (r: ComponentItem) => (r.active ? null : <Pill tone="neutral">{t.status.retired}</Pill>);
  return (
    <Register<ComponentItem>
      lang={lang}
      t={t}
      current="components"
      title={c.title}
      description={c.description}
      addLabel={c.add}
      path="/inventory/components"
      blank={{ q: "", status: "", kind: "", scope: "" }}
      selects={[
        { key: "status", label: t.filters.status, options: statusOptions(t) },
        { key: "kind", label: t.filters.kind, options: [["", t.filters.allKinds], ...componentKinds.map((k) => [k, t.componentKind[k]] as [string, string])] },
        { key: "scope", label: t.filters.scope, options: [["", t.filters.allScopes], ...scopes.map((s) => [s, t.scope[s]] as [string, string])] },
      ]}
      rowHref={(r) => componentPath(lang, r.id)}
      columns={[
        { key: "reference", header: t.col.reference, cell: (r) => <bdi dir="ltr" className="whitespace-nowrap">{r.reference}</bdi> },
        { key: "name", header: t.col.name, cell: (r) => <bdi>{inLang(r.name)}</bdi> },
        { key: "kind", header: t.col.kind, cell: (r) => t.componentKind[r.kind] },
        { key: "scope", header: t.col.scope, cell: (r) => <Pill tone={scopeTone[r.scope]}>{t.scope[r.scope]}</Pill> },
        { key: "location", header: t.col.location, cell: (r) => (r.location ? <bdi>{r.location}</bdi> : t.none) },
        { key: "owner", header: t.col.owner, cell: (r) => <bdi>{inLang(r.owner.name)}</bdi> },
        { key: "status", header: t.col.status, cell: (r) => status(r) ?? t.status.active },
      ]}
      card={(r) => (
        <div className="flex flex-col gap-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-medium">
              <bdi>{inLang(r.name)}</bdi>
            </span>
            <Pill tone={scopeTone[r.scope]}>{t.scope[r.scope]}</Pill>
          </div>
          <span className="text-meta text-muted">
            <bdi dir="ltr">{r.reference}</bdi> · {t.componentKind[r.kind]}
            {r.location && (
              <>
                {" · "}
                <bdi>{r.location}</bdi>
              </>
            )}
          </span>
          {status(r)}
        </div>
      )}
      empty={c.empty}
      emptyFiltered={c.emptyFiltered}
      dialog={(close) => <ComponentDialog t={t} open onClose={close} onSaved={(id) => router.push(componentPath(lang, id))} />}
    />
  );
}

/** The keys and certificates (12.3.3, 4.2.1.1, 3.6, 3.7), soonest end date first. */
export function CryptoRegister({ lang, t }: { lang: string; t: InventoryText }) {
  const session = useSession();
  const router = useRouter();
  const inLang = (x: Localized | null | undefined) => pick(x, lang, session.tenant.defaultLocale);
  const day = dayFormat(lang);
  const k = t.crypto;
  return (
    <Register<CryptoItem>
      lang={lang}
      t={t}
      current="crypto"
      title={k.title}
      description={k.description}
      addLabel={k.add}
      path="/inventory/crypto"
      blank={{ q: "", status: "", kind: "", state: "" }}
      selects={[
        { key: "status", label: t.filters.status, options: statusOptions(t) },
        { key: "kind", label: t.filters.kind, options: [["", t.filters.allKinds], ...cryptoKinds.map((x) => [x, t.cryptoKind[x]] as [string, string])] },
        {
          key: "state",
          label: t.filters.state,
          options: [
            ["", t.filters.anyState],
            ["expiring", t.filters.expiring],
            ["expired", t.filters.expired],
          ],
        },
      ]}
      rowHref={(r) => cryptoPath(lang, r.id)}
      columns={[
        { key: "reference", header: t.col.reference, cell: (r) => <bdi dir="ltr" className="whitespace-nowrap">{r.reference}</bdi> },
        { key: "name", header: t.col.name, cell: (r) => <bdi>{inLang(r.name)}</bdi> },
        { key: "kind", header: t.col.kind, cell: (r) => t.cryptoKind[r.kind] },
        { key: "algorithm", header: t.col.algorithm, cell: (r) => <bdi dir="ltr">{r.algorithm}</bdi> },
        { key: "component", header: t.col.component, cell: (r) => (r.component ? <bdi dir="ltr">{r.component.reference}</bdi> : t.none) },
        { key: "endsOn", header: t.col.endsOn, cell: (r) => day(r.endsOn) ?? t.none },
        { key: "state", header: t.col.state, cell: (r) => <CryptoPills t={t} item={r} day={day} /> },
      ]}
      card={(r) => (
        <div className="flex flex-col gap-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-medium">
              <bdi>{inLang(r.name)}</bdi>
            </span>
            <CryptoPills t={t} item={r} day={day} />
          </div>
          <span className="text-meta text-muted">
            <bdi dir="ltr">{r.reference}</bdi> · {t.cryptoKind[r.kind]} · <bdi dir="ltr">{r.algorithm}</bdi>
          </span>
          {r.endsOn && <span className="text-meta text-muted">{fill(k.endsLine, { date: day(r.endsOn) ?? "" })}</span>}
        </div>
      )}
      empty={k.empty}
      emptyFiltered={k.emptyFiltered}
      dialog={(close) => <CryptoDialog lang={lang} t={t} open onClose={close} onSaved={(id) => router.push(cryptoPath(lang, id))} />}
    />
  );
}
