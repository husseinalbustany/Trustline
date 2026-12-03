"use client";

import { Search } from "lucide-react";
import { useEffect, useState } from "react";
import { FormDialog, useExplain, useUnits } from "@/components/actions/parts";
import { useSession } from "@/components/shell/session";
import { inputClass } from "@/components/ui/field";
import { Pagination } from "@/components/ui/pagination";
import { api } from "@/lib/api";
import { dayFormat, fill, numberFormat, typedText } from "@/lib/format";
import { linkCandidatesPath, type InvestigationsText, type LinkCandidate, type LinkCandidates } from "@/lib/investigations";
import { pick, type Localized } from "@/lib/localized";
import { unitOptions } from "@/lib/org-units";
import { InvestigationPills } from "./list";

/**
 * From an incident's page: put the incident under an investigation that is
 * already under way, instead of opening a new one. The API lists the
 * investigations the person may add it to (those they manage, the sentinel
 * ones first) and applies the rules of linking: the list here is searched,
 * narrowed by unit and paged, never judged.
 */
export function LinkToInvestigation({
  lang,
  t,
  incident,
  open,
  onClose,
  onLinked,
}: {
  lang: string;
  t: InvestigationsText;
  incident: { id: string; reference: string };
  open: boolean;
  onClose: () => void;
  onLinked: () => void;
}) {
  const explain = useExplain(t.errors);
  const w = t.incident;
  // Said in the toast: which investigation took it.
  const [chosen, setChosen] = useState<LinkCandidate | null>(null);
  return (
    <FormDialog
      open={open}
      onClose={() => {
        setChosen(null);
        onClose();
      }}
      title={w.linkTitle}
      intro={w.linkIntro}
      confirm={w.linkConfirm}
      busyLabel={t.saving}
      wide
      explain={explain}
      done={chosen ? fill(w.linked, { reference: chosen.reference }) : undefined}
      onSubmit={async (data) => {
        await api(`/investigations/${String(data.investigationId)}/incidents`, { method: "POST", body: { incidentId: incident.id, revision: Number(data.revision) } });
        setChosen(null);
        onLinked();
      }}
    >
      <Candidates lang={lang} t={t} incidentId={incident.id} chosen={chosen} onChoose={setChosen} />
    </FormDialog>
  );
}

/** The search, the unit and the page of the list; mounted with the dialog, so it starts afresh each time. */
function Candidates({ lang, t, incidentId, chosen, onChoose }: { lang: string; t: InvestigationsText; incidentId: string; chosen: LinkCandidate | null; onChoose: (c: LinkCandidate | null) => void }) {
  const session = useSession();
  const units = useUnits();
  const w = t.incident;
  const day = dayFormat(lang);
  const n = numberFormat(lang);
  const inLang = (text: Localized | null | undefined) => pick(text, lang, session.tenant.defaultLocale);
  const [typed, setTyped] = useState("");
  const [search, setSearch] = useState("");
  const [unitId, setUnitId] = useState("");
  const [page, setPage] = useState(1);
  const [answer, setAnswer] = useState<{ key: string; list: LinkCandidates } | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const key = `${search}|${unitId}|${page}`;

  // What is typed is searched for once the typing pauses.
  useEffect(() => {
    const next = typedText(typed);
    // Nothing new typed (the dialog has just opened): the page being read is left alone.
    if (next === search) return;
    const timer = window.setTimeout(() => {
      setSearch(next);
      setPage(1);
      onChoose(null);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [typed, search, onChoose]);

  useEffect(() => {
    let current = true;
    api<LinkCandidates>(linkCandidatesPath(incidentId, { q: search, unitId, page }))
      .then((list) => {
        if (!current) return;
        setAnswer({ key, list });
        setFailed(null);
      })
      .catch(() => current && setFailed(key));
    return () => {
      current = false;
    };
  }, [incidentId, search, unitId, page, key]);

  // Another page, another search: a choice made on the list before it is no longer on screen, so it is dropped.
  const turn = (to: number) => {
    setPage(to);
    onChoose(null);
  };
  const list = answer?.list ?? null;
  const loading = answer?.key !== key && failed !== key;
  const filtered = search !== "" || unitId !== "";
  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,14rem)]">
        <label className="relative block">
          <span className="sr-only">{w.linkSearch}</span>
          <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
          <input type="search" dir="auto" maxLength={100} autoComplete="off" placeholder={w.linkSearch} value={typed} onChange={(e) => setTyped(e.target.value)} className={`${inputClass} ps-9`} />
        </label>
        <label className="block">
          <span className="sr-only">{t.list.unit}</span>
          <select
            value={unitId}
            onChange={(e) => {
              setUnitId(e.target.value);
              setPage(1);
              onChoose(null);
            }}
            className={inputClass}
          >
            <option value="">{w.linkAnyUnit}</option>
            {unitOptions(units, (u) => inLang(u.name)).map((o) => (
              <option key={o.id} value={o.id}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
      </div>

      {/* What is sent with the choice: the investigation's revision, so a change made meanwhile is refused and said. */}
      <input type="hidden" name="revision" value={chosen?.revision ?? ""} />

      <fieldset className="rounded-panel border border-line" aria-busy={loading}>
        <legend className="sr-only">{w.linkChoose}</legend>
        {failed === key ? (
          <p role="alert" className="px-4 py-6 text-center text-sm">
            {w.linkLoadError}
          </p>
        ) : !list ? (
          <p role="status" className="px-4 py-6 text-center text-sm text-muted">
            {t.loading}
          </p>
        ) : list.items.length === 0 ? (
          <p role="status" className="px-4 py-6 text-center text-sm text-muted">
            {list.alreadyInvestigated ? w.linkAlready : filtered ? w.linkNoMatch : w.linkNone}
          </p>
        ) : (
          <ul className={loading ? "opacity-60" : undefined}>
            {list.items.map((c) => (
              <li key={c.id} className="border-b border-line last:border-b-0">
                <label className="flex cursor-pointer items-start gap-3 px-4 py-3 hover:bg-hover has-checked:bg-accent-soft">
                  <input type="radio" name="investigationId" value={c.id} required checked={chosen?.id === c.id} onChange={() => onChoose(c)} className="mt-1 size-4 shrink-0 accent-accent" />
                  <span className="flex min-w-0 flex-1 flex-col gap-1">
                    <span className="flex flex-wrap items-center justify-between gap-2">
                      <bdi dir="ltr" className="font-medium">
                        {c.reference}
                      </bdi>
                      <span className="flex flex-wrap gap-1">
                        <InvestigationPills t={t} item={{ ...c, status: "open" }} />
                      </span>
                    </span>
                    <span className="text-sm break-words">
                      <bdi>{inLang(c.title)}</bdi>
                    </span>
                    <span className="flex flex-wrap gap-x-3 text-meta text-muted">
                      {c.unit && <bdi>{inLang(c.unit.name)}</bdi>}
                      <span>{fill(t.labelled, { label: t.list.lead, value: inLang(c.lead.name) || t.someone })}</span>
                      <span>{fill(t.labelled, { label: t.facts.dueOn, value: day(c.dueOn) ?? "" })}</span>
                      {c.sentinelDueOn && <span>{fill(t.labelled, { label: t.facts.sentinelDueOn, value: day(c.sentinelDueOn) ?? "" })}</span>}
                      <span>{fill(t.labelled, { label: t.list.incidents, value: n.format(c.incidentCount) })}</span>
                    </span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
        )}
        {list && list.total > list.pageSize && <Pagination lang={lang} page={list.page} pageSize={list.pageSize} total={list.total} onPage={turn} />}
      </fieldset>
    </div>
  );
}
