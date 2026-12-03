"use client";

import { ArrowRight, CornerDownLeft, FileSearch, Search } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { navItems, type NavItemKey } from "@/config/navigation";
import { moduleOn } from "@/config/modules";
import { api } from "@/lib/api";
import { findMeeting } from "@/lib/committees";
import { findInvestigation } from "@/lib/investigations";
import { fill, typedText } from "@/lib/format";

export type PaletteLabels = {
  open: string;
  placeholder: string;
  hint: string;
  pages: string;
  actions: string;
  records: string;
  openRecord: string;
  notFound: string;
  looking: string;
  none: string;
  close: string;
  myPreferences: string;
  notificationsPage: string;
  reportIncident: string;
  newRisk: string;
};

type Entry = { id: string; group: "actions" | "pages" | "records"; text: string; run: () => void | Promise<void> };

/** A record's reference: letters, a year and a number, or a document number. */
const REFERENCE = /^([A-Z]{2,4})-\d{4}-\d{3,6}$/i;
/** The prefixes the palette knows how to look up (security review 27, L7). */
const KNOWN = new Set(["INC", "INV", "RSK", "ACT", "CMT", "TRS", "RPT", "CRT"]);
const DOCUMENT = /^[A-Z0-9]+(-[A-Z0-9]+)+$/i;

/**
 * What is typed and what is listed, folded alike: no case, no diacritics
 * (French accents, Arabic short vowels and tatweel), and the Arabic letter
 * forms people type interchangeably (أ إ آ ا, ة ه, ى ي).
 */
const fold = (text: string) =>
  text
    .normalize("NFD")
    .replace(/[\u0300-\u036f\u064b-\u065f\u0670\u0640]/g, "")
    .replace(/[\u0622\u0623\u0625\u0671]/g, "\u0627")
    .replace(/\u0629/g, "\u0647")
    .replace(/\u0649/g, "\u064a")
    .toLocaleLowerCase();

/**
 * The command palette (ui-refresh 5.1), opened with Ctrl+K or ⌘K or from the
 * search field: go to any page the person may see, run a page's main
 * action, or open a record by its reference. The API still decides whether
 * a record may be read; this only finds the way to it.
 */
export function CommandPalette({
  lang,
  labels,
  itemLabels,
  permissions,
  modules,
  canReport,
  canAddRisk,
  open,
  onClose,
}: {
  lang: string;
  labels: PaletteLabels;
  itemLabels: Record<NavItemKey, string>;
  permissions: string[];
  modules: string[];
  canReport: boolean;
  canAddRisk: boolean;
  open: boolean;
  onClose: () => void;
}) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const opener = useRef<Element | null>(null);
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const [note, setNote] = useState<string | null>(null);
  const list = useId();
  const [documentPrefixes, setDocumentPrefixes] = useState<string[]>([]);
  const askedTypes = useRef(false);
  useEffect(() => {
    if (!open || askedTypes.current || !moduleOn(modules, "policies")) return;
    askedTypes.current = true;
    api<{ numberPrefix: string | null }[]>("/policies/types").then(
      (types) => setDocumentPrefixes(types.map((t) => t.numberPrefix).filter((p): p is string => !!p)),
      () => {},
    );
  }, [open, modules]);

  useEffect(() => {
    const d = dialog.current;
    if (!d) return;
    if (open && !d.open) {
      opener.current = document.activeElement;
      d.showModal();
      input.current?.focus();
    } else if (!open && d.open) {
      d.close();
    }
  }, [open]);

  const go = (path: string) => {
    onClose();
    router.push(`/${lang}${path}`);
  };

  /** Finds the record behind a reference, in the lists the person may read. */
  async function openReference(ref: string) {
    const upper = ref.toUpperCase();
    const prefix = REFERENCE.exec(upper)?.[1];
    setNote(labels.looking);
    try {
      if (prefix === "CRT") return go(`/training/certificates/${upper}`);
      if (prefix === "INC") {
        const r = await api<{ items: { id: string; reference: string }[] }>(`/incidents?reference=${encodeURIComponent(upper)}&page=1&pageSize=5`);
        const hit = r.items.find((x) => x.reference.toUpperCase() === upper);
        if (hit) return go(`/incidents/${hit.id}`);
      } else if (prefix === "RSK") {
        const r = await api<{ items: { id: string; reference: string }[] }>(`/risks?q=${encodeURIComponent(upper)}&pageSize=5`);
        const hit = r.items.find((x) => x.reference.toUpperCase() === upper);
        if (hit) return go(`/risks/${hit.id}`);
      } else if (prefix === "ACT") {
        const r = await api<{ items: { id: string; reference: string; sourceType: string; source: { type: string; id: string } | null }[] }>(
          `/actions?reference=${encodeURIComponent(upper)}`,
        );
        const hit = r.items.find((x) => x.reference.toUpperCase() === upper);
        // The tracker has a page for every action, whatever its source.
        if (hit) return go(`/actions/${hit.id}`);
      } else if (prefix === "TRS") {
        const r = await api<{ items: { id: string; reference: string }[] }>(`/training/sessions?pageSize=100`);
        const hit = r.items.find((x) => x.reference.toUpperCase() === upper);
        if (hit) return go(`/training/sessions/${hit.id}`);
      } else if (prefix === "RPT") {
        const r = await api<{ items: { id: string; number: string }[] }>(`/reports/packs?page=1&pageSize=100`);
        const hit = r.items.find((x) => x.number.toUpperCase() === upper);
        if (hit) return go(`/reports/packs/${hit.id}`);
      } else if (prefix === "CMT") {
        const meetingId = await findMeeting(upper);
        if (meetingId) return go(`/committees/meetings/${meetingId}`);
      } else if (prefix === "INV") {
        const investigationId = await findInvestigation(upper);
        if (investigationId) return go(`/investigations/${investigationId}`);
      } else {
        const r = await api<{ items: { id: string; number: string | null }[] }>(`/policies/documents?q=${encodeURIComponent(ref)}&pageSize=10`);
        const hit = r.items.find((x) => x.number?.toUpperCase() === upper);
        if (hit) return go(`/policies/${hit.id}`);
      }
    } catch {
      // Not readable, or not there: said the same way below.
    }
    setNote(fill(labels.notFound, { reference: upper }));
  }

  const entries = useMemo<Entry[]>(() => {
    const q = fold(typedText(query));
    const out: Entry[] = [];
    const typed = typedText(query);
    const known = KNOWN.has(REFERENCE.exec(typed.toUpperCase())?.[1] ?? "");
    // A document number only in the client's own numbering: one of its
    // document types' prefixes, then the rest of the number.
    const documentNumber =
      DOCUMENT.test(typed) && /\d/.test(typed) && documentPrefixes.some((p) => typed.toUpperCase().startsWith(`${p.toUpperCase()}-`));
    if (known || documentNumber) {
      const ref = typedText(query);
      out.push({ id: "ref", group: "records", text: fill(labels.openRecord, { reference: ref.toUpperCase() }), run: () => openReference(ref) });
    }
    const actions: Entry[] = [];
    if (canReport) actions.push({ id: "report", group: "actions", text: labels.reportIncident, run: () => go("/incidents/new") });
    if (canAddRisk) actions.push({ id: "risk", group: "actions", text: labels.newRisk, run: () => go("/risks/new") });
    const pages: Entry[] = navItems
      .filter(
        (item) =>
          moduleOn(modules, item.module ?? "core") &&
          (!item.permissions || item.permissions.some((p) => permissions.includes(p))),
      )
      .map((item) => ({ id: item.key, group: "pages" as const, text: itemLabels[item.key], run: () => go(item.href) }));
    pages.push({ id: "notifications", group: "pages", text: labels.notificationsPage, run: () => go("/notifications") });
    pages.push({ id: "preferences", group: "pages", text: labels.myPreferences, run: () => go("/notifications/preferences") });
    const match = (e: Entry) => !q || fold(e.text).includes(q);
    return [...out, ...actions.filter(match), ...pages.filter(match)];
    // `go` and `openReference` only use what the list depends on.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, canReport, canAddRisk, modules, permissions, itemLabels, labels, lang, documentPrefixes]);

  const chosen = Math.min(index, Math.max(0, entries.length - 1));
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setIndex((chosen + 1) % Math.max(1, entries.length));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setIndex((chosen - 1 + entries.length) % Math.max(1, entries.length));
    } else if (e.key === "Enter") {
      e.preventDefault();
      void entries[chosen]?.run();
    }
  };

  // The highlighted option is kept in view as the arrows move through a long list.
  useEffect(() => {
    document.getElementById(`${list}-${chosen}`)?.scrollIntoView({ block: "nearest" });
  }, [list, chosen]);

  const groups = (["records", "actions", "pages"] as const).filter((g) => entries.some((e) => e.group === g));
  return (
    <dialog
      ref={dialog}
      onClose={() => {
        onClose();
        setQuery("");
        setIndex(0);
        setNote(null);
        (opener.current as HTMLElement | null)?.focus?.();
      }}
      onClick={(e) => {
        if (e.target === dialog.current) onClose();
      }}
      aria-label={labels.open}
      className="m-auto mt-[10vh] w-[min(36rem,calc(100vw-2rem))] rounded-panel border border-line bg-raised p-0 text-foreground shadow-e3 backdrop:bg-scrim max-sm:mt-4"
    >
      <div className="flex items-center gap-2 border-b border-line px-3">
        <Search className="size-4 shrink-0 text-muted" aria-hidden />
        <input
          ref={input}
          type="text"
          role="combobox"
          aria-expanded={entries.length > 0}
          aria-controls={list}
          aria-activedescendant={entries[chosen] ? `${list}-${chosen}` : undefined}
          aria-autocomplete="list"
          aria-label={labels.placeholder}
          placeholder={labels.placeholder}
          dir="auto"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setIndex(0);
            setNote(null);
          }}
          onKeyDown={onKey}
          className="h-12 min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-subtle"
        />
        <button
          type="button"
          onClick={onClose}
          className="rounded-md px-2 py-1 text-meta text-muted hover:bg-hover hover:text-foreground"
        >
          {labels.close}
        </button>
      </div>
      {note && (
        <p role="status" className="border-b border-line px-4 py-2 text-meta text-muted">
          {note}
        </p>
      )}
      {/* Nothing found is said outside the list: a list box holds options only. */}
      {entries.length === 0 && (
        <p role="status" className="px-4 py-6 text-center text-sm text-muted">
          {labels.none}
        </p>
      )}
      <div id={list} role="listbox" aria-label={labels.open} hidden={entries.length === 0} className="max-h-[60vh] overflow-y-auto p-2">
        {groups.map((g) => (
          <div key={g} role="group" aria-label={labels[g]} className="mb-2 last:mb-0">
            <p className="px-2 py-1 text-micro text-muted" aria-hidden>
              {labels[g]}
            </p>
            {entries.map((e, i) =>
              e.group !== g ? null : (
                <div
                  key={e.id}
                  id={`${list}-${i}`}
                  role="option"
                  aria-selected={i === chosen}
                  onMouseMove={() => setIndex(i)}
                  onClick={() => void e.run()}
                  className={`flex min-h-10 cursor-pointer items-center gap-2 rounded-control px-2 text-sm ${
                    i === chosen ? "bg-accent-soft text-accent-text" : "text-foreground"
                  }`}
                >
                  {g === "records" ? (
                    <FileSearch className="size-4 shrink-0" aria-hidden />
                  ) : (
                    <ArrowRight className="size-4 shrink-0 text-muted rtl:-scale-x-100" aria-hidden />
                  )}
                  <span className="min-w-0 flex-1 truncate">{e.text}</span>
                  {i === chosen && <CornerDownLeft className="size-4 shrink-0 text-muted rtl:-scale-x-100" aria-hidden />}
                </div>
              ),
            )}
          </div>
        ))}
      </div>
      <p className="border-t border-line px-4 py-2 text-micro text-muted max-sm:hidden [@media(pointer:coarse)]:hidden">{labels.hint}</p>
    </dialog>
  );
}
