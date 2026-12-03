"use client";

import { useRouter } from "next/navigation";
import { useLayoutEffect, useState, type FormEvent } from "react";
import { canIn, useSession } from "@/components/shell/session";
import { Button } from "@/components/ui/button";
import { Field, inputClass } from "@/components/ui/field";
import { Drawer } from "@/components/ui/drawer";
import { PossibleDuplicates } from "./duplicates";
import { useToast } from "@/components/ui/toast";
import { api, codeOf } from "@/lib/api";
import { fill, numberFormat } from "@/lib/format";
import { tellHandOff } from "@/lib/hand-off";
import type { OrgUnit } from "@/lib/identity";
import {
  harmLevels,
  wordFor,
  type HarmLevel,
  type AssignableUser,
  type Incident,
  type IncidentCategory,
  type StatusMove,
  type DuplicateCandidate,
} from "@/lib/incidents";
import { pick, readForm, type Localized } from "@/lib/localized";
import { unitOptions } from "@/lib/org-units";
import { explain, textareaClass, whoReads, type IncidentsProps } from "./types";

/** Why a triage or a status change was refused. (Success is a toast.) */
type Message = { kind: "error"; text: string };

/**
 * What is open in the drawer: the triage, or one status move, named by its
 * kind and where it leads (two moves can lead to the same status, and the
 * list may change under it).
 */
export type Doing = "triage" | `${string}>${string}` | null;
export const moveKey = (m: StatusMove) => `${m.kind}>${m.to}` as const;

/** A move's name, by its kind; one this app has no words for yet is "Move to …". */
export const moveLabel = (t: IncidentsProps["t"], m: StatusMove) =>
  wordFor(t.actions.kinds, m.kind, fill(t.actions.moveTo, { status: wordFor(t.status, m.to, t.statusOther) }));

/**
 * The incident is no longer as this page shows it, or the page offered
 * something the API will not take: it must be read again, so the choices
 * shown are the ones there really are.
 */
const isStale = (err: unknown) =>
  [
    "invalid_transition",
    "stale_incident",
    "sign_off_required",
    "same_person",
    "kind_required",
    "revision_required",
    // It has become serious, or needed a second signature, since the page
    // offered to set it aside.
    "serious_cannot_be_rejected",
  ].includes(codeOf(err) ?? "");

function Note({ message }: { message: Message | null | false }) {
  if (!message) return null;
  return (
    <p
      role="alert"
      className="text-sm text-danger"
    >
      {message.text}
    </p>
  );
}

type Shared = IncidentsProps & {
  incident: Incident;
  /** The incident as the API returned it after a change. */
  onChange: (incident: Incident) => void;
  /** The incident is no longer as shown here: fetch it again. */
  onStale: () => void;
  /**
   * What an AI suggestion the person chose to use puts in the form: they
   * check it and save it under their own name. Nothing is saved by using it.
   */
  draft?: { key: string; categoryId: string | null; harmLevel: HarmLevel | null } | null;
};

type Lists = {
  units: OrgUnit[];
  categories: IncidentCategory[];
  staff: AssignableUser[];
  staffProblem: boolean;
};

type Part = Shared & {
  message: Message | null | false;
  say: (message: Message | null) => void;
  /** Done: says so, and puts the drawer away. */
  done: (text: string) => void;
};

/**
 * What someone with triage rights over this incident can do with it now,
 * one move at a time in a drawer over the record (ui-refresh 5.4). The API
 * says what that is: `canRetriage` for the triage form, `moves` for the
 * status changes. Nothing here knows the rules.
 */
export function MoveDrawer({
  doing,
  onClose,
  units,
  categories,
  staff,
  staffProblem,
  onMarkDuplicate,
  ...shared
}: Shared & Lists & { doing: Doing; onClose: () => void; onMarkDuplicate?: (candidate: DuplicateCandidate) => void }) {
  const { incident, t } = shared;
  const [said, say] = useState<Message | null>(null);
  const toast = useToast();

  // Visited pages stay mounted: a refusal must not be waiting here when the
  // page is shown again.
  useLayoutEffect(() => () => say(null), []);

  const close = () => {
    say(null);
    onClose();
  };
  const done = (text: string) => {
    say(null);
    onClose();
    toast(text);
  };
  const move = doing && doing !== "triage" ? incident.moves.find((m) => moveKey(m) === doing) : undefined;
  const title =
    doing === "triage"
      ? incident.status === "new" ? t.triage.title : t.triage.retitle
      : move ? moveLabel(t, move) : t.actions.title;

  return (
    <Drawer open={doing !== null} onClose={close} title={title}>
      {/* Before deciding: other reports that may be of the same event. */}
      {doing === "triage" && incident.canRetriage && !incident.duplicateOf && (
        <div className="mb-5">
          <PossibleDuplicates lang={shared.lang} t={t} incidentId={incident.id} onMark={incident.canMarkDuplicate ? onMarkDuplicate : undefined} />
        </div>
      )}
      {doing === "triage" &&
        (incident.canRetriage ? (
          <TriageForm
            // Starts again from what is stored whenever the incident is
            // triaged or changes status, here or by someone else. A comment
            // does not raise the revision, so it leaves unsaved choices alone.
            key={`triage:${incident.revision}:${shared.draft?.key ?? ""}`}
            {...shared}
            units={units}
            categories={categories}
            staff={staff}
            staffProblem={staffProblem}
            message={said}
            say={say}
            done={done}
          />
        ) : (
          // Triage was refused because the incident has since moved on.
          <Note message={said} />
        ))}
      {doing !== null && doing !== "triage" &&
        (move ? (
          <StatusForm key={`status:${incident.revision}`} {...shared} move={move} message={said} say={say} done={done} onCancel={close} />
        ) : (
          // The move is no longer offered: the incident has moved on.
          <Note message={said} />
        ))}
    </Drawer>
  );
}

function TriageForm({
  lang,
  t,
  incident,
  onChange,
  onStale,
  units,
  categories,
  staff,
  staffProblem,
  message,
  say,
  done,
  draft,
}: Part & Lists) {
  const session = useSession();
  const router = useRouter();
  const [ownerUnitId, setOwnerUnitId] = useState(incident.ownerUnit?.id ?? "");
  const [harmLevel, setHarmLevel] = useState<HarmLevel>(draft?.harmLevel ?? incident.harmLevel);
  const [busy, setBusy] = useState(false);
  const inLang = (text: Localized) =>
    pick(text, lang, session.tenant.defaultLocale);
  const g = t.triage;

  // Triage rights come from where the incident happened or who owns it.
  // Handing it to a unit outside both ends this user's rights over it.
  const leavesScope =
    ownerUnitId !== "" &&
    !canIn(session, "incidents.triage", incident.orgUnit.id) &&
    !canIn(session, "incidents.triage", ownerUnitId);

  // The department it was handed to may have been switched off since. It is
  // shown, marked inactive, but cannot be saved again: a new one is needed.
  const { ownerUnit } = incident;
  const ownerOptions = unitOptions(
    units,
    (u) => inLang(u.name),
    ownerUnit && {
      id: ownerUnit.id,
      label: fill(g.ownerInactiveOption, { name: inLang(ownerUnit.name) }),
    },
  );
  const ownerInactive = ownerOptions.some(
    (o) => o.inactive && o.id === ownerUnitId,
  );

  const unitNames = new Map(units.map((u) => [u.id, inLang(u.name)]));
  // Whoever has it now stays in the list, so saving does not drop them.
  const people = [...staff];
  if (
    incident.assignedTo &&
    !people.some((p) => p.id === incident.assignedTo?.id)
  ) {
    people.unshift({ ...incident.assignedTo, orgUnitId: null });
  }
  const options = [...categories];
  if (!options.some((c) => c.id === incident.category.id)) {
    options.unshift({ ...incident.category, code: "" });
  }

  // A near miss or a hazard harmed nobody, so it has no harm level to set and
  // cannot be a sentinel event; the API refuses anything else.
  const noHarm = incident.type !== "incident";
  // Severe harm or a death: whether it is a sentinel event is asked, and
  // answered yes or no, rather than left to a box nobody ticked. A "yes"
  // already stored is the answer it starts from; a "no" is asked again.
  const askSentinel = harmLevel === "severe" || harmLevel === "death";

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const { isSentinel, categoryId, assignedTo } = readForm(e.currentTarget);
    setBusy(true);
    say(null);
    try {
      const result = await api<Incident | { handedOff: true }>(
        `/incidents/${incident.id}/triage`,
        {
          method: "POST",
          body: {
            harmLevel: noHarm ? "none" : harmLevel,
            isSentinel: noHarm
              ? false
              : isSentinel === (askSentinel ? "yes" : "on"),
            categoryId,
            ownerUnitId,
            assignedTo: assignedTo || null,
            // What this page was looking at: refused if it changed since.
            revision: incident.revision,
          },
        },
      );
      // Handed to a department this user cannot see: there is no incident
      // to show any more, so back to the list (the form warned of this),
      // which says where it went. In place of this page in the history:
      // back would only find the incident gone.
      if ("handedOff" in result) {
        const unit = units.find((u) => u.id === ownerUnitId);
        tellHandOff(
          unit ? { reference: incident.reference, unit: unit.name } : null,
        );
        setBusy(false);
        return router.replace(`/${lang}/incidents`);
      }
      onChange(result);
      done(g.saved);
    } catch (err) {
      if (isStale(err)) onStale();
      say({ kind: "error", text: explain(err, t.errors) });
    }
    setBusy(false);
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
        <p className="text-sm text-muted">{g.help}</p>
        {!noHarm && (
          <>
            {/* What the chosen level means, as the report form says it. */}
            <Field label={g.harmLevel} help={t.harmHelp[harmLevel]}>
              <select
                required
                value={harmLevel}
                onChange={(e) => setHarmLevel(e.target.value as HarmLevel)}
                className={inputClass}
              >
                {harmLevels.map((level) => (
                  <option key={level} value={level}>
                    {t.harm[level]}
                  </option>
                ))}
              </select>
            </Field>
            {askSentinel ? (
              <fieldset className="rounded-panel border border-line p-3 text-sm">
                <legend className="px-1 font-medium">{g.sentinelAsk}</legend>
                <p className="text-muted">{g.sentinelAskHelp}</p>
                <div className="mt-2 flex flex-wrap gap-x-6 gap-y-2">
                  {(["yes", "no"] as const).map((answer) => (
                    <label
                      key={answer}
                      className="flex min-h-9 items-center gap-2"
                    >
                      <input
                        type="radio"
                        name="isSentinel"
                        value={answer}
                        required
                        defaultChecked={answer === "yes" && incident.isSentinel}
                        className="size-4 accent-accent"
                      />
                      {t[answer]}
                    </label>
                  ))}
                </div>
              </fieldset>
            ) : (
              <label className="flex items-center gap-3 text-sm font-medium">
                <input
                  type="checkbox"
                  name="isSentinel"
                  defaultChecked={incident.isSentinel}
                  className="size-4 accent-accent"
                />
                {g.sentinel}
              </label>
            )}
          </>
        )}
        <Field label={g.category}>
          <select
            name="categoryId"
            required
            defaultValue={draft?.categoryId ?? incident.category.id}
            className={inputClass}
          >
            {options.map((c) => (
              <option key={c.id} value={c.id}>
                {inLang(c.name)}
              </option>
            ))}
          </select>
        </Field>
        <Field
          label={g.ownerUnit}
          help={ownerInactive ? g.ownerInactive : undefined}
        >
          <select
            // `required` does not refuse a disabled option, so this does.
            ref={(select) => {
              select?.setCustomValidity(ownerInactive ? g.ownerInactive : "");
            }}
            required
            value={ownerUnitId}
            onChange={(e) => setOwnerUnitId(e.target.value)}
            className={inputClass}
          >
            <option value="" disabled>
              {t.form.choose}
            </option>
            {ownerOptions.map((u) => (
              <option key={u.id} value={u.id} disabled={u.inactive}>
                {u.label}
              </option>
            ))}
          </select>
        </Field>
        {leavesScope && (
          <p role="status" className="text-sm text-danger">
            {g.leavesScope}
          </p>
        )}
        <Field
          label={g.assignee}
          help={staffProblem ? g.usersError : undefined}
        >
          <select
            name="assignedTo"
            defaultValue={incident.assignedTo?.id ?? ""}
            className={inputClass}
          >
            <option value="">{g.assigneeNone}</option>
            {people.map((p) => (
              <option key={p.id} value={p.id}>
                {/* An option holds no elements, so each name is isolated
                    with U+2068 … U+2069 to keep its own direction. */}
                {[inLang(p.name), p.orgUnitId && unitNames.get(p.orgUnitId)]
                  .filter(Boolean)
                  .map((part) => `\u2068${part}\u2069`)
                  .join(" · ")}
              </option>
            ))}
          </select>
        </Field>
        <Note message={message} />
        <div>
          <Button type="submit" disabled={busy}>
            {g.submit}
          </Button>
        </div>
    </form>
  );
}

/** One status change the API offers this user for this incident now. */
function StatusForm({
  lang,
  t,
  incident,
  onChange,
  onStale,
  message,
  say,
  done,
  move,
  onCancel,
}: Part & { move: StatusMove; onCancel: () => void }) {
  const [busy, setBusy] = useState(false);
  const a = t.actions;

  const noteLabel = (m: StatusMove) =>
    wordFor(a.note, m.kind, m.noteRequired ? a.note.required : a.note.optional);
  // What the move means, for the ones that are not said by their name.
  const help = (m: StatusMove) => wordFor(a.help, m.kind, "");
  // Why a closure was sent back, or its request withdrawn, is for the
  // people handling the incident; every other note is on the reporter's
  // timeline. (The API withholds them; this only says so beforehand.)
  const internalNote = (m: StatusMove) =>
    m.kind === "send_back" || m.kind === "withdraw";
  const noteHelp = (m: StatusMove) =>
    internalNote(m) ? a.noteHelpInternal : a.noteHelp;
  // A closure summary or a reason for not taking it forward may be read by
  // whoever holds the follow-up code of an anonymous report.
  const reader = whoReads(t, incident);
  // Its closing words go to the reporters of the reports joined to it too: said where they are written.
  const joinedReaders = (move.kind === "close" || move.kind === "request_sign_off") && (incident.duplicates?.length ?? 0) > 0 ? t.duplicates.closingHint : null;
  // Before asking for sign-off: who else could give it. Asking when nobody
  // can leaves the incident waiting, so that is said first.
  const others =
    move.kind === "request_sign_off" ? incident.signOff?.others : undefined;
  // Setting a report aside, or taking a request back, ends something.
  const ends = move.kind === "reject" || move.kind === "withdraw";

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const { note } = readForm(e.currentTarget);
    setBusy(true);
    say(null);
    try {
      const result = await api<Incident>(`/incidents/${incident.id}/status`, {
        method: "POST",
        body: {
          to: move.to,
          // Two moves can lead to the same status: this says which is meant.
          kind: move.kind,
          note: note || null,
          // The version of the incident this page shows. Always sent: a
          // change decided on a stale page is refused, and a move marked
          // `revisionRequired` (a sign-off) is not taken at all without it.
          revision: incident.revision,
        },
      });
      onChange(result);
      done(a.done);
    } catch (err) {
      if (isStale(err)) onStale();
      say({ kind: "error", text: explain(err, t.errors) });
    }
    setBusy(false);
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      {(help(move) || move.revisionRequired || others !== undefined) && (
        <div>
          {help(move) && <p className="text-sm text-muted">{help(move)}</p>}
          {/* What the decision covers, where the API insists on being
              told which version of the incident it was taken on. */}
          {move.revisionRequired && (
            <p className="mt-1 text-sm text-muted">{a.revisionHelp}</p>
          )}
          {others !== undefined &&
            (others === 0 ? (
              <p
                role="alert"
                className="mt-2 rounded-control bg-danger-soft px-3 py-2 text-sm text-danger"
              >
                {t.signOff.nobodyBefore}
              </p>
            ) : (
              <p className="mt-1 text-sm">
                {fill(t.signOff.othersBefore, {
                  count: numberFormat(lang).format(others),
                })}
              </p>
            ))}
        </div>
      )}
      <Field
        label={noteLabel(move)}
        help={
          [noteHelp(move), reader && !internalNote(move) ? reader : null, joinedReaders].filter(Boolean).join(" ")
        }
      >
        <textarea
          name="note"
          rows={4}
          maxLength={2000}
          required={move.noteRequired}
          dir="auto"
          className={textareaClass}
        />
      </Field>
      <Note message={message} />
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant={ends ? "danger" : "primary"} busy={busy}>
          {a.confirm}
        </Button>
        <Button variant="secondary" disabled={busy} onClick={onCancel}>
          {a.cancel}
        </Button>
      </div>
    </form>
  );
}
