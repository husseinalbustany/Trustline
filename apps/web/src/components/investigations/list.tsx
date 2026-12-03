"use client";

import { Link2, Plus } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { useExplain, usePeopleOptions, useUnits } from "@/components/actions/parts";
import { can, useSession } from "@/components/shell/session";
import { Banner } from "@/components/ui/banner";
import { Button } from "@/components/ui/button";
import { DataList, DensityToggle, ListEmpty, type Column } from "@/components/ui/data-list";
import { ConfirmDialog } from "@/components/ui/dialog";
import { Field, inputClass } from "@/components/ui/field";
import { FilterChip, FilterSheet } from "@/components/ui/filter-sheet";
import { PageHeader } from "@/components/ui/page-header";
import { Pagination } from "@/components/ui/pagination";
import { PersonSelect } from "@/components/ui/person-select";
import { Panel } from "@/components/ui/panel";
import { Pill } from "@/components/ui/pill";
import { useToast } from "@/components/ui/toast";
import { api, codeOf, statusOf } from "@/lib/api";
import { dayFormat, fill, numberFormat } from "@/lib/format";
import { isReviewer } from "@/lib/identity";
import {
  investigationPath,
  investigationStatuses,
  investigationTone,
  type InvestigationList,
  type InvestigationSummary,
  type InvestigationsText,
  type UntrackedSentinel,
} from "@/lib/investigations";
import { pick, type Localized } from "@/lib/localized";
import { unitOptions } from "@/lib/org-units";
import { LinkToInvestigation } from "./link-dialog";
import { OpenInvestigation } from "./open-dialog";

/** The state of an investigation: its status, or overdue while it is under way. */
export function InvestigationPills({ t, item }: { t: InvestigationsText; item: Pick<InvestigationSummary, "status" | "overdue" | "sentinel"> }) {
  return (
    <>
      {item.overdue ? <Pill tone="danger">{t.overdue}</Pill> : <Pill tone={investigationTone[item.status]}>{t.status[item.status]}</Pill>}
      {item.sentinel && <Pill tone="critical">{t.sentinel}</Pill>}
    </>
  );
}

/**
 * The investigations the reader may read: their team's, and those of the
 * units their rights cover. Filters live in the address. The API filters
 * by state, unit, lead, overdue, sentinel and "on my team".
 */
export function InvestigationsList({ lang, t }: { lang: string; t: InvestigationsText }) {
  const session = useSession();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const day = dayFormat(lang);
  const n = numberFormat(lang);
  const inLang = (text: Localized | null | undefined) => pick(text, lang, session.tenant.defaultLocale);
  const people = usePeopleOptions();
  const units = useUnits();
  const l = t.list;

  const status = investigationStatuses.find((s) => s === params.get("status")) ?? null;
  const unitId = params.get("unitId");
  const leadId = params.get("leadId");
  const mine = params.get("mine") === "true";
  const overdue = params.get("overdue") === "true";
  const sentinel = params.get("sentinel") === "true";
  const page = Math.max(1, Number(params.get("page")) || 1);
  const pageSize = 25;
  const query = new URLSearchParams({
    ...(status ? { status } : {}),
    ...(unitId ? { unitId } : {}),
    ...(mine ? { mine: "true" } : {}),
    ...(overdue ? { overdue: "true" } : {}),
    ...(sentinel ? { sentinel: "true" } : {}),
    ...(leadId ? { leadId } : {}),
    page: String(page),
    pageSize: String(pageSize),
  }).toString();

  const [loaded, setLoaded] = useState<InvestigationList | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [round, setRound] = useState(0);
  const [opening, setOpening] = useState(false);

  useEffect(() => {
    let current = true;
    api<InvestigationList>(`/investigations?${query}`)
      .then((list) => {
        if (!current) return;
        setLoaded(list);
        setFailed(null);
      })
      .catch(() => current && setFailed(query));
    return () => {
      current = false;
    };
  }, [query, round]);

  const go = (changes: Record<string, string | null>) => {
    const next = new URLSearchParams(params.toString());
    for (const [key, value] of Object.entries(changes)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    if (!("page" in changes)) next.delete("page");
    const q = next.toString();
    router.replace(q ? `${pathname}?${q}` : pathname, { scroll: false });
  };
  const clear = () => go({ status: null, unitId: null, leadId: null, mine: null, overdue: null, sentinel: null });

  const rows = loaded?.items ?? [];
  // Names come with each row; a filter's chip uses a row's, else what the pickers know.
  const personName = (id: string | null) =>
    id ? inLang(rows.find((i) => i.lead?.id === id)?.lead?.name ?? people.find((p) => p.id === id)?.name) || t.someone : t.facts.noLead;
  const unitName = (id: string | null) => (id ? inLang(rows.find((i) => i.unit?.id === id)?.unit?.name ?? units.find((u) => u.id === id)?.name) : t.wholeOrganization);
  const chip = (label: string, value: string) => fill(l.chip, { label, value });
  const applied = [
    ...(status ? [{ key: "status", label: chip(l.status, t.status[status]) }] : []),
    ...(unitId ? [{ key: "unitId", label: chip(l.unit, unitName(unitId)) }] : []),
    ...(leadId ? [{ key: "leadId", label: chip(l.lead, personName(leadId)) }] : []),
  ];
  const filtered = applied.length > 0 || mine || overdue || sentinel;
  const mayOpen = can(session, "investigations.manage") && !isReviewer(session);
  const maySet = can(session, "investigations.manage");

  const columns: Column<InvestigationSummary>[] = [
    { key: "reference", header: l.reference, cell: (i) => <bdi dir="ltr">{i.reference}</bdi>, className: "whitespace-nowrap" },
    { key: "title", header: l.name, cell: (i) => (
        <span className="line-clamp-2 break-words">
          <bdi>{inLang(i.title)}</bdi>
        </span>
      ), className: "min-w-40" },
    {
      key: "lead",
      header: l.lead,
      cell: (i) => (
        <>
          <span className="block">
            <bdi>{i.lead ? inLang(i.lead.name) || t.someone : personName(i.leadId)}</bdi>
          </span>
          <span className="block text-meta text-muted">
            <bdi>{i.unit ? inLang(i.unit.name) : unitName(i.orgUnitId)}</bdi>
          </span>
        </>
      ),
    },
    { key: "dueOn", header: l.dueOn, cell: (i) => day(i.dueOn), className: "whitespace-nowrap" },
    { key: "incidents", header: l.incidents, cell: (i) => n.format(i.incidentCount), align: "end" },
    { key: "status", header: l.status, cell: (i) => <span className="flex flex-wrap gap-1">{<InvestigationPills t={t} item={i} />}</span> },
  ];

  const quick = (key: "mine" | "overdue" | "sentinel", on: boolean, label: string) => (
    <button
      key={key}
      type="button"
      aria-pressed={on}
      onClick={() => go({ [key]: on ? null : "true" })}
      className={`inline-flex h-9 items-center rounded-full border px-3 text-sm whitespace-nowrap [@media(pointer:coarse)]:h-11 ${
        on ? "border-accent bg-accent-soft font-medium text-accent-text" : "border-line-strong bg-panel hover:bg-hover"
      }`}
    >
      {label}
    </button>
  );
  const select = (name: string, label: string, value: string | null, options: { value: string; label: string }[]) => (
    <Field label={label}>
      <select name={name} defaultValue={value ?? ""} className={inputClass}>
        <option value="">{l.any}</option>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </Field>
  );
  const openButton = mayOpen && (
    <Button onClick={() => setOpening(true)}>
      <Plus className="size-4" aria-hidden />
      {t.open.button}
    </Button>
  );

  return (
    <>
      <PageHeader
        title={t.title}
        description={t.description}
        settings={maySet ? { href: `/${lang}/investigations/settings`, label: t.settingsLink } : undefined}
        actions={openButton}
      />
      <UntrackedSentinels lang={lang} t={t} />
      <Panel className="mt-6">
        <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-3">
          <div role="group" aria-label={l.states} className="flex flex-wrap gap-2">
            {quick("mine", mine, l.mine)}
            {quick("overdue", overdue, l.overdueOnly)}
            {quick("sentinel", sentinel, l.sentinelOnly)}
          </div>
          <FilterSheet
            count={applied.length}
            onApply={(data) => go({ status: String(data.get("status") ?? "") || null, unitId: String(data.get("unitId") ?? "") || null, leadId: String(data.get("leadId") ?? "") || null })}
            onClear={clear}
          >
            {select("status", l.status, status, investigationStatuses.map((s) => ({ value: s, label: t.status[s] })))}
            {select("unitId", l.unit, unitId, unitOptions(units, (u) => inLang(u.name)).map((o) => ({ value: o.id, label: o.label })))}
            <Field label={l.lead}>
              <PersonSelect name="leadId" purpose="investigation" known={people} value={people.find((p) => p.id === leadId) ?? null} />
            </Field>
          </FilterSheet>
          <div className="ms-auto">
            <DensityToggle />
          </div>
        </div>
        {applied.length > 0 && (
          <div className="flex flex-wrap gap-2 border-b border-line px-4 py-2">
            {applied.map((a) => (
              <FilterChip key={a.key} label={a.label} onRemove={() => go({ [a.key]: null })} />
            ))}
          </div>
        )}
        <DataList
          caption={l.caption}
          rows={rows}
          rowKey={(i) => i.id}
          columns={columns}
          rowHref={(i) => investigationPath(lang, i.id)}
          card={(i) => (
            <div className="flex flex-col gap-1">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Link href={investigationPath(lang, i.id)} className="font-medium text-accent-text hover:underline">
                  <bdi dir="ltr">{i.reference}</bdi>
                </Link>
                <span className="flex flex-wrap gap-1">
                  <InvestigationPills t={t} item={i} />
                </span>
              </div>
              <p className="line-clamp-2 text-sm break-words">
                <bdi>{inLang(i.title)}</bdi>
              </p>
              <p className="flex flex-wrap gap-x-3 text-meta text-muted">
                <bdi>{i.lead ? inLang(i.lead.name) || t.someone : personName(i.leadId)}</bdi>
                <bdi>{i.unit ? inLang(i.unit.name) : unitName(i.orgUnitId)}</bdi>
                <span>{day(i.dueOn)}</span>
              </p>
            </div>
          )}
          state={failed === query ? "error" : loaded ? "ready" : "loading"}
          loadingLabel={t.loading}
          error={t.loadError}
          onRetry={() => setRound((r) => r + 1)}
          empty={
            <ListEmpty filtered={filtered} onClear={clear} action={openButton}>
              {filtered ? l.emptyFiltered : l.empty}
            </ListEmpty>
          }
        />
        {loaded && <Pagination lang={lang} page={page} pageSize={pageSize} total={loaded.total} onPage={(p) => go({ page: p > 1 ? String(p) : null })} />}
      </Panel>
      {mayOpen && <OpenInvestigation lang={lang} t={t} open={opening} onClose={() => setOpening(false)} />}
    </>
  );
}

/**
 * The sentinel events in the reader's reach with no approved investigation
 * (quality review 6, I1), earliest deadline first: what nobody is yet
 * tracking. Drawn only when there is one; an empty answer is silence.
 */
function UntrackedSentinels({ lang, t }: { lang: string; t: InvestigationsText }) {
  const day = dayFormat(lang);
  const [items, setItems] = useState<UntrackedSentinel[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let current = true;
    api<{ items: UntrackedSentinel[] }>("/investigations/sentinel-events")
      .then((list) => current && setItems(list.items))
      .catch(() => current && setFailed(true));
    return () => {
      current = false;
    };
  }, []);
  const w = t.untracked;
  if (failed) {
    return (
      <Banner tone="danger" className="mt-6">
        <p role="alert">{w.loadError}</p>
      </Banner>
    );
  }
  if (!items || items.length === 0) return null;
  return (
    <Panel title={w.title} className="mt-6">
      <ul>
        {items.map((x) => (
          <li key={x.incident.id} className="flex flex-col gap-1 border-b border-line px-4 py-3 last:border-b-0 lg:px-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              {x.incident.canOpen ? (
                <Link href={`/${lang}/incidents/${x.incident.id}`} className="font-medium text-accent-text hover:underline">
                  <bdi dir="ltr">{x.incident.reference}</bdi>
                </Link>
              ) : (
                <bdi dir="ltr" className="font-medium">
                  {x.incident.reference}
                </bdi>
              )}
              {x.pastDeadline && <Pill tone="danger">{w.past}</Pill>}
            </div>
            <p className="flex flex-wrap gap-x-3 text-meta text-muted">
              <span>{fill(w.reported, { date: day(x.reportedOn) ?? "" })}</span>
              <span>{fill(w.deadline, { date: day(x.deadline) ?? "" })}</span>
            </p>
            <p className="flex flex-wrap items-center gap-2 text-sm">
              {x.investigation ? (
                <>
                  <Link href={investigationPath(lang, x.investigation.id)} className="text-accent-text hover:underline">
                    <bdi dir="ltr">{x.investigation.reference}</bdi>
                  </Link>
                  <Pill tone={investigationTone[x.investigation.status]}>{t.status[x.investigation.status]}</Pill>
                </>
              ) : (
                <span className="text-muted">{w.noInvestigation}</span>
              )}
            </p>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

/**
 * On an incident's page: the investigations that cover it, and what the
 * API says of the incident: that an investigation is required before it
 * can be closed (`investigationRequired`), that the reader may open one
 * (`canOpenInvestigation`), and that the sentinel requirement, kept after
 * the flag was taken off, may be released by a second person
 * (`sentinelReleasable`). Drawn only where the client has the module.
 */
export function IncidentInvestigations({
  lang,
  t,
  incident,
  onChanged,
}: {
  lang: string;
  t: InvestigationsText;
  incident: {
    id: string;
    reference: string;
    revision: number;
    investigationRequired?: boolean;
    canOpenInvestigation?: boolean;
    sentinelReleasable?: boolean;
    /** The investigation under way that covers it, when there is one. */
    investigation?: { id: string; canOpen: boolean } | null;
    /** A report joined to another of the same event: the work is done there (quality review 9). */
    duplicateOf?: { id?: string; reference?: string } | null;
    status?: string;
  };
  /** The incident changed (a release, a link): read it again. */
  onChanged: () => void;
}) {
  const session = useSession();
  const toast = useToast();
  const refusal = useExplain(t.errors);
  const day = dayFormat(lang);
  const [items, setItems] = useState<InvestigationSummary[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [opening, setOpening] = useState(false);
  const [releasing, setReleasing] = useState(false);
  const [linking, setLinking] = useState(false);
  const [unlinking, setUnlinking] = useState<InvestigationSummary | null>(null);
  const [round, setRound] = useState(0);
  const w = t.incident;
  // Linking and unlinking are for whoever manages investigations; the API lists what they may link to and checks the rest.
  const manages = can(session, "investigations.manage") && !isReviewer(session);
  // A duplicate is investigated through the incident kept, never on its own.
  const duplicate = !!incident.duplicateOf || incident.status === "duplicate";
  const mayLink = manages && !incident.investigation && !duplicate;
  const mayUnlink = (i: InvestigationSummary) => manages && incident.investigation?.id === i.id && incident.investigation.canOpen;
  // After a link or an unlink the button that was pressed is gone (the panel now offers the other one), so
  // focus is put on what the panel shows instead: the investigation's row, or the panel's heading.
  const box = useRef<HTMLDivElement>(null);
  const refocus = useRef(false);
  const changed = () => {
    refocus.current = true;
    setRound((r) => r + 1);
    onChanged();
  };
  // The release is the right of whoever signs off incidents; the API says by whom it may not be.
  const mayRelease = !!incident.sentinelReleasable && can(session, "incidents.sign_off") && !isReviewer(session);
  const explain = (err: unknown) => {
    const code = codeOf(err);
    if (code === "duplicates_more_severe") return w.releaseJoinedSentinel;
    return code === "same_person" ? w.releaseSamePerson : code === "still_flagged" || code === "not_flagged" ? w.releaseNotNow : refusal(err);
  };
  const inLang = (text: Localized | null | undefined) => pick(text, lang, session.tenant.defaultLocale);

  useEffect(() => {
    let current = true;
    api<InvestigationList>(`/investigations?incidentId=${incident.id}&pageSize=50`)
      .then((list) => {
        if (!current) return;
        setItems(list.items);
        setFailed(false);
        if (!refocus.current) return;
        refocus.current = false;
        // Once the rows are drawn, and after the closing dialog has given focus back to a button on its way out.
        window.setTimeout(() => {
          const target = box.current?.querySelector<HTMLElement>('li a[href*="/investigations/"]') ?? box.current?.querySelector<HTMLElement>("h2");
          if (!target || document.querySelector("dialog[open]")) return;
          if (target.tagName === "H2") target.tabIndex = -1;
          target.focus();
        }, 150);
      })
      .catch(() => current && setFailed(true));
    return () => {
      current = false;
    };
  }, [incident.id, round]);

  const mayOpen = !!incident.canOpenInvestigation && !isReviewer(session) && !duplicate;
  return (
    <div ref={box}>
    <Panel
      title={t.incident.title}
      actions={
        (mayOpen || mayLink) && (
          <span className="flex flex-wrap gap-2">
            {mayLink && (
              <Button variant="secondary" size="sm" onClick={() => setLinking(true)}>
                <Link2 className="size-4" aria-hidden />
                {w.linkButton}
              </Button>
            )}
            {mayOpen && (
              <Button variant="secondary" size="sm" onClick={() => setOpening(true)}>
                <Plus className="size-4" aria-hidden />
                {t.open.button}
              </Button>
            )}
          </span>
        )
      }
    >
      {duplicate && (
        <p className="border-b border-line px-4 py-3 text-sm text-muted lg:px-5">
          {w.duplicateHere}{" "}
          {incident.duplicateOf?.id && incident.duplicateOf.reference ? (
            <Link href={`/${lang}/incidents/${incident.duplicateOf.id}`} className="font-medium text-accent-text hover:underline">
              <bdi dir="ltr">{incident.duplicateOf.reference}</bdi>
            </Link>
          ) : (
            w.duplicateHereNoRef
          )}
        </p>
      )}
      {incident.investigationRequired && (
        <Banner tone="warn" title={w.required} className="m-4">
          <p>{w.requiredHelp}</p>
          {incident.sentinelReleasable && <p>{w.releasable}</p>}
          {mayRelease && (
            <div>
              <Button variant="secondary" size="sm" onClick={() => setReleasing(true)}>
                {w.release}
              </Button>
            </div>
          )}
        </Banner>
      )}
      <ConfirmDialog
        open={releasing}
        onClose={() => setReleasing(false)}
        title={w.release}
        confirm={w.release}
        busyLabel={t.saving}
        reason={{ label: w.releaseReason }}
        explain={explain}
        onConfirm={async (reason) => {
          try {
            await api(`/incidents/${incident.id}/sentinel-release`, { method: "POST", body: { reason, revision: incident.revision } });
          } catch (err) {
            // The incident moved on meanwhile: read again, so the next try can pass.
            if (statusOf(err) === 409) onChanged();
            throw err;
          }
          toast(w.released);
          onChanged();
        }}
      >
        {w.releaseBody}
      </ConfirmDialog>
      {failed ? (
        <p role="alert" className="px-4 py-6 text-center text-sm">
          {t.incident.loadError}
        </p>
      ) : items && items.length === 0 ? (
        <p className="px-4 py-6 text-center text-sm text-muted">{t.incident.none}</p>
      ) : (
        <ul>
          {(items ?? []).map((i) => (
            <li key={i.id} className="flex flex-col gap-1 border-b border-line px-4 py-3 last:border-b-0 lg:px-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Link href={investigationPath(lang, i.id)} className="font-medium text-accent-text hover:underline">
                  <bdi dir="ltr">{i.reference}</bdi>
                </Link>
                <span className="flex flex-wrap gap-1">
                  <InvestigationPills t={t} item={i} />
                </span>
              </div>
              <p className="text-sm break-words">
                <bdi>{inLang(i.title)}</bdi>
              </p>
              <p className="flex flex-wrap gap-x-3 text-meta text-muted">
                <span>{fill(t.labelled, { label: t.facts.dueOn, value: day(i.dueOn) ?? "" })}</span>
                {/* The sentinel deadline beside it, as on the investigation's page: it holds whatever the due day was moved to. */}
                {i.sentinelDueOn && <span>{fill(t.labelled, { label: t.facts.sentinelDueOn, value: day(i.sentinelDueOn) ?? "" })}</span>}
              </p>
              {mayUnlink(i) && (
                <div>
                  <Button variant="quiet" size="sm" onClick={() => setUnlinking(i)} aria-label={fill(t.labelled, { label: t.moves.unlink, value: i.reference })}>
                    {t.moves.unlink}
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {mayOpen && <OpenInvestigation lang={lang} t={t} open={opening} onClose={() => setOpening(false)} preset={incident} />}
      {mayLink && <LinkToInvestigation lang={lang} t={t} incident={incident} open={linking} onClose={() => setLinking(false)} onLinked={changed} />}
      <ConfirmDialog
        open={!!unlinking}
        onClose={() => setUnlinking(null)}
        title={t.moves.unlink}
        confirm={t.moves.unlink}
        busyLabel={t.removing}
        danger
        explain={refusal}
        onConfirm={async () => {
          if (!unlinking) return;
          try {
            await api(`/investigations/${unlinking.id}/incidents/${incident.id}?revision=${unlinking.revision}`, { method: "DELETE" });
          } catch (err) {
            // The investigation changed meanwhile: read it again, so the next try carries its revision.
            if (statusOf(err) === 409) setRound((r) => r + 1);
            throw err;
          }
          toast(t.moves.done.unlinked);
          changed();
        }}
      >
        <p>
          <bdi dir="ltr" className="font-medium">
            {unlinking?.reference}
          </bdi>
        </p>
        <p className="mt-1">{t.moves.unlinkBody}</p>
      </ConfirmDialog>
    </Panel>
    </div>
  );
}
