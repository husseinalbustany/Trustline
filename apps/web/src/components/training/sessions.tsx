"use client";

import { DataList, ListEmpty } from "@/components/ui/data-list";
import { Plus } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useLayoutEffect, useState, type FormEvent } from "react";
import { useSession } from "@/components/shell/session";
import { Button } from "@/components/ui/button";
import { Field, inputClass } from "@/components/ui/field";
import { LocalizedField } from "@/components/ui/localized-field";
import { PageHeader } from "@/components/ui/page-header";
import { Panel } from "@/components/ui/panel";
import { Pill } from "@/components/ui/pill";
import { localeNames, hasLocale } from "@/i18n/config";
import { api } from "@/lib/api";
import { dateTimeFormat, fill, momentFrom } from "@/lib/format";
import { isReviewer, type OrgUnit } from "@/lib/identity";
import { pick, type Localized } from "@/lib/localized";
import { unitOptions } from "@/lib/org-units";
import { momentOf } from "@/lib/time-zone";
import { sessionPath, type Course, type SessionInList, type SessionStatus } from "@/lib/training";
import { loadProblem, problemText, useExplain, type TrainingText } from "./common";
import { PeoplePicker } from "./people-picker";

export const statusTone = { planned: "info", signing: "info", held: "good", cancelled: "neutral" } as const;

const localizedOf = (data: FormData, name: string, locales: string[]): Localized | null => {
  const out: Localized = {};
  for (const l of locales) {
    const v = String(data.get(`${name}.${l}`) ?? "").trim();
    if (v) out[l] = v;
  }
  return Object.keys(out).length ? out : null;
};

/** People to choose from: active staff within the reader's training reach. */
export function useStaff(wanted: boolean) {
  const [people, setPeople] = useState<{ id: string; name: Localized }[]>([]);
  useEffect(() => {
    if (!wanted) return;
    let current = true;
    api<{ items: { id: string; name: Localized; orgUnitId: string | null }[] }>("/training/people?pageSize=100").then(
      (next) => current && setPeople(next.items),
      () => {},
    );
    return () => {
      current = false;
    };
  }, [wanted]);
  return people;
}

/** Sessions: those the reader manages, teaches or is on; a new one for managers. */
export function Sessions({ lang, t }: { lang: string; t: TrainingText }) {
  const session = useSession();
  const router = useRouter();
  const [status, setStatus] = useState<SessionStatus | "">("");
  const [items, setItems] = useState<SessionInList[] | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [courses, setCourses] = useState<Course[]>([]);
  const [units, setUnits] = useState<OrgUnit[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const explain = useExplain(t);
  const reach = session.scope?.["training.manage"];
  const manages = !!reach && !isReviewer(session);
  const [trainers, setTrainers] = useState<Map<string, Localized>>(new Map());
  const moments = dateTimeFormat(lang, session.tenant.timeZone);
  const inLang = (x: Localized | null | undefined) => pick(x, lang, session.tenant.defaultLocale);
  const s = t.sessions;
  useLayoutEffect(
    () => () => {
      setCreating(false);
      setTrainers(new Map());
    },
    [],
  );

  useEffect(() => {
    let current = true;
    const query = new URLSearchParams({ pageSize: "100", ...(status ? { status } : {}) });
    api<{ items: SessionInList[] }>(`/training/sessions?${query}`)
      .then((next) => {
        if (!current) return;
        setItems(next.items);
        setFailed(null);
      })
      .catch((err) => current && setFailed(loadProblem(err)));
    return () => {
      current = false;
    };
  }, [status]);

  useEffect(() => {
    if (!creating) return;
    let current = true;
    api<{ items: Course[] }>("/training/courses?pageSize=100").then(
      (next) =>
        current &&
        setCourses(next.items.filter((c) => c.active && c.publishedVersion != null && c.delivery !== "online")),
      () => {},
    );
    api<OrgUnit[]>("/org-units").then((u) => current && setUnits(u), () => {});
    return () => {
      current = false;
    };
  }, [creating]);

  async function create(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const zone = session.tenant.timeZone;
    const startsAt = momentOf(String(data.get("startsAt") ?? ""), zone);
    const endsAt = momentOf(String(data.get("endsAt") ?? ""), zone);
    const capacity = Number(data.get("capacity"));
    setBusy(true);
    setError(null);
    try {
      const made = await api<{ id: string }>("/training/sessions", {
        method: "POST",
        body: {
          courseId: String(data.get("courseId")),
          orgUnitId: String(data.get("orgUnitId")),
          startsAt: startsAt?.toISOString(),
          endsAt: endsAt?.toISOString(),
          place: localizedOf(data, "place", session.tenant.locales),
          locale: String(data.get("locale")),
          trainerIds: [...trainers.keys()],
          capacity: capacity || null,
          walkIns: data.get("walkIns") === "on",
        },
      });
      setTrainers(new Map());
      router.push(sessionPath(lang, made.id));
      return;
    } catch (err) {
      setError(explain(err));
    }
    setBusy(false);
  }

  const allowed = units.filter((u) => reach === "all" || (Array.isArray(reach) && reach.includes(u.id)));
  return (
    <>
      <PageHeader
        title={s.title}
        description={s.description}
        actions={
          manages &&
          !creating && (
            <Button onClick={() => setCreating(true)}>
              <Plus className="size-4" aria-hidden />
              {s.new}
            </Button>
          )
        }
      />
      {creating && (
        <form onSubmit={create} className="mt-6 flex flex-col gap-4 rounded-panel border border-line bg-sunken p-4">
          <h2 className="text-base font-semibold">{s.new}</h2>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={s.course} help={s.courseHelp}>
              <select name="courseId" required defaultValue="" className={inputClass}>
                <option value="" disabled>
                  {t.choose}
                </option>
                {courses.map((c) => (
                  <option key={c.id} value={c.id}>
                    {`${c.code} · ⁨${inLang(c.name)}⁩`}
                  </option>
                ))}
              </select>
            </Field>
            <Field label={s.unit}>
              <select name="orgUnitId" required defaultValue="" className={inputClass}>
                <option value="" disabled>
                  {t.choose}
                </option>
                {unitOptions(allowed, (u) => inLang(u.name)).map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.label}
                  </option>
                ))}
              </select>
            </Field>
            <Field label={s.startsAt}>
              <input name="startsAt" type="datetime-local" required dir="ltr" className={inputClass} />
            </Field>
            <Field label={s.endsAt}>
              <input name="endsAt" type="datetime-local" required dir="ltr" className={inputClass} />
            </Field>
            <Field label={s.language} help={s.languageHelp}>
              <select name="locale" required defaultValue={session.tenant.defaultLocale} className={inputClass}>
                {session.tenant.locales.map((l) => (
                  <option key={l} value={l}>
                    {hasLocale(l) ? localeNames[l] : l}
                  </option>
                ))}
              </select>
            </Field>
            <Field label={s.capacity} help={s.capacityHelp}>
              <input name="capacity" type="number" min={1} max={1000} dir="ltr" className={inputClass} />
            </Field>
          </div>
          <LocalizedField label={s.place} name="place" locales={session.tenant.locales} required={session.tenant.defaultLocale} maxLength={200} />
          <div className="flex flex-col gap-1">
            <PeoplePicker lang={lang} t={t} legend={s.trainers} chosen={trainers} onChange={setTrainers} />
            <p className="text-meta text-muted">{s.trainersHelp}</p>
          </div>
          <label className="flex min-h-9 items-center gap-2 text-sm">
            <input type="checkbox" name="walkIns" className="size-4 accent-accent" />
            {s.walkIns}
          </label>
          {error && (
            <p role="alert" className="text-sm text-danger">
              {error}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={busy}>
              {s.create}
            </Button>
            <Button variant="secondary" onClick={() => setCreating(false)}>
              {t.cancel}
            </Button>
          </div>
        </form>
      )}
      <div className="mt-6 max-w-xs">
        <Field label={t.assignments.filter}>
          <select value={status} onChange={(e) => setStatus(e.target.value as SessionStatus | "")} className={inputClass}>
            <option value="">{t.assignments.all}</option>
            {(["planned", "signing", "held", "cancelled"] as const).map((x) => (
              <option key={x} value={x}>
                {s.status[x]}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <div className="mt-4">
        <Panel>
          <DataList
            caption={s.title}
            rows={items ?? []}
            rowKey={(x) => x.id}
            rowHref={(x) => sessionPath(lang, x.id)}
            state={failed ? "error" : !items ? "loading" : "ready"}
            loadingLabel={t.loading}
            error={failed ? problemText(t, failed) : null}
            empty={
              <ListEmpty filtered={!!status} onClear={() => setStatus("")}>
                {s.empty}
              </ListEmpty>
            }
            columns={[
              {
                key: "reference",
                header: s.referenceLabel,
                cell: (x) => (
                  <bdi dir="ltr" className="whitespace-nowrap">
                    {x.reference}
                  </bdi>
                ),
              },
              {
                key: "course",
                header: s.course,
                cell: (x) => (
                  <span className="min-w-0">
                    <bdi dir="ltr" className="me-1 text-muted">{x.course.code}</bdi>
                    <bdi>{inLang(x.course.name)}</bdi>
                  </span>
                ),
              },
              { key: "status", header: t.assignments.filter, cell: (x) => <Pill tone={statusTone[x.status]}>{s.status[x.status]}</Pill> },
              { key: "place", header: s.place, cell: (x) => <bdi>{inLang(x.place)}</bdi> },
              { key: "starts", header: s.startsAt, align: "end", cell: (x) => moments.format(momentFrom(x.startsAt) ?? new Date()) },
            ]}
            card={(x) => (
              <div className="flex flex-col gap-1 px-4 py-3 text-sm">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                  <Link href={sessionPath(lang, x.id)} className="font-medium text-accent-text hover:underline">
                    <bdi dir="ltr" className="whitespace-nowrap">
                      {x.reference}
                    </bdi>
                  </Link>
                  <Pill tone={statusTone[x.status]}>{s.status[x.status]}</Pill>
                </div>
                <p>
                  <bdi dir="ltr">{x.course.code}</bdi> <bdi>{inLang(x.course.name)}</bdi>
                </p>
                <p className="text-meta text-muted">
                  {fill(s.when, {
                    starts: moments.format(momentFrom(x.startsAt) ?? new Date()),
                    place: inLang(x.place),
                  })}
                </p>
              </div>
            )}
          />
        </Panel>
      </div>
    </>
  );
}
