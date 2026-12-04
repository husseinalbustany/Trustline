"use client";

import { useState } from "react";
import { FormDialog, localizedIn, useExplain } from "@/components/actions/parts";
import { useSession } from "@/components/shell/session";
import { CardNotice, useCardNotice } from "@/components/ui/card-notice";
import { Field, inputClass } from "@/components/ui/field";
import { LocalizedField } from "@/components/ui/localized-field";
import { PersonSelect } from "@/components/ui/person-select";
import { api, statusOf } from "@/lib/api";
import { cryptoKinds, type Crypto, type CryptoKind } from "@/lib/inventory";
import { pick } from "@/lib/localized";
import { useActiveComponents, type InventoryText } from "./parts";

/**
 * Adds a key or certificate, or changes one (`item`). Only what identifies
 * it: no key material, private key or certificate file is ever asked for.
 * Its kind is fixed once added. `componentId` starts it on a component.
 */
export function CryptoDialog({
  lang,
  t,
  open,
  item,
  componentId,
  onClose,
  onSaved,
  onStale,
}: {
  lang: string;
  t: InventoryText;
  open: boolean;
  item?: Crypto | null;
  componentId?: string;
  onClose: () => void;
  onSaved: (id: string) => void;
  onStale?: () => void;
}) {
  const session = useSession();
  const explain = useExplain(t.errors);
  const cardNotice = useCardNotice();
  const f = t.fields;
  const locales = session.tenant.locales;
  const [kind, setKind] = useState<CryptoKind | "">(item?.kind ?? "");
  const components = useActiveComponents(open);
  const linked = item?.componentId ?? componentId ?? "";
  // The component it serves now, even retired, stays shown; only a change is sent.
  const listed = components ?? [];
  const keepsRetired = item?.component && !listed.some((c) => c.id === item.component?.id) ? item.component : null;

  return (
    <FormDialog
      open={open}
      onClose={onClose}
      title={item ? t.crypto.editTitle : t.crypto.addTitle}
      intro={t.crypto.noSecrets}
      confirm={t.save}
      busyLabel={t.saving}
      wide
      explain={explain}
      done={item ? t.saved : t.crypto.added}
      onSubmit={async (data) => {
        // A list still loading is disabled, so not sent: the link stays as it was.
        const chosen = components ? String(data.componentId ?? "") || null : linked || null;
        const body = {
          name: localizedIn(data.name) ?? {},
          purpose: localizedIn(data.purpose),
          algorithm: String(data.algorithm ?? "").trim(),
          issuer: kind === "certificate" ? String(data.issuer ?? "").trim() || null : null,
          ...(!item || chosen !== (item.componentId ?? null) ? { componentId: chosen } : {}),
          ownerId: data.ownerId,
          endsOn: String(data.endsOn ?? "") || null,
        };
        try {
          const saved = item
            ? await api<Crypto>(`/inventory/crypto/${item.id}`, { method: "PATCH", body: { ...body, revision: item.revision } })
            : await api<Crypto>("/inventory/crypto", { method: "POST", body: { ...body, kind } });
          onSaved(saved.id);
        } catch (err) {
          if (statusOf(err) === 409) onStale?.();
          throw err;
        }
      }}
    >
      <CardNotice text={cardNotice} />
      <LocalizedField label={f.name} name="name" locales={locales} required={session.tenant.defaultLocale} maxLength={200} value={item?.name} />
      {item ? (
        <p className="text-sm">
          <span className="font-medium">{f.cryptoKind}</span>: {t.cryptoKind[item.kind]}
        </p>
      ) : (
        <fieldset className="flex flex-col gap-1.5 text-sm">
          <legend className="mb-1 font-medium">{f.cryptoKind}</legend>
          {cryptoKinds.map((k) => (
            <label key={k} className="flex min-h-9 items-center gap-2">
              <input type="radio" name="kind" value={k} required checked={kind === k} onChange={() => setKind(k)} className="size-4 accent-accent" />
              {t.cryptoKind[k]}
            </label>
          ))}
        </fieldset>
      )}
      <LocalizedField label={f.cryptoPurpose} name="purpose" locales={locales} multiline maxLength={2000} value={item?.purpose} help={f.cryptoPurposeHelp} />
      <div className="grid gap-5 sm:grid-cols-2">
        <Field label={f.algorithm} help={f.algorithmHelp}>
          <input name="algorithm" required maxLength={200} dir="ltr" defaultValue={item?.algorithm ?? ""} className={inputClass} />
        </Field>
        {kind === "certificate" && (
          <Field label={f.issuer} help={f.issuerHelp} optional>
            <input name="issuer" maxLength={200} dir="auto" defaultValue={item?.issuer ?? ""} className={inputClass} />
          </Field>
        )}
        <Field label={kind === "key" ? f.endsOnKey : f.endsOnCertificate} help={f.endsOnHelp} optional>
          <input type="date" name="endsOn" defaultValue={item?.endsOn ?? ""} dir="ltr" className={inputClass} />
        </Field>
        <Field label={f.owner} help={f.cryptoOwnerHelp}>
          <PersonSelect name="ownerId" purpose="inventory" required value={item?.owner ?? null} title={f.owner} />
        </Field>
      </div>
      <Field label={f.component} help={f.componentHelp} optional>
        <select key={components ? "ready" : "loading"} name="componentId" defaultValue={linked} disabled={!components} className={inputClass}>
          <option value="">{components ? f.noComponent : t.loadingComponents}</option>
          {keepsRetired && (
            <option value={keepsRetired.id}>
              {keepsRetired.reference} · {pick(keepsRetired.name, lang, session.tenant.defaultLocale)}
            </option>
          )}
          {listed.map((c) => (
            <option key={c.id} value={c.id}>
              {c.reference} · {pick(c.name, lang, session.tenant.defaultLocale)}
            </option>
          ))}
        </select>
      </Field>
    </FormDialog>
  );
}
