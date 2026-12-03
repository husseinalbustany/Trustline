"use client";

import { useEffect, useRef, useState } from "react";
import { FormDialog, areaClass } from "@/components/actions/parts";
import { useSession } from "@/components/shell/session";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/dialog";
import { Field, inputClass } from "@/components/ui/field";
import { api, codeOf, detailsOf, statusOf } from "@/lib/api";
import { dateTimeFormat, fill, numberFormat, typedText } from "@/lib/format";
import type { DuplicateCandidate, HarmLevel, IncidentStatus } from "@/lib/incidents";
import { IncidentPills } from "./pills";
import type { IncidentsText } from "./types";

/** An incident that can be chosen as the one kept: a candidate the API offered, or one found by its reference. */
type Choice = {
  id: string;
  reference: string;
  status: IncidentStatus;
  harmLevel: HarmLevel;
  isSentinel: boolean;
  occurredAt: string;
  excerpt: string | null;
  /** The API's code for why this report cannot join it, when it said so. */
  blocked: string | null;
};
type Found = { id: string; reference: string; status: IncidentStatus; harmLevel: HarmLevel; isSentinel: boolean; occurredAt: string; duplicateOf?: string | null };

const fromCandidate = (c: DuplicateCandidate): Choice => ({
  id: c.id,
  reference: c.reference,
  status: c.status,
  harmLevel: c.harmLevel,
  isSentinel: c.isSentinel,
  occurredAt: c.occurredAt,
  excerpt: c.descriptionExcerpt,
  blocked: c.blocked,
});

/**
 * Why marking or undoing was refused, in words (the duplicates contract):
 * every code the two routes answer with. Who may do it is the API's rule;
 * a refusal is said, never guessed at.
 */
export function useDuplicateRefusal(t: IncidentsText, lang: string, undo = false) {
  const e = t.duplicates.errors;
  return (err: unknown): string => {
    const code = codeOf(err);
    const status = statusOf(err);
    if (code === "has_open_actions") return fill(e.has_open_actions, { count: numberFormat(lang).format(Number(detailsOf(err).count ?? 0)) });
    // Only undoing is refused on a closed incident kept: a report may be joined to one.
    if (code === "kept_closed") return e.undo_kept_closed;
    // Marking takes triage over both reports; undoing, over either of them.
    if (code === "missing_permission" || code === "outside_scope") return undo ? e.undo_no_triage : e.no_triage;
    if (code && code !== "other" && Object.hasOwn(e, code)) return (e as Record<string, string>)[code];
    if (status === 404) return e.not_found;
    return e.other;
  };
}

/**
 * "Mark as a duplicate of…" (incident-duplicates spec): this report is
 * closed as a duplicate and points to the incident kept, with a reason.
 * The incident kept is one of the reports the API finds nearby (same unit
 * and category, within 48 hours), or another found by its reference. The
 * API decides whether it may be done; each refusal is said in its words.
 */
export function MarkDuplicateDialog({
  lang,
  t,
  incident,
  preset,
  open,
  onClose,
  onDone,
  onStale,
}: {
  lang: string;
  t: IncidentsText;
  incident: { id: string; reference: string; revision: number };
  /** The report chosen in the triage drawer's list, when it came from there. */
  preset: DuplicateCandidate | null;
  open: boolean;
  onClose: () => void;
  onDone: () => void;
  /** The report changed meanwhile: read it again. */
  onStale: () => void;
}) {
  const w = t.duplicates;
  const refusal = useDuplicateRefusal(t, lang);
  const [picked, setChosen] = useState<Choice | null>(null);
  // Read again after a stale answer: the list of reports nearby is asked for afresh.
  const [round, setRound] = useState(0);
  // The one chosen in the drawer starts chosen here, until another is picked.
  const chosen = picked ?? (preset && !preset.blocked ? fromCandidate(preset) : null);
  return (
    <FormDialog
      open={open}
      onClose={() => {
        setChosen(null);
        onClose();
      }}
      title={fill(w.markTitle, { reference: incident.reference })}
      intro={w.markIntro}
      confirm={w.markConfirm}
      busyLabel={w.saving}
      wide
      explain={refusal}
      done={chosen ? fill(w.marked, { reference: incident.reference, kept: chosen.reference }) : undefined}
      onSubmit={async (data) => {
        try {
          await api(`/incidents/${incident.id}/duplicate`, { method: "POST", body: { keptId: String(data.keptId), reason: String(data.reason).trim(), revision: incident.revision } });
        } catch (err) {
          // Changed meanwhile: the page reads the report again (the next try carries its new revision) and the list is reloaded here.
          if (codeOf(err) === "stale_incident") {
            onStale();
            setRound((r) => r + 1);
          }
          throw err;
        }
        setChosen(null);
        onDone();
      }}
    >
      <KeptChooser lang={lang} t={t} incidentId={incident.id} preset={preset} chosen={chosen} onChoose={setChosen} round={round} />
      <Field label={w.markReason} help={w.reasonHelp}>
        <textarea name="reason" required rows={3} maxLength={2000} dir="auto" className={areaClass} />
      </Field>
    </FormDialog>
  );
}

/** The incident to keep: the nearby reports, and any other by its reference. Mounted with the dialog. */
function KeptChooser({
  lang,
  t,
  incidentId,
  preset,
  chosen,
  onChoose,
  round,
}: {
  lang: string;
  t: IncidentsText;
  incidentId: string;
  preset: DuplicateCandidate | null;
  chosen: Choice | null;
  onChoose: (c: Choice | null) => void;
  /** Goes up when the list must be asked for again. */
  round: number;
}) {
  const session = useSession();
  const w = t.duplicates;
  const when = dateTimeFormat(lang, session.tenant.timeZone);
  const [nearby, setNearby] = useState<Choice[] | null>(preset ? [fromCandidate(preset)] : null);
  const [found, setFound] = useState<Choice[]>([]);
  const [typed, setTyped] = useState("");
  const [looking, setLooking] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  // What is chosen now, for the reload to look at without starting over each time the choice changes.
  const chosenId = useRef<string | null>(null);
  useEffect(() => {
    chosenId.current = chosen?.id ?? null;
  }, [chosen]);

  useEffect(() => {
    let current = true;
    api<{ items: DuplicateCandidate[] }>(`/incidents/${incidentId}/duplicates/candidates`).then(
      (r) => {
        if (!current) return;
        const items = r.items.map(fromCandidate);
        setNearby(items);
        // A choice that the fresh list now refuses is dropped; one it still offers is kept.
        const again = items.find((x) => x.id === chosenId.current);
        if (again?.blocked) onChoose(null);
      },
      // Not offered a list: the incident can still be found by its reference.
      () => current && setNearby((now) => now ?? []),
    );
    return () => {
      current = false;
    };
  }, [incidentId, round, onChoose]);

  async function find() {
    const reference = typedText(typed).toUpperCase();
    if (!reference) return;
    setLooking(true);
    setNote(null);
    try {
      const r = await api<{ items: Found[] }>(`/incidents?reference=${encodeURIComponent(reference)}&page=1&pageSize=5`);
      const hit = r.items.find((x) => x.reference.toUpperCase() === reference && x.id !== incidentId);
      if (!hit) setNote(fill(w.findNone, { reference }));
      else {
        const choice: Choice = { id: hit.id, reference: hit.reference, status: hit.status, harmLevel: hit.harmLevel, isSentinel: hit.isSentinel, occurredAt: hit.occurredAt, excerpt: null, blocked: null };
        setFound((all) => (all.some((x) => x.id === hit.id) ? all : [...all, choice]));
        onChoose(choice);
        setTyped("");
      }
    } catch {
      setNote(w.findFailed);
    }
    setLooking(false);
  }

  const listed = [...(nearby ?? []), ...found.filter((f) => !(nearby ?? []).some((n) => n.id === f.id))];
  return (
    <div className="flex flex-col gap-4">
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1.5 text-sm font-medium">{w.keptLegend}</legend>
        {nearby === null ? (
          <p role="status" className="text-sm text-muted">
            {w.loading}
          </p>
        ) : listed.length === 0 ? (
          <p className="text-sm text-muted">{w.candidatesNone}</p>
        ) : (
          <ul className="flex flex-col rounded-panel border border-line">
            {listed.map((c) => (
              <li key={c.id} className="border-b border-line last:border-b-0">
                <label className={`flex items-start gap-3 px-4 py-3 ${c.blocked ? "" : "cursor-pointer hover:bg-hover has-checked:bg-accent-soft"}`}>
                  <input
                    type="radio"
                    name="keptId"
                    value={c.id}
                    required
                    disabled={!!c.blocked}
                    checked={chosen?.id === c.id}
                    onChange={() => onChoose(c)}
                    className="mt-1 size-4 shrink-0 accent-accent"
                  />
                  <span className="flex min-w-0 flex-1 flex-col gap-1">
                    <span className="flex flex-wrap items-center justify-between gap-2">
                      <bdi dir="ltr" className="font-medium">
                        {c.reference}
                      </bdi>
                      <span className="flex flex-wrap gap-1">
                        <IncidentPills t={t} status={c.status} harmLevel={c.harmLevel} isSentinel={c.isSentinel} />
                      </span>
                    </span>
                    <span className="text-meta text-muted">{fill(w.occurred, { date: when.format(new Date(c.occurredAt)) })}</span>
                    {c.excerpt && (
                      <span dir="auto" className="line-clamp-2 text-sm break-words">
                        {c.excerpt}
                      </span>
                    )}
                    {c.blocked && <span className="text-meta text-muted">{(w.blocked as Record<string, string>)[c.blocked] ?? w.blocked.other}</span>}
                  </span>
                </label>
              </li>
            ))}
          </ul>
        )}
      </fieldset>

      <div className="flex flex-col gap-1.5">
        <div className="flex flex-wrap items-end gap-2">
          <div className="min-w-0 flex-1">
            <Field label={w.findLabel} help={w.findHelp}>
              <input
                type="text"
                dir="ltr"
                maxLength={40}
                autoComplete="off"
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
                // Enter looks the reference up; the form is sent by its own button.
                onKeyDown={(e) => {
                  if (e.key !== "Enter") return;
                  e.preventDefault();
                  void find();
                }}
                className={inputClass}
              />
            </Field>
          </div>
        </div>
        <div>
          <Button variant="secondary" size="sm" busy={looking} disabled={!typed.trim()} onClick={() => void find()}>
            {looking ? w.finding : w.find}
          </Button>
        </div>
        {note && (
          <p role="status" className="text-sm text-muted">
            {note}
          </p>
        )}
      </div>
    </div>
  );
}

/**
 * Undo: the report is handled on its own again, with a reason. For whoever
 * triages the incident kept, while that one is not closed; the API says.
 */
export function UndoDuplicateDialog({
  lang,
  t,
  target,
  onClose,
  onDone,
  onStale,
}: {
  lang: string;
  t: IncidentsText;
  /** The duplicate; its revision when this is its own page. */
  target: { id: string; reference: string; revision?: number } | null;
  onClose: () => void;
  onDone: (reference: string) => void;
  onStale: () => void;
}) {
  const w = t.duplicates;
  const refusal = useDuplicateRefusal(t, lang, true);
  return (
    <ConfirmDialog
      open={!!target}
      onClose={onClose}
      title={target ? fill(w.undoTitle, { reference: target.reference }) : ""}
      confirm={w.undoConfirm}
      busyLabel={w.saving}
      reason={{ label: w.undoReason, help: w.reasonHelp }}
      explain={refusal}
      onConfirm={async (reason) => {
        if (!target) return;
        try {
          await api(`/incidents/${target.id}/duplicate/undo`, { method: "POST", body: { reason, ...(target.revision ? { revision: target.revision } : {}) } });
        } catch (err) {
          if (statusOf(err) === 409) onStale();
          throw err;
        }
        onDone(target.reference);
      }}
    >
      {w.undoBody}
    </ConfirmDialog>
  );
}
