"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useSession } from "@/components/shell/session";
import { Button } from "@/components/ui/button";
import { Field, inputClass } from "@/components/ui/field";
import { LocalizedField } from "@/components/ui/localized-field";
import { localeNames, hasLocale } from "@/i18n/config";
import { api } from "@/lib/api";
import type { OrgUnit } from "@/lib/identity";
import { pick, type Localized } from "@/lib/localized";
import { unitOptions } from "@/lib/org-units";
import { deliveries, type Course } from "@/lib/training";
import { useExplain, type TrainingText } from "./common";

const localizedOf = (data: FormData, name: string, locales: string[]): Localized | null => {
  const out: Localized = {};
  for (const l of locales) {
    const v = String(data.get(`${name}.${l}`) ?? "").trim();
    if (v) out[l] = v;
  }
  return Object.keys(out).length ? out : null;
};

/**
 * A course's details after it is created: how it is given, who owns it,
 * how long it takes, its renewal, its languages and whether it is in use.
 * Its name and content change through a new version.
 */
export function CourseDetailsForm({
  lang,
  t,
  course,
  onSaved,
  onCancel,
}: {
  lang: string;
  t: TrainingText;
  course: Course;
  onSaved: (next: Course) => void;
  onCancel: () => void;
}) {
  const session = useSession();
  const [units, setUnits] = useState<OrgUnit[]>([]);
  const [people, setPeople] = useState<{ id: string; name: Localized }[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const explain = useExplain(t);
  const reach = session.scope?.["training.manage"];
  const inLang = (x: Localized | null | undefined) => pick(x, lang, session.tenant.defaultLocale);
  const c = t.courses;
  const fixed = (course.versions ?? []).some((v) => v.status !== "draft");

  const ownerName = course.people?.[course.ownerId]?.name;
  useEffect(() => {
    let current = true;
    api<OrgUnit[]>("/org-units").then((u) => current && setUnits(u), () => {});
    api<{ items: { id: string; name: Localized }[] }>("/training/people?pageSize=100").then(
      (next) =>
        current &&
        setPeople(
          next.items.some((x) => x.id === course.ownerId)
            ? next.items
            : [{ id: course.ownerId, name: ownerName ?? {} }, ...next.items],
        ),
      () => current && setPeople([]),
    );
    return () => {
      current = false;
    };
  }, [course.ownerId, ownerName]);

  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const months = Number(data.get("renewalMonths"));
    const owner = String(data.get("ownerId") ?? "");
    setBusy(true);
    setError(null);
    try {
      const next = await api<Course>(`/training/courses/${course.id}`, {
        method: "PATCH",
        body: {
          description: localizedOf(data, "description", session.tenant.locales),
          delivery: String(data.get("delivery")),
          ...(owner ? { ownerId: owner } : {}),
          ownerUnitId: String(data.get("ownerUnitId")),
          durationMinutes: Number(data.get("durationMinutes")),
          renewalMonths: months || null,
          renewBeforeDays: Number(data.get("renewBeforeDays")),
          retrainWithinDays: Number(data.get("retrainWithinDays")),
          // Fixed once a version is published: changed only through a new version.
          ...(fixed ? {} : { locales: session.tenant.locales.filter((l) => data.get(`locale-${l}`) === "on") }),
          active: data.get("active") === "on",
          revision: course.revision,
        },
      });
      onSaved(next);
    } catch (err) {
      setError(explain(err));
      setBusy(false);
    }
  }

  const allowed = units.filter(
    (u) => u.id === course.ownerUnitId || reach === "all" || (Array.isArray(reach) && reach.includes(u.id)),
  );
  return (
    <form onSubmit={save} className="mt-4 flex flex-col gap-4 rounded-panel border border-line bg-sunken p-4">
      <h2 className="text-base font-semibold">{c.editDetails}</h2>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={c.delivery}>
          <select name="delivery" required defaultValue={course.delivery} className={inputClass}>
            {deliveries.map((d) => (
              <option key={d} value={d}>
                {t.delivery[d]}
              </option>
            ))}
          </select>
        </Field>
        <Field label={c.ownerUnit}>
          <select name="ownerUnitId" required defaultValue={course.ownerUnitId} key={allowed.length} className={inputClass}>
            {unitOptions(allowed, (u) => inLang(u.name)).map((u) => (
              <option key={u.id} value={u.id}>
                {u.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label={c.owner}>
          <select name="ownerId" defaultValue={course.ownerId} key={people.length} className={inputClass}>
            {people.length === 0 && <option value="">{inLang(course.people?.[course.ownerId]?.name) || t.someone}</option>}
            {people.map((p) => (
              <option key={p.id} value={p.id}>
                {inLang(p.name)}
              </option>
            ))}
          </select>
        </Field>
        <Field label={c.duration}>
          <input name="durationMinutes" type="number" min={1} max={10000} required dir="ltr" defaultValue={course.durationMinutes} className={inputClass} />
        </Field>
        <Field label={c.renewal} help={c.renewalHelp}>
          <input name="renewalMonths" type="number" min={1} max={120} dir="ltr" defaultValue={course.renewalMonths ?? ""} className={inputClass} />
        </Field>
        <Field label={c.renewBefore} help={c.renewBeforeHelp}>
          <input name="renewBeforeDays" type="number" min={1} max={365} required dir="ltr" defaultValue={course.renewBeforeDays ?? 60} className={inputClass} />
        </Field>
        <Field label={c.retrainWithin} help={c.retrainWithinHelp}>
          <input name="retrainWithinDays" type="number" min={1} max={365} required dir="ltr" defaultValue={course.retrainWithinDays ?? 30} className={inputClass} />
        </Field>
      </div>
      <LocalizedField label={c.descriptionLabel} name="description" locales={session.tenant.locales} multiline maxLength={2000} value={course.description} />
      <fieldset className="flex flex-col gap-1">
        <legend className="mb-1 text-sm font-medium">{c.locales}</legend>
        <p className="text-meta text-muted">{fixed ? c.localesFixed : c.localesHelp}</p>
        {session.tenant.locales.map((l) => (
          <label key={l} className="flex min-h-9 items-center gap-2 text-sm">
            <input type="checkbox" name={`locale-${l}`} defaultChecked={course.locales.includes(l)} disabled={fixed} className="size-4 accent-accent" />
            {hasLocale(l) ? localeNames[l] : l}
          </label>
        ))}
      </fieldset>
      <label className="flex min-h-9 items-center gap-2 text-sm">
        <input type="checkbox" name="active" defaultChecked={course.active} className="size-4 accent-accent" />
        {c.inUse}
      </label>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={busy}>
          {t.save}
        </Button>
        <Button variant="secondary" onClick={onCancel}>
          {t.cancel}
        </Button>
      </div>
    </form>
  );
}
