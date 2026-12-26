"use client";

import { AttachmentsPanel } from "@/components/attachments/attachments-panel";
import { DiscussedAt, type DiscussedWords } from "@/components/committees/discussed-at";
import { AuditTrailLink } from "@/components/shell/audit-trail-link";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useRef, useState, type RefObject } from "react";
import { FormDialog, areaClass, localizedIn, useExplain, usePeopleOptions, useUnits } from "@/components/actions/parts";
import { useRings } from "@/components/now/use-ring";
import { useSession } from "@/components/shell/session";
import type { SignatureWords } from "@/components/signing/signature-prompt";
import { Banner } from "@/components/ui/banner";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/dialog";
import { Field, inputClass } from "@/components/ui/field";
import { LocalizedField } from "@/components/ui/localized-field";
import { PeopleChecklist, PersonSelect } from "@/components/ui/person-select";
import type { MenuItem } from "@/components/ui/menu";
import { Panel } from "@/components/ui/panel";
import { useBarSpace } from "@/components/ui/bar-space";
import { RecordHeader } from "@/components/ui/record-header";
import { ErrorState, Skeleton } from "@/components/ui/states";
import { useToast } from "@/components/ui/toast";
import type { ActionsText } from "@/lib/actions";
import { api, codeOf, statusOf } from "@/lib/api";
import { dateTimeFormat, dayFormat, fill, momentFrom } from "@/lib/format";
import { isReviewer } from "@/lib/identity";
import type { Analysis, Investigation, InvestigationsText, Recommendations, Report } from "@/lib/investigations";
import { pick, type Localized } from "@/lib/localized";
import { Notes, Timeline, Whys, type Ctx } from "./analysis";
import { Fishbone } from "./fishbone";
import { InvestigationPills } from "./list";

import { RecommendationsPanel } from "./recommendations";
import { ReportPanel } from "./report";

type Loaded = { investigation: Investigation; analysis: Analysis; recs: Recommendations; report: Report };
type Open = "edit" | "due" | "members" | "link" | "cancel" | null;

/** The answers that mean the page is behind what is stored. */
const BEHIND = ["stale_investigation", "stale_entry", "not_open", "action_made", "not_current_step", "not_in_review", "in_use", "report_incomplete"];
const sectionKeys = ["incidents", "timeline", "notes", "whys", "fishbone", "recommendations", "report"] as const;

/**
 * One investigation (docs/specs/investigations.md): the incidents it
 * covers, its team, the analysis (timeline, notes, 5 Whys, fishbone and
 * causes), the recommendations, and the report with its approval. A long
 * page read top to bottom, with links to its parts; not tabs, so that
 * everything is found by searching the page and printed whole.
 */
export function InvestigationPage({
  lang,
  t,
  a,
  signature,
  discussed,
}: {
  lang: string;
  t: InvestigationsText;
  a: ActionsText;
  signature: SignatureWords;
  /** The committees' words for where it was discussed. */
  discussed: DiscussedWords;
}) {
  const session = useSession();
  const toast = useToast();
  const { id } = useParams<{ id: string }>();
  const explain = useExplain(t.errors);
  const { locales, defaultLocale, timeZone } = session.tenant;
  const inLang = (text: Localized | null | undefined) => pick(text, lang, defaultLocale);
  const day = dayFormat(lang);
  const moments = dateTimeFormat(lang, timeZone);
  const [data, setData] = useState<Loaded | null>(null);
  const [problem, setProblem] = useState<"missing" | "failed" | null>(null);
  const [round, setRound] = useState(0);
  const [open, setOpen] = useState<Open>(null);
  const [unlinking, setUnlinking] = useState<{ id: string; reference: string } | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const units = useUnits();
  const rings = useRings(lang);

  useEffect(() => {
    let current = true;
    const base = `/investigations/${id}`;
    Promise.all([api<Investigation>(base), api<Analysis>(`${base}/analysis`), api<Recommendations>(`${base}/recommendations`), api<Report>(`${base}/report`)])
      .then(([investigation, analysis, recs, report]) => {
        if (!current) return;
        setData({ investigation, analysis, recs, report });
        setProblem(null);
      })
      .catch((err) => current && setProblem(statusOf(err) === 404 ? "missing" : "failed"));
    return () => {
      current = false;
    };
  }, [id, round]);

  const known = data ? [...(data.investigation.lead ? [data.investigation.lead] : []), ...data.investigation.members].map((p) => ({ id: p.id, name: p.name ?? {} })) : [];
  const people = usePeopleOptions(known);

  if (problem || !data || data.investigation.id !== id) {
    return problem ? (
      <ErrorState onRetry={problem === "failed" ? () => setRound((r) => r + 1) : undefined}>{problem === "missing" ? t.notFound : t.loadErrorOne}</ErrorState>
    ) : (
      <Skeleton label={t.loading} rows={8} />
    );
  }

  const { investigation: inv, analysis, recs, report } = data;
  const refresh = () => setRound((r) => r + 1);
  const c: Ctx = {
    lang,
    t,
    id,
    locales,
    defaultLocale,
    timeZone,
    inLang,
    day,
    moment: (iso) => {
      const at = momentFrom(iso);
      return at ? moments.format(at) : "";
    },
    explain,
    toast,
    write: async <T,>(path: string, method: string, body?: Record<string, unknown>) => {
      try {
        const answer = await api<T>(`/investigations/${id}${path}`, { method, body });
        refresh();
        return answer;
      } catch (err) {
        if (BEHIND.includes(codeOf(err) ?? "")) refresh();
        throw err;
      }
    },
  };
  const may = (move: Investigation["moves"][number]) => !isReviewer(session) && inv.moves.includes(move);
  const rev = { revision: inv.revision };
  const m = t.moves;
  const more: MenuItem[] = [
    ...(may("members") ? [{ key: "members", label: m.members, onSelect: () => setOpen("members") }] : []),
    ...(may("link") ? [{ key: "link", label: m.link, onSelect: () => setOpen("link") }] : []),
    ...(may("cancel") ? [{ key: "cancel", label: m.cancel, danger: true, onSelect: () => setOpen("cancel") }] : []),
  ];

  return (
    <div ref={root}>
      <RecordHeader
        aside={<AuditTrailLink reference={inv.reference} />}
        reference={inv.reference}
        ring={
          inv.status === "cancelled"
            ? null
            : rings?.stages({
                at: ["open", "in_review", "approved"].indexOf(inv.status),
                of: 3,
                due: { on: inv.dueOn },
                mine: may("analyse") || may("submit") || may("decide"),
                word: t.status[inv.status],
              })
        }
        title={inLang(inv.title)}
        status={<InvestigationPills t={t} item={inv} />}
        facts={[
          { label: t.facts.lead, value: inv.lead ? <bdi>{inLang(inv.lead.name) || t.someone}</bdi> : t.facts.noLead },
          { label: t.facts.unit, value: <bdi>{inv.orgUnitId ? inLang(units.find((u) => u.id === inv.orgUnitId)?.name) : t.wholeOrganization}</bdi> },
          { label: t.facts.dueOn, value: day(inv.dueOn) },
          { label: t.facts.openedAt, value: c.moment(inv.openedAt) },
        ]}
        secondary={
          <>
            {may("edit") && (
              <Button variant="secondary" onClick={() => setOpen("edit")}>
                {m.edit}
              </Button>
            )}
            {may("edit") && (
              <Button variant="secondary" onClick={() => setOpen("due")}>
                {m.moveDue}
              </Button>
            )}
          </>
        }
        more={more}
      />

      <div className="mt-4 flex flex-col gap-3 empty:hidden">
        {inv.dueOn !== inv.originalDueOn && <p className="text-meta text-muted">{fill(t.facts.originalDue, { day: day(inv.originalDueOn) ?? "" })}</p>}
        {inv.sentinelDueOn && <p className="text-meta text-muted">{fill(t.facts.sentinelDue, { day: day(inv.sentinelDueOn) ?? "" })}</p>}
        {/* Why the due date moved, each time (quality review 7): team and managers only. */}
        {inv.dueChanges && inv.dueChanges.length > 0 && (
          <details className="rounded-panel border border-line bg-panel px-4 py-3 text-sm">
            <summary className="cursor-pointer font-medium">{t.dueChanges.title}</summary>
            <ol className="mt-3 flex flex-col gap-3">
              {inv.dueChanges.map((change) => (
                <li key={change.changedAt} className="border-s-2 border-line ps-3">
                  <p className="font-medium">{fill(t.dueChanges.line, { from: day(change.fromOn) ?? "", to: day(change.toOn) ?? "" })}</p>
                  <p dir="auto" className="mt-1 break-words whitespace-pre-wrap">
                    {change.reason}
                  </p>
                  <p className="mt-1 text-meta text-muted">
                    {fill(t.dueChanges.byline, {
                      name: inLang(change.changedBy?.name) || t.someone,
                      date: dateTimeFormat(lang, session.tenant.timeZone).format(new Date(change.changedAt)),
                    })}
                  </p>
                </li>
              ))}
            </ol>
          </details>
        )}
        {inv.status === "cancelled" && (
          <Banner tone="warn" title={t.status.cancelled}>
            {inv.cancelReason && (
              <p dir="auto" className="break-words whitespace-pre-wrap">
                {inv.cancelReason}
              </p>
            )}
          </Banner>
        )}
      </div>

      <Parts root={root} t={t} />

      <div className="mt-6 flex flex-col gap-6 [&_[data-section]]:scroll-mt-2">
        <div data-section="incidents" className="grid items-start gap-6 lg:grid-cols-2">
          <Panel title={t.incidents.title}>
            <ul>
              {inv.incidents.map((incident) => (
                <li key={incident.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-2.5 text-sm last:border-b-0 lg:px-5">
                  {incident.canOpen ? (
                    <Link href={`/${lang}/incidents/${incident.id}`} className="font-medium text-accent-text hover:underline">
                      <bdi dir="ltr">{incident.reference}</bdi>
                    </Link>
                  ) : (
                    <span title={t.incidents.cannotOpen}>
                      <bdi dir="ltr" className="font-medium">
                        {incident.reference}
                      </bdi>
                      <span className="sr-only"> {t.incidents.cannotOpen}</span>
                    </span>
                  )}
                  {may("link") && inv.incidents.length > 1 && (
                    <Button variant="quiet" size="sm" onClick={() => setUnlinking(incident)}>
                      {m.unlink}
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          </Panel>
          <Panel title={t.team.title}>
            <dl className="flex flex-col gap-3 p-4 text-sm lg:p-5">
              <div>
                <dt className="text-meta text-muted">{t.team.lead}</dt>
                <dd>{inv.lead ? <bdi>{inLang(inv.lead.name) || t.someone}</bdi> : t.facts.noLead}</dd>
              </div>
              <div>
                <dt className="text-meta text-muted">{t.team.members}</dt>
                <dd>
                  {inv.members.length === 0 ? (
                    <span className="text-muted">{t.team.noMembers}</span>
                  ) : (
                    <ul>
                      {inv.members.map((p) => (
                        <li key={p.id}>
                          <bdi>{inLang(p.name) || t.someone}</bdi>
                        </li>
                      ))}
                    </ul>
                  )}
                </dd>
              </div>
            </dl>
          </Panel>
        </div>
        {/* The signed minutes that named it (quality review 8): hidden when none. */}
        <div className="empty:hidden">
          <DiscussedAt lang={lang} t={discussed} type="investigation" id={inv.id} />
        </div>
        <div data-section="timeline">
          <Timeline c={c} analysis={analysis} />
        </div>
        <div data-section="notes">
          <Notes c={c} analysis={analysis} />
        </div>
        <div data-section="whys">
          <Whys c={c} analysis={analysis} />
        </div>
        <div data-section="fishbone">
          <Fishbone c={c} analysis={analysis} head={inLang(inv.title)} />
        </div>
        <div data-section="recommendations">
          <RecommendationsPanel c={c} a={a} recs={recs} analysis={analysis} people={people} />
        </div>
        <div data-section="evidence">
          <AttachmentsPanel lang={lang} recordType="investigation" recordId={inv.id} />
        </div>
        <div data-section="report">
          <ReportPanel c={c} report={report} reference={inv.reference} signature={signature} />
        </div>
      </div>

      <FormDialog
        open={open === "edit"}
        onClose={() => setOpen(null)}
        title={m.edit}
        confirm={t.save}
        busyLabel={t.saving}
        explain={explain}
        done={m.done.edited}
        onSubmit={async (form) => {
          await c.write("", "PATCH", { title: localizedIn(form.title) ?? {}, ...(form.leadId && form.leadId !== inv.leadId ? { leadId: form.leadId } : {}), ...rev });
        }}
      >
        <LocalizedField label={t.open.name} name="title" locales={locales} required={defaultLocale} maxLength={200} value={inv.title} help={t.open.nameHelp} />
        <Field label={t.open.lead}>
          <PersonSelect name="leadId" purpose="investigation" required known={people} value={inv.lead} />
        </Field>
      </FormDialog>

      <FormDialog
        open={open === "due"}
        onClose={() => setOpen(null)}
        title={m.moveDue}
        confirm={m.moveDue}
        busyLabel={t.saving}
        explain={explain}
        done={m.done.dueMoved}
        onSubmit={async (form) => {
          await c.write("", "PATCH", { dueOn: form.dueOn, dueReason: form.dueReason, ...rev });
        }}
      >
        <Field label={m.newDue}>
          <input type="date" name="dueOn" required defaultValue={inv.dueOn} dir="ltr" className={`${inputClass} sm:max-w-56`} />
        </Field>
        <Field label={m.dueReason} help={m.dueReasonHelp}>
          <textarea name="dueReason" required rows={3} maxLength={2000} dir="auto" className={areaClass} />
        </Field>
      </FormDialog>

      <FormDialog
        open={open === "members"}
        onClose={() => setOpen(null)}
        title={m.members}
        intro={t.open.membersHelp}
        confirm={t.save}
        busyLabel={t.saving}
        explain={explain}
        done={m.done.members}
        onSubmit={async (_, el) => {
          await c.write("/members", "PUT", { memberIds: new FormData(el).getAll("memberIds").map(String), ...rev });
        }}
      >
        <PeopleChecklist name="memberIds" purpose="investigation" legend={t.open.members} known={people} chosen={inv.members} exclude={inv.leadId ? [inv.leadId] : []} />
      </FormDialog>

      <LinkIncident c={c} open={open === "link"} onClose={() => setOpen(null)} covered={inv.incidents.map((i) => i.id)} revision={inv.revision} />

      <ConfirmDialog
        open={open === "cancel"}
        onClose={() => setOpen(null)}
        title={m.cancel}
        confirm={m.cancel}
        busyLabel={t.saving}
        danger
        reason={{ label: m.reason }}
        explain={explain}
        onConfirm={async (reason) => {
          await c.write("/cancel", "POST", { reason, ...rev });
          toast(m.done.cancelled);
        }}
      >
        {m.cancelBody}
      </ConfirmDialog>

      <ConfirmDialog
        open={!!unlinking}
        onClose={() => setUnlinking(null)}
        title={m.unlink}
        confirm={m.unlink}
        busyLabel={t.removing}
        danger
        explain={explain}
        onConfirm={async () => {
          if (!unlinking) return;
          await c.write(`/incidents/${unlinking.id}?revision=${inv.revision}`, "DELETE");
          toast(m.done.unlinked);
        }}
      >
        <p>
          <bdi dir="ltr" className="font-medium">
            {unlinking?.reference}
          </bdi>
        </p>
        <p className="mt-1">{m.unlinkBody}</p>
      </ConfirmDialog>
    </div>
  );
}

/** Another incident of the same pattern, put under this investigation. */
function LinkIncident({ c, open, onClose, covered, revision }: { c: Ctx; open: boolean; onClose: () => void; covered: string[]; revision: number }) {
  const [incidents, setIncidents] = useState<{ id: string; reference: string }[] | null>(null);
  useEffect(() => {
    if (!open) return;
    let current = true;
    api<{ items: { id: string; reference: string }[] }>("/incidents?page=1&pageSize=50")
      .then((list) => current && setIncidents(list.items))
      .catch(() => current && setIncidents([]));
    return () => {
      current = false;
    };
  }, [open]);
  const m = c.t.moves;
  const choices = (incidents ?? []).filter((i) => !covered.includes(i.id));
  return (
    <FormDialog
      open={open}
      onClose={onClose}
      title={m.link}
      confirm={m.link}
      busyLabel={c.t.saving}
      explain={c.explain}
      done={m.done.linked}
      onSubmit={async (form) => {
        await c.write("/incidents", "POST", { incidentId: form.incidentId, revision });
      }}
    >
      {incidents && choices.length === 0 && <p className="text-sm text-muted">{c.t.open.noIncidents}</p>}
      <Field label={m.incidentToLink}>
        <select name="incidentId" required defaultValue="" disabled={choices.length === 0} className={inputClass}>
          <option value="" disabled>
            {c.t.choose}
          </option>
          {choices.map((i) => (
            <option key={i.id} value={i.id}>
              {i.reference}
            </option>
          ))}
        </select>
      </Field>
    </FormDialog>
  );
}

/**
 * The parts of the investigation, kept under the top bar. Choosing one
 * scrolls to it and moves focus to its heading, so the next Tab goes on
 * from there; the part now at the top of the window is marked as current,
 * in words for a screen reader and with a line for the eye.
 */
function Parts({ root, t }: { root: RefObject<HTMLDivElement | null>; t: InvestigationsText }) {
  const bar = useRef<HTMLElement>(null);
  const [current, setCurrent] = useState<(typeof sectionKeys)[number]>(sectionKeys[0]);
  useBarSpace(bar, "--bar-parts");

  useEffect(() => {
    const sections = [...(root.current?.querySelectorAll<HTMLElement>("[data-section]") ?? [])];
    if (sections.length === 0 || typeof IntersectionObserver === "undefined") return;
    // The part crossing a line a little under the bars is the one being read.
    const watch = new IntersectionObserver(
      (entries) => {
        const here = entries.find((e) => e.isIntersecting)?.target.getAttribute("data-section");
        if (here) setCurrent(here as (typeof sectionKeys)[number]);
      },
      { rootMargin: "-170px 0px -70% 0px" },
    );
    for (const el of sections) watch.observe(el);
    return () => watch.disconnect();
  }, [root]);

  const jump = (key: (typeof sectionKeys)[number]) => {
    const section = root.current?.querySelector<HTMLElement>(`[data-section="${key}"]`);
    if (!section) return;
    section.scrollIntoView({ block: "start" });
    const heading = section.querySelector<HTMLElement>("h2") ?? section;
    heading.tabIndex = -1;
    heading.focus({ preventScroll: true });
    setCurrent(key);
  };

  return (
    <nav ref={bar} aria-label={t.sections.label} className="sticky top-14 z-[5] -mx-1 mt-4 flex gap-1 overflow-x-auto border-b border-line bg-canvas px-1 lg:top-[6.5rem] print:hidden">
      {sectionKeys.map((key) => (
        <button
          key={key}
          type="button"
          onClick={() => jump(key)}
          aria-current={current === key ? "true" : undefined}
          className={`rounded-t-control border-b-2 px-3 py-2.5 text-sm whitespace-nowrap hover:bg-hover hover:text-foreground ${current === key ? "border-accent font-medium text-foreground" : "border-transparent text-muted"}`}
        >
          {t.sections[key]}
        </button>
      ))}
    </nav>
  );
}
