"use client";

import Link from "next/link";
import { useState } from "react";
import { ActionFields, FormDialog, StatePill, actionInput, localizedIn, type Person } from "@/components/actions/parts";
import { useSession } from "@/components/shell/session";
import { hasModule } from "@/components/shell/subscription";
import { Banner } from "@/components/ui/banner";
import { Button } from "@/components/ui/button";
import { Field, inputClass } from "@/components/ui/field";
import { LocalizedField } from "@/components/ui/localized-field";
import { Menu } from "@/components/ui/menu";
import { EmptyState, Panel } from "@/components/ui/panel";
import { Tag } from "@/components/ui/tag";
import { actionHierarchies, actionStrengths, type ActionsText } from "@/lib/actions";
import { fill } from "@/lib/format";
import type { Analysis, Recommendation, Recommendations as Loaded } from "@/lib/investigations";
import { todayIn } from "@/lib/policies";
import { AddButton, RemoveEntry, type Ctx } from "./analysis";

/**
 * What should change (decision 13): each recommendation answers causes
 * marked root or contributing, has a strength, and becomes an action of
 * the shared engine when a manager makes one. The page says when every
 * recommendation and action is a weak one.
 */
export function RecommendationsPanel({ c, a, recs, analysis, people }: { c: Ctx; a: ActionsText; recs: Loaded; analysis: Analysis; people: Person[] }) {
  const session = useSession();
  const w = c.t.recs;
  const trackerOn = hasModule(session, "actions");
  const [form, setForm] = useState<{ rec: Recommendation | null } | null>(null);
  const [making, setMaking] = useState<Recommendation | null>(null);
  const [removing, setRemoving] = useState<Recommendation | null>(null);
  const rec = form?.rec ?? null;
  const answerable = analysis.causes.filter((x) => x.classification !== "none");
  const causeText = (id: string) => c.inLang(analysis.causes.find((x) => x.id === id)?.text);
  const options = people.map((p) => ({ id: p.id, label: c.inLang(p.name) || c.t.someone }));

  return (
    <Panel title={w.title} actions={recs.canWrite && <AddButton onClick={() => setForm({ rec: null })}>{w.add}</AddButton>}>
      {recs.weakOnly && (
        <Banner tone="warn" title={w.weakOnlyTitle} className="m-4">
          <p>{w.weakOnly}</p>
        </Banner>
      )}
      {recs.items.length === 0 ? (
        <EmptyState>{w.empty}</EmptyState>
      ) : (
        <ul>
          {recs.items.map((r) => {
            const action = recs.actions.find((x) => x.id === r.actionId);
            const menu = [
              ...(recs.canWrite && !r.actionId
                ? [
                    { key: "edit", label: c.t.edit, onSelect: () => setForm({ rec: r }) },
                    { key: "remove", label: c.t.remove, danger: true, onSelect: () => setRemoving(r) },
                  ]
                : []),
            ];
            return (
              <li key={r.id} className="flex items-start gap-2 border-b border-line px-4 py-4 last:border-b-0 lg:px-5">
                <div className="flex min-w-0 flex-1 flex-col gap-2">
                  <p className="text-sm break-words whitespace-pre-wrap">
                    <bdi>{c.inLang(r.text)}</bdi>
                  </p>
                  <p className="flex flex-wrap items-center gap-2 text-meta text-muted">
                    <Tag>{a.strengthShort[r.strength]}</Tag>
                    {r.hierarchy && <Tag>{a.fields.hierarchyOptions[r.hierarchy]}</Tag>}
                    {(r.proposedOwner || r.proposedDueOn) && !action && (
                      <span>{fill(w.ownerDue, { name: c.inLang(r.proposedOwner?.name) || w.notProposed, date: c.day(r.proposedDueOn) ?? w.notProposed })}</span>
                    )}
                  </p>
                  <div>
                    <p className="text-meta text-muted">{w.answers}</p>
                    <ul className="list-disc ps-5 text-sm">
                      {r.causeIds.map((id) => (
                        <li key={id}>
                          <bdi>{causeText(id)}</bdi>
                        </li>
                      ))}
                    </ul>
                  </div>
                  {action ? (
                    <p className="flex flex-wrap items-center gap-2 text-sm">
                      <span className="text-muted">{w.action}</span>
                      {trackerOn ? (
                        <Link href={`/${c.lang}/actions/${action.id}`} className="font-medium text-accent-text hover:underline">
                          <bdi dir="ltr">{action.reference}</bdi>
                        </Link>
                      ) : (
                        <bdi dir="ltr" className="font-medium">
                          {action.reference}
                        </bdi>
                      )}
                      <StatePill t={a} action={{ ...action, awaitingCheck: action.status === "completed" }} />
                    </p>
                  ) : (
                    recs.canMakeActions && (
                      <div>
                        <Button variant="secondary" size="sm" onClick={() => setMaking(r)}>
                          {w.makeAction}
                        </Button>
                      </div>
                    )
                  )}
                </div>
                <Menu label={c.inLang(r.text).slice(0, 60)} items={menu} />
              </li>
            );
          })}
        </ul>
      )}

      <FormDialog
        open={!!form}
        onClose={() => setForm(null)}
        title={rec ? w.editTitle : w.addTitle}
        confirm={c.t.save}
        busyLabel={c.t.saving}
        wide
        explain={c.explain}
        done={c.t.saved}
        onSubmit={async (data, el) => {
          const body = {
            text: localizedIn(data.text) ?? {},
            strength: data.strength,
            hierarchy: data.hierarchy || null,
            causeIds: new FormData(el).getAll("causeIds").map(String),
            proposedOwnerId: data.proposedOwnerId || null,
            proposedDueOn: data.proposedDueOn || null,
          };
          await (rec ? c.write(`/recommendations/${rec.id}`, "PATCH", { ...body, revision: rec.revision }) : c.write("/recommendations", "POST", body));
        }}
      >
        <LocalizedField label={w.text} name="text" locales={c.locales} required={c.defaultLocale} multiline maxLength={2000} value={rec?.text} />
        <fieldset>
          <legend className="mb-1 text-sm font-medium">{w.answers}</legend>
          {answerable.length === 0 ? (
            <p className="text-sm text-muted">{w.needCauses}</p>
          ) : (
            answerable.map((x) => (
              <label key={x.id} className="flex min-h-9 items-start gap-3 py-1 text-sm">
                <input type="checkbox" name="causeIds" value={x.id} defaultChecked={rec?.causeIds.includes(x.id)} className="mt-0.5 size-4 shrink-0 accent-accent" />
                <span>
                  <bdi>{c.inLang(x.text)}</bdi> <span className="text-meta text-muted">{c.t.fishbone.classes[x.classification]}</span>
                </span>
              </label>
            ))
          )}
        </fieldset>
        <Field label={a.fields.strength} help={a.fields.strengthHelp}>
          <select name="strength" required defaultValue={rec?.strength ?? ""} className={inputClass}>
            <option value="" disabled>
              {c.t.choose}
            </option>
            {actionStrengths.map((s) => (
              <option key={s} value={s}>
                {a.strength[s]}
              </option>
            ))}
          </select>
        </Field>
        <Field label={a.fields.hierarchy} optional>
          <select name="hierarchy" defaultValue={rec?.hierarchy ?? ""} className={inputClass}>
            <option value="">{a.fields.hierarchyNone}</option>
            {actionHierarchies.map((h) => (
              <option key={h} value={h}>
                {a.fields.hierarchyOptions[h]}
              </option>
            ))}
          </select>
        </Field>
        <div className="grid gap-5 sm:grid-cols-2">
          <Field label={w.proposedOwner} optional>
            <select name="proposedOwnerId" defaultValue={rec?.proposedOwnerId ?? ""} className={inputClass}>
              <option value="">{w.notProposed}</option>
              {options.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
          </Field>
          <Field label={w.proposedDue} optional>
            <input type="date" name="proposedDueOn" min={todayIn(c.timeZone)} defaultValue={rec?.proposedDueOn ?? ""} dir="ltr" className={inputClass} />
          </Field>
        </div>
      </FormDialog>

      <FormDialog
        open={!!making}
        onClose={() => setMaking(null)}
        title={w.makeActionTitle}
        intro={w.makeActionIntro}
        confirm={w.makeAction}
        busyLabel={c.t.saving}
        wide
        explain={c.explain}
        done={w.actionMade}
        onSubmit={async (data) => {
          if (!making) return;
          await c.write(`/recommendations/${making.id}/action`, "POST", { ...actionInput(data), revision: making.revision });
        }}
      >
        <ActionFields
          t={a}
          lang={c.lang}
          people={people}
          value={making ? { ownerId: making.proposedOwnerId, dueOn: making.proposedDueOn, strength: making.strength, hierarchy: making.hierarchy } : undefined}
        />
      </FormDialog>
      <RemoveEntry c={c} target={removing && { path: `/recommendations/${removing.id}`, revision: removing.revision, label: c.inLang(removing.text) }} onClose={() => setRemoving(null)} />
    </Panel>
  );
}
