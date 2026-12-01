"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { FormDialog, localizedIn, useExplain, usePeopleOptions } from "@/components/actions/parts";
import { useSession } from "@/components/shell/session";
import { Field, inputClass } from "@/components/ui/field";
import { LocalizedField } from "@/components/ui/localized-field";
import { Skeleton } from "@/components/ui/states";
import { api } from "@/lib/api";
import { fill } from "@/lib/format";
import { investigationPath, type Investigation, type InvestigationsText } from "@/lib/investigations";
import { pick, type Localized } from "@/lib/localized";

/** Sent with no incident ticked: said in the form, not asked of the API. */
const NONE_CHOSEN = new Error("no incident chosen");

type IncidentChoice ={ id: string; reference: string; category?: { name: Localized } | null; isSentinel?: boolean };

/** A list of people to tick, in a box that scrolls: a team is a few of many. */
export function PeopleBoxes({
  name,
  people,
  chosen = [],
  except,
  label,
}: {
  name: string;
  people: { id: string; label: string }[];
  chosen?: string[];
  except?: string;
  label: string;
}) {
  return (
    <fieldset>
      <legend className="mb-1.5 text-sm font-medium">{label}</legend>
      <div className="max-h-48 overflow-y-auto rounded-control border border-line-strong bg-panel px-3 py-1">
        {people
          .filter((p) => p.id !== except)
          .map((p) => (
            <label key={p.id} className="flex min-h-9 items-center gap-3 text-sm [@media(pointer:coarse)]:min-h-11">
              <input type="checkbox" name={name} value={p.id} defaultChecked={chosen.includes(p.id)} className="size-4 accent-accent" />
              <bdi>{p.label}</bdi>
            </label>
          ))}
      </div>
    </fieldset>
  );
}

/**
 * Opens an investigation (docs/specs/investigations.md, decision 5): from
 * one incident's page, or from the list by choosing the incidents of a
 * pattern. The API checks that the caller manages investigations over the
 * first incident's unit and sees each incident in full.
 */
export function OpenInvestigation({
  lang,
  t,
  open,
  onClose,
  preset,
}: {
  lang: string;
  t: InvestigationsText;
  open: boolean;
  onClose: () => void;
  /** From an incident's page: that incident, already chosen. */
  preset?: { id: string; reference: string };
}) {
  const session = useSession();
  const router = useRouter();
  const explain = useExplain(t.errors);
  const people = usePeopleOptions();
  const [incidents, setIncidents] = useState<IncidentChoice[] | null>(null);
  const inLang = (text: Localized | null | undefined) => pick(text, lang, session.tenant.defaultLocale);
  const o = t.open;

  useEffect(() => {
    if (!open || preset) return;
    let current = true;
    api<{ items: IncidentChoice[] }>("/incidents?page=1&pageSize=50")
      .then((list) => current && setIncidents(list.items))
      .catch(() => current && setIncidents([]));
    return () => {
      current = false;
    };
  }, [open, preset]);

  const options = people.map((p) => ({ id: p.id, label: inLang(p.name) || t.someone }));

  return (
    <FormDialog
      open={open}
      onClose={onClose}
      title={o.title}
      intro={o.intro}
      confirm={o.confirm}
      busyLabel={t.saving}
      wide
      explain={(err) => (err === NONE_CHOSEN ? o.chooseOne : explain(err))}
      done={o.done}
      onSubmit={async (data, form) => {
        const all = new FormData(form);
        const incidentIds = preset ? [preset.id] : all.getAll("incidentIds").map(String);
        if (incidentIds.length === 0) throw NONE_CHOSEN;
        const leadId = String(data.leadId ?? "");
        const made = await api<Investigation>("/investigations", {
          method: "POST",
          body: { incidentIds, title: localizedIn(data.title) ?? {}, leadId, memberIds: all.getAll("memberIds").map(String).filter((id) => id !== leadId) },
        });
        router.push(investigationPath(lang, made.id));
      }}
    >
      {preset ? (
        <p className="text-sm">{fill(t.labelled, { label: o.incidents, value: preset.reference })}</p>
      ) : (
        <fieldset>
          <legend className="text-sm font-medium">{o.incidents}</legend>
          <p className="mb-1.5 text-meta text-muted">{o.incidentsHelp}</p>
          {!incidents ? (
            <Skeleton label={t.loading} rows={2} />
          ) : incidents.length === 0 ? (
            <p className="text-sm text-muted">{o.noIncidents}</p>
          ) : (
            <div className="max-h-56 overflow-y-auto rounded-control border border-line-strong bg-panel px-3 py-1">
              {incidents.map((i) => (
                <label key={i.id} className="flex min-h-9 items-center gap-3 text-sm [@media(pointer:coarse)]:min-h-11">
                  <input type="checkbox" name="incidentIds" value={i.id} className="size-4 accent-accent" />
                  <bdi dir="ltr" className="font-medium">{i.reference}</bdi>
                  {i.category && <bdi className="text-muted">{inLang(i.category.name)}</bdi>}
                </label>
              ))}
            </div>
          )}
        </fieldset>
      )}
      <LocalizedField label={o.name} name="title" locales={session.tenant.locales} required={session.tenant.defaultLocale} maxLength={200} help={o.nameHelp} />
      <Field label={o.lead}>
        <select name="leadId" required defaultValue="" className={inputClass}>
          <option value="" disabled>
            {t.choose}
          </option>
          {options.map((p) => (
            <option key={p.id} value={p.id}>
              {p.label}
            </option>
          ))}
        </select>
      </Field>
      <div>
        <PeopleBoxes name="memberIds" people={options} label={o.members} />
        <p className="mt-1.5 text-meta text-muted">{o.membersHelp}</p>
      </div>
    </FormDialog>
  );
}
