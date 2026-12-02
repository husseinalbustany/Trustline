"use client";

import { Download, Plus, Search } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { can, useSession } from "@/components/shell/session";
import { hasModule } from "@/components/shell/subscription";
import { Banner } from "@/components/ui/banner";
import { Button } from "@/components/ui/button";
import { DataList, DensityToggle, ListEmpty, type Column } from "@/components/ui/data-list";
import { Field, inputClass } from "@/components/ui/field";
import { FilterChip, FilterSheet } from "@/components/ui/filter-sheet";
import { PageHeader } from "@/components/ui/page-header";
import { Pagination } from "@/components/ui/pagination";
import { PersonSelect } from "@/components/ui/person-select";
import { Panel } from "@/components/ui/panel";
import { Tabs } from "@/components/ui/tabs";
import { Tag } from "@/components/ui/tag";
import {
  actionSources,
  actionStates,
  actionStatuses,
  actionStrengths,
  actionViews,
  sourcePath,
  type ActionCounts,
  type ActionDetail,
  type ActionList,
  type ActionListItem,
  type ActionState,
  type ActionsText,
  type ActionView,
} from "@/lib/actions";
import { api, download } from "@/lib/api";
import { dayFormat, fill, numberFormat } from "@/lib/format";
import { isReviewer } from "@/lib/identity";
import { pick, type Localized } from "@/lib/localized";
import { unitOptions } from "@/lib/org-units";
import { ActionFields, FormDialog, StatePill, actionInput, useExplain, usePeopleOptions, useUnits } from "./parts";

const FILTERS = ["source", "status", "ownerId", "orgUnitId", "strength", "effectiveness", "dueMoved", "q", "state", "committeeId"] as const;
const SHEET = ["source", "status", "ownerId", "orgUnitId", "strength", "effectiveness"] as const;
const effectivenessValues = ["effective", "not_effective"] as const;

/**
 * The tracker (docs/specs/actions.md, "The actions module"): every action
 * the reader may see, whatever record it came from, overdue first. Its
 * filters live in the address, so a filtered list can be shared.
 */
export function ActionTracker({ lang, t }: { lang: string; t: ActionsText }) {
  const session = useSession();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const explain = useExplain(t.errors);
  const day = dayFormat(lang);
  const n = numberFormat(lang);
  const inLang = (text: Localized | null | undefined) => pick(text, lang, session.tenant.defaultLocale);

  // Without the actions module the page is "my actions": the tabs, counts,
  // export and "New action" are the tracker's, which the API serves with it.
  const full = hasModule(session, "actions");
  const view: ActionView = full ? (actionViews.find((v) => v === params.get("view")) ?? "all") : "mine";
  const state = actionStates.find((s) => s === params.get("state")) ?? null;
  const page = Math.max(1, Number(params.get("page")) || 1);
  const pageSize = [25, 50, 100].includes(Number(params.get("pageSize"))) ? Number(params.get("pageSize")) : 50;

  // What the API is asked, from the address: only what it knows.
  const filters = useMemo(() => {
    const out = new URLSearchParams();
    for (const key of FILTERS) {
      const value = params.get(key);
      if (value) out.set(key, value);
    }
    return out;
  }, [params]);
  const filterQuery = filters.toString();
  const withoutState = useMemo(() => {
    const out = new URLSearchParams(filterQuery);
    out.delete("state");
    return out.toString();
  }, [filterQuery]);
  const listQuery = `${filterQuery}${filterQuery ? "&" : ""}view=${view}&page=${page}&pageSize=${pageSize}`;

  const [loaded, setLoaded] = useState<{ query: string; list: ActionList } | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [counts, setCounts] = useState<ActionCounts | null>(null);
  const [round, setRound] = useState(0);
  const [adding, setAdding] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);

  useEffect(() => {
    let current = true;
    api<ActionList>(`/actions?${listQuery}`)
      .then((list) => {
        if (!current) return;
        setLoaded({ query: listQuery, list });
        setFailed(null);
      })
      .catch(() => current && setFailed(listQuery));
    return () => {
      current = false;
    };
  }, [listQuery, round]);

  // The states are counted over everything, whichever of them is chosen.
  useEffect(() => {
    if (!full) return;
    let current = true;
    api<ActionCounts>(`/actions/counts?${withoutState}`)
      .then((c) => current && setCounts(c))
      .catch(() => current && setCounts(null));
    return () => {
      current = false;
    };
  }, [full, withoutState, round]);

  const list = loaded?.list ?? null;
  const known = useMemo(() => Object.entries(list?.people ?? {}).map(([id, name]) => ({ id, name })), [list]);
  const people = usePeopleOptions(known);
  const units = useUnits();

  /** The address with these changes; an empty value removes the filter. */
  const hrefWith = (changes: Record<string, string | null>) => {
    const next = new URLSearchParams(params.toString());
    for (const [key, value] of Object.entries(changes)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    if (!("page" in changes)) next.delete("page");
    const query = next.toString();
    return query ? `${pathname}?${query}` : pathname;
  };
  const go = (changes: Record<string, string | null>) => router.replace(hrefWith(changes), { scroll: false });
  const clear = () => go(Object.fromEntries(FILTERS.map((k) => [k, null])));

  const personName = (id: string) => inLang(list?.people[id] ?? people.find((p) => p.id === id)?.name) || t.someone;
  const unitName = (id: string | null) =>
    id ? inLang(list?.units[id] ?? units.find((u) => u.id === id)?.name) || "" : t.wholeOrganization;

  const applied: { key: string; label: string }[] = [];
  const chip = (label: string, value: string) => fill(t.filters.chip, { label, value });
  const asked = (key: string) => params.get(key);
  if (asked("q")) applied.push({ key: "q", label: chip(t.filters.search, asked("q")!) });
  const source = actionSources.find((s) => s === asked("source"));
  if (source) applied.push({ key: "source", label: chip(t.filters.source, t.sources[source]) });
  const status = actionStatuses.find((s) => s === asked("status"));
  if (status) applied.push({ key: "status", label: chip(t.filters.status, t.status[status]) });
  if (asked("ownerId")) applied.push({ key: "ownerId", label: chip(t.filters.owner, personName(asked("ownerId")!)) });
  if (asked("orgUnitId")) applied.push({ key: "orgUnitId", label: chip(t.filters.unit, unitName(asked("orgUnitId"))) });
  const strength = actionStrengths.find((s) => s === asked("strength"));
  if (strength) applied.push({ key: "strength", label: chip(t.filters.strength, t.strengthShort[strength]) });
  const effectiveness = effectivenessValues.find((e) => e === asked("effectiveness"));
  if (effectiveness) applied.push({ key: "effectiveness", label: chip(t.filters.effectiveness, t.effectiveness[effectiveness]) });
  if (asked("dueMoved") === "true") applied.push({ key: "dueMoved", label: t.filters.dueMovedChip });
  // From a committee's page: every action it decided.
  if (asked("committeeId")) applied.push({ key: "committeeId", label: t.filters.oneCommittee });
  const filtered = applied.length > 0 || !!state;

  const mayAdd = full && can(session, "actions.manage") && !isReviewer(session);
  const reach = session.scope?.["actions.manage"];
  const addUnits = reach === "all" ? units : units.filter((u) => Array.isArray(reach) && reach.includes(u.id));

  const sourceCell = (a: ActionListItem) => {
    const href = sourcePath(lang, a.source);
    return (
      <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <Tag>{t.sources[a.sourceType]}</Tag>
        {a.source &&
          (href ? (
            <Link href={href} className="text-accent-text hover:underline">
              <bdi dir="ltr">{a.source.reference}</bdi>
            </Link>
          ) : (
            <bdi dir="ltr">{a.source.reference}</bdi>
          ))}
      </span>
    );
  };

  const columns: Column<ActionListItem>[] = [
    { key: "reference", header: t.columns.reference, cell: (a) => <bdi dir="ltr">{a.reference}</bdi>, className: "whitespace-nowrap" },
    { key: "title", header: t.columns.title, cell: (a) => (
        <span className="line-clamp-2 break-words">
          <bdi>{inLang(a.title)}</bdi>
        </span>
      ), className: "min-w-40" },
    { key: "source", header: t.columns.source, cell: sourceCell },
    {
      // Who, and for which unit: one column, so the register fits a laptop.
      key: "owner",
      header: t.columns.owner,
      cell: (a) => (
        <>
          <span className="block">
            <bdi>{personName(a.ownerId)}</bdi>
          </span>
          <span className="block text-meta text-muted">
            <bdi>{unitName(a.orgUnitId)}</bdi>
          </span>
        </>
      ),
    },
    { key: "dueOn", header: t.columns.dueOn, cell: (a) => day(a.dueOn), className: "whitespace-nowrap" },
    { key: "strength", header: t.columns.strength, cell: (a) => t.strengthShort[a.strength] },
    {
      key: "status",
      header: t.columns.status,
      cell: (a) => (
        <span className="flex flex-wrap gap-1">
          <StatePill t={t} action={a} />
          {a.checkRequired && a.status !== "verified" && a.status !== "cancelled" && <Tag>{t.states.check_required}</Tag>}
        </span>
      ),
    },
  ];

  const tabs = actionViews.map((v) => ({
    key: v,
    href: hrefWith({ view: v === "all" ? null : v }),
    // Every action of the tab, as the list under it shows them.
    label: counts ? fill(t.tabs.count, { label: t.tabs[v], count: n.format((counts.totals ?? counts.views)[v]) }) : t.tabs[v],
  }));

  async function exportCsv() {
    setExporting(true);
    setExportError(null);
    try {
      await download(`/actions/export?${filterQuery}${filterQuery ? "&" : ""}view=${view}&locale=${lang}`);
    } catch (err) {
      setExportError(explain(err) === t.errors.generic ? t.exportError : explain(err));
    }
    setExporting(false);
  }

  const stateButton = (s: ActionState) => {
    const on = state === s;
    const count = counts?.states[s];
    return (
      <button
        key={s}
        type="button"
        aria-pressed={on}
        onClick={() => go({ state: on ? null : s })}
        className={`inline-flex h-9 items-center gap-2 rounded-full border px-3 text-sm whitespace-nowrap [@media(pointer:coarse)]:h-11 ${
          on ? "border-accent bg-accent-soft font-medium text-accent-text" : "border-line-strong bg-panel hover:bg-hover"
        }`}
      >
        {t.states[s]}
        {count !== undefined && (
          <span className={`tabular-nums ${count > 0 && s === "overdue" ? "font-medium text-danger" : "text-muted"}`}>{n.format(count)}</span>
        )}
      </button>
    );
  };

  const select = (name: (typeof SHEET)[number], label: string, options: { value: string; label: string }[], help?: string) => (
    <Field label={label} help={help}>
      <select name={name} defaultValue={asked(name) ?? ""} className={inputClass}>
        <option value="">{t.filters.any}</option>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </Field>
  );

  return (
    <>
      <PageHeader
        title={t.title}
        description={t.description}
        settings={can(session, "actions.manage") ? { href: `/${lang}/actions/settings`, label: t.settings.link } : undefined}
        actions={
          mayAdd && (
            <Button onClick={() => setAdding(true)}>
              <Plus className="size-4" aria-hidden />
              {t.new}
            </Button>
          )
        }
      />
      {full ? (
        <Tabs label={t.tabs.label} tabs={tabs} current={view} />
      ) : (
        <Banner tone="info" className="mt-4">
          {t.mineOnly}
        </Banner>
      )}

      <Panel className="mt-4">
        <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-3">
          <form
            // The box follows the address: Back, or a removed chip, empties it.
            key={asked("q") ?? ""}
            role="search"
            onSubmit={(e) => {
              e.preventDefault();
              go({ q: String(new FormData(e.currentTarget).get("q") ?? "").trim() || null });
            }}
            className="relative min-w-48 flex-1 sm:max-w-xs"
          >
            <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
            <input
              type="search"
              name="q"
              defaultValue={asked("q") ?? ""}
              maxLength={200}
              dir="auto"
              aria-label={t.filters.search}
              placeholder={t.filters.searchPlaceholder}
              className={`${inputClass} h-9 ps-9`}
            />
          </form>
          <div role="group" aria-label={t.states.label} className="flex flex-wrap gap-2">
            {actionStates.map(stateButton)}
          </div>
          <FilterSheet
            count={applied.filter((a) => a.key !== "q").length}
            onApply={(data) =>
              go({
                ...Object.fromEntries(SHEET.map((k) => [k, String(data.get(k) ?? "") || null])),
                dueMoved: data.get("dueMoved") ? "true" : null,
              })
            }
            onClear={clear}
          >
            {select("source", t.filters.source, actionSources.map((s) => ({ value: s, label: t.sources[s] })))}
            {select("status", t.filters.status, actionStatuses.map((s) => ({ value: s, label: t.status[s] })))}
            <Field label={t.filters.owner}>
              <PersonSelect name="ownerId" known={people} value={people.find((p) => p.id === asked("ownerId")) ?? null} />
            </Field>
            {select(
              "orgUnitId",
              t.filters.unit,
              unitOptions(units, (u) => inLang(u.name)).map((o) => ({ value: o.id, label: o.label })),
              t.filters.unitHelp,
            )}
            {select("strength", t.filters.strength, actionStrengths.map((s) => ({ value: s, label: t.strengthShort[s] })))}
            {select("effectiveness", t.filters.effectiveness, effectivenessValues.map((e) => ({ value: e, label: t.effectiveness[e] })))}
            <label className="flex min-h-11 items-center gap-3 text-sm">
              <input type="checkbox" name="dueMoved" defaultChecked={asked("dueMoved") === "true"} className="size-4 accent-accent" />
              {t.filters.dueMoved}
            </label>
          </FilterSheet>
          <div className="ms-auto flex flex-wrap items-center gap-2">
            <DensityToggle />
            {full && (
              <Button variant="secondary" onClick={() => void exportCsv()} busy={exporting}>
                {!exporting && <Download className="size-4" aria-hidden />}
                {exporting ? t.exporting : t.export}
              </Button>
            )}
          </div>
        </div>
        {exportError && (
          <p role="alert" className="border-b border-line bg-danger-soft px-4 py-2 text-sm text-danger">
            {exportError}
          </p>
        )}
        {applied.length > 0 && (
          <div className="flex flex-wrap gap-2 border-b border-line px-4 py-2">
            {applied.map((a) => (
              <FilterChip key={a.key} label={a.label} onRemove={() => go({ [a.key]: null })} />
            ))}
          </div>
        )}
        <DataList
          caption={t.title}
          rows={list?.items ?? []}
          rowKey={(a) => a.id}
          columns={columns}
          rowHref={(a) => `/${lang}/actions/${a.id}`}
          card={(a) => (
            <div className="flex flex-col gap-1">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Link href={`/${lang}/actions/${a.id}`} className="font-medium text-accent-text hover:underline">
                  <bdi dir="ltr">{a.reference}</bdi>
                </Link>
                <StatePill t={t} action={a} />
              </div>
              <p className="line-clamp-2 text-sm break-words">
                <bdi>{inLang(a.title)}</bdi>
              </p>
              <p className="flex flex-wrap gap-x-3 text-meta text-muted">
                <bdi>{personName(a.ownerId)}</bdi>
                <span>{day(a.dueOn)}</span>
                <span>{t.strengthShort[a.strength]}</span>
              </p>
              <div className="text-meta">{sourceCell(a)}</div>
            </div>
          )}
          state={failed === listQuery ? "error" : list ? "ready" : "loading"}
          loadingLabel={t.loading}
          error={t.loadError}
          onRetry={() => setRound((r) => r + 1)}
          empty={
            <ListEmpty
              filtered={filtered}
              onClear={clear}
              action={
                mayAdd && (
                  <Button variant="secondary" onClick={() => setAdding(true)}>
                    {t.new}
                  </Button>
                )
              }
            >
              {filtered ? t.empty.filtered : t.empty[view]}
            </ListEmpty>
          }
        />
        {list && (
          <Pagination
            lang={lang}
            page={list.page}
            pageSize={list.pageSize}
            total={list.total}
            onPage={(p) => go({ page: p > 1 ? String(p) : null })}
            onPageSize={(size) => go({ pageSize: size === 50 ? null : String(size) })}
          />
        )}
      </Panel>

      <FormDialog
        open={adding}
        onClose={() => setAdding(false)}
        title={t.newTitle}
        intro={t.newIntro}
        confirm={t.create}
        busyLabel={t.saving}
        wide
        explain={explain}
        done={t.done.created}
        onSubmit={async (data) => {
          const made = await api<ActionDetail>("/actions", { method: "POST", body: actionInput(data) });
          setRound((r) => r + 1);
          router.push(`/${lang}/actions/${made.id}`);
        }}
      >
        <ActionFields t={t} lang={lang} people={people} units={addUnits} unit={reach === "all" ? "whole" : "required"} />
      </FormDialog>
    </>
  );
}
