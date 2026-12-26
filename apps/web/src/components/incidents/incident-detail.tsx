"use client";

import { DiscussedAt, type DiscussedWords } from "@/components/committees/discussed-at";
import { Printer } from "lucide-react";
import Link from "next/link";
import { isReviewer } from "@/lib/identity";
import { auditPathFor } from "@/lib/audit";
import { useParams } from "next/navigation";
import { useEffect, useLayoutEffect, useState, type FormEvent } from "react";
import { can, useSession } from "@/components/shell/session";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Banner } from "@/components/ui/banner";
import { useRings } from "@/components/now/use-ring";
import { RecordHeader } from "@/components/ui/record-header";
import { ErrorState, Skeleton } from "@/components/ui/states";
import { api, download, statusOf } from "@/lib/api";
import { dateTimeFormat, fill, numberFormat } from "@/lib/format";
import type { OrgUnit } from "@/lib/identity";
import { liveDeadline, wordFor } from "@/lib/incidents";
import type {
  AssignableUser,
  Incident,
  IncidentCategory,
  DuplicateCandidate,
} from "@/lib/incidents";
import { pick, readForm, type Localized } from "@/lib/localized";
import { InsightsPanel, type InsightsText } from "@/components/ai/insights-panel";
import { IncidentRisks } from "@/components/risks/incident-risks";
import { IncidentActions } from "@/components/actions/incident-actions";
import { IncidentInvestigations } from "@/components/investigations/list";
import { hasModule } from "@/components/shell/subscription";
import type { InvestigationsText } from "@/lib/investigations";
import type { ActionsText } from "@/lib/actions";
import type { RisksText } from "@/components/risks/types";
import { IncidentDeadlines } from "./deadlines";
import {
  IncidentComments,
  IncidentReport,
  IncidentTimeline,
} from "./incident-view";
import { IncidentPills } from "./pills";
import { useToast } from "@/components/ui/toast";
import { MarkDuplicateDialog, UndoDuplicateDialog } from "./duplicate-dialogs";
import { CardNotice, useCardNotice } from "@/components/ui/card-notice";
import { AttachmentsPanel } from "@/components/attachments/attachments-panel";
import { IncidentNotices } from "./notices";
import { AlsoReportedAs, DuplicateOfNotice } from "./duplicates";
import { MoveDrawer, moveKey, moveLabel, type Doing } from "./triage-panel";
import { Hint } from "@/components/ui/hint";
import {
  explain,
  forReporter,
  textareaClass,
  whoReads,
  type IncidentsProps,
} from "./types";

/** One incident: the report, what has happened to it, and what can be done. */
export function IncidentDetail({
  lang,
  t,
  r,
  ai,
  a,
  inv,
  discussed,
}: IncidentsProps & {
  /** The committees' words for where it was discussed. */
  discussed?: DiscussedWords;
  /** The investigations' words, for the panel of its investigations. */
  inv?: InvestigationsText;
  /** The actions' words, for the panel of its actions. */
  a?: ActionsText;
  /** The risks' words, for the panel of linked risks. */
  r?: RisksText;
  /** The AI suggestions' words, for their panel. */
  ai?: InsightsText;
}) {
  const session = useSession();
  const reviewer = isReviewer(session);
  const rings = useRings(lang);
  const { id } = useParams<{ id: string }>();
  // The incident as last read, and when: what "due in 5 hours" counts from.
  const [loaded, setLoaded] = useState<{ incident: Incident; at: Date } | null>(
    null,
  );
  const adopt = (incident: Incident) => setLoaded({ incident, at: new Date() });
  const [units, setUnits] = useState<OrgUnit[]>([]);
  const [categories, setCategories] = useState<IncidentCategory[]>([]);
  const [staff, setStaff] = useState<AssignableUser[]>([]);
  const [staffProblem, setStaffProblem] = useState(false);
  // What an AI suggestion the person chose to use puts in the triage form.
  const [aiDraft, setAiDraft] = useState<{
    incidentId: string;
    key: string;
    categoryId: string | null;
    harmLevel: string | null;
  } | null>(null);
  const [printing, setPrinting] = useState(false);
  const [printFailed, setPrintFailed] = useState(false);
  // The move open in the drawer, if any.
  const [doing, setDoing] = useState<Doing>(null);
  // Visited pages stay mounted: no move waits open there.
  useLayoutEffect(() => () => setDoing(null), []);
  const [problem, setProblem] = useState<string | null>(null);
  // Marking this report as a duplicate (with the report chosen in the drawer, if it came from there), and undoing one.
  const toast = useToast();
  const [marking, setMarking] = useState<{ preset: DuplicateCandidate | null } | null>(null);
  const [undoing, setUndoing] = useState<{ id: string; reference: string; own?: boolean } | null>(null);
  // A later fetch failed: what is shown may be behind what is stored.
  const [behind, setBehind] = useState(false);
  // The list of staff is for people who triage, wherever they do.
  const mayAssign = can(session, "incidents.triage");
  const listPath = `/${lang}/incidents`;

  useEffect(() => {
    let current = true;
    Promise.all([
      api<Incident>(`/incidents/${id}`),
      api<OrgUnit[]>("/org-units"),
      api<IncidentCategory[]>("/incident-categories"),
    ])
      .then(([incident, u, c]) => {
        if (!current) return;
        setLoaded({ incident, at: new Date() });
        setUnits(u);
        setCategories(c);
        setProblem(null);
        setBehind(false);
      })
      .catch(
        (err) =>
          current &&
          setProblem(statusOf(err) === 404 ? t.notFound : t.detail.loadError),
      );
    if (mayAssign) {
      api<AssignableUser[]>("/incidents/assignable-users")
        .then((people) => {
          if (!current) return;
          setStaff(people);
          setStaffProblem(false);
        })
        .catch(() => current && setStaffProblem(true));
    }
    return () => {
      current = false;
    };
  }, [id, mayAssign, t]);

  // After a comment, or when a change was refused because the incident had
  // moved on. If this fails the page stays, with what was being written on
  // it, and says it may be behind; only an incident that is gone replaces it.
  const refresh = () =>
    api<Incident>(`/incidents/${id}`)
      .then((incident) => {
        adopt(incident);
        setProblem(null);
        setBehind(false);
      })
      .catch((err) =>
        statusOf(err) === 404 ? setProblem(t.notFound) : setBehind(true),
      );

  const back = (
    <p className="mt-6 text-sm">
      <Link href={listPath} className="text-accent-text hover:underline">
        {t.detail.back}
      </Link>
    </p>
  );
  const incident = loaded?.incident.id === id ? loaded.incident : null;
  if (problem || !incident || !loaded) {
    return problem ? (
      <>
        <ErrorState>{problem}</ErrorState>
        <div className="text-center">{back}</div>
      </>
    ) : (
      <Skeleton label={t.loading} rows={6} />
    );
  }

  const printPdf = async () => {
    setPrinting(true);
    setPrintFailed(false);
    const locale = session.tenant.locales.includes(lang) ? lang : session.tenant.defaultLocale;
    try {
      await download(`/incidents/${incident.id}/pdf?locale=${locale}`);
    } catch {
      setPrintFailed(true);
    }
    setPrinting(false);
  };
  const inLang = (text: Localized | null | undefined) =>
    pick(text, lang, session.tenant.defaultLocale);
  const d = t.detail;
  // Every date and time is on the hospital's clock, not this device's.
  const { timeZone } = session.tenant;
  // Someone who sees it only as its reporter reads plain words for where it
  // stands; staff read the office's.
  const words = incident.access === "reporter" ? forReporter(t) : t;
  const view = {
    lang,
    t: words,
    incident,
    fallback: session.tenant.defaultLocale,
    timeZone,
  };
  // While it waits for a second person: who asked, and when. Someone who
  // sees only their own report is told that it waits, not who asked.
  const requested =
    incident.status !== "awaiting_sign_off"
      ? null
      : incident.closureRequestedBy && incident.closureRequestedAt
        ? fill(d.awaiting, {
            name: inLang(incident.closureRequestedBy.name),
            date: dateTimeFormat(lang, timeZone).format(
              new Date(incident.closureRequestedAt),
            ),
          })
        : d.awaitingNoName;

  // The ring: its stages closed so far, and the time left for the one it is in.
  const stops = ["new", "triaged", "in_progress", "awaiting_sign_off", "closed"];
  const live = liveDeadline(incident, loaded.at);
  const reached = stops.indexOf(incident.status);
  const ring =
    reached < 0
      ? null
      : (rings?.stages({
          at: reached,
          of: stops.length,
          due: live && { at: live.due, late: live.late },
          mine: !reviewer && (incident.canRetriage || incident.moves.length > 0),
          word: wordFor(words.status, incident.status, words.statusOther),
        }) ?? null);

  // What the API lets this user do now; nothing when that is nothing, and
  // nothing for someone who may only read. Triage first, then the moves.
  // Each with its hover help: what it does, and where the incident goes next.
  const hints: Record<string, string> = t.actions.hints;
  const offered: { key: NonNullable<Doing>; label: string; hint: string }[] = reviewer
    ? []
    : [
        ...(incident.canRetriage
          ? [{ key: "triage" as const, label: incident.status === "new" ? t.triage.title : t.triage.retitle, hint: hints.triage }]
          : []),
        ...incident.moves.map((m) => ({ key: moveKey(m), label: moveLabel(t, m), hint: hints[m.kind] ?? "" })),
      ];
  const button = (o: (typeof offered)[number], variant: "primary" | "secondary") => (
    <Hint key={o.key} text={o.hint} title={o.label} side="below" className="inline-flex">
      <Button variant={variant} aria-haspopup="dialog" onClick={() => setDoing(o.key)}>
        {o.label}
      </Button>
    </Hint>
  );

  return (
    <>
      <RecordHeader
        reference={incident.reference}
        ring={ring}
        primary={offered[0] && button(offered[0], "primary")}
        secondary={offered.slice(1, 3).map((o) => button(o, "secondary"))}
        more={[
          ...offered.slice(3).map((o) => ({ key: o.key as string, label: o.label, onSelect: () => setDoing(o.key) })),
          // A report of an event already reported: joined to the incident kept. Offered where the API says it may be.
          ...(incident.canMarkDuplicate && !reviewer ? [{ key: "duplicate", label: t.duplicates.markAction, onSelect: () => setMarking({ preset: null }) }] : []),
        ]}
        title={
          // Names a client wrote: each keeps its own direction.
          <>
            {t.type[incident.type]} · <bdi>{inLang(incident.category.name)}</bdi>
          </>
        }
        status={
          <IncidentPills
            t={words}
            status={incident.status}
            harmLevel={incident.harmLevel}
            isSentinel={incident.isSentinel}
          />
        }
        facts={[
          { label: d.where, value: <bdi>{inLang(incident.orgUnit.name)}</bdi> },
          { label: d.reportedAt, value: dateTimeFormat(lang, timeZone).format(new Date(incident.reportedAt)) },
          {
            label: d.ownerUnit,
            value: incident.ownerUnit ? <bdi>{inLang(incident.ownerUnit.name)}</bdi> : d.ownerUnitNone,
          },
          ...(incident.access === "full"
            ? [
                {
                  label: d.assignedTo,
                  value: incident.assignedTo ? <bdi>{inLang(incident.assignedTo.name)}</bdi> : d.assignedToNone,
                },
              ]
            : []),
        ]}
        aside={
          <>
            {/* Its entries in the trail, for whoever may read the trail. */}
            {session.scope?.["audit.view"] === "all" && (
              <Hint text={t.actions.hints.auditTrail} side="below" className="inline-flex">
              <Link
                href={auditPathFor(lang, "incident", incident.id)}
                className="inline-flex h-9 items-center rounded-control border border-line-strong bg-panel px-3 text-sm font-medium hover:bg-hover"
              >
                {d.auditTrail}
              </Link>
              </Hint>
            )}
            {/* The incident as a PDF, as this reader sees it, in their language when the client uses it. */}
            <Hint text={t.actions.hints.print} side="below" className="inline-flex">
              <Button variant="secondary" busy={printing} onClick={() => void printPdf()}>
                <Printer className="size-4" aria-hidden />
                {printing ? d.printing : d.print}
              </Button>
            </Hint>
          </>
        }
      />
      {printFailed && (
        <Banner tone="danger" className="mt-4">
          <p role="alert">{d.printError}</p>
        </Banner>
      )}
      {behind && (
        <Banner tone="danger" className="mt-4">
          <p>{d.behind}</p>
        </Banner>
      )}
      {incident.access === "reporter" && (
        <Banner tone="info" className="mt-4">
          <p>{d.reporterView}</p>
        </Banner>
      )}
      {incident.duplicateOf && (
        <DuplicateOfNotice
          lang={lang}
          t={words}
          kept={incident.duplicateOf}
          reporter={incident.access === "reporter"}
          onUndo={incident.canUndoDuplicate && !reviewer ? () => setUndoing({ id: incident.id, reference: incident.reference, own: true }) : undefined}
        />
      )}
      {!reviewer && (
        <>
          <MarkDuplicateDialog
            lang={lang}
            t={t}
            incident={incident}
            preset={marking?.preset ?? null}
            open={marking !== null}
            onClose={() => setMarking(null)}
            onDone={() => void refresh()}
            onStale={() => void refresh()}
          />
          <UndoDuplicateDialog
            lang={lang}
            t={t}
            // Its own page: with the revision held now, so a try after a stale answer passes.
            target={undoing && { id: undoing.id, reference: undoing.reference, revision: undoing.own ? incident.revision : undefined }}
            onClose={() => setUndoing(null)}
            onDone={(reference) => {
              toast(fill(t.duplicates.undone, { reference }));
              void refresh();
            }}
            onStale={() => void refresh()}
          />
        </>
      )}

      {requested && (
        <Banner tone="info" className="mt-4">
          <p>{requested}</p>
          {/* Who else could give the second signature, for those handling
              it: said plainly when nobody can. */}
          {incident.signOff && incident.signOff.others > 0 && (
            <p>
              {fill(t.signOff.others, {
                count: numberFormat(lang).format(incident.signOff.others),
              })}
            </p>
          )}
        </Banner>
      )}
      {requested && incident.signOff?.others === 0 && (
        <Banner tone="danger" className="mt-2">
          <p role="alert">{t.signOff.nobody}</p>
        </Banner>
      )}

      {/* A sentinel event where the client has no investigations module: said at the top, so nobody assumes an RCA is tracked. */}
      {inv && incident.investigationNotTracked && (
        <Banner tone="warn" className="mt-4">
          <p>{inv.incident.notTracked}</p>
        </Banner>
      )}

      {/* Draws nothing for a reader who is sent no deadlines. */}
      <div className="mt-6 empty:hidden">
        <IncidentDeadlines
          lang={lang}
          t={t}
          incident={incident}
          timeZone={timeZone}
          at={loaded.at}
        />
      </div>

      {!reviewer && (
        <MoveDrawer
          doing={doing}
          onClose={() => setDoing(null)}
          lang={lang}
          t={t}
          incident={incident}
          draft={aiDraft && aiDraft.incidentId === incident.id ? (aiDraft as never) : null}
          units={units}
          categories={categories}
          staff={staff}
          staffProblem={staffProblem}
          onChange={adopt}
          onStale={refresh}
          // The triage being written is set aside: the report is being joined to another instead.
          onMarkDuplicate={(candidate) => {
            setDoing(null);
            setMarking({ preset: candidate });
          }}
        />
      )}

      {/* The record and what is said about it; beside it on a desktop, the
          timeline. On a phone: the report, the timeline, then the rest. */}
      <div className="mt-6 flex flex-col gap-6 lg:grid lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)] lg:items-start">
        <div className="contents lg:flex lg:min-w-0 lg:flex-col lg:gap-6">
          <div className="order-1 min-w-0 lg:order-none">
            <IncidentReport {...view} />
          </div>

          {/* The other reports of the same event, joined to this one. */}
          {incident.duplicates && incident.duplicates.length > 0 && (
            <div className="order-1 min-w-0 lg:order-none">
              <AlsoReportedAs lang={lang} t={t} reports={incident.duplicates} onUndo={reviewer ? undefined : (r) => setUndoing({ id: r.id, reference: r.reference })} />
            </div>
          )}

          {/* Evidence files, for those who handle it (the API answers no one else). */}
          {incident.access === "full" && (
            <div className="order-3 min-w-0 lg:order-none">
              <AttachmentsPanel lang={lang} recordType="incident" recordId={incident.id} onChanged={() => void refresh()} />
            </div>
          )}

          {/* Who outside must be told, by when (PCI DSS 12.10.1): its handlers only. */}
          {incident.access === "full" && (
            <div className="order-3 min-w-0 lg:order-none">
              <IncidentNotices lang={lang} t={t} incidentId={incident.id} />
            </div>
          )}

          {/* The actions it called for, for whoever reads it in full. */}
          {a && incident.access === "full" && (
            <div className="order-3 min-w-0 lg:order-none">
              <IncidentActions
                lang={lang}
                t={a}
                incidentId={incident.id}
                revision={incident.revision}
                staff={staff}
                onAdded={() => void refresh()}
              />
            </div>
          )}

          <div className="order-4 min-w-0 lg:order-none">
            <IncidentComments {...view}>
              {!reviewer && <CommentBox t={t} incident={incident} onAdded={refresh} />}
            </IncidentComments>
          </div>

          {/* The signed minutes that named it (quality review 8): hidden when none. */}
          {discussed && (
            <div className="order-5 min-w-0 empty:hidden lg:order-none">
              <DiscussedAt lang={lang} t={discussed} type="incident" id={incident.id} />
            </div>
          )}

          {/* AI suggestions, beside the record and never mixed into it. */}
          {ai && incident.access === "full" && (
            <div className="order-5 min-w-0 empty:hidden lg:order-none">
              <InsightsPanel
                lang={lang}
                t={ai}
                incidentId={incident.id}
                incidentStatus={incident.status}
                people={staff.map((p) => ({ id: p.id, name: p.name }))}
                onUseTriage={(d) => {
                  setAiDraft({ ...d, incidentId: incident.id });
                  if (incident.canRetriage) setDoing("triage");
                }}
              />
            </div>
          )}

          {/* Its investigations, where the client has them, for whoever reads it in full. */}
          {inv && incident.access === "full" && hasModule(session, "investigations") && (
            <div className="order-5 min-w-0 lg:order-none">
              <IncidentInvestigations lang={lang} t={inv} incident={incident} onChanged={() => void refresh()} />
            </div>
          )}

          {/* The risks it is linked to, for whoever reads it in full, where the client has the risks module (its settings are not asked for otherwise). */}
          {r && incident.access === "full" && hasModule(session, "risks") && (
            <div className="order-5 min-w-0 lg:order-none">
              <IncidentRisks
                lang={lang}
                t={r}
                title={t.risks.title}
                raiseLabel={t.risks.raise}
                incidentId={incident.id}
              />
            </div>
          )}
        </div>
        <div className="order-2 min-w-0 lg:order-none">
          <IncidentTimeline {...view} />
        </div>
      </div>
    </>
  );
}

function CommentBox({
  t,
  incident,
  onAdded,
}: {
  t: IncidentsProps["t"];
  incident: Incident;
  onAdded: () => Promise<void>;
}) {
  const cardNotice = useCardNotice();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const c = t.comments;
  const full = incident.access === "full";
  const reader = whoReads(t, incident);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const { body, visibility } = readForm(form);
    setBusy(true);
    setError(null);
    try {
      await api(`/incidents/${incident.id}/comments`, {
        method: "POST",
        // Someone who sees only their own report can only write to everyone.
        body: { body, visibility: full ? visibility : "everyone" },
      });
      form.reset();
      await onAdded();
    } catch (err) {
      setError(explain(err, t.errors));
    }
    setBusy(false);
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-3 p-4">
      <CardNotice text={cardNotice} />
      <Field label={c.body} help={full ? c.bodyHelp : c.reporterHelp}>
        <textarea
          name="body"
          required
          rows={3}
          maxLength={2000}
          dir="auto"
          className={textareaClass}
        />
      </Field>
      {full && (
        <fieldset className="flex flex-col gap-1.5 text-sm">
          <legend className="mb-1.5 font-medium">{c.visibility}</legend>
          {/* Nothing is chosen in advance: a reply meant for the reporter
              is not lost to a default, nor an internal remark shown. */}
          {(["everyone", "internal"] as const).map((value) => (
            <label key={value} className="flex items-start gap-2">
              <input
                type="radio"
                name="visibility"
                value={value}
                required
                className="mt-1 accent-accent"
              />
              {value === "internal"
                ? c.visibilityInternal
                : c.visibilityEveryone}
            </label>
          ))}
          {reader && <p className="mt-1 text-muted">{reader}</p>}
        </fieldset>
      )}
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      <div>
        <Button type="submit" disabled={busy}>
          {c.submit}
        </Button>
      </div>
    </form>
  );
}
