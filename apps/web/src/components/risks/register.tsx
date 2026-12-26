"use client";

import { RiskLine } from "@/components/now/lines";
import { FileDown, Grid3x3, Plus, Search, X } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { can, useSession } from "@/components/shell/session";
import { ButtonLink } from "@/components/ui/button-link";
import { Field, inputClass } from "@/components/ui/field";
import { PersonSelect } from "@/components/ui/person-select";
import { PageHeader } from "@/components/ui/page-header";
import { Panel } from "@/components/ui/panel";
import { DataList, DensityToggle, ListEmpty } from "@/components/ui/data-list";
import { FilterSheet } from "@/components/ui/filter-sheet";
import { Menu } from "@/components/ui/menu";
import { Pagination } from "@/components/ui/pagination";
import { api, download } from "@/lib/api";
import { dayFormat, fill, numberFormat } from "@/lib/format";
import { isReviewer, type OrgUnit } from "@/lib/identity";
import { unitOptions } from "@/lib/org-units";
import {
  bands,
  filterQuery,
  heatMapPath,
  noRegisterFilters,
  readRegisterFilters,
  registerPath,
  registerQuery,
  registerSorts,
  riskStatuses,
  type PickerPerson,
  type RegisterFilters,
  type RiskList,
  riskPath,
} from "@/lib/risks";
import { RatingPill, RiskRow, StandingPill, StatusPill, useBandWord, useNamer, usePick, useRiskSettings } from "./bits";
import type { RisksProps } from "./types";

const PAGE_SIZE = 20;

type Answer = { query: string; list: RiskList };

/**
 * The register: every risk the reader may read, with search, filters and
 * an order, all held in the address. Owners may hold no permission: an
 * empty list is a valid answer for them.
 */
export function Register({ lang, t }: RisksProps) {
  const session = useSession();
  const filters = readRegisterFilters(useSearchParams());
  const query = registerQuery(filters);
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  // Asked again with "Try again", after a failed load.
  const [round, setRound] = useState(0);
  const [units, setUnits] = useState<OrgUnit[]>([]);
  const [people, setPeople] = useState<PickerPerson[]>([]);
  const searchInput = useRef<HTMLInputElement>(null);
  const { settings } = useRiskSettings();
  const word = useBandWord(t, lang, settings?.matrix);
  const inLang = usePick(lang);
  const numbers = numberFormat(lang);
  const l = t.list;
  const manages = can(session, "risks.manage") && !isReviewer(session);

  useEffect(() => {
    let current = true;
    api<RiskList>(
      `/risks?${new URLSearchParams([
        ...new URLSearchParams(query),
        ["pageSize", String(PAGE_SIZE)],
      ])}`,
    )
      .then((list) => {
        if (!current) return;
        setAnswer({ query, list });
        setFailed(null);
      })
      .catch(() => current && setFailed(query));
    return () => {
      current = false;
    };
  }, [query, round]);

  // What to filter by. The list works without them.
  useEffect(() => {
    let current = true;
    api<OrgUnit[]>("/org-units")
      .then((list) => current && setUnits(list))
      .catch(() => {});
    if (can(session, "risks.manage")) {
      api<PickerPerson[]>("/risks/people")
        .then((list) => current && setPeople(list))
        .catch(() => {});
    }
    return () => {
      current = false;
    };
  }, [session]);

  useEffect(() => {
    if (searchInput.current) searchInput.current.value = filters.q;
  }, [filters.q]);

  const data = answer?.query === query ? answer.list : null;
  const namer = useNamer(lang, data ?? {}, t);
  const day = dayFormat(lang);
  const problem = !data && failed === query;
  const pages = data ? Math.max(1, Math.ceil(data.total / PAGE_SIZE)) : 1;
  const pastTheEnd = !!data && data.total > 0 && filters.page > pages;
  const lastPage = pastTheEnd ? registerPath(lang, { ...filters, page: pages }) : null;
  useEffect(() => {
    if (lastPage) window.history.replaceState(null, "", lastPage);
  }, [lastPage]);

  const ask = (next: Partial<RegisterFilters>) => {
    const to = { ...filters, page: 1, ...next };
    if (registerQuery(to) === query) return;
    window.history.pushState(null, "", registerPath(lang, to));
  };

  function search(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    ask({ q: (searchInput.current?.value ?? "").trim() });
  }

  const [exporting, setExporting] = useState(false);
  const [exportFailed, setExportFailed] = useState<string | null>(null);
  const fileLocale = session.tenant.locales.includes(lang) ? lang : session.tenant.defaultLocale;
  async function exportList() {
    setExporting(true);
    setExportFailed(null);
    try {
      const q = new URLSearchParams(filterQuery(filters, ["sort", "cell"]));
      q.set("locale", fileLocale);
      await download(`/risks/exports/register?${q}`);
    } catch {
      setExportFailed(t.export.failed);
    }
    setExporting(false);
  }

  const inUse = [
    filters.unitId,
    filters.categoryId,
    filters.ownerId,
    filters.committeeId,
    filters.band,
    filters.review,
  ].filter(Boolean).length;
  const narrowed = registerQuery({ ...filters, sort: "score", page: 1 }) !== "";
  const unitChoices = unitOptions(units, (u) => inLang(u.name));
  // The owner chosen in the address, named from the list when not a choice.
  const ownerChoices = people.some((p) => p.id === filters.ownerId) || !filters.ownerId
    ? people
    : [
        ...people,
        { id: filters.ownerId, name: data?.people[filters.ownerId] ?? {}, orgUnitId: null },
      ];

  const chip =
    "inline-flex h-9 items-center rounded-full border px-3 text-sm whitespace-nowrap";
  const chipTone = (on: boolean) =>
    on
      ? "border-accent bg-accent-soft font-medium text-accent-text"
      : "border-line-strong bg-panel text-muted hover:bg-hover hover:text-foreground";
  const check = "flex min-h-9 items-center gap-2 text-sm";
  const tool =
    "inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-control px-3 text-sm font-medium whitespace-nowrap hover:bg-hover";

  return (
    <>
      <PageHeader
        title={t.title}
        description={t.description}
        settings={manages ? { href: `/${lang}/risks/settings`, label: t.settingsButton } : undefined}
        actions={
          <div className="flex flex-wrap gap-2">
            <ButtonLink variant="secondary" href={heatMapPath(lang, filters)}>
              <Grid3x3 className="size-4" aria-hidden />
              {t.heatMap.title}
            </ButtonLink>
            {manages && (
              <ButtonLink href={`/${lang}/risks/new`}>
                <Plus className="size-4" aria-hidden />
                {t.newRisk}
              </ButtonLink>
            )}
          </div>
        }
      />

      <div className="mt-6 flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
          <div role="group" aria-label={l.statusLabel} className="flex flex-wrap gap-2">
            {(["", ...riskStatuses] as const).map((value) => (
              <button
                key={value}
                type="button"
                aria-pressed={filters.status === value}
                onClick={() => ask({ status: value })}
                className={`${chip} ${chipTone(filters.status === value)}`}
              >
                {value ? t.status[value] : l.current}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap gap-x-6">
            <label className={check}>
              <input
                type="checkbox"
                className="size-4 accent-accent"
                checked={filters.mine}
                onChange={(e) => ask({ mine: e.target.checked })}
              />
              {l.mine}
            </label>
            <label className={check}>
              <input
                type="checkbox"
                className="size-4 accent-accent"
                checked={filters.aboveTolerance}
                onChange={(e) => ask({ aboveTolerance: e.target.checked })}
              />
              {l.aboveTolerance}
            </label>
            <label className={check}>
              <input
                type="checkbox"
                className="size-4 accent-accent"
                checked={filters.notAddressed}
                onChange={(e) => ask({ notAddressed: e.target.checked })}
              />
              {l.notAddressed}
            </label>
          </div>
        </div>

        <div className="flex flex-wrap items-end gap-x-3 gap-y-3">
          <form
            role="search"
            onSubmit={search}
            className="flex min-w-0 flex-1 basis-72 items-end gap-2 sm:max-w-md"
          >
            <div className="min-w-0 flex-1">
              <Field label={l.search}>
                <input
                  ref={searchInput}
                  type="search"
                  enterKeyHint="search"
                  dir="auto"
                  maxLength={200}
                  autoComplete="off"
                  defaultValue={filters.q}
                  placeholder={l.searchExample}
                  className={`${inputClass} placeholder-shown:[direction:inherit]`}
                />
              </Field>
            </div>
            <button
              type="submit"
              aria-label={l.searchButton}
              title={l.searchButton}
              className={`${tool} border border-line`}
            >
              <Search className="size-4" aria-hidden />
            </button>
          </form>
          <div className="min-w-0 flex-1 basis-40 sm:max-w-56">
            <Field label={l.sortLabel}>
              <select
                value={filters.sort}
                onChange={(e) => ask({ sort: e.target.value as RegisterFilters["sort"] })}
                className={inputClass}
              >
                {registerSorts.map((order) => (
                  <option key={order} value={order}>
                    {l.sort[order]}
                  </option>
                ))}
              </select>
            </Field>
          </div>
          <FilterSheet
            title={l.filters}
            count={inUse}
            onApply={(data) =>
              ask({
                unitId: String(data.get("unitId") ?? ""),
                categoryId: String(data.get("categoryId") ?? ""),
                band: String(data.get("band") ?? "") as RegisterFilters["band"],
                ownerId: String(data.get("ownerId") ?? filters.ownerId),
                committeeId: String(data.get("committeeId") ?? ""),
                review: String(data.get("review") ?? "") as RegisterFilters["review"],
              })
            }
            onClear={() => ask({ unitId: "", categoryId: "", band: "", ownerId: "", committeeId: "", review: "" })}
          >
            <Field label={l.unit} help={l.unitHelp}>
              <select name="unitId" defaultValue={filters.unitId} className={inputClass}>
                <option value="">{l.all}</option>
                <option value="whole">{t.wholeOrganization}</option>
                {unitChoices.map((unit) => (
                  <option key={unit.id} value={unit.id}>
                    {unit.label}
                  </option>
                ))}
              </select>
            </Field>
            <Field label={l.category}>
              <select name="categoryId" defaultValue={filters.categoryId} className={inputClass}>
                <option value="">{l.all}</option>
                {(settings?.categories ?? []).map((c) => (
                  <option key={c.id} value={c.id}>
                    {inLang(c.name)}
                  </option>
                ))}
              </select>
            </Field>
            <Field label={l.band}>
              <select name="band" defaultValue={filters.band} className={inputClass}>
                <option value="">{l.all}</option>
                {bands.map((b) => (
                  <option key={b} value={b}>
                    {word(b)}
                  </option>
                ))}
              </select>
            </Field>
            {ownerChoices.length > 0 && (
              <Field label={l.ownerLabel}>
                {/* Left empty: every owner. */}
                <PersonSelect name="ownerId" purpose="risk" title={l.ownerLabel} known={ownerChoices} value={ownerChoices.find((p) => p.id === filters.ownerId) ?? null} />
              </Field>
            )}
            <Field label={l.committee}>
              <select name="committeeId" defaultValue={filters.committeeId} className={inputClass}>
                <option value="">{l.all}</option>
                {(settings?.committees ?? []).map((c) => (
                  <option key={c.id} value={c.id}>
                    {inLang(c.name)}
                  </option>
                ))}
              </select>
            </Field>
            <Field label={l.reviewLabel}>
              <select name="review" defaultValue={filters.review} className={inputClass}>
                <option value="">{l.all}</option>
                <option value="due">{t.review.due}</option>
                <option value="overdue">{t.review.overdue}</option>
              </select>
            </Field>
          </FilterSheet>
          <DensityToggle />
          {data && data.total > 0 && (
            <Menu
              label={l.export}
              trigger={
                <>
                  <FileDown className="size-4" aria-hidden />
                  {exporting ? t.export.preparing : l.export}
                </>
              }
              items={[
                { key: "csv", label: t.export.csv, onSelect: () => void exportList() },
                {
                  key: "print",
                  label: t.print.register,
                  href: `/${lang}/risks/print${(() => {
                    const q = filterQuery(filters, ["sort", "cell"]);
                    return q ? `?${q}` : "";
                  })()}`,
                },
              ]}
            />
          )}
          {narrowed && (
            <button
              type="button"
              onClick={() => ask({ ...noRegisterFilters, sort: filters.sort })}
              className={`${tool} text-accent-text`}
            >
              {l.clear}
            </button>
          )}
        </div>

        {filters.likelihood > 0 && filters.impact > 0 && (
          <p className="flex flex-wrap items-center gap-2 text-sm">
            <span className="rounded-full border border-accent bg-accent-soft px-3 py-1 font-medium text-accent-text">
              {fill(l.cell, {
                rating: t.heatMap.rating[filters.rating],
                likelihood: numbers.format(filters.likelihood),
                impact: numbers.format(filters.impact),
              })}
            </span>
            <button
              type="button"
              onClick={() => ask({ likelihood: 0, impact: 0 })}
              className="inline-flex h-9 items-center gap-1 rounded-md px-2 text-accent-text hover:bg-hover"
            >
              <X className="size-4" aria-hidden />
              {l.clearCell}
            </button>
          </p>
        )}

      </div>

      {exportFailed && (
        <p role="alert" className="mt-3 text-sm text-danger">
          {exportFailed}
        </p>
      )}
      <div className="mt-4">
        <Panel>
          <DataList
            caption={t.title}
            rows={data && !pastTheEnd ? data.items : []}
            rowKey={(risk) => risk.id}
            rowHref={(risk) => riskPath(lang, risk.id)}
            state={problem ? "error" : !data || pastTheEnd ? "loading" : "ready"}
            loadingLabel={t.loading}
            error={t.loadError}
            onRetry={() => setRound((n) => n + 1)}
            empty={
              <ListEmpty filtered={narrowed} onClear={() => ask({ ...noRegisterFilters, sort: filters.sort })}>
                {narrowed ? l.emptyFiltered : l.empty}
              </ListEmpty>
            }
            sort={
              filters.sort === "score"
                ? { key: "score", dir: "desc" }
                : filters.sort === "next_review"
                  ? { key: "next_review", dir: "asc" }
                  : filters.sort === "reference"
                    ? { key: "reference", dir: "asc" }
                    : undefined
            }
            onSort={(key) => ask({ sort: key as RegisterFilters["sort"] })}
            columns={[
              {
                key: "reference",
                header: l.referenceLabel,
                sort: "reference",
                cell: (risk) => (
                  <bdi dir="ltr" className="whitespace-nowrap">
                    {risk.reference}
                  </bdi>
                ),
              },
              {
                key: "title",
                header: t.fields.title,
                cell: (risk) => (
                  <div className="min-w-0 max-w-xs">
                    <bdi className="break-words">{inLang(risk.title)}</bdi>
                    {risk.status !== "open" && (
                      <span className="mt-1 block">
                        <StatusPill t={t} status={risk.status} />
                      </span>
                    )}
                  </div>
                ),
              },
              {
                key: "unit",
                header: t.fields.unit,
                cell: (risk) => <bdi>{namer.unit(risk.orgUnitId)}</bdi>,
              },
              {
                key: "owner",
                header: t.fields.owner,
                cell: (risk) => <bdi>{namer.person(risk.ownerId)}</bdi>,
              },
              {
                key: "score",
                header: t.ratingKind.current,
                sort: "score",
                cell: (risk) =>
                  risk.current ? (
                    <>
                      <RatingPill rating={risk.current} word={word} lang={lang} />
                      <RiskLine ratings={{ inherent: risk.inherent, current: risk.current, target: risk.target }} words={t.ratingKind} />
                    </>
                  ) : (
                    <span className="text-muted">{t.notRated}</span>
                  ),
              },
              {
                key: "standing",
                header: l.standingLabel,
                cell: (risk) => (
                  <StandingPill
                    t={t}
                    standing={risk.status === "open" ? risk.standing : null}
                    acceptedUntil={risk.acceptedUntil}
                    lang={lang}
                  />
                ),
              },
              {
                key: "next_review",
                header: l.nextReviewLabel,
                sort: "next_review",
                align: "end",
                cell: (risk) =>
                  risk.nextReviewOn && risk.status === "open" ? (
                    <span className={risk.review === "overdue" ? "font-medium text-danger" : ""}>{day(risk.nextReviewOn)}</span>
                  ) : (
                    <span className="text-muted">–</span>
                  ),
              },
              {
                key: "actions",
                header: l.openActionsLabel,
                align: "end",
                cell: (risk) =>
                  risk.actions.open > 0 ? (
                    <span className={risk.actions.overdue > 0 ? "font-medium text-danger" : ""}>
                      {numbers.format(risk.actions.open)}
                    </span>
                  ) : (
                    <span className="text-muted">{numbers.format(0)}</span>
                  ),
              },
            ]}
            card={(risk) => (
              <ul>
                <RiskRow t={t} lang={lang} risk={risk} names={data ?? {}} word={word} bare />
              </ul>
            )}
          />
          {data && data.total > 0 && !pastTheEnd && (
            <Pagination lang={lang} page={filters.page} pageSize={PAGE_SIZE} total={data.total} onPage={(page) => ask({ page })} />
          )}
        </Panel>
      </div>
    </>
  );
}
