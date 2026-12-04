"use client";

import { useEffect, useState } from "react";
import { FormDialog } from "@/components/actions/parts";
import { useSession } from "@/components/shell/session";
import { CardNotice, useCardNotice } from "@/components/ui/card-notice";
import { Field } from "@/components/ui/field";
import { Pill } from "@/components/ui/pill";
import { Tabs } from "@/components/ui/tabs";
import type { Dictionary } from "@/i18n/dictionaries";
import { api } from "@/lib/api";
import { fill } from "@/lib/format";
import {
  componentsPath,
  cryptoListPath,
  type ComponentItem,
  type CryptoItem,
  type Page,
  type Scope,
} from "@/lib/inventory";

export type InventoryText = Dictionary["inventory"];

export const areaClass = "w-full rounded-control border border-line-strong bg-panel px-3 py-2 text-sm font-normal";

/** Whole-organization rights only (spec, decision 4). */
export const inventoryRights = (session: { scope?: Record<string, "all" | string[]> | null }) => ({
  view: session.scope?.["inventory.view"] === "all" || session.scope?.["inventory.manage"] === "all",
  manage: session.scope?.["inventory.manage"] === "all",
});

export const scopeTone: Record<Scope, "danger" | "warn" | "info" | "neutral"> = {
  cde: "danger",
  connected: "warn",
  security_impacting: "info",
  out_of_scope: "neutral",
};

/** A note in one box is kept in the reader's language when the client uses it, else in its own. */
export function useNoteLang(lang: string) {
  const session = useSession();
  return session.tenant.locales.includes(lang) ? lang : session.tenant.defaultLocale;
}

/** The two registers, each with its own address. */
export function InventoryTabs({ lang, t, current }: { lang: string; t: InventoryText; current: "components" | "crypto" }) {
  return (
    <Tabs
      label={t.tabs.label}
      current={current}
      tabs={[
        { key: "components", href: componentsPath(lang), label: t.tabs.components },
        { key: "crypto", href: cryptoListPath(lang), label: t.tabs.crypto },
      ]}
    />
  );
}

/**
 * Where a key or certificate stands: retired, past its end date, or ending
 * within 30 days, from the API's state. With `calm`, on its own page, also
 * an end date that is still far. The day, not a count of days, so no plural.
 */
export function CryptoPills({
  t,
  item,
  day,
  calm = false,
}: {
  t: InventoryText;
  item: Pick<CryptoItem, "active" | "state" | "endsOn">;
  day: (d: string | null | undefined) => string | null;
  calm?: boolean;
}) {
  const p = t.pill;
  if (!item.active) return <Pill tone="neutral">{p.retired}</Pill>;
  if (item.state === "expired") return <Pill tone="danger">{fill(p.expired, { date: day(item.endsOn) ?? "" })}</Pill>;
  if (item.state === "expiring") return <Pill tone="warn">{fill(p.expiring, { date: day(item.endsOn) ?? "" })}</Pill>;
  if (!calm) return null;
  return item.endsOn ? <Pill tone="good">{fill(p.endsOn, { date: day(item.endsOn) ?? "" })}</Pill> : <Pill tone="neutral">{p.noEnd}</Pill>;
}

/**
 * The components in use, to choose the one a key or certificate serves:
 * every page of them, as the inventory is small. `null` while loading.
 */
export function useActiveComponents(on: boolean) {
  const [items, setItems] = useState<ComponentItem[] | null>(null);
  useEffect(() => {
    if (!on) return;
    let current = true;
    (async () => {
      const all: ComponentItem[] = [];
      for (let at = 1; at <= 25; at++) {
        const r = await api<Page<ComponentItem>>(`/inventory/components?status=active&page=${at}`);
        all.push(...r.items);
        if (r.items.length === 0 || all.length >= r.total) break;
      }
      return all;
    })().then(
      (all) => current && setItems(all),
      () => current && setItems([]),
    );
    return () => {
      current = false;
    };
  }, [on]);
  return items;
}

/**
 * Retires a component, or a key or certificate: never deleted, it stays as
 * history, with the reason given here.
 */
export function RetireDialog({
  lang,
  t,
  open,
  title,
  body,
  explain,
  onClose,
  onRetire,
}: {
  lang: string;
  t: InventoryText;
  open: boolean;
  title: string;
  body: string;
  explain: (err: unknown) => string;
  onClose: () => void;
  onRetire: (reason: Record<string, string>) => Promise<void>;
}) {
  const noteLang = useNoteLang(lang);
  const cardNotice = useCardNotice();
  return (
    <FormDialog
      open={open}
      onClose={onClose}
      title={title}
      intro={body}
      confirm={t.retire.button}
      busyLabel={t.saving}
      danger
      explain={explain}
      done={t.retire.done}
      onSubmit={async (data) => {
        await onRetire({ [noteLang]: String(data.reason ?? "").trim() });
      }}
    >
      <CardNotice text={cardNotice} />
      <Field label={t.retire.reason} help={t.retire.reasonHelp}>
        <textarea name="reason" required rows={3} maxLength={2000} dir="auto" className={areaClass} />
      </Field>
    </FormDialog>
  );
}
