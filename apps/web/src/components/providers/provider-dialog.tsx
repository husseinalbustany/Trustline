"use client";

import { useState } from "react";
import { FormDialog, localizedIn, useExplain } from "@/components/actions/parts";
import { useSession } from "@/components/shell/session";
import { CardNotice, useCardNotice } from "@/components/ui/card-notice";
import { Field, inputClass } from "@/components/ui/field";
import { LocalizedField } from "@/components/ui/localized-field";
import { PersonSelect } from "@/components/ui/person-select";
import { api } from "@/lib/api";
import { complianceKinds, providerRelations, type ComplianceKind, type Provider } from "@/lib/providers";
import type { ProvidersText } from "./parts";

const areaClass = "w-full rounded-control border border-line-strong bg-panel px-3 py-2 text-sm font-normal";

/** 12 months after a day, as the AOC is valid (spec 3); the user may change it. */
const yearAfter = (day: string) => {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCFullYear(d.getUTCFullYear() + 1);
  return d.toISOString().slice(0, 10);
};

/**
 * Adds a provider, or changes one (`provider`). Dates are days, typed as
 * such; everything the API refuses is said in the dialog.
 */
export function ProviderDialog({
  lang,
  t,
  open,
  provider,
  onClose,
  onSaved,
}: {
  lang: string;
  t: ProvidersText;
  open: boolean;
  provider?: Provider | null;
  onClose: () => void;
  onSaved: (id: string) => void;
}) {
  const session = useSession();
  const explain = useExplain(t.errors);
  const cardNotice = useCardNotice();
  const f = t.fields;
  const [compliance, setCompliance] = useState<ComplianceKind>(provider?.compliance ?? "not_assessed");
  const [agreement, setAgreement] = useState(provider?.writtenAcknowledgement ?? false);
  const [aocDate, setAocDate] = useState(provider?.aocDate ?? "");
  const [aocExpires, setAocExpires] = useState(provider?.aocExpiresOn ?? "");
  const locales = session.tenant.locales;
  // A note in one box is kept in the reader's language when the client uses it, else in its own.
  const noteLang = locales.includes(lang) ? lang : session.tenant.defaultLocale;
  const inNote = (text: unknown, before?: Record<string, string | undefined> | null) => {
    const v = String(text ?? "").trim();
    return v ? { ...(before ?? {}), [noteLang]: v } : null;
  };

  return (
    <FormDialog
      open={open}
      onClose={onClose}
      title={provider ? t.editTitle : t.addTitle}
      confirm={t.save}
      busyLabel={t.saving}
      wide
      explain={explain}
      done={provider ? t.saved : t.added}
      onSubmit={async (data) => {
        const body = {
          name: localizedIn(data.name) ?? {},
          services: localizedIn(data.services) ?? {},
          accountData: data.relation,
          ownerId: data.ownerId,
          ...(provider ? {} : { status: data.status }),
          dueDiligenceOn: data.dueDiligenceOn || null,
          dueDiligenceNote: inNote(data.dueDiligenceNote, provider?.dueDiligenceNote),
          writtenAcknowledgement: agreement,
          agreementSignedOn: agreement ? data.agreementSignedOn || null : null,
          agreementReference: agreement ? String(data.agreementReference ?? "").trim() || null : null,
          compliance,
          // AOC dates only with an AOC: the API refuses them otherwise.
          ...(compliance === "aoc" ? { aocDate: aocDate || null, aocExpiresOn: aocExpires || null } : {}),
        };
        const saved = provider
          ? await api<Provider>(`/providers/${provider.id}`, { method: "PATCH", body: { ...body, revision: provider.revision } })
          : await api<Provider>("/providers", { method: "POST", body });
        onSaved(saved.id);
      }}
    >
      <CardNotice text={cardNotice} />
      <LocalizedField label={f.name} name="name" locales={locales} required={session.tenant.defaultLocale} maxLength={200} value={provider?.name} />
      <LocalizedField label={f.services} name="services" locales={locales} required={session.tenant.defaultLocale} multiline maxLength={2000} value={provider?.services} help={f.servicesHelp} />
      <fieldset className="flex flex-col gap-1.5 text-sm">
        <legend className="mb-1 font-medium">{f.relation}</legend>
        {providerRelations.map((r) => (
          <label key={r} className="flex min-h-9 items-start gap-2">
            <input type="radio" name="relation" value={r} required defaultChecked={provider?.accountData === r} className="mt-1 size-4 accent-accent" />
            <span>
              {t.relation[r]}
              <span className="block text-meta text-muted">{t.relationHelp[r]}</span>
            </span>
          </label>
        ))}
      </fieldset>
      <div className="grid gap-5 sm:grid-cols-2">
        <Field label={f.owner} help={f.ownerHelp}>
          <PersonSelect name="ownerId" purpose="provider" required value={provider?.owner ?? null} title={f.owner} />
        </Field>
        {!provider && (
          <Field label={f.status}>
            <select name="status" defaultValue="onboarding" className={inputClass}>
              <option value="onboarding">{t.status.onboarding}</option>
              <option value="active">{t.status.active}</option>
            </select>
          </Field>
        )}
      </div>

      <fieldset className="flex flex-col gap-4 rounded-control border border-line p-3">
        <legend className="px-1 text-sm font-medium">{t.sections.agreement}</legend>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={f.dueDiligenceOn} optional>
            <input type="date" name="dueDiligenceOn" defaultValue={provider?.dueDiligenceOn ?? ""} dir="ltr" className={inputClass} />
          </Field>
        </div>
        <Field label={f.dueDiligenceNote} optional>
          <textarea name="dueDiligenceNote" rows={2} maxLength={2000} dir="auto" defaultValue={provider?.dueDiligenceNote?.[noteLang] ?? ""} className={areaClass} />
        </Field>
        <label className="flex min-h-9 items-start gap-2 text-sm">
          <input type="checkbox" checked={agreement} onChange={(e) => setAgreement(e.target.checked)} className="mt-0.5 size-4 accent-accent" />
          {f.agreement}
        </label>
        {agreement && (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={f.agreementSignedOn} optional>
              <input type="date" name="agreementSignedOn" defaultValue={provider?.agreementSignedOn ?? ""} dir="ltr" className={inputClass} />
            </Field>
            <Field label={f.agreementReference} help={f.agreementReferenceHelp} optional>
              <input name="agreementReference" maxLength={200} defaultValue={provider?.agreementReference ?? ""} dir="ltr" className={inputClass} />
            </Field>
          </div>
        )}
      </fieldset>

      <fieldset className="flex flex-col gap-4 rounded-control border border-line p-3">
        <legend className="px-1 text-sm font-medium">{t.sections.compliance}</legend>
        <Field label={f.compliance}>
          <select value={compliance} onChange={(e) => setCompliance(e.target.value as ComplianceKind)} className={inputClass}>
            {complianceKinds.map((c) => (
              <option key={c} value={c}>
                {t.compliance[c]}
              </option>
            ))}
          </select>
        </Field>
        {compliance === "aoc" && (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={f.aocDate}>
              <input
                type="date"
                required
                value={aocDate}
                onChange={(e) => {
                  const next = e.target.value;
                  // The expiry follows the date until it is changed by hand.
                  if (next && (!aocExpires || aocExpires === yearAfter(aocDate || next))) setAocExpires(yearAfter(next));
                  setAocDate(next);
                }}
                dir="ltr"
                className={inputClass}
              />
            </Field>
            <Field label={f.aocExpiresOn} help={f.aocExpiresHelp}>
              <input type="date" required value={aocExpires} onChange={(e) => setAocExpires(e.target.value)} min={aocDate || undefined} dir="ltr" className={inputClass} />
            </Field>
          </div>
        )}
      </fieldset>
    </FormDialog>
  );
}
