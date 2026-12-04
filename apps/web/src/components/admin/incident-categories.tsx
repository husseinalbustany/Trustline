"use client";

import { ArrowDown, ArrowUp, Plus } from "lucide-react";
import { useEffect, useLayoutEffect, useState } from "react";
import { FormDialog, localizedIn } from "@/components/actions/parts";
import { useSession } from "@/components/shell/session";
import { Button } from "@/components/ui/button";
import { DataList } from "@/components/ui/data-list";
import { ConfirmDialog } from "@/components/ui/dialog";
import { Field, inputClass } from "@/components/ui/field";
import { LocalizedField } from "@/components/ui/localized-field";
import { PageHeader } from "@/components/ui/page-header";
import { Panel } from "@/components/ui/panel";
import { Pill } from "@/components/ui/pill";
import { ErrorState } from "@/components/ui/states";
import { useToast } from "@/components/ui/toast";
import { api, codeOf, detailsOf, statusOf } from "@/lib/api";
import { fill, numberFormat } from "@/lib/format";
import { pick, type Localized } from "@/lib/localized";
import { SettingsTabs } from "./settings-tabs";
import type { AdminProps } from "./types";

type Category = {
  id: string;
  code: string;
  name: Localized;
  position: number;
  active: boolean;
  clinical: boolean;
  revision: number;
  incidents: number;
};

const BASE = "/settings/incident-categories";

/**
 * The client's incident categories (incident categories contract): in the
 * order they are offered, how many incidents each holds, added with a code
 * and a name per language, renamed, switched off and on, and moved up or
 * down with buttons. Never deleted; a code never changes.
 */
export function IncidentCategories({ lang, t }: AdminProps) {
  const session = useSession();
  const toast = useToast();
  const w = t.incidentCategories;
  const numbers = numberFormat(lang);
  const locales = session.tenant.locales;
  const inLang = (x: Localized | null | undefined) => pick(x, lang, session.tenant.defaultLocale);
  const [items, setItems] = useState<Category[] | null>(null);
  const [problem, setProblem] = useState<"access" | "failed" | null>(null);
  const [round, setRound] = useState(0);
  const [adding, setAdding] = useState(false);
  const [renaming, setRenaming] = useState<Category | null>(null);
  const [switching, setSwitching] = useState<Category | null>(null);
  const [moving, setMoving] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  // A hidden page holds no open form or refusal.
  useLayoutEffect(
    () => () => {
      setAdding(false);
      setRenaming(null);
      setSwitching(null);
      setRefused(null);
    },
    [],
  );

  useEffect(() => {
    let current = true;
    api<{ items: Category[] }>(BASE)
      .then((next) => {
        if (!current) return;
        setItems(next.items);
        setProblem(null);
      })
      .catch((err) => current && setProblem(statusOf(err) === 403 ? "access" : "failed"));
    return () => {
      current = false;
    };
  }, [round]);

  const explain = (err: unknown) => {
    const code = codeOf(err);
    const e = w.errors;
    // The ceiling is the API's to set: it sends it with the refusal.
    if (code === "too_many_categories") {
      const { limit } = detailsOf(err);
      return typeof limit === "number" ? fill(e.too_many_categories, { limit: numbers.format(limit) }) : e.other;
    }
    if (code && Object.hasOwn(e, code)) return e[code as keyof typeof e];
    if (statusOf(err) === 400 && !code) return e.invalid;
    return e.other;
  };
  // A change answered "stale" or "changed": read the list again, and say so.
  const reloadOn = (err: unknown) => {
    const code = codeOf(err);
    if (code === "stale_category" || code === "list_changed") setRound((r) => r + 1);
  };
  const replace = (next: Category) => setItems((all) => all?.map((x) => (x.id === next.id ? next : x)) ?? all);

  async function move(index: number, by: -1 | 1) {
    if (!items) return;
    const to = index + by;
    if (to < 0 || to >= items.length) return;
    const order = [...items];
    [order[index], order[to]] = [order[to], order[index]];
    setMoving(true);
    setRefused(null);
    try {
      const next = await api<{ items: Category[] }>(`${BASE}/order`, { method: "PUT", body: { ids: order.map((x) => x.id) } });
      setItems(next.items);
      toast(w.moved);
    } catch (err) {
      setRefused(explain(err));
      reloadOn(err);
    }
    setMoving(false);
  }

  const stateOf = (c: Category) => <Pill tone={c.active ? "good" : "neutral"}>{c.active ? w.inUse : w.off}</Pill>;
  const order = (c: Category, i: number) => (
    <span className="flex gap-1">
      <Button
        variant="quiet"
        size="sm"
        aria-label={fill(w.moveUp, { name: inLang(c.name) })}
        disabled={moving || i === 0}
        onClick={() => void move(i, -1)}
      >
        <ArrowUp className="size-4" aria-hidden />
      </Button>
      <Button
        variant="quiet"
        size="sm"
        aria-label={fill(w.moveDown, { name: inLang(c.name) })}
        disabled={moving || !items || i === items.length - 1}
        onClick={() => void move(i, 1)}
      >
        <ArrowDown className="size-4" aria-hidden />
      </Button>
    </span>
  );
  const moves = (c: Category) => (
    <span className="flex flex-wrap gap-2">
      <Button variant="secondary" size="sm" onClick={() => setRenaming(c)}>
        {w.rename}
      </Button>
      <Button variant="secondary" size="sm" onClick={() => (c.active ? setSwitching(c) : void switchOn(c))}>
        {c.active ? w.switchOff : w.switchOn}
      </Button>
    </span>
  );

  async function switchOn(c: Category) {
    setRefused(null);
    try {
      replace(await api<Category>(`${BASE}/${c.id}`, { method: "PATCH", body: { active: true, revision: c.revision } }));
      toast(w.switchedOn);
    } catch (err) {
      setRefused(explain(err));
      reloadOn(err);
    }
  }

  const header = (
    <>
      <PageHeader
        title={t.settings.title}
        description={t.settings.description}
        actions={
          items && (
            <Button onClick={() => setAdding(true)}>
              <Plus className="size-4" aria-hidden />
              {w.add}
            </Button>
          )
        }
      />
      <SettingsTabs lang={lang} t={t.settings.tabs} current="incidentCategories" />
    </>
  );

  if (problem) {
    return (
      <>
        {header}
        <div className="mt-6">
          <ErrorState onRetry={problem === "failed" ? () => setRound((r) => r + 1) : undefined}>
            {problem === "access" ? w.noAccess : w.loadError}
          </ErrorState>
        </div>
      </>
    );
  }

  return (
    <>
      {header}
      <h2 className="mt-6 text-section font-semibold">{w.title}</h2>
      <p className="mt-1 max-w-prose text-sm text-muted">{w.description}</p>
      {refused && (
        <p role="alert" className="mt-3 rounded-control border border-danger/40 bg-danger-soft px-3 py-2 text-sm text-danger">
          {refused}
        </p>
      )}
      <div className="mt-4">
        <Panel>
          <DataList
            caption={w.title}
            rows={items ?? []}
            rowKey={(c) => c.id}
            state={items ? "ready" : "loading"}
            loadingLabel={w.loading}
            empty={null}
            columns={[
              { key: "order", header: w.col.order, cell: (c) => order(c, items?.indexOf(c) ?? 0) },
              { key: "name", header: w.col.name, cell: (c) => <bdi className="font-medium">{inLang(c.name)}</bdi> },
              { key: "code", header: w.col.code, cell: (c) => <code dir="ltr" className="text-meta">{c.code}</code> },
              { key: "used", header: w.col.used, align: "end", cell: (c) => numbers.format(c.incidents) },
              { key: "state", header: w.col.state, cell: stateOf },
              { key: "moves", header: w.col.changes, cell: moves },
            ]}
            card={(c) => (
              <div className="flex items-start gap-3 px-4 py-3 text-sm">
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <p className="flex flex-wrap items-center gap-2">
                    <bdi className="font-medium">{inLang(c.name)}</bdi>
                    {stateOf(c)}
                  </p>
                  <p className="text-meta text-muted">
                    <code dir="ltr">{c.code}</code>
                  </p>
                  <p className="text-meta text-muted">{fill(w.usedBy, { count: numbers.format(c.incidents) })}</p>
                  {moves(c)}
                </div>
                {order(c, items?.indexOf(c) ?? 0)}
              </div>
            )}
          />
        </Panel>
      </div>

      <FormDialog
        open={adding}
        onClose={() => setAdding(false)}
        title={w.add}
        confirm={w.add}
        busyLabel={w.saving}
        explain={explain}
        done={w.added}
        onSubmit={async (data) => {
          const made = await api<Category>(BASE, {
            method: "POST",
            body: { code: String(data.code ?? "").trim(), name: localizedIn(data.name) ?? {} },
          });
          setItems((all) => (all ? [...all, made] : all));
          setAdding(false);
        }}
      >
        <Field label={w.code} help={w.codeHelp}>
          <input
            name="code"
            required
            minLength={2}
            maxLength={40}
            pattern="[a-z][a-z0-9_]{1,39}"
            title={w.errors.invalid}
            // The browser's own words for a pattern mismatch are in the
            // browser's language, and say nothing of the format.
            onInvalid={(e) => e.currentTarget.setCustomValidity(e.currentTarget.validity.patternMismatch ? w.errors.invalid : "")}
            onInput={(e) => e.currentTarget.setCustomValidity("")}
            dir="ltr"
            autoComplete="off"
            className={inputClass}
          />
        </Field>
        <LocalizedField label={w.name} name="name" locales={locales} required={session.tenant.defaultLocale} maxLength={100} help={w.nameHelp} />
        {session.tenant.industryProfile !== "infosec" && <p className="text-meta text-muted">{w.clinicalNote}</p>}
      </FormDialog>

      <FormDialog
        open={!!renaming}
        onClose={() => setRenaming(null)}
        title={renaming ? fill(w.renameTitle, { name: inLang(renaming.name) }) : w.rename}
        confirm={w.save}
        busyLabel={w.saving}
        explain={explain}
        done={w.renamed}
        onSubmit={async (data) => {
          if (!renaming) return;
          try {
            replace(
              await api<Category>(`${BASE}/${renaming.id}`, {
                method: "PATCH",
                body: { name: localizedIn(data.name) ?? {}, revision: renaming.revision },
              }),
            );
          } catch (err) {
            reloadOn(err);
            throw err;
          }
          setRenaming(null);
        }}
      >
        <LocalizedField
          key={renaming?.id}
          label={w.name}
          name="name"
          locales={locales}
          required={session.tenant.defaultLocale}
          maxLength={100}
          value={renaming?.name}
          help={w.nameHelp}
        />
      </FormDialog>

      <ConfirmDialog
        open={!!switching}
        onClose={() => setSwitching(null)}
        title={switching ? fill(w.switchOffTitle, { name: inLang(switching.name) }) : w.switchOff}
        confirm={w.switchOff}
        busyLabel={w.saving}
        explain={explain}
        onConfirm={async () => {
          if (!switching) return;
          try {
            replace(await api<Category>(`${BASE}/${switching.id}`, { method: "PATCH", body: { active: false, revision: switching.revision } }));
          } catch (err) {
            reloadOn(err);
            throw err;
          }
          toast(w.switchedOff);
        }}
      >
        <p>{w.switchOffBody}</p>
        {switching && <p className="mt-2 text-muted">{fill(w.usedBy, { count: numbers.format(switching.incidents) })}</p>}
      </ConfirmDialog>
    </>
  );
}
