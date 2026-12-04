"use client";

import { FormDialog, localizedIn, useExplain } from "@/components/actions/parts";
import { useSession } from "@/components/shell/session";
import { CardNotice, useCardNotice } from "@/components/ui/card-notice";
import { Field, inputClass } from "@/components/ui/field";
import { LocalizedField } from "@/components/ui/localized-field";
import { PersonSelect } from "@/components/ui/person-select";
import { api, statusOf } from "@/lib/api";
import { componentKinds, scopes, type Component } from "@/lib/inventory";
import type { InventoryText } from "./parts";

/** Adds a system component, or changes one (`item`). */
export function ComponentDialog({
  t,
  open,
  item,
  onClose,
  onSaved,
  onStale,
}: {
  t: InventoryText;
  open: boolean;
  item?: Component | null;
  onClose: () => void;
  onSaved: (id: string) => void;
  /** Someone else changed it meanwhile: read it again. */
  onStale?: () => void;
}) {
  const session = useSession();
  const explain = useExplain(t.errors);
  const cardNotice = useCardNotice();
  const f = t.fields;
  const locales = session.tenant.locales;

  return (
    <FormDialog
      open={open}
      onClose={onClose}
      title={item ? t.components.editTitle : t.components.addTitle}
      confirm={t.save}
      busyLabel={t.saving}
      wide
      explain={explain}
      done={item ? t.saved : t.components.added}
      onSubmit={async (data) => {
        const body = {
          name: localizedIn(data.name) ?? {},
          purpose: localizedIn(data.purpose),
          kind: data.kind,
          scope: data.scope,
          location: String(data.location ?? "").trim() || null,
          ownerId: data.ownerId,
        };
        try {
          const saved = item
            ? await api<Component>(`/inventory/components/${item.id}`, { method: "PATCH", body: { ...body, revision: item.revision } })
            : await api<Component>("/inventory/components", { method: "POST", body });
          onSaved(saved.id);
        } catch (err) {
          if (statusOf(err) === 409) onStale?.();
          throw err;
        }
      }}
    >
      <CardNotice text={cardNotice} />
      <LocalizedField label={f.name} name="name" locales={locales} required={session.tenant.defaultLocale} maxLength={200} value={item?.name} />
      <LocalizedField label={f.componentPurpose} name="purpose" locales={locales} multiline maxLength={2000} value={item?.purpose} help={f.componentPurposeHelp} />
      <div className="grid gap-5 sm:grid-cols-2">
        <Field label={f.kind}>
          <select name="kind" required defaultValue={item?.kind ?? ""} className={inputClass}>
            <option value="" disabled>
              {f.choose}
            </option>
            {componentKinds.map((k) => (
              <option key={k} value={k}>
                {t.componentKind[k]}
              </option>
            ))}
          </select>
        </Field>
        <Field label={f.owner} help={f.ownerHelp}>
          <PersonSelect name="ownerId" purpose="inventory" required value={item?.owner ?? null} title={f.owner} />
        </Field>
      </div>
      <fieldset className="flex flex-col gap-1.5 text-sm">
        <legend className="mb-1 font-medium">{f.scope}</legend>
        {scopes.map((s) => (
          <label key={s} className="flex min-h-9 items-start gap-2">
            <input type="radio" name="scope" value={s} required defaultChecked={item?.scope === s} className="mt-1 size-4 accent-accent" />
            <span>
              {t.scope[s]}
              <span className="block text-meta text-muted">{t.scopeHelp[s]}</span>
            </span>
          </label>
        ))}
      </fieldset>
      <Field label={f.location} help={f.locationHelp} optional>
        <input name="location" maxLength={200} dir="auto" defaultValue={item?.location ?? ""} className={inputClass} />
      </Field>
    </FormDialog>
  );
}
