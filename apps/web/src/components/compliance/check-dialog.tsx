"use client";

import { useEffect, useState } from "react";
import { FormDialog, localizedIn } from "@/components/actions/parts";
import { useSession } from "@/components/shell/session";
import { CardNotice, useCardNotice } from "@/components/ui/card-notice";
import { Field, inputClass } from "@/components/ui/field";
import { LocalizedField } from "@/components/ui/localized-field";
import { PersonSelect } from "@/components/ui/person-select";
import { api } from "@/lib/api";
import { requirementsOf, type Check, type Starter } from "@/lib/compliance";
import { pick } from "@/lib/localized";
import { todayIn } from "@/lib/policies";
import { useComplianceRefusal, type ComplianceText } from "./parts";

/**
 * A new control check, from a suggested one or blank, or a change to one
 * (`check`). The performer and reviewer are two different people: the API
 * refuses one person in both places, and the form says so first.
 */
export function CheckDialog({
  lang,
  t,
  check,
  onClose,
  onSaved,
}: {
  lang: string;
  t: ComplianceText;
  check?: Check | null;
  onClose: () => void;
  onSaved: (check: Check) => void;
}) {
  const session = useSession();
  const explain = useComplianceRefusal(t, lang);
  const cardNotice = useCardNotice();
  const f = t.fields;
  const [starters, setStarters] = useState<Starter[] | null>(null);
  const [starter, setStarter] = useState<Starter | null>(null);
  const [performer, setPerformer] = useState<string>(check?.performer.id ?? "");
  const [reviewer, setReviewer] = useState<string>(check?.reviewer.id ?? "");
  const inLang = (x: Parameters<typeof pick>[0]) => pick(x, lang, session.tenant.defaultLocale);
  const today = todayIn(session.tenant.timeZone);

  // Suggested checks are for those who manage compliance; a hospital has none.
  useEffect(() => {
    if (check) return;
    let current = true;
    api<{ items: Starter[] }>("/compliance/starters").then(
      (r) => current && setStarters(r.items),
      () => current && setStarters([]),
    );
    return () => {
      current = false;
    };
  }, [check]);

  const base = starter
    ? { title: starter.title, description: starter.description, requirements: starter.requirements, frequencyMonths: starter.frequencyMonths }
    : check
      ? { title: check.title, description: check.description, requirements: check.requirements, frequencyMonths: check.frequencyMonths }
      : null;
  const same = !!performer && performer === reviewer;

  return (
    <FormDialog
      open
      onClose={onClose}
      title={check ? t.edit : t.new.title}
      confirm={t.save}
      busyLabel={t.saving}
      wide
      blocked={same}
      explain={explain}
      done={check ? t.saved : t.new.created}
      onSubmit={async (data) => {
        const body = {
          title: localizedIn(data.title) ?? {},
          description: localizedIn(data.description),
          requirements: requirementsOf(String(data.requirements ?? "")),
          frequencyMonths: Number(data.frequencyMonths),
          performerId: data.performerId,
          reviewerId: data.reviewerId,
        };
        const saved = check
          ? await api<Check>(`/compliance/checks/${check.id}`, {
              method: "PATCH",
              body: {
                ...body,
                revision: check.revision,
                // Only while the current occurrence is still to be performed.
                ...(check.current?.status === "open" && data.nextDueOn && data.nextDueOn !== check.current.dueOn ? { nextDueOn: data.nextDueOn } : {}),
              },
            })
          : await api<Check>("/compliance/checks", {
              method: "POST",
              body: { ...body, firstDueOn: data.firstDueOn, ...(starter ? { starterCode: starter.code } : {}) },
            });
        onSaved(saved);
      }}
    >
      <CardNotice text={cardNotice} />
      {!check && starters && starters.length > 0 && (
        <Field label={t.new.starter} help={t.new.starterHelp}>
          <select value={starter?.code ?? ""} onChange={(e) => setStarter(starters.find((s) => s.code === e.target.value) ?? null)} className={inputClass}>
            <option value="">{t.new.blank}</option>
            {starters.map((s) => (
              <option key={s.code} value={s.code}>
                {inLang(s.title)}
              </option>
            ))}
          </select>
        </Field>
      )}
      {/* Drawn again when a suggested check is chosen, so its words fill the boxes. */}
      <div key={starter?.code ?? "blank"} className="flex flex-col gap-5">
        <LocalizedField label={f.title} name="title" locales={session.tenant.locales} required={session.tenant.defaultLocale} maxLength={300} value={base?.title} />
        <LocalizedField label={f.description} name="description" locales={session.tenant.locales} multiline maxLength={4000} value={base?.description} />
        <div className="grid gap-5 sm:grid-cols-2">
          <Field label={f.requirements} help={f.requirementsHelp} optional>
            <input name="requirements" maxLength={400} dir="ltr" defaultValue={(base?.requirements ?? []).join(", ")} className={inputClass} />
          </Field>
          <Field label={f.frequency}>
            <input type="number" name="frequencyMonths" required min={1} max={60} defaultValue={base?.frequencyMonths ?? 12} dir="ltr" className={`${inputClass} max-w-32`} />
          </Field>
        </div>
      </div>
      <div className="grid gap-5 sm:grid-cols-2">
        <Field label={f.performer}>
          <PersonSelect name="performerId" purpose="compliance" required value={check?.performer ?? null} title={f.performer} onChange={(p) => setPerformer(p?.id ?? "")} />
        </Field>
        <Field label={f.reviewer} help={f.reviewerHelp} error={same ? t.errors.reviewer_is_performer : null}>
          <PersonSelect name="reviewerId" purpose="compliance_reviewer" required value={check?.reviewer ?? null} title={f.reviewer} exclude={performer ? [performer] : []} onChange={(p) => setReviewer(p?.id ?? "")} />
        </Field>
      </div>
      {!check && (
        <Field label={f.firstDueOn}>
          <input type="date" name="firstDueOn" required min={today} defaultValue={today} dir="ltr" className={`${inputClass} sm:max-w-56`} />
        </Field>
      )}
      {check?.current?.status === "open" && (
        <Field label={f.nextDueOn} help={f.nextDueOnHelp}>
          <input type="date" name="nextDueOn" required defaultValue={check.current.dueOn} dir="ltr" className={`${inputClass} sm:max-w-56`} />
        </Field>
      )}
    </FormDialog>
  );
}
