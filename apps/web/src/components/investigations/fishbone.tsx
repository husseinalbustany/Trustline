"use client";

import { useState } from "react";
import { FormDialog, localizedIn } from "@/components/actions/parts";
import { Banner } from "@/components/ui/banner";
import { Button } from "@/components/ui/button";
import { Field, inputClass } from "@/components/ui/field";
import { LocalizedField } from "@/components/ui/localized-field";
import { Menu } from "@/components/ui/menu";
import { Panel } from "@/components/ui/panel";
import { fill, numberFormat } from "@/lib/format";
import { causeClasses, type Analysis, type Category, type Cause } from "@/lib/investigations";
import { AddButton, RemoveEntry, type Ctx } from "./analysis";

/**
 * A cause, as a tag on its bone. A root cause and a contributing factor
 * say so in words and by their edge, not by colour alone. Pressed, by
 * someone who writes the analysis, it opens to be changed.
 */
function CauseChip({ c, cause, onOpen }: { c: Ctx; cause: Cause; onOpen?: () => void }) {
  const marked = cause.classification !== "none";
  const body = (
    <>
      <bdi className="break-words">{c.inLang(cause.text)}</bdi>
      {marked && <span className="block text-micro font-medium text-muted">{c.t.fishbone.classes[cause.classification]}</span>}
    </>
  );
  const edge = cause.classification === "root" ? "border-2 border-foreground font-medium" : cause.classification === "contributing" ? "border border-dashed border-foreground" : "border border-line-strong";
  const className = `block w-full rounded-control bg-panel px-2 py-1 text-start text-meta ${edge}`;
  return onOpen ? (
    <button type="button" onClick={onOpen} className={`${className} hover:bg-hover`}>
      {body}
    </button>
  ) : (
    <div className={className}>{body}</div>
  );
}

/**
 * The fishbone (decision 11): categories as bones along a spine that runs
 * to the head, each with its causes. Drawn as a diagram at 1024 pixels and
 * wider, mirrored where the page reads right to left, so the head is
 * always at the inline end; a list of the same on a phone. Causes not
 * under a category (those from a chain of whys) are listed after it.
 */
export function Fishbone({ c, analysis, head }: { c: Ctx; analysis: Analysis; head: string }) {
  const w = c.t.fishbone;
  const n = numberFormat(c.lang);
  const [causeForm, setCauseForm] = useState<{ cause: Cause | null; categoryId: string | null } | null>(null);
  const [categoryForm, setCategoryForm] = useState<{ category: Category | null } | null>(null);
  const [removing, setRemoving] = useState<{ path: string; revision: number; label: string } | null>(null);
  const canWrite = analysis.canWrite;
  const categories = [...analysis.categories].sort((x, y) => x.position - y.position);
  const nameOf = (category: Category) => (category.code ? w.categories[category.code] : c.inLang(category.name));
  const under = (categoryId: string | null) => analysis.causes.filter((cause) => cause.categoryId === categoryId);
  const loose = under(null);
  const open = (cause: Cause) => (canWrite ? () => setCauseForm({ cause, categoryId: cause.categoryId }) : undefined);
  const cause = causeForm?.cause ?? null;

  const categoryMenu = (category: Category) =>
    canWrite && (
      <Menu
        label={nameOf(category)}
        items={[
          { key: "add", label: w.addCause, onSelect: () => setCauseForm({ cause: null, categoryId: category.id }) },
          // A starting category keeps its name, and stays.
          ...(category.code
            ? []
            : [
                { key: "rename", label: w.rename, onSelect: () => setCategoryForm({ category }) },
                {
                  key: "remove",
                  label: w.removeCategory,
                  danger: true,
                  onSelect: () => setRemoving({ path: `/categories/${category.id}`, revision: category.revision, label: nameOf(category) }),
                },
              ]),
        ]}
      />
    );
  const heading = (category: Category) => (
    <div className="flex items-center justify-between gap-1">
      <h3 className="min-w-0 text-sm font-semibold break-words">
        <bdi>{nameOf(category)}</bdi>
      </h3>
      {categoryMenu(category)}
    </div>
  );
  const causesOf = (category: Category) =>
    under(category.id).length === 0 ? (
      <p className="relative inline-block rounded-control bg-panel px-1 text-meta text-subtle">{w.noCauses}</p>
    ) : (
      <ul className="flex flex-col gap-1.5">
        {under(category.id).map((x) => (
          <li key={x.id}>
            <CauseChip c={c} cause={x} onOpen={open(x)} />
          </li>
        ))}
      </ul>
    );

  // Bones above and below the spine, in turn.
  const top = categories.filter((_, i) => i % 2 === 0);
  const bottom = categories.filter((_, i) => i % 2 === 1);
  const columns = Math.max(top.length, 1);
  const bone = (category: Category, above: boolean) => (
    <div key={category.id} className="relative min-w-0 px-3 py-2">
      {/* The bone: from the outer corner to the spine, leaning towards the head. */}
      <svg aria-hidden className="pointer-events-none absolute inset-0 size-full rtl:-scale-x-100" viewBox="0 0 100 100" preserveAspectRatio="none">
        <line x1="4" y1={above ? 0 : 100} x2="96" y2={above ? 100 : 0} className="stroke-line-strong" strokeWidth="2" vectorEffect="non-scaling-stroke" />
      </svg>
      <div className={`relative flex h-full flex-col gap-2 ${above ? "justify-start" : "justify-end"}`}>
        <div className={above ? "" : "order-last"}>
          {/* Smaller on a bone, so a long name ("Communication") is not broken mid-word. */}
          <div className="rounded-control bg-sunken px-2 py-1 [&_h3]:text-meta">{heading(category)}</div>
        </div>
        <div className="max-w-[85%]">{causesOf(category)}</div>
      </div>
    </div>
  );

  return (
    <Panel
      title={w.title}
      actions={
        canWrite && (
          <span className="flex flex-wrap gap-2">
            <Button variant="quiet" size="sm" onClick={() => setCategoryForm({ category: null })}>
              {w.addCategory}
            </Button>
            <AddButton onClick={() => setCauseForm({ cause: null, categoryId: null })}>{w.addCause}</AddButton>
          </span>
        )
      }
    >
      <p className="border-b border-line px-4 py-2 text-meta text-muted lg:px-5">
        {fill(w.counts, { root: n.format(analysis.rootCauses), contributing: n.format(analysis.contributingFactors) })}
      </p>

      {/* Wide screens: the diagram. */}
      <div role="group" aria-label={w.diagram} className="p-5 max-lg:hidden">
        <div className="flex items-stretch">
          <div className="min-w-0 flex-1">
            <div className="grid min-h-40" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
              {top.map((category) => bone(category, true))}
            </div>
            {/* The spine, with the tail at its start. */}
            <svg aria-hidden className="block h-4 w-full rtl:-scale-x-100" viewBox="0 0 100 16" preserveAspectRatio="none">
              <line x1="0" y1="8" x2="100" y2="8" className="stroke-foreground" strokeWidth="3" vectorEffect="non-scaling-stroke" />
            </svg>
            <div className="grid min-h-40" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
              {bottom.map((category) => bone(category, false))}
            </div>
          </div>
          {/* The head: what is being explained. */}
          <div className="relative flex w-56 shrink-0 items-center">
            <svg aria-hidden className="absolute inset-0 size-full rtl:-scale-x-100" viewBox="0 0 100 100" preserveAspectRatio="none">
              <polygon points="0,30 70,30 100,50 70,70 0,70" className="fill-sunken stroke-foreground" strokeWidth="2" vectorEffect="non-scaling-stroke" />
            </svg>
            <p className="relative line-clamp-4 w-full ps-3 pe-10 text-meta font-medium break-words">
              <bdi>{head}</bdi>
            </p>
          </div>
        </div>
      </div>

      {/* Phones: the same, as a list. */}
      <ul className="lg:hidden">
        {categories.map((category) => (
          <li key={category.id} className="flex flex-col gap-2 border-b border-line px-4 py-3">
            {heading(category)}
            {causesOf(category)}
          </li>
        ))}
      </ul>

      {loose.length > 0 && (
        <div className="flex flex-col gap-2 border-t border-line px-4 py-3 lg:px-5">
          <h3 className="text-sm font-semibold">{w.noCategory}</h3>
          <ul className="grid gap-1.5 sm:grid-cols-2 lg:grid-cols-3">
            {loose.map((x) => (
              <li key={x.id}>
                <CauseChip c={c} cause={x} onOpen={open(x)} />
              </li>
            ))}
          </ul>
        </div>
      )}

      <FormDialog
        open={!!causeForm}
        onClose={() => setCauseForm(null)}
        title={cause ? w.editCauseTitle : w.addCauseTitle}
        confirm={c.t.save}
        busyLabel={c.t.saving}
        wide
        explain={c.explain}
        done={c.t.saved}
        onSubmit={async (data) => {
          const body = { text: localizedIn(data.text) ?? {}, categoryId: data.categoryId || null, chainId: data.chainId || null, classification: data.classification };
          await (cause ? c.write(`/causes/${cause.id}`, "PATCH", { ...body, revision: cause.revision }) : c.write("/causes", "POST", body));
        }}
      >
        <Banner tone="info">{c.t.noNames}</Banner>
        <LocalizedField label={w.cause} name="text" locales={c.locales} required={c.defaultLocale} multiline maxLength={1000} value={cause?.text} />
        <div className="grid gap-5 sm:grid-cols-2">
          <Field label={w.category} optional>
            <select name="categoryId" defaultValue={causeForm?.categoryId ?? ""} className={inputClass}>
              <option value="">{w.noCategory}</option>
              {categories.map((category) => (
                <option key={category.id} value={category.id}>
                  {nameOf(category)}
                </option>
              ))}
            </select>
          </Field>
          {analysis.chains.length > 0 && (
            <Field label={w.chain} optional>
              <select name="chainId" defaultValue={cause?.chainId ?? ""} className={inputClass}>
                <option value="">{w.none}</option>
                {analysis.chains.map((chain) => (
                  <option key={chain.id} value={chain.id}>
                    {c.inLang(chain.problem)}
                  </option>
                ))}
              </select>
            </Field>
          )}
        </div>
        <fieldset>
          <legend className="mb-1 text-sm font-medium">{w.classification}</legend>
          {causeClasses.map((k) => (
            <label key={k} className="flex min-h-9 items-center gap-3 text-sm [@media(pointer:coarse)]:min-h-11">
              <input type="radio" name="classification" value={k} defaultChecked={(cause?.classification ?? "none") === k} className="size-4 accent-accent" />
              {w.classes[k]}
            </label>
          ))}
        </fieldset>
        {cause && (
          <div>
            <Button
              variant="quiet"
              size="sm"
              className="text-danger"
              onClick={() => {
                setCauseForm(null);
                setRemoving({ path: `/causes/${cause.id}`, revision: cause.revision, label: c.inLang(cause.text) });
              }}
            >
              {c.t.remove}
            </Button>
          </div>
        )}
      </FormDialog>

      <FormDialog
        open={!!categoryForm}
        onClose={() => setCategoryForm(null)}
        title={categoryForm?.category ? w.rename : w.addCategory}
        confirm={c.t.save}
        busyLabel={c.t.saving}
        explain={c.explain}
        done={c.t.saved}
        onSubmit={async (data) => {
          const name = localizedIn(data.name) ?? {};
          const category = categoryForm?.category;
          await (category ? c.write(`/categories/${category.id}`, "PATCH", { name, revision: category.revision }) : c.write("/categories", "POST", { name }));
        }}
      >
        <LocalizedField label={w.categoryName} name="name" locales={c.locales} required={c.defaultLocale} maxLength={200} value={categoryForm?.category?.name} />
      </FormDialog>
      <RemoveEntry c={c} target={removing} onClose={() => setRemoving(null)} />
    </Panel>
  );
}
