"use client";

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { useSession } from "@/components/shell/session";
import { useSubscriptionRefusal } from "@/components/shell/subscription";
import { Button } from "@/components/ui/button";
import { CardNotice, useCardNotice } from "@/components/ui/card-notice";
import { Dialog } from "@/components/ui/dialog";
import { Field, inputClass } from "@/components/ui/field";
import { LocalizedField } from "@/components/ui/localized-field";
import { PersonSelect, type PeoplePurpose } from "@/components/ui/person-select";
import { Pill } from "@/components/ui/pill";
import { useToast } from "@/components/ui/toast";
import { useUiWords } from "@/components/ui/words";
import {
  actionHierarchies,
  actionStrengths,
  explainWith,
  stateOf,
  stateWord,
  type ActionsText,
} from "@/lib/actions";
import { api } from "@/lib/api";
import type { OrgUnit } from "@/lib/identity";
import { pick, readForm, type Localized } from "@/lib/localized";
import { unitOptions } from "@/lib/org-units";
import { todayIn } from "@/lib/policies";

export const areaClass =
  "w-full rounded-control border border-line-strong bg-panel px-3 py-2 text-sm font-normal";

export type Person = { id: string; name: Localized };

/** The rights under which the API's people picker answers for an action's owner. */
const ASSIGNERS = ["actions.manage", "risks.manage", "incidents.triage", "investigations.manage"];

/** The words for a refusal: the subscription's own first, then the screen's. */
export function useExplain(errors: Record<string, string>) {
  const refusal = useSubscriptionRefusal();
  return (err: unknown) => refusal(err) ?? explainWith(errors, err);
}

/**
 * The people one may name: the API's picker (`GET /people`), which answers
 * within what the caller may assign (`action`: where they manage actions
 * of any source; `committee`: everyone, for whoever keeps or chairs
 * committees), and refuses anyone else. Those the page already names, and
 * oneself, are always offered. The picker answers fifty at a time, by
 * name; the API still decides who may be named.
 */
export function usePeopleOptions(known: Person[] = [], purpose: "action" | "committee" = "action", on = true): Person[] {
  const session = useSession();
  const [listed, setListed] = useState<Person[] | null>(null);
  // Asked only of someone who assigns: the API refuses anyone else. Who
  // chairs a committee is not in the session, so that one is always asked.
  const asks = on && (purpose === "committee" || ASSIGNERS.some((p) => session.permissions.includes(p)));
  useEffect(() => {
    if (!asks) return;
    let current = true;
    api<{ items: Person[] }>(`/people?for=${purpose}`)
      .then((list) => current && setListed(list.items.map(({ id, name }) => ({ id, name }))))
      // Not someone who assigns: the page's own names will do.
      .catch(() => current && setListed([]));
    return () => {
      current = false;
    };
  }, [purpose, asks]);
  const out = new Map<string, Person>();
  for (const p of listed ?? []) out.set(p.id, p);
  for (const p of known) if (!out.has(p.id)) out.set(p.id, p);
  if (!out.has(session.user.id)) out.set(session.user.id, { id: session.user.id, name: session.user.name });
  return [...out.values()];
}

/** The organization's units, for a form that picks one. Empty until read. */
export function useUnits(): OrgUnit[] {
  const [units, setUnits] = useState<OrgUnit[]>([]);
  useEffect(() => {
    let current = true;
    api<OrgUnit[]>("/org-units")
      .then((list) => current && setUnits(list))
      .catch(() => current && setUnits([]));
    return () => {
      current = false;
    };
  }, []);
  return units;
}

/** The one state of an action, as a pill. */
export function StatePill({ t, action }: { t: ActionsText; action: Parameters<typeof stateOf>[0] }) {
  const state = stateOf(action);
  return <Pill tone={state.tone}>{stateWord(t, state.key)}</Pill>;
}

/**
 * A short form over the page (ui-refresh 5.4, principle 6): the page under
 * it does not move. A refusal is said in the dialog; a success closes it
 * and is said in a toast. Closed, it holds nothing typed.
 */
export function FormDialog({
  open,
  onClose,
  title,
  intro,
  confirm,
  busyLabel,
  danger = false,
  wide = false,
  onSubmit,
  explain,
  done,
  blocked = false,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  intro?: ReactNode;
  confirm: string;
  busyLabel: string;
  danger?: boolean;
  wide?: boolean;
  /** Sends the form; throws what the API answered when refused. */
  onSubmit: (data: Record<string, unknown>, form: HTMLFormElement) => Promise<void>;
  explain: (err: unknown) => string;
  /** Said in a toast once done. */
  done?: string;
  /** Not ready to send yet; the form says why. */
  blocked?: boolean;
  children: ReactNode;
}) {
  const w = useUiWords();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const confirmButton = useRef<HTMLButtonElement>(null);

  const close = () => {
    setError(null);
    onClose();
  };

  async function send(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    setBusy(true);
    setError(null);
    try {
      await onSubmit(readForm(form), form);
      setBusy(false);
      close();
      if (done) toast(done);
    } catch (err) {
      // The button was disabled while busy, which drops focus to the page:
      // put it back on the button, under the refusal that is read out.
      flushSync(() => {
        setError(explain(err));
        setBusy(false);
      });
      confirmButton.current?.focus();
    }
  }

  return (
    <Dialog open={open} onClose={() => !busy && close()} title={title} locked={busy} width={wide ? "lg" : "md"}>
      <form onSubmit={(e) => void send(e)} className="flex flex-col gap-5">
        {intro && <div className="text-sm text-muted">{intro}</div>}
        {children}
        {error && (
          <p role="alert" className="rounded-control border border-danger/40 bg-danger-soft px-3 py-2 text-sm text-danger">
            {error}
          </p>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="secondary" onClick={close} disabled={busy}>
            {w?.cancel}
          </Button>
          <Button ref={confirmButton} type="submit" variant={danger ? "danger" : "primary"} busy={busy} disabled={blocked}>
            {busy ? busyLabel : confirm}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

/** A per-language text as the API takes it: only the languages written in. */
export function localizedIn(value: unknown): Localized | null {
  if (!value || typeof value !== "object") return null;
  const kept = Object.entries(value as Record<string, unknown>).filter(([, v]) => typeof v === "string" && v.trim());
  return kept.length ? (Object.fromEntries(kept) as Localized) : null;
}

/** What the action fields below send, read from their form. */
export function actionInput(data: Record<string, unknown>) {
  const text = (key: string) => (typeof data[key] === "string" && data[key] ? (data[key] as string) : undefined);
  return {
    title: localizedIn(data.title) ?? {},
    description: localizedIn(data.description),
    ownerId: text("ownerId"),
    dueOn: text("dueOn"),
    strength: text("strength"),
    ...("hierarchy" in data ? { hierarchy: text("hierarchy") ?? null } : {}),
    // "" is the whole organization where the form offers it.
    ...("orgUnitId" in data ? { orgUnitId: text("orgUnitId") ?? null } : {}),
  };
}

/**
 * The fields of an action: what is to be done, by whom, by when, and how
 * strong it is. Shared by a new standalone action, an incident's, a
 * committee's proposed action, and the edit of any of them.
 */
export function ActionFields({
  t,
  lang,
  people,
  units,
  value,
  unit = false,
  hierarchy = true,
  due = true,
  owner = true,
  defaultStrength,
  purpose = "action",
}: {
  t: ActionsText;
  lang: string;
  /** Those the page already names, always offered as an owner; others are found by typing. */
  people: Person[];
  /** Whom the people search answers for: a committee's actions go to anyone. */
  purpose?: PeoplePurpose;
  /** With `unit`: the units to choose from. */
  units?: OrgUnit[];
  value?: {
    title?: Localized | null;
    description?: Localized | null;
    ownerId?: string | null;
    orgUnitId?: string | null;
    dueOn?: string | null;
    strength?: string | null;
    hierarchy?: string | null;
  };
  /**
   * Whether the unit is asked. `whole` and `optional` offer the whole
   * organization as the empty choice; `required` asks for one of `units`.
   */
  unit?: false | "optional" | "whole" | "required";
  hierarchy?: boolean;
  /** The due day and the owner have their own forms on an action's page. */
  due?: boolean;
  owner?: boolean;
  defaultStrength?: string;
}) {
  const cardNotice = useCardNotice();
  const session = useSession();
  const { locales, defaultLocale, timeZone } = session.tenant;
  const name = (text: Localized | null | undefined) => pick(text, lang, defaultLocale);
  return (
    <>
      <CardNotice text={cardNotice} />
      <LocalizedField label={t.fields.title} name="title" locales={locales} required={defaultLocale} maxLength={300} value={value?.title} />
      <LocalizedField label={t.fields.description} name="description" locales={locales} multiline maxLength={4000} value={value?.description} />
      <div className="grid gap-5 sm:grid-cols-2">
        {owner && (
          <Field label={t.fields.owner}>
            <PersonSelect name="ownerId" required purpose={purpose} known={people} value={people.find((p) => p.id === value?.ownerId) ?? null} />
          </Field>
        )}
        {due && (
          <Field label={t.fields.dueOn}>
            <input type="date" name="dueOn" required min={todayIn(timeZone)} defaultValue={value?.dueOn ?? ""} dir="ltr" className={inputClass} />
          </Field>
        )}
        {unit && (
          <Field label={t.fields.unit} optional={unit === "optional"}>
            <select name="orgUnitId" required={unit === "required"} defaultValue={value?.orgUnitId ?? ""} className={inputClass}>
              {/* Empty is the whole organization, where the person may choose it. */}
              <option value="" disabled={unit === "required"}>
                {unit === "required" ? t.choose : t.wholeOrganization}
              </option>
              {unitOptions(units ?? [], (u) => name(u.name)).map((o) => (
                <option key={o.id} value={o.id}>
                  {o.label}
                </option>
              ))}
            </select>
          </Field>
        )}
      </div>
      <Field label={t.fields.strength} help={t.fields.strengthHelp}>
        <select name="strength" required defaultValue={value?.strength ?? defaultStrength ?? ""} className={inputClass}>
          <option value="" disabled>
            {t.choose}
          </option>
          {actionStrengths.map((s) => (
            <option key={s} value={s}>
              {t.strength[s]}
            </option>
          ))}
        </select>
      </Field>
      {hierarchy && (
        <Field label={t.fields.hierarchy} optional>
          <select name="hierarchy" defaultValue={value?.hierarchy ?? ""} className={inputClass}>
            <option value="">{t.fields.hierarchyNone}</option>
            {actionHierarchies.map((h) => (
              <option key={h} value={h}>
                {t.fields.hierarchyOptions[h]}
              </option>
            ))}
          </select>
        </Field>
      )}
    </>
  );
}
