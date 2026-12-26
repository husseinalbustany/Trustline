"use client";

import { AttachmentsPanel } from "@/components/attachments/attachments-panel";
import { AuditTrailLink } from "@/components/shell/audit-trail-link";
import { Printer } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useId, useState } from "react";
import { useSession } from "@/components/shell/session";
import { Banner } from "@/components/ui/banner";
import { Filled } from "@/components/ui/filled";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/dialog";
import { Field, inputClass } from "@/components/ui/field";
import type { MenuItem } from "@/components/ui/menu";
import { EmptyState, Panel } from "@/components/ui/panel";
import { PersonSelect } from "@/components/ui/person-select";
import { Pill } from "@/components/ui/pill";
import { Story } from "@/components/now/story";
import { useRings } from "@/components/now/use-ring";
import { RecordHeader } from "@/components/ui/record-header";
import { ErrorState, Skeleton } from "@/components/ui/states";
import { Tag } from "@/components/ui/tag";
import { useToast } from "@/components/ui/toast";
import { sourcePath, type ActionBase, type ActionCycle, type ActionDetail, type ActionsText } from "@/lib/actions";
import { api, codeOf, download, statusOf } from "@/lib/api";
import { dateTimeFormat, dayFormat, fill, momentFrom } from "@/lib/format";
import { isReviewer } from "@/lib/identity";
import { pick, type Localized } from "@/lib/localized";
import { todayIn } from "@/lib/policies";
import { ActionFields, FormDialog, StatePill, actionInput, areaClass, useExplain, usePeopleOptions, useUnits } from "./parts";

type CyclePart = "completionNote" | "verificationNote" | "cancelReason" | "evidenceReference";
type Open = "complete" | "verify" | "due" | "reassign" | "edit" | "cancel" | "reopen" | null;

/**
 * One action (docs/specs/actions.md): where it came from, who owns it, when
 * it is due and how strong it is, with its timeline. What the reader may
 * do is what the API's `moves` and `editable` say, and nothing else.
 */
export function ActionPage({ lang, t, base }: { lang: string; t: ActionsText; base: ActionBase }) {
  const session = useSession();
  const toast = useToast();
  const rings = useRings(lang);
  const { id } = useParams<{ id: string }>();
  const [action, setAction] = useState<ActionDetail | null>(null);
  const [problem, setProblem] = useState<"missing" | "failed" | null>(null);
  const [round, setRound] = useState(0);
  const [open, setOpen] = useState<Open>(null);
  const reassignHelp = useId();
  const [stale, setStale] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  const [printing, setPrinting] = useState(false);
  // The outcome chosen in the check's form: "not effective" asks for a note and what happens next.
  const [outcome, setOutcome] = useState<"effective" | "not_effective" | null>(null);
  // What follows a check that found it not effective: nothing, reopening it, or a follow-up action.
  const [next, setNext] = useState<"none" | "reopen" | "follow_up">("none");
  // A part of an earlier cycle being corrected (a typing mistake).
  const [correcting, setCorrecting] = useState<{ versionId: string; part: CyclePart; value: string } | null>(null);
  const explain = useExplain(t.errors);
  const day = dayFormat(lang);
  const moments = dateTimeFormat(lang, session.tenant.timeZone);
  const inLang = (text: Localized | null | undefined) => pick(text, lang, session.tenant.defaultLocale);
  const known = Object.entries(action?.people ?? {}).map(([pid, name]) => ({ id: pid, name }));
  const people = usePeopleOptions(known);
  const units = useUnits();

  useEffect(() => {
    let current = true;
    api<ActionDetail>(`${base}/${id}`)
      .then((next) => {
        if (!current) return;
        setAction(next);
        setProblem(null);
      })
      .catch((err) => current && setProblem(statusOf(err) === 404 ? "missing" : "failed"));
    return () => {
      current = false;
    };
  }, [base, id, round]);

  if (problem || !action || action.id !== id) {
    return problem ? (
      <ErrorState onRetry={problem === "failed" ? () => setRound((r) => r + 1) : undefined}>
        {problem === "missing" ? t.notFound : t.loadErrorOne}
      </ErrorState>
    ) : (
      <Skeleton label={t.loading} rows={6} />
    );
  }

  const person = (pid: string | null | undefined) => (pid ? inLang(action.people[pid]) || t.someone : t.system);
  const moment = (iso: string | null | undefined) => {
    const at = momentFrom(iso);
    return at ? moments.format(at) : "";
  };
  /** What an "updated" entry changed: each field from what to what, in words. */
  const changes = (d: Record<string, unknown>) => {
    const named = (field: string, v: unknown): string => {
      if (v === null || v === undefined || v === "") {
        return field === "unit" ? t.wholeOrganization : field === "hierarchy" ? t.fields.hierarchyNone : "–";
      }
      const key = String(v);
      if (field === "owner") return person(key);
      if (field === "unit") return inLang(action.units[key]) || t.someone;
      if (field === "strength") return (t.strength as Record<string, string>)[key] ?? key;
      if (field === "hierarchy") return (t.fields.hierarchyOptions as Record<string, string>)[key] ?? key;
      if (field === "status") return (t.status as Record<string, string>)[key] ?? key;
      return key;
    };
    const label: Record<string, string> = {
      owner: t.fields.owner,
      unit: t.fields.unit,
      strength: t.fields.strength,
      hierarchy: t.fields.hierarchy,
      status: t.fields.status,
      title: t.fields.title,
      description: t.fields.description,
    };
    const alias: Record<string, string> = { ownerId: "owner", orgUnitId: "unit" };
    return Object.entries(d).flatMap(([raw, change]) => {
      const field = alias[raw] ?? raw;
      if (!label[field] || !change || typeof change !== "object") return [];
      const c = change as { from?: unknown; to?: unknown; changed?: boolean };
      if (c.changed) return [fill(t.changedField, { field: label[field] })];
      return [fill(t.changeLine, { field: label[field], from: named(field, c.from), to: named(field, c.to) })];
    });
  };
  const may = (move: ActionDetail["moves"][number]) => !isReviewer(session) && action.moves.includes(move);
  const manages = may("edit") && action.editable === "all";
  // Its source's managers correct the wording of an earlier cycle.
  const mayCorrect = may("reopen") || may("cancel");
  const partLabel: Record<CyclePart, string> = {
    completionNote: t.completionNote,
    verificationNote: t.verificationNote,
    cancelReason: t.cancelReason,
    evidenceReference: t.evidenceReference,
  };
  const correctButton = (cycle: ActionCycle, part: CyclePart) =>
    mayCorrect &&
    cycle.versionId &&
    cycle[part] && (
      <button
        type="button"
        onClick={() => setCorrecting({ versionId: cycle.versionId!, part, value: cycle[part] ?? "" })}
        className="ms-2 text-meta font-medium text-accent-text hover:underline"
      >
        {t.correct}
      </button>
    );

  /** Sends a change; a stale page is read again before the refusal is said. */
  const change = async (path: string, body: Record<string, unknown>, method = "POST") => {
    try {
      const next = await api<ActionDetail>(`${base}/${action.id}${path}`, { method, body: { revision: action.revision, ...body } });
      setAction(next);
      setStale(false);
      setRefused(null);
    } catch (err) {
      if (codeOf(err) === "stale_action") {
        setStale(true);
        setRound((r) => r + 1);
      }
      throw err;
    }
  };
  const printPdf = async () => {
    setPrinting(true);
    setRefused(null);
    const locale = session.tenant.locales.includes(lang) ? lang : session.tenant.defaultLocale;
    try {
      await download(`${base}/${action.id}/pdf?locale=${locale}`);
    } catch {
      setRefused(t.printError);
    }
    setPrinting(false);
  };
  /** A change with no form of its own: its refusal is said on the page. */
  const progress = (status: "open" | "in_progress") =>
    change("", { status }, "PATCH").then(
      () => toast(t.done.saved),
      (err) => setRefused(explain(err)),
    );

  // Its owner moves the due date once, and not once it is overdue: then a
  // manager does (the API's `due_moved_once`, `due_move_overdue`).
  const ownerOnly = action.editable !== "all";
  const ownerMoved = action.events.some((e) => e.kind === "due_changed" && e.details?.byOwner === true);
  const dueMoveBlocked = ownerOnly ? (ownerMoved ? t.dueMoveUsed : action.overdue ? t.dueMoveOverdue : null) : null;
  const mayMoveDue = may("edit") && !dueMoveBlocked;
  const startOrPause = may("edit") && action.status === "open" ? "start" : may("edit") && action.status === "in_progress" ? "pause" : null;
  const primaryMove = may("complete") ? "complete" : may("verify") ? "verify" : null;
  const more: MenuItem[] = [
    ...(manages ? [{ key: "reassign", label: t.moves.reassign, onSelect: () => setOpen("reassign") }] : []),
    ...(manages ? [{ key: "edit", label: t.moves.edit, onSelect: () => setOpen("edit") }] : []),
    ...(may("reopen") ? [{ key: "reopen", label: t.moves.reopen, onSelect: () => setOpen("reopen") }] : []),
    ...(may("cancel") ? [{ key: "cancel", label: t.moves.cancel, danger: true, onSelect: () => setOpen("cancel") }] : []),
  ];
  const sourceHref = sourcePath(lang, action.source);
  const reach = session.scope?.["actions.manage"];
  const dt = "text-meta text-muted";

  return (
    <>
      <RecordHeader
        reference={action.reference}
        // Its time, closing until the day it is due; done, there is nothing left to close.
        ring={
          action.status === "open" || action.status === "in_progress"
            ? rings?.time({ from: action.events[0]?.occurredAt ?? null, on: action.dueOn, mine: !!primaryMove })
            : null
        }
        title={inLang(action.title)}
        status={<StatePill t={t} action={action} />}
        // "Not effective" is the state pill itself; "Effective" is said beside it.
        severity={action.effectiveness === "effective" && <Pill tone="good">{t.effectiveness.effective}</Pill>}
        tags={
          <>
            <Tag>{t.sources[action.sourceType]}</Tag>
            {action.checkRequired && action.status !== "verified" && action.status !== "cancelled" && <Tag>{t.checkRequired}</Tag>}
          </>
        }
        facts={[
          { label: t.fields.owner, value: <bdi>{person(action.ownerId)}</bdi> },
          { label: t.fields.dueOn, value: day(action.dueOn) },
          { label: t.fields.strength, value: t.strengthShort[action.strength] },
          { label: t.fields.unit, value: <bdi>{action.orgUnitId ? inLang(action.units[action.orgUnitId]) : t.wholeOrganization}</bdi> },
        ]}
        primary={primaryMove && <Button onClick={() => setOpen(primaryMove)}>{t.moves[primaryMove]}</Button>}
        secondary={
          <>
            {startOrPause && (
              <Button variant="secondary" onClick={() => void progress(startOrPause === "start" ? "in_progress" : "open")}>
                {t.moves[startOrPause]}
              </Button>
            )}
            {mayMoveDue && (
              <Button variant="secondary" onClick={() => setOpen("due")}>
                {t.moves.moveDue}
              </Button>
            )}
          </>
        }
        more={more}
        aside={
          <>
          <AuditTrailLink reference={action.reference} />
          {/* The action as a PDF, in the reader's language when the client uses it. */}
          <Button variant="secondary" busy={printing} onClick={() => void printPdf()}>
            <Printer className="size-4" aria-hidden />
            {printing ? t.printing : t.print}
          </Button>
          </>
        }
      />

      <div className="mt-4 flex flex-col gap-3 empty:hidden">
        {stale && (
          <Banner tone="warn">
            <p role="status">{t.stale}</p>
          </Banner>
        )}
        {refused && (
          <Banner tone="danger">
            <p role="alert">{refused}</p>
          </Banner>
        )}
        {action.source?.allWeaker && (
          <Banner tone="warn" title={t.allWeakerTitle}>
            <p>{t.allWeaker}</p>
          </Banner>
        )}
        {action.effectiveness === "not_effective" && (
          <Banner tone="danger">
            <p>{t.notEffective}</p>
          </Banner>
        )}
      </div>

      <div className="mt-6 grid items-start gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <Panel title={t.details}>
          <dl className="grid gap-4 p-4 sm:grid-cols-2 lg:p-5">
            <div className="sm:col-span-2">
              <dt className={dt}>{t.source}</dt>
              <dd className="mt-0.5 text-sm">
                {action.source ? (
                  <>
                    {t.sources[action.source.type]}{" "}
                    {sourceHref ? (
                      <Link href={sourceHref} className="font-medium text-accent-text hover:underline">
                        <bdi dir="ltr">{action.source.reference}</bdi>
                      </Link>
                    ) : (
                      <bdi dir="ltr">{action.source.reference}</bdi>
                    )}
                  </>
                ) : (
                  t.standaloneSource
                )}
              </dd>
            </div>
            <div>
              <dt className={dt}>{t.fields.dueOn}</dt>
              <dd className="mt-0.5 text-sm">
                {day(action.dueOn)}
                {action.dueMoved && <span className="block text-meta text-muted">{fill(t.dueMoved, { day: day(action.originalDueOn) ?? "" })}</span>}
                {may("edit") && dueMoveBlocked && <span className="mt-1 block text-meta text-muted">{dueMoveBlocked}</span>}
              </dd>
            </div>
            <div>
              <dt className={dt}>{t.fields.strength}</dt>
              <dd className="mt-0.5 text-sm">{t.strength[action.strength]}</dd>
            </div>
            {action.hierarchy && (
              <div>
                <dt className={dt}>{t.fields.hierarchy}</dt>
                <dd className="mt-0.5 text-sm">{t.fields.hierarchyOptions[action.hierarchy]}</dd>
              </div>
            )}
            <div>
              <dt className={dt}>{t.fields.status}</dt>
              <dd className="mt-0.5 text-sm">{t.status[action.status]}</dd>
            </div>
            {inLang(action.description) && (
              <div className="sm:col-span-2">
                <dt className={dt}>{t.fields.description}</dt>
                <dd className="mt-0.5 text-sm break-words whitespace-pre-wrap">
                  <bdi>{inLang(action.description)}</bdi>
                </dd>
              </div>
            )}
            {action.completionNote && (
              <div className="sm:col-span-2">
                <dt className={dt}>{fill(t.completedByOn, { name: person(action.completedBy), date: moment(action.completedAt) })}</dt>
                <dd dir="auto" className="mt-0.5 text-sm break-words whitespace-pre-wrap">
                  {action.completionNote}
                </dd>
                {action.evidenceReference && (
                  <dd className="mt-1 text-meta text-muted">
                    <Filled pattern={t.labelled} values={{ label: t.evidenceReference, value: action.evidenceReference }} />
                  </dd>
                )}
                {action.checkDueOn && action.status === "completed" && (
                  <dd className="mt-1 flex flex-wrap items-center gap-2 text-meta text-muted">
                    {fill(t.checkDue, { day: day(action.checkDueOn) ?? "" })}
                    {action.checkOverdue && <Pill tone="danger">{t.checkOverdue}</Pill>}
                  </dd>
                )}
              </div>
            )}
            {action.verifiedAt && (
              <div className="sm:col-span-2">
                <dt className={dt}>{fill(t.verifiedByOn, { name: person(action.verifiedBy), date: moment(action.verifiedAt) })}</dt>
                {action.verificationNote && (
                  <dd dir="auto" className="mt-0.5 text-sm break-words whitespace-pre-wrap">
                    {action.verificationNote}
                  </dd>
                )}
              </div>
            )}
            {action.cancelReason && (
              <div className="sm:col-span-2">
                <dt className={dt}>{t.cancelReason}</dt>
                <dd dir="auto" className="mt-0.5 text-sm break-words whitespace-pre-wrap">
                  {action.cancelReason}
                </dd>
              </div>
            )}
          </dl>
        </Panel>
        <AttachmentsPanel lang={lang} recordType="action" recordId={action.id} />
        {/* The proof given when it is completed (uploaded before completing it). */}
        <AttachmentsPanel lang={lang} recordType="action" recordId={action.id} purpose="completion_evidence" />

        <div className="flex min-w-0 flex-col gap-6">
        <Panel title={t.timeline}>
          {action.events.length === 0 ? (
            <EmptyState>{t.timelineEmpty}</EmptyState>
          ) : (
            <Story
              lang={lang}
              stops={action.events.map((event) => {
                const d = event.details ?? {};
                const words = t.events as Record<string, string>;
                return {
                  id: event.id,
                  at: event.occurredAt,
                  children: (
                  <>
                    <p className="text-sm font-medium">
                      {fill(words[event.kind] ?? words.other, {
                        from: day(d.from as string | undefined) ?? "",
                        to: day(d.to as string | undefined) ?? "",
                      })}
                    </p>
                    {event.kind === "completed" && d.onTime === false && <p className="text-sm text-muted">{t.late}</p>}
                    {event.kind === "verified" && (d.outcome === "effective" || d.outcome === "not_effective") && (
                      <p className="text-sm text-muted">{t.effectiveness[d.outcome]}</p>
                    )}
                    {event.kind === "updated" && changes(d).map((line) => (
                      <p key={line} className="text-sm text-muted">
                        {line}
                      </p>
                    ))}
                    {event.kind === "created" && typeof d.followUpOfReference === "string" && (
                      <p className="text-sm text-muted">
                        {d.followUpOf ? (
                          <Link href={`/${lang}/actions/${String(d.followUpOf)}`} className="text-accent-text hover:underline">
                            {fill(t.followUpOf, { reference: d.followUpOfReference })}
                          </Link>
                        ) : (
                          fill(t.followUpOf, { reference: d.followUpOfReference })
                        )}
                      </p>
                    )}
                    {event.kind === "verified" && typeof d.followUpReference === "string" && (
                      <p className="text-sm">
                        <Link href={`/${lang}/actions/${String(d.followUpId)}`} className="text-accent-text hover:underline">
                          {fill(t.followUpMade, { reference: d.followUpReference })}
                        </Link>
                      </p>
                    )}
                    {/* The reason typed with a due-date move or a reopening (A2). */}
                    {event.note?.text && (
                      <p dir="auto" className="mt-1 rounded-control bg-sunken px-3 py-2 text-sm break-words whitespace-pre-wrap">
                        {event.note.text}
                        {event.note.corrected && <span className="ms-2 text-meta text-muted">({t.noteCorrected})</span>}
                      </p>
                    )}
                    {!event.note && (!!d.reasonGiven || !!d.noteId) && <p className="text-sm text-muted">{t.reasonGiven}</p>}
                    <p className="text-meta text-muted">
                      {fill(t.byline, { name: person(event.actorId), date: moment(event.occurredAt) })}
                    </p>
                  </>
                  ),
                };
              })}
            />
          )}
        </Panel>

        {/* A reopened action's earlier cycles, never shown as current (A4). */}
        {action.earlier && action.earlier.length > 0 && (
          <Panel title={t.earlier}>
            <p className="px-4 pt-3 text-sm text-muted lg:px-5">{t.earlierHelp}</p>
            <ol className="flex flex-col gap-4 p-4 lg:p-5">
              {action.earlier.map((cycle, i) => (
                <li key={`${cycle.reopenedAt ?? ""}${i}`} className="flex flex-col gap-1 border-s-2 border-line ps-3 text-sm">
                  <p className="flex flex-wrap items-center gap-2 font-medium">
                    {fill(t.earlierCycle, { number: String(i + 1) })}
                    {cycle.effectiveness && (
                      <Pill tone={cycle.effectiveness === "effective" ? "good" : "danger"}>{t.effectiveness[cycle.effectiveness]}</Pill>
                    )}
                  </p>
                  {cycle.completedAt && (
                    <p className="text-meta text-muted">{fill(t.completedByOn, { name: person(cycle.completedBy), date: moment(cycle.completedAt) })}</p>
                  )}
                  {cycle.completionNote && (
                    <p dir="auto" className="break-words whitespace-pre-wrap">
                      {cycle.completionNote}
                      {correctButton(cycle, "completionNote")}
                    </p>
                  )}
                  {cycle.evidenceReference && (
                    <p className="text-meta text-muted"><Filled pattern={t.labelled} values={{ label: t.evidenceReference, value: cycle.evidenceReference }} />
                      {correctButton(cycle, "evidenceReference")}
                    </p>
                  )}
                  {cycle.verifiedAt && (
                    <p className="text-meta text-muted">{fill(t.verifiedByOn, { name: person(cycle.verifiedBy), date: moment(cycle.verifiedAt) })}</p>
                  )}
                  {cycle.verificationNote && (
                    <p dir="auto" className="break-words whitespace-pre-wrap">
                      {cycle.verificationNote}
                      {correctButton(cycle, "verificationNote")}
                    </p>
                  )}
                  {cycle.cancelReason && (
                    <p dir="auto" className="break-words whitespace-pre-wrap">
                      <Filled pattern={t.labelled} values={{ label: t.cancelReason, value: cycle.cancelReason }} />
                      {correctButton(cycle, "cancelReason")}
                    </p>
                  )}
                  {cycle.corrected && <p className="text-meta text-muted">{t.noteCorrected}</p>}
                  {cycle.reopenedAt && (
                    <p className="text-meta text-muted">{fill(t.reopenedByOn, { name: person(cycle.reopenedBy), date: moment(cycle.reopenedAt) })}</p>
                  )}
                </li>
              ))}
            </ol>
          </Panel>
        )}
        </div>
      </div>

      <FormDialog
        open={!!correcting}
        onClose={() => setCorrecting(null)}
        title={correcting ? fill(t.correctTitle, { what: partLabel[correcting.part] }) : ""}
        intro={t.correctIntro}
        confirm={t.save}
        busyLabel={t.saving}
        // Already replaced by someone else's correction: read again, and say so.
        explain={(err) => (statusOf(err) === 404 ? t.errors.cycle_replaced : explain(err))}
        done={t.done.corrected}
        onSubmit={async (data) => {
          if (!correcting) return;
          try {
            await change("/corrections", { field: "earlier", versionId: correcting.versionId, part: correcting.part, text: String(data.text ?? "").trim() });
          } catch (err) {
            if (statusOf(err) === 404) setRound((r) => r + 1);
            throw err;
          }
          setCorrecting(null);
        }}
      >
        <Field label={t.correctedText} help={t.noPersonalDetails}>
          {correcting?.part === "evidenceReference" ? (
            <input key={correcting.versionId} name="text" required maxLength={300} dir="auto" defaultValue={correcting.value} className={inputClass} />
          ) : (
            <textarea key={correcting?.versionId} name="text" required rows={4} maxLength={4000} dir="auto" defaultValue={correcting?.value} className={areaClass} />
          )}
        </Field>
      </FormDialog>

      <FormDialog
        open={open === "complete"}
        onClose={() => setOpen(null)}
        title={t.moves.complete}
        confirm={t.moves.complete}
        busyLabel={t.saving}
        explain={explain}
        done={t.done.completed}
        onSubmit={(data) => change("/complete", { note: data.note, ...(String(data.evidenceReference ?? "").trim() ? { evidenceReference: String(data.evidenceReference).trim() } : {}) })}
      >
        <Field label={t.completionNote} help={t.completionHelpPrivate} helpFirst>
          <textarea name="note" required rows={4} maxLength={4000} dir="auto" className={areaClass} />
        </Field>
        <Field label={t.evidenceReference} help={t.evidenceHelp} optional>
          <input name="evidenceReference" maxLength={300} dir="auto" className={inputClass} />
        </Field>
      </FormDialog>

      <FormDialog
        open={open === "verify"}
        onClose={() => {
          setOpen(null);
          setOutcome(null);
          setNext("none");
        }}
        wide={next === "follow_up"}
        title={t.moves.verify}
        intro={t.verifyIntro}
        confirm={t.moves.verify}
        busyLabel={t.saving}
        explain={explain}
        done={t.done.verified}
        onSubmit={async (data) => {
          // Not effective: the check may reopen the action, or add a follow-up, as the person chooses.
          const then = data.outcome === "not_effective" ? data.next : null;
          const followUp =
            then === "follow_up"
              ? Object.fromEntries(Object.entries(actionInput(data)).filter(([, v]) => v !== undefined && v !== null))
              : null;
          await change("/verify", {
            outcome: data.outcome,
            ...(String(data.note ?? "").trim() ? { note: data.note } : {}),
            ...(then === "reopen" ? { next: "reopen" } : {}),
            ...(followUp ? { next: "follow_up", followUp } : {}),
          });
          setOutcome(null);
          setNext("none");
        }}
      >
        <fieldset>
          <legend className="mb-1 text-sm font-medium">{t.outcome}</legend>
          {(["effective", "not_effective"] as const).map((o) => (
            <label key={o} className="flex min-h-11 items-center gap-3 text-sm">
              <input
                type="radio"
                name="outcome"
                value={o}
                required
                onChange={() => {
                  setOutcome(o);
                  if (o === "not_effective" && action.checkRequired && next === "none") setNext("reopen");
                }}
                className="size-4 accent-accent"
              />
              {t.effectiveness[o]}
            </label>
          ))}
        </fieldset>
        <Field label={t.verificationNote} optional={outcome !== "not_effective"} help={outcome === "not_effective" ? t.notEffectiveNotePrivate : t.noPersonalDetails}>
          <textarea name="note" required={outcome === "not_effective"} rows={3} maxLength={4000} dir="auto" className={areaClass} />
        </Field>
        {outcome === "not_effective" && (
          <fieldset>
            <legend className="mb-1 text-sm font-medium">{t.next.label}</legend>
            {/* A required check that fails must lead somewhere (quality review 7, B1). */}
            {(action.checkRequired ? (["reopen", "follow_up"] as const) : (["none", "reopen", "follow_up"] as const)).map((k) => (
              <label key={k} className="flex min-h-11 items-center gap-3 text-sm">
                <input type="radio" name="next" value={k} checked={next === k} onChange={() => setNext(k)} className="size-4 accent-accent" />
                {t.next[k]}
              </label>
            ))}
          </fieldset>
        )}
        {outcome === "not_effective" && next === "follow_up" && (
          <div className="flex flex-col gap-4 rounded-panel border border-line p-4">
            <p className="text-sm text-muted">{t.next.followUpIntro}</p>
            <ActionFields
              t={t}
              lang={lang}
              people={people}
              purpose={action.sourceType === "committee" ? "committee" : "action"}
              defaultStrength="stronger"
            />
          </div>
        )}
      </FormDialog>

      <FormDialog
        open={open === "due"}
        onClose={() => setOpen(null)}
        title={t.moves.moveDue}
        confirm={t.moves.moveDue}
        busyLabel={t.saving}
        explain={explain}
        done={t.done.dueMoved}
        onSubmit={(data) => change("", { dueOn: data.dueOn, reason: data.reason }, "PATCH")}
      >
        <Field label={t.newDue}>
          <input type="date" name="dueOn" required min={todayIn(session.tenant.timeZone)} defaultValue={action.dueOn} dir="ltr" className={`${inputClass} sm:max-w-56`} />
        </Field>
        <Field label={t.dueReason} help={t.dueReasonHelp}>
          <textarea name="reason" required rows={3} maxLength={1000} dir="auto" className={areaClass} />
        </Field>
      </FormDialog>

      <FormDialog
        open={open === "reassign"}
        onClose={() => setOpen(null)}
        title={t.moves.reassign}
        confirm={t.moves.reassign}
        busyLabel={t.saving}
        explain={explain}
        done={t.done.reassigned}
        onSubmit={(data) => change("", { ownerId: data.ownerId }, "PATCH")}
      >
        {/* The help is the picker's description: Field hands one to a plain control only, and this is a box with a list. */}
        <div className="flex flex-col gap-1.5">
          <Field label={t.newOwner}>
            {/* A committee's action may go to anyone; any other, within the caller's reach. */}
            <PersonSelect name="ownerId" required purpose={action.sourceType === "committee" ? "committee" : "action"} known={people} exclude={[action.ownerId]} describedBy={reassignHelp} />
          </Field>
          <span id={reassignHelp} className="text-meta text-muted">
            {t.reassignHelp}
          </span>
        </div>
      </FormDialog>

      <FormDialog
        open={open === "edit"}
        onClose={() => setOpen(null)}
        title={t.moves.edit}
        confirm={t.save}
        busyLabel={t.saving}
        wide
        explain={explain}
        done={t.done.saved}
        onSubmit={(data) => {
          // The owner and the due day have forms of their own.
          const input: Record<string, unknown> = actionInput(data);
          delete input.ownerId;
          delete input.dueOn;
          return change("", input, "PATCH");
        }}
      >
        <ActionFields
          t={t}
          lang={lang}
          people={people}
          value={action}
          owner={false}
          due={false}
          // A standalone action's unit is its manager's to change, within their reach.
          unit={action.sourceType === "standalone" ? (reach === "all" ? "whole" : "required") : false}
          units={reach === "all" ? units : units.filter((u) => Array.isArray(reach) && reach.includes(u.id))}
        />
      </FormDialog>

      <ConfirmDialog
        open={open === "cancel"}
        onClose={() => setOpen(null)}
        title={t.moves.cancel}
        confirm={t.moves.cancel}
        busyLabel={t.saving}
        danger
        reason={{ label: t.reason, help: t.noPersonalDetails }}
        explain={explain}
        onConfirm={async (reason) => {
          await change("/cancel", { reason });
          toast(t.done.cancelled);
        }}
      >
        {t.cancelIntro}
      </ConfirmDialog>

      <ConfirmDialog
        open={open === "reopen"}
        onClose={() => setOpen(null)}
        title={t.moves.reopen}
        confirm={t.moves.reopen}
        busyLabel={t.saving}
        reason={{ label: t.reason, help: t.noPersonalDetails }}
        explain={explain}
        onConfirm={async (reason) => {
          await change("/reopen", { reason });
          toast(t.done.reopened);
        }}
      >
        {t.reopenIntro}
      </ConfirmDialog>
    </>
  );
}
