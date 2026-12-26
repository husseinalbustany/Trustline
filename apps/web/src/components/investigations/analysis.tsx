"use client";

import { Plus } from "lucide-react";
import { useState, type CSSProperties, type ReactNode } from "react";
import { FormDialog, areaClass, localizedIn } from "@/components/actions/parts";
import { Story } from "@/components/now/story";
import { Banner } from "@/components/ui/banner";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/dialog";
import { Field, inputClass } from "@/components/ui/field";
import { LocalizedField } from "@/components/ui/localized-field";
import { Menu } from "@/components/ui/menu";
import { EmptyState, Panel } from "@/components/ui/panel";
import { Tag } from "@/components/ui/tag";
import { useUiWords } from "@/components/ui/words";
import { hasLocale, localeNames } from "@/i18n/config";
import { fill, numberFormat } from "@/lib/format";
import { noteKinds, timelineSources, type Analysis, type Chain, type InvestigationsText, type Note, type TimelineEntry } from "@/lib/investigations";
import type { Localized } from "@/lib/localized";
import { todayIn } from "@/lib/policies";
import { momentOf, wallClock } from "@/lib/time-zone";

/** What every part of an investigation's page reads. */
export type Ctx = {
  lang: string;
  t: InvestigationsText;
  id: string;
  locales: string[];
  defaultLocale: string;
  timeZone: string;
  inLang: (text: Localized | null | undefined) => string;
  day: (day: string | null | undefined) => string | null;
  moment: (iso: string | null | undefined) => string;
  explain: (err: unknown) => string;
  /** Sends a change under this investigation, then reads the page again. */
  write: <T = unknown>(path: string, method: string, body?: Record<string, unknown>) => Promise<T>;
  toast: (text: string) => void;
};

/**
 * A label and something a person typed, as the dictionary's pattern joins
 * them ("{label}: {value}"), with the typed text in its own `<bdi>`: an
 * English value ending in a full stop then keeps its order on an Arabic page.
 */
export function Labelled({ pattern, label, value }: { pattern: string; label: string; value: string }) {
  const [before, after = ""] = pattern.replace("{label}", label).split("{value}");
  return (
    <>
      {before}
      <bdi>{value}</bdi>
      {after}
    </>
  );
}

/** A section's "add" button, in its panel's title. */
export const AddButton = ({ onClick, children }: { onClick: () => void; children: ReactNode }) => (
  <Button variant="secondary" size="sm" onClick={onClick}>
    <Plus className="size-4" aria-hidden />
    {children}
  </Button>
);

/** Asks before an entry is removed; the entry's own revision goes with it. */
export function RemoveEntry({ c, target, onClose }: { c: Ctx; target: { path: string; revision: number; label: string } | null; onClose: () => void }) {
  return (
    <ConfirmDialog
      open={!!target}
      onClose={onClose}
      title={c.t.remove}
      confirm={c.t.remove}
      busyLabel={c.t.removing}
      danger
      explain={c.explain}
      onConfirm={async () => {
        if (!target) return;
        await c.write(`${target.path}?revision=${target.revision}`, "DELETE");
        c.toast(c.t.removed);
      }}
    >
      <p dir="auto" className="break-words">
        {target?.label}
      </p>
    </ConfirmDialog>
  );
}

const who = (c: Ctx, by: { name: Localized | null } | null, at: string) => fill(c.t.writtenBy, { name: c.inLang(by?.name) || c.t.someone, date: c.moment(at) });

/** When each thing happened, in order, and where the team learnt it. */
export function Timeline({ c, analysis }: { c: Ctx; analysis: Analysis }) {
  const ui = useUiWords();
  const w = c.t.timeline;
  const [form, setForm] = useState<{ entry: TimelineEntry | null } | null>(null);
  const [removing, setRemoving] = useState<TimelineEntry | null>(null);
  const entry = form?.entry ?? null;
  const wall = entry?.precision === "minute" && entry.at ? wallClock(new Date(entry.at), c.timeZone) : null;
  const when = (e: TimelineEntry) => (e.precision === "minute" ? c.moment(e.at) : (c.day(e.on ?? e.at?.slice(0, 10)) ?? ""));
  return (
    <Panel title={w.title} actions={analysis.canWrite && <AddButton onClick={() => setForm({ entry: null })}>{w.add}</AddButton>}>
      {analysis.timeline.length === 0 ? (
        <EmptyState>{w.empty}</EmptyState>
      ) : (
        <Story
          lang={c.lang}
          stops={analysis.timeline.map((e) => ({
            id: e.id,
            // Only between two moments known to the minute can the time between be said.
            at: e.precision === "minute" ? e.at : null,
            children: (
            <div className="flex items-start gap-2">
              <div className="min-w-0 flex-1">
                <p className="text-meta font-medium text-muted">{when(e)}</p>
                <p className="text-sm break-words whitespace-pre-wrap">
                  <bdi>{c.inLang(e.text)}</bdi>
                </p>
                <p className="mt-0.5 flex flex-wrap items-center gap-2 text-meta text-muted">
                  <Tag>{w.sources[e.source]}</Tag>
                  {who(c, e.writtenBy, e.writtenAt)}
                </p>
              </div>
              {analysis.canWrite && (
                <Menu
                  label={fill(c.t.labelled, { label: ui?.moreActions ?? "", value: when(e) })}
                  items={[
                    { key: "edit", label: c.t.edit, onSelect: () => setForm({ entry: e }) },
                    { key: "remove", label: c.t.remove, danger: true, onSelect: () => setRemoving(e) },
                  ]}
                />
              )}
            </div>
            ),
          }))}
        />
      )}
      <FormDialog
        open={!!form}
        onClose={() => setForm(null)}
        title={entry ? w.editTitle : w.addTitle}
        confirm={c.t.save}
        busyLabel={c.t.saving}
        wide
        explain={c.explain}
        done={c.t.saved}
        onSubmit={async (data) => {
          const on = String(data.on);
          const at = data.time ? momentOf(`${on}T${data.time}`, c.timeZone) : null;
          const body = { moment: at ? { precision: "minute", at: at.toISOString() } : { precision: "day", on }, text: localizedIn(data.text) ?? {}, source: data.source };
          await (entry ? c.write(`/timeline/${entry.id}`, "PATCH", { ...body, revision: entry.revision }) : c.write("/timeline", "POST", body));
        }}
      >
        <div className="grid gap-5 sm:grid-cols-2">
          <Field label={w.day}>
            <input type="date" name="on" required max={todayIn(c.timeZone)} defaultValue={wall?.slice(0, 10) ?? entry?.on ?? ""} dir="ltr" className={inputClass} />
          </Field>
          <Field label={w.time} help={w.timeHelp} optional>
            <input type="time" name="time" defaultValue={wall?.slice(11) ?? ""} dir="ltr" className={inputClass} />
          </Field>
        </div>
        <Banner tone="info">{c.t.noNames}</Banner>
        <LocalizedField label={w.text} name="text" locales={c.locales} required={c.defaultLocale} multiline maxLength={2000} value={entry?.text} />
        <Field label={w.source}>
          <select name="source" required defaultValue={entry?.source ?? ""} className={inputClass}>
            <option value="" disabled>
              {c.t.choose}
            </option>
            {timelineSources.map((s) => (
              <option key={s} value={s}>
                {w.sources[s]}
              </option>
            ))}
          </select>
        </Field>
      </FormDialog>
      <RemoveEntry c={c} target={removing && { path: `/timeline/${removing.id}`, revision: removing.revision, label: c.inLang(removing.text) }} onClose={() => setRemoving(null)} />
    </Panel>
  );
}

/**
 * Interviews, evidence, observations and meetings: for the team and the
 * managers only. Each is written in one language; a correction keeps its
 * reason. The form warns against naming people (just culture).
 */
export function Notes({ c, analysis }: { c: Ctx; analysis: Analysis }) {
  const w = c.t.notes;
  const [adding, setAdding] = useState(false);
  const [correcting, setCorrecting] = useState<Note | null>(null);
  const notes = analysis.notes;
  const languageOf = (note: Note) => Object.keys(note.text)[0] ?? c.defaultLocale;
  return (
    <Panel title={w.title} actions={analysis.canWrite && notes && <AddButton onClick={() => setAdding(true)}>{w.add}</AddButton>}>
      {!notes ? (
        <EmptyState>{w.hidden}</EmptyState>
      ) : (
        <>
          <p className="border-b border-line px-4 py-2 text-meta text-muted lg:px-5">{w.help}</p>
          {notes.length === 0 ? (
            <EmptyState>{w.empty}</EmptyState>
          ) : (
            <ul>
              {notes.map((note) => (
                <li key={note.id} className="flex items-start gap-2 border-b border-line px-4 py-3 last:border-b-0 lg:px-5">
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-center gap-2 text-meta text-muted">
                      <Tag>{w.kinds[note.kind]}</Tag>
                      {who(c, note.writtenBy, note.writtenAt)}
                    </p>
                    <p lang={languageOf(note)} dir="auto" className="mt-1 text-sm break-words whitespace-pre-wrap">
                      {note.text[languageOf(note)]}
                    </p>
                    {note.evidenceReference && (
                      <p className="mt-1 text-meta text-muted">
                        <Labelled pattern={c.t.labelled} label={w.evidence} value={note.evidenceReference} />
                      </p>
                    )}
                    {note.correctedAt && (
                      <p className="mt-1 text-meta text-muted">
                        {fill(w.corrected, { name: c.inLang(note.correctedBy?.name) || c.t.someone, date: c.moment(note.correctedAt) })}
                        {note.correctionReason && (
                          <>
                            {" "}
                            <Labelled pattern={c.t.labelled} label={w.correctionReason} value={note.correctionReason} />
                          </>
                        )}
                      </p>
                    )}
                  </div>
                  {analysis.canWrite && (
                    <Button variant="quiet" size="sm" onClick={() => setCorrecting(note)}>
                      {w.correct}
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      <FormDialog
        open={adding}
        onClose={() => setAdding(false)}
        title={w.addTitle}
        confirm={c.t.save}
        busyLabel={c.t.saving}
        wide
        explain={c.explain}
        done={c.t.saved}
        onSubmit={(data) =>
          c.write("/notes", "POST", {
            kind: data.kind,
            text: { [String(data.language)]: data.text },
            evidenceReference: String(data.evidenceReference ?? "").trim() || null,
          })
        }
      >
        <Banner tone="info">{w.justCulture}</Banner>
        <div className="grid gap-5 sm:grid-cols-2">
          <Field label={w.kind}>
            <select name="kind" required defaultValue="" className={inputClass}>
              <option value="" disabled>
                {c.t.choose}
              </option>
              {noteKinds.map((k) => (
                <option key={k} value={k}>
                  {w.kinds[k]}
                </option>
              ))}
            </select>
          </Field>
          {c.locales.length > 1 && (
            <Field label={w.language}>
              <select name="language" defaultValue={c.locales.includes(c.lang) ? c.lang : c.defaultLocale} className={inputClass}>
                {c.locales.map((l) => (
                  <option key={l} value={l} lang={l}>
                    {hasLocale(l) ? localeNames[l] : l}
                  </option>
                ))}
              </select>
            </Field>
          )}
        </div>
        {c.locales.length < 2 && <input type="hidden" name="language" value={c.defaultLocale} />}
        <Field label={w.text}>
          <textarea name="text" required rows={6} maxLength={10000} dir="auto" className={areaClass} />
        </Field>
        <Field label={w.evidence} help={w.evidenceHelp} optional>
          <input name="evidenceReference" maxLength={500} dir="auto" className={inputClass} />
        </Field>
      </FormDialog>
      <FormDialog
        open={!!correcting}
        onClose={() => setCorrecting(null)}
        title={w.correctTitle}
        confirm={c.t.save}
        busyLabel={c.t.saving}
        wide
        explain={c.explain}
        done={c.t.saved}
        onSubmit={async (data) => {
          if (!correcting) return;
          await c.write(`/notes/${correcting.id}`, "PATCH", {
            text: { [languageOf(correcting)]: data.text },
            evidenceReference: String(data.evidenceReference ?? "").trim() || null,
            reason: data.reason,
            revision: correcting.revision,
          });
        }}
      >
        <Banner tone="info">{w.justCulture}</Banner>
        <Field label={w.text}>
          <textarea name="text" required rows={6} maxLength={10000} dir="auto" lang={correcting ? languageOf(correcting) : undefined} defaultValue={correcting ? correcting.text[languageOf(correcting)] : ""} className={areaClass} />
        </Field>
        <Field label={w.evidence} help={w.evidenceHelp} optional>
          <input name="evidenceReference" maxLength={500} dir="auto" defaultValue={correcting?.evidenceReference ?? ""} className={inputClass} />
        </Field>
        <Field label={w.reason}>
          <textarea name="reason" required rows={2} maxLength={2000} dir="auto" className={areaClass} />
        </Field>
      </FormDialog>
    </Panel>
  );
}

/**
 * 5 Whys: a problem and up to seven answers in order. The last answer of a
 * chain is offered as a root cause (decision 10): one press makes it one.
 */
export function Whys({ c, analysis }: { c: Ctx; analysis: Analysis }) {
  const w = c.t.whys;
  const [form, setForm] = useState<{ chain: Chain | null } | null>(null);
  const [removing, setRemoving] = useState<Chain | null>(null);
  const [refused, setRefused] = useState<string | null>(null);
  const chain = form?.chain ?? null;
  const asRoot = (ch: Chain) =>
    c
      .write("/causes", "POST", { text: ch.whys[ch.whys.length - 1], chainId: ch.id, classification: "root" })
      .then(() => {
        setRefused(null);
        c.toast(w.asRootDone);
      })
      .catch((err) => setRefused(c.explain(err)));
  return (
    <Panel title={w.title} actions={analysis.canWrite && <AddButton onClick={() => setForm({ chain: null })}>{w.add}</AddButton>}>
      {refused && (
        <Banner tone="danger" className="m-4">
          <p role="alert">{refused}</p>
        </Banner>
      )}
      {analysis.chains.length === 0 ? (
        <EmptyState>{w.empty}</EmptyState>
      ) : (
        <ul>
          {analysis.chains.map((ch) => {
            const made = analysis.causes.some((cause) => cause.chainId === ch.id && cause.classification === "root");
            return (
              <li key={ch.id} className="flex items-start gap-2 border-b border-line px-4 py-4 last:border-b-0 lg:px-5">
                <div className="min-w-0 flex-1">
                  <p className="text-meta text-muted">{w.problem}</p>
                  <p className="text-base font-semibold break-words">
                    <bdi>{c.inLang(ch.problem)}</bdi>
                  </p>
                  <ol className="whys">
                    {ch.whys.map((why, i) => (
                      <li key={i} style={{ "--n": i } as CSSProperties}>
                        <span aria-hidden className="why-at">{numberFormat(c.lang).format(i + 1)}</span>
                        <p className="why-said self-center text-sm break-words">
                          <span className="sr-only">{fill(w.why, { n: i + 1 })} </span>
                          <bdi>{c.inLang(why)}</bdi>
                        </p>
                      </li>
                    ))}
                  </ol>
                  {made ? (
                    <p className="mt-2">
                      <Tag>{c.t.fishbone.classes.root}</Tag>
                    </p>
                  ) : (
                    analysis.canWrite && (
                      <Button variant="secondary" size="sm" className="mt-3" onClick={() => void asRoot(ch)}>
                        {w.asRoot}
                      </Button>
                    )
                  )}
                </div>
                {analysis.canWrite && (
                  <Menu
                    label={c.inLang(ch.problem)}
                    items={[
                      { key: "edit", label: c.t.edit, onSelect: () => setForm({ chain: ch }) },
                      { key: "remove", label: c.t.remove, danger: true, onSelect: () => setRemoving(ch) },
                    ]}
                  />
                )}
              </li>
            );
          })}
        </ul>
      )}
      <FormDialog
        open={!!form}
        onClose={() => setForm(null)}
        title={chain ? w.editTitle : w.addTitle}
        intro={w.whyHelp}
        confirm={c.t.save}
        busyLabel={c.t.saving}
        wide
        explain={c.explain}
        done={c.t.saved}
        onSubmit={async (data) => {
          const whys = Array.from({ length: 7 }, (_, i) => localizedIn(data[`why${i}`])).filter((x): x is Localized => !!x);
          const body = { problem: localizedIn(data.problem) ?? {}, whys };
          await (chain ? c.write(`/whys/${chain.id}`, "PATCH", { ...body, revision: chain.revision }) : c.write("/whys", "POST", body));
        }}
      >
        <Banner tone="info">{c.t.noNames}</Banner>
        <LocalizedField label={w.problem} name="problem" locales={c.locales} required={c.defaultLocale} multiline maxLength={1000} value={chain?.problem} />
        {Array.from({ length: 7 }, (_, i) => (
          <LocalizedField
            key={i}
            label={fill(w.why, { n: i + 1 })}
            name={`why${i}`}
            locales={c.locales}
            required={i === 0 ? c.defaultLocale : undefined}
            maxLength={1000}
            value={chain?.whys[i]}
          />
        ))}
      </FormDialog>
      <RemoveEntry c={c} target={removing && { path: `/whys/${removing.id}`, revision: removing.revision, label: c.inLang(removing.problem) }} onClose={() => setRemoving(null)} />
    </Panel>
  );
}
