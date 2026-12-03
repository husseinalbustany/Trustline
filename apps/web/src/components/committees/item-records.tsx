"use client";

import { Lock, X } from "lucide-react";
import Link from "next/link";
import { useState, type KeyboardEvent } from "react";
import { FormDialog } from "@/components/actions/parts";
import { useSession } from "@/components/shell/session";
import { hasModule } from "@/components/shell/subscription";
import { Banner } from "@/components/ui/banner";
import { Button } from "@/components/ui/button";
import { Field, inputClass } from "@/components/ui/field";
import { api, codeOf, detailsOf } from "@/lib/api";
import { MAX_ITEM_RECORDS, recordTypes, type CommitteesText, type ItemRecord, type MinuteItem, type RecordType } from "@/lib/committees";
import { fill, numberFormat } from "@/lib/format";
import type { Session } from "@/lib/identity";
import type { Localized } from "@/lib/localized";
import { useInLang } from "./parts";

/** Where each kind of record opens. */
const recordPath = { incident: "incidents", investigation: "investigations", risk: "risks" } as const satisfies Record<RecordType, string>;

/** The kinds of record the client has: each belongs to its own module. */
export const recordTypesOn = (session: Session) => recordTypes.filter((type) => hasModule(session, recordPath[type]));

const quietIcon =
  "inline-flex size-7 shrink-0 items-center justify-center rounded-full text-muted hover:bg-hover hover:text-foreground [@media(pointer:coarse)]:size-9";

/**
 * One record named on an item, by its reference: a link when the reader
 * may open it, plain text otherwise (the API then sends no id).
 */
export function RecordReference({ lang, t, record }: { lang: string; t: CommitteesText; record: ItemRecord }) {
  if (record.canOpen && record.id) {
    return (
      <Link href={`/${lang}/${recordPath[record.type]}/${record.id}`} className="font-medium text-accent-text hover:underline" title={t.records.types[record.type]}>
        <bdi dir="ltr">{record.reference}</bdi>
      </Link>
    );
  }
  return (
    <span title={t.records.cannotOpen}>
      <bdi dir="ltr" className="font-medium">
        {record.reference}
      </bdi>
      <span className="sr-only"> {t.records.cannotOpen}</span>
    </span>
  );
}

/** The records an item discussed, in the read view. */
export function ItemRecordsList({ lang, t, records }: { lang: string; t: CommitteesText; records: ItemRecord[] }) {
  return (
    <ul className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-sm">
      {records.map((r) => (
        <li key={`${r.type}-${r.reference}`}>
          <RecordReference lang={lang} t={t} record={r} />
        </li>
      ))}
    </ul>
  );
}

type Found = { type: RecordType; id: string; reference: string; label: string };
type Lookup = { state: "idle" | "finding" | "failed" } | { state: "done"; reference: string; found: Found[] };

/**
 * Names the records an item discussed: found by reference through the
 * lists the reader already may read, up to ten, and saved as one list
 * (the API replaces the item's whole list each time).
 */
export function ItemRecordsDialog({
  lang,
  t,
  item,
  onClose,
  onSave,
  explain,
}: {
  lang: string;
  t: CommitteesText;
  /** The item whose records are being named; null when closed. */
  item: MinuteItem | null;
  onClose: () => void;
  onSave: (item: MinuteItem, records: { type: RecordType; id: string }[]) => Promise<void>;
  explain: (err: unknown) => string;
}) {
  const session = useSession();
  const inLang = useInLang(lang);
  const n = numberFormat(lang);
  const types = recordTypesOn(session);
  const [picked, setPicked] = useState<ItemRecord[]>(item?.records ?? []);
  const [type, setType] = useState<RecordType>(types[0] ?? "incident");
  const [typed, setTyped] = useState("");
  const [lookup, setLookup] = useState<Lookup>({ state: "idle" });
  const r = t.records;

  // A record already named that the reader cannot open has no id: the API keeps it in its place,
  // whatever is sent, so only those with an id are sent. It still counts towards the ten.
  // Kept whatever is sent, except one whose module is off (security review 32), which this
  // preparer may take off. With its id it is sent like any other and kept; without one (an API
  // from before that change) any save takes it off, and the warning below says so.
  const kept = picked.filter((p) => !p.id && !p.removable);
  const goes = picked.filter((p) => !p.id && p.removable);
  const sendable = picked.filter((p): p is ItemRecord & { id: string } => !!p.id);
  const full = picked.length >= MAX_ITEM_RECORDS;

  async function find() {
    const reference = typed.trim().toUpperCase();
    if (!reference) return;
    setLookup({ state: "finding" });
    const q = encodeURIComponent(reference);
    try {
      let found: Found[];
      if (type === "incident") {
        const list = await api<{ items: { id: string; reference: string; category?: { name: Localized } | null }[] }>(`/incidents?reference=${q}&page=1&pageSize=5`);
        found = list.items.map((x) => ({ type, id: x.id, reference: x.reference, label: inLang(x.category?.name) }));
      } else if (type === "investigation") {
        const list = await api<{ items: { id: string; reference: string; title: Localized }[] }>(`/investigations?reference=${q}`);
        found = list.items.slice(0, 5).map((x) => ({ type, id: x.id, reference: x.reference, label: inLang(x.title) }));
      } else {
        const list = await api<{ items: { id: string; reference: string; title: Localized }[] }>(`/risks?q=${q}&pageSize=5`);
        found = list.items.map((x) => ({ type, id: x.id, reference: x.reference, label: inLang(x.title) }));
      }
      setLookup({ state: "done", reference, found });
    } catch {
      setLookup({ state: "failed" });
    }
  }

  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    // Enter looks the reference up; it does not save the list.
    if (e.key === "Enter") {
      e.preventDefault();
      void find();
    }
  };

  /** What the API refused, with the record or the limit it names. */
  const explainHere = (err: unknown) => {
    const code = codeOf(err);
    const details = detailsOf(err);
    if (code === "unknown_record") {
      const named = picked.find((p) => p.id && p.id === details.id);
      return named ? fill(r.unknownNamed, { reference: named.reference }) : explain(err);
    }
    if (code === "too_many_records") return fill(r.tooMany, { max: n.format(typeof details.max === "number" ? details.max : MAX_ITEM_RECORDS) });
    return explain(err);
  };

  const has = (f: Found) => picked.some((p) => p.type === f.type && p.id === f.id);

  return (
    <FormDialog
      open={!!item}
      onClose={onClose}
      title={r.title}
      intro={fill(r.intro, { max: n.format(MAX_ITEM_RECORDS) })}
      confirm={t.save}
      busyLabel={t.saving}
      wide
      explain={explainHere}
      done={r.saved}
      onSubmit={() => (item ? onSave(item, sendable.map(({ type, id }) => ({ type, id }))) : Promise.resolve())}
    >
      {/* As on an investigation's notes and the item itself (quality review 8). */}
      <Banner tone="info">{t.items.noNames}</Banner>

      <section aria-label={r.chosen}>
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="text-sm font-medium">{r.chosen}</h3>
          <span className="text-meta text-muted">{fill(r.count, { n: n.format(picked.length), max: n.format(MAX_ITEM_RECORDS) })}</span>
        </div>
        {picked.length === 0 ? (
          <p className="mt-1 text-sm text-muted">{r.none}</p>
        ) : (
          <ul className="mt-2 flex flex-wrap gap-2">
            {picked.map((p) => (
              <li key={`${p.type}-${p.id ?? p.reference}`} className="inline-flex items-center gap-1 rounded-full border border-line-strong bg-sunken py-0.5 ps-3 pe-0.5 text-sm">
                <span className="text-meta text-muted">{r.types[p.type]}</span>
                <bdi dir="ltr" className="font-medium">
                  {p.reference}
                </bdi>
                {p.id || p.removable ? (
                  <button type="button" className={quietIcon} aria-label={fill(r.remove, { reference: p.reference })} title={fill(r.remove, { reference: p.reference })} onClick={() => setPicked((all) => all.filter((x) => x !== p))}>
                    <X className="size-4" aria-hidden />
                  </button>
                ) : (
                  // Fixed: it stays on the item, and says why there is no way to take it off.
                  <span className={`${quietIcon} hover:bg-transparent hover:text-muted`} title={r.cannotOpen}>
                    <Lock className="size-3.5" aria-hidden />
                    <span className="sr-only">{r.cannotOpen}</span>
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
        {kept.length > 0 && <p className="mt-2 text-meta text-muted">{r.kept}</p>}
        {goes.length > 0 && (
          <Banner tone="warn" className="mt-3">
            {fill(r.moduleOff, { references: new Intl.ListFormat(lang, { type: "unit", style: "short" }).format(goes.map((p) => p.reference)) })}
          </Banner>
        )}
      </section>

      {full ? (
        <p className="text-sm text-muted">{fill(r.full, { max: n.format(MAX_ITEM_RECORDS) })}</p>
      ) : (
        <div className="flex flex-col gap-3">
          <div className="grid gap-3 sm:grid-cols-[minmax(0,12rem)_minmax(0,1fr)_auto] sm:items-end">
            <Field label={r.type}>
              <select
                value={type}
                onChange={(e) => {
                  setType(e.target.value as RecordType);
                  setLookup({ state: "idle" });
                }}
                className={inputClass}
              >
                {types.map((x) => (
                  <option key={x} value={x}>
                    {r.types[x]}
                  </option>
                ))}
              </select>
            </Field>
            <Field label={r.reference}>
              <input
                type="text"
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
                onKeyDown={onKey}
                dir="ltr"
                autoComplete="off"
                spellCheck={false}
                maxLength={40}
                className={`${inputClass} font-mono uppercase`}
              />
            </Field>
            <Button variant="secondary" onClick={() => void find()} busy={lookup.state === "finding"} disabled={!typed.trim()}>
              {lookup.state === "finding" ? r.finding : r.find}
            </Button>
          </div>
          <p className="text-meta text-muted">{r.referenceHelp}</p>

          <div aria-live="polite">
            {lookup.state === "failed" && <p className="text-sm text-danger">{r.lookupFailed}</p>}
            {lookup.state === "done" &&
              (lookup.found.length === 0 ? (
                <p className="text-sm text-muted">{fill(r.noMatch, { reference: lookup.reference })}</p>
              ) : (
                <div>
                  <h3 className="text-meta text-muted">{r.results}</h3>
                  <ul className="mt-1 rounded-control border border-line">
                    {lookup.found.map((f) => (
                      <li key={f.id} className="flex items-center justify-between gap-3 border-b border-line px-3 py-2 last:border-b-0">
                        <span className="min-w-0 text-sm">
                          <bdi dir="ltr" className="font-medium">
                            {f.reference}
                          </bdi>
                          {f.label && (
                            <span className="block truncate text-meta text-muted">
                              <bdi>{f.label}</bdi>
                            </span>
                          )}
                        </span>
                        {has(f) ? (
                          <span className="shrink-0 text-meta text-muted">{r.already}</span>
                        ) : (
                          <Button
                            variant="quiet"
                            size="sm"
                            aria-label={fill(r.pickLabel, { reference: f.reference })}
                            onClick={() => setPicked((all) => [...all, { type: f.type, id: f.id, reference: f.reference, canOpen: true }])}
                          >
                            {r.pick}
                          </Button>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
          </div>
        </div>
      )}
    </FormDialog>
  );
}
