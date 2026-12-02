"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useSession } from "@/components/shell/session";
import { Button } from "@/components/ui/button";
import { Field, inputClass } from "@/components/ui/field";
import { api } from "@/lib/api";
import { fill, numberFormat } from "@/lib/format";
import type { OrgUnit } from "@/lib/identity";
import { pick, type Localized } from "@/lib/localized";
import { unitOptions } from "@/lib/org-units";
import type { TrainingText } from "./common";

type Person = { id: string; name: Localized; orgUnitId: string | null };
const PAGE = 50;

/**
 * Choosing people from the reader's training reach: by part of a name, by
 * unit, or everyone in a unit at once. What is chosen stays chosen while
 * the search changes.
 */
export function PeoplePicker({
  lang,
  t,
  legend,
  chosen,
  onChange,
  exclude = [],
}: {
  lang: string;
  t: TrainingText;
  legend: string;
  chosen: Map<string, Localized>;
  onChange: (next: Map<string, Localized>) => void;
  exclude?: string[];
}) {
  const session = useSession();
  const [search, setSearch] = useState("");
  const [unit, setUnit] = useState("");
  const [units, setUnits] = useState<OrgUnit[]>([]);
  const [found, setFound] = useState<{ items: Person[]; total: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const numbers = numberFormat(lang);
  const inLang = (x: Localized | null | undefined) => pick(x, lang, session.tenant.defaultLocale);
  const p = t.picker;

  useEffect(() => {
    let current = true;
    api<OrgUnit[]>("/org-units").then((u) => current && setUnits(u), () => {});
    return () => {
      current = false;
    };
  }, []);

  useEffect(() => {
    let current = true;
    const timer = setTimeout(() => {
      const q = new URLSearchParams({ pageSize: String(PAGE), ...(search.trim() ? { search: search.trim() } : {}), ...(unit ? { orgUnitId: unit } : {}) });
      api<{ items: Person[]; total: number }>(`/training/people?${q}`).then(
        (next) => current && setFound(next),
        () => current && setFound({ items: [], total: 0 }),
      );
    }, 250);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [search, unit]);

  const toggle = (x: Person, on: boolean) => {
    const next = new Map(chosen);
    if (on) next.set(x.id, x.name);
    else next.delete(x.id);
    onChange(next);
  };

  /** Everyone in the chosen unit, every page of them. */
  async function everyone() {
    setBusy(true);
    const next = new Map(chosen);
    for (let page = 1; page <= 40; page++) {
      const r = await api<{ items: Person[]; total: number }>(`/training/people?${new URLSearchParams({ orgUnitId: unit, pageSize: "100", page: String(page) })}`).catch(() => null);
      if (!r) break;
      for (const x of r.items) if (!exclude.includes(x.id)) next.set(x.id, x.name);
      if (page * 100 >= r.total) break;
    }
    onChange(next);
    setBusy(false);
  }

  const shown = (found?.items ?? []).filter((x) => !exclude.includes(x.id));
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-1 text-sm font-medium">{legend}</legend>
      <div className="grid gap-2 sm:grid-cols-2">
        <Field label={p.search}>
          <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} dir="auto" className={inputClass} />
        </Field>
        <Field label={p.unit}>
          <select value={unit} onChange={(e) => setUnit(e.target.value)} className={inputClass}>
            <option value="">{p.allUnits}</option>
            {unitOptions(units, (u) => inLang(u.name)).map((u) => (
              <option key={u.id} value={u.id}>
                {u.label}
              </option>
            ))}
          </select>
        </Field>
      </div>
      {unit && (
        <div>
          <Button variant="secondary" disabled={busy} onClick={() => void everyone()}>
            {p.everyone}
          </Button>
        </div>
      )}
      <p className="text-meta text-muted" aria-live="polite">
        {fill(p.chosen, { count: numbers.format(chosen.size) })}
        {found && found.total > shown.length && <> · {fill(p.more, { shown: numbers.format(shown.length), total: numbers.format(found.total) })}</>}
      </p>
      <div className="flex max-h-64 flex-col overflow-y-auto rounded-md border border-line px-2">
        {[...chosen.entries()]
          .filter(([id]) => !shown.some((x) => x.id === id))
          .map(([id, name]) => (
            <label key={id} className="flex min-h-9 items-center gap-2 text-sm">
              <input type="checkbox" checked onChange={() => toggle({ id, name, orgUnitId: null }, false)} className="size-4 accent-accent" />
              <bdi>{inLang(name)}</bdi>
            </label>
          ))}
        {shown.map((x) => (
          <div key={x.id} className="flex min-h-9 items-center gap-2 text-sm">
            <label className="flex min-w-0 flex-1 items-center gap-2">
              <input type="checkbox" checked={chosen.has(x.id)} onChange={(e) => toggle(x, e.target.checked)} className="size-4 accent-accent" />
              <bdi>{inLang(x.name)}</bdi>
            </label>
            <Link href={`/${lang}/training/people/${x.id}`} target="_blank" rel="noopener" className="text-meta text-accent-text hover:underline">
              {p.file}
            </Link>
          </div>
        ))}
        {found && shown.length === 0 && <p className="py-2 text-sm text-muted">{p.none}</p>}
      </div>
    </fieldset>
  );
}
