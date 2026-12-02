"use client";

import { Check, ChevronDown } from "lucide-react";
import { useParams } from "next/navigation";
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { useSession } from "@/components/shell/session";
import { api } from "@/lib/api";
import { pick, type Localized } from "@/lib/localized";
import { inputClass } from "./field";
import { useUiWords } from "./words";

export type PersonOption = { id: string; name: Localized | null };

/** The rights under which the picker answers for an action's owner. */
const ASSIGNERS = ["actions.manage", "risks.manage", "incidents.triage", "investigations.manage"];

/**
 * Whether to ask the picker at all: it refuses anyone who assigns nothing.
 * Who chairs a committee is not in the session, so that one is always asked.
 */
const mayAsk = (purpose: PeoplePurpose, permissions: string[]) => purpose === "committee" || ASSIGNERS.some((p) => permissions.includes(p));

/** What the people picker is asked for: see `GET /people`. */
export type PeoplePurpose = "action" | "committee";

/**
 * People by part of a name, from the API's picker (`GET /people`): fifty
 * at most, within what the caller may assign. `known` (those the page
 * already names) are always offered, and are all there is for someone the
 * picker refuses. Asked a quarter of a second after the last keystroke.
 */
export function usePeopleSearch(purpose: PeoplePurpose, known: PersonOption[], search: string, on = true) {
  const [found, setFound] = useState<{ search: string; items: PersonOption[]; more: boolean } | null>(null);
  const [refused, setRefused] = useState(false);
  const term = search.trim();
  useEffect(() => {
    if (!on || refused) return;
    let current = true;
    const timer = setTimeout(
      () => {
        api<{ items: PersonOption[]; more: boolean }>(`/people?${new URLSearchParams({ for: purpose, ...(term ? { search: term } : {}) })}`).then(
          (next) => current && setFound({ search: term, ...next }),
          // Not someone who assigns: the page's own names will do.
          () => current && setRefused(true),
        );
      },
      term ? 250 : 0,
    );
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [purpose, term, on, refused]);
  return { found: refused ? null : found, refused, loading: on && !refused && found?.search !== term };
}

/**
 * One person, chosen by typing part of their name (a combobox, WAI-ARIA):
 * arrow keys move, Enter chooses, Escape closes. The id goes with the form
 * under `name`; the box shows the name. Inside a `<Field>`, which labels it.
 */
export function PersonSelect({
  name,
  purpose = "action",
  known = [],
  value,
  required = false,
  exclude = [],
  describedBy,
  onChange,
}: {
  name: string;
  purpose?: PeoplePurpose;
  /** The id of help shown beside it: read as the box's description. */
  describedBy?: string;
  /** Always offered: those the page already names. */
  known?: PersonOption[];
  /** The person chosen to begin with. */
  value?: PersonOption | null;
  required?: boolean;
  exclude?: string[];
  onChange?: (person: PersonOption | null) => void;
}) {
  const w = useUiWords();
  const session = useSession();
  const { lang } = useParams<{ lang: string }>();
  const list = useId();
  const nameOf = (p: PersonOption) => pick(p.name, lang, session.tenant.defaultLocale);
  const [chosen, setChosen] = useState<PersonOption | null>(value ?? null);
  const [text, setText] = useState(value ? nameOf(value) : "");
  const [open, setOpen] = useState(false);
  const [index, setIndex] = useState(0);
  // What is typed is a search only until someone is chosen.
  const search = chosen ? "" : text;
  const { found, loading } = usePeopleSearch(purpose, known, search, open && mayAsk(purpose, session.permissions));

  const term = search.trim().toLowerCase();
  const options = new Map<string, PersonOption>();
  // Only what was found for what is typed now: an earlier answer would list people who do not match.
  for (const p of found?.search === search.trim() ? found.items : []) options.set(p.id, p);
  for (const p of known) if (!options.has(p.id) && (!term || nameOf(p).toLowerCase().includes(term))) options.set(p.id, p);
  const shown = [...options.values()].filter((p) => !exclude.includes(p.id));
  const at = Math.min(index, Math.max(0, shown.length - 1));

  const box = useRef<HTMLInputElement>(null);
  const choose = (p: PersonOption | null) => {
    // Chosen from the list, with no typing: the box is no longer "required and empty" (the page set that message).
    if (p) box.current?.setCustomValidity("");
    setChosen(p);
    setText(p ? nameOf(p) : "");
    setOpen(false);
    onChange?.(p);
  };
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!open) return setOpen(true);
      setIndex((at + (e.key === "ArrowDown" ? 1 : -1) + shown.length) % Math.max(1, shown.length));
    } else if (e.key === "Enter" && open) {
      // Chooses; the form is sent by its button.
      e.preventDefault();
      if (shown[at]) choose(shown[at]);
    } else if (e.key === "Escape" && open) {
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
    }
  };

  return (
    <div className="relative">
      <input type="hidden" name={name} value={chosen?.id ?? ""} />
      <input
        type="text"
        role="combobox"
        aria-expanded={open}
        aria-controls={list}
        aria-autocomplete="list"
        aria-activedescendant={open && shown[at] ? `${list}-${at}` : undefined}
        autoComplete="off"
        ref={box}
        aria-describedby={describedBy}
        required={required}
        dir="auto"
        value={text}
        placeholder={w?.personSearch}
        onChange={(e) => {
          setText(e.target.value);
          setIndex(0);
          setOpen(true);
          if (chosen) {
            setChosen(null);
            onChange?.(null);
          }
        }}
        onFocus={() => setOpen(true)}
        // Left with a name half typed: nobody is chosen, and the box says so by being empty.
        onBlur={() => {
          setOpen(false);
          if (!chosen) setText("");
        }}
        onKeyDown={onKey}
        className={`${inputClass} pe-9`}
      />
      <ChevronDown className="pointer-events-none absolute end-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
      <div
        id={list}
        role="listbox"
        hidden={!open}
        className="absolute inset-x-0 top-full z-40 mt-1 max-h-60 overflow-y-auto rounded-panel border border-line bg-raised p-1 shadow-e2"
      >
        {shown.map((p, i) => (
          <div
            key={p.id}
            id={`${list}-${i}`}
            role="option"
            aria-selected={p.id === chosen?.id}
            onMouseMove={() => setIndex(i)}
            // Before the box loses focus, so the choice is not lost with it.
            onMouseDown={(e) => {
              e.preventDefault();
              choose(p);
            }}
            className={`flex min-h-9 cursor-pointer items-center gap-2 rounded-control px-2 text-sm font-normal [@media(pointer:coarse)]:min-h-11 ${i === at ? "bg-accent-soft text-accent-text" : ""}`}
          >
            <bdi className="min-w-0 flex-1 truncate">{nameOf(p)}</bdi>
            {p.id === chosen?.id && <Check className="size-4 shrink-0" aria-hidden />}
          </div>
        ))}
        {shown.length === 0 && <p className="px-2 py-2 text-sm font-normal text-muted">{loading ? w?.personLooking : w?.personNone}</p>}
        {found?.more && <p className="border-t border-line px-2 py-1.5 text-meta font-normal text-muted">{w?.personMore}</p>}
      </div>
    </div>
  );
}

/**
 * Several people, ticked from a list that a search narrows. Who is ticked
 * stays ticked, and listed, while the search changes. Each goes with the
 * form under `name`.
 */
export function PeopleChecklist({
  name,
  legend,
  purpose = "action",
  known = [],
  chosen: initial = [],
  exclude = [],
}: {
  name: string;
  legend: string;
  purpose?: PeoplePurpose;
  known?: PersonOption[];
  chosen?: PersonOption[];
  exclude?: string[];
}) {
  const w = useUiWords();
  const session = useSession();
  const { lang } = useParams<{ lang: string }>();
  const nameOf = (p: PersonOption) => pick(p.name, lang, session.tenant.defaultLocale);
  const [chosen, setChosen] = useState<Map<string, PersonOption>>(() => new Map(initial.map((p) => [p.id, p])));
  const [search, setSearch] = useState("");
  const { found } = usePeopleSearch(purpose, known, search, mayAsk(purpose, session.permissions));
  const term = search.trim().toLowerCase();
  const options = new Map<string, PersonOption>(chosen);
  for (const p of found?.search === search.trim() ? found.items : []) if (!options.has(p.id)) options.set(p.id, p);
  for (const p of known) if (!options.has(p.id) && (!term || nameOf(p).toLowerCase().includes(term))) options.set(p.id, p);
  const shown = [...options.values()].filter((p) => !exclude.includes(p.id));
  return (
    <fieldset className="flex flex-col gap-1.5">
      <legend className="mb-1.5 text-sm font-medium">{legend}</legend>
      <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} dir="auto" aria-label={w?.personSearch} placeholder={w?.personSearch} className={inputClass} />
      <div className="max-h-48 overflow-y-auto rounded-control border border-line-strong bg-panel px-3 py-1">
        {shown.map((p) => (
          <label key={p.id} className="flex min-h-9 items-center gap-3 text-sm [@media(pointer:coarse)]:min-h-11">
            <input
              type="checkbox"
              name={name}
              value={p.id}
              checked={chosen.has(p.id)}
              onChange={(e) => {
                const next = new Map(chosen);
                if (e.target.checked) next.set(p.id, p);
                else next.delete(p.id);
                setChosen(next);
              }}
              className="size-4 accent-accent"
            />
            <bdi>{nameOf(p)}</bdi>
          </label>
        ))}
        {shown.length === 0 && <p className="py-2 text-sm text-muted">{w?.personNone}</p>}
      </div>
      {found?.more && <p className="text-meta text-muted">{w?.personMore}</p>}
    </fieldset>
  );
}
