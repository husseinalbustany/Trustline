"use client";

import { useToast } from "@/components/ui/toast";
import { ErrorState, Skeleton } from "@/components/ui/states";
import { Plus } from "lucide-react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useLayoutEffect, useState, type FormEvent } from "react";
import { useSession } from "@/components/shell/session";
import { SignaturePrompt } from "@/components/signing/signature-prompt";
import { Button } from "@/components/ui/button";
import { Field, inputClass } from "@/components/ui/field";
import { LocalizedField } from "@/components/ui/localized-field";
import { useRings } from "@/components/now/use-ring";
import { RecordHeader } from "@/components/ui/record-header";
import { PageHeader } from "@/components/ui/page-header";
import { PersonSelect } from "@/components/ui/person-select";
import { EmptyState, Panel } from "@/components/ui/panel";
import { Pill } from "@/components/ui/pill";
import { localeNames, hasLocale } from "@/i18n/config";
import { api, statusOf } from "@/lib/api";
import { dateTimeFormat, durationFormat, fill, momentFrom, numberFormat } from "@/lib/format";
import { isReviewer, type OrgUnit } from "@/lib/identity";
import { pick, type Localized } from "@/lib/localized";
import { unitOptions } from "@/lib/org-units";
import { coursePath, deliveries, type Assignment, type Course } from "@/lib/training";
import { loadProblem, problemText, useExplain, type TrainingText } from "./common";
import { CourseDetailsForm } from "./course-details";
import { QuizPanel } from "./quiz";
import { CompleteOnline } from "./records";

const localizedOf = (data: FormData, name: string, locales: string[]): Localized | null => {
  const out: Localized = {};
  for (const l of locales) {
    const v = String(data.get(`${name}.${l}`) ?? "").trim();
    if (v) out[l] = v;
  }
  return Object.keys(out).length ? out : null;
};

/** The catalogue: every course the reader may see, and a new one for managers. */
export function Catalogue({ lang, t }: { lang: string; t: TrainingText }) {
  const session = useSession();
  const router = useRouter();
  const [q, setQ] = useState("");
  const [items, setItems] = useState<Course[] | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [units, setUnits] = useState<OrgUnit[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const explain = useExplain(t);
  const reach = session.scope?.["training.manage"];
  const manages = !!reach && !isReviewer(session);
  const inLang = (x: Localized | null | undefined) => pick(x, lang, session.tenant.defaultLocale);
  const c = t.courses;
  useLayoutEffect(() => () => setCreating(false), []);

  useEffect(() => {
    let current = true;
    const query = new URLSearchParams({ pageSize: "100", ...(q ? { q } : {}) });
    api<{ items: Course[] }>(`/training/courses?${query}`)
      .then((next) => {
        if (!current) return;
        setItems(next.items);
        setFailed(null);
      })
      .catch((err) => current && setFailed(loadProblem(err)));
    return () => {
      current = false;
    };
  }, [q]);

  useEffect(() => {
    if (!creating) return;
    let current = true;
    api<OrgUnit[]>("/org-units").then((u) => current && setUnits(u), () => {});
    return () => {
      current = false;
    };
  }, [creating]);

  async function create(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const locales = session.tenant.locales.filter((l) => data.get(`locale-${l}`) === "on");
    const months = Number(data.get("renewalMonths"));
    setBusy(true);
    setError(null);
    try {
      const made = await api<Course>("/training/courses", {
        method: "POST",
        body: {
          code: String(data.get("code") ?? "").trim(),
          name: localizedOf(data, "name", session.tenant.locales),
          description: localizedOf(data, "description", session.tenant.locales),
          delivery: String(data.get("delivery")),
          ownerId: String(data.get("ownerId")),
          ownerUnitId: String(data.get("ownerUnitId")),
          durationMinutes: Number(data.get("durationMinutes")),
          ...(months ? { renewalMonths: months } : {}),
          locales,
        },
      });
      router.push(coursePath(lang, made.id));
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
        title={c.title}
        description={c.description}
        actions={
          manages &&
          !creating && (
            <Button onClick={() => setCreating(true)}>
              <Plus className="size-4" aria-hidden />
              {c.new}
            </Button>
          )
        }
      />
      {creating && (
        <form onSubmit={create} className="mt-6 flex flex-col gap-4 rounded-panel border border-line bg-sunken p-4">
          <h2 className="text-base font-semibold">{c.new}</h2>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={c.code} help={c.codeHelp}>
              <input name="code" required pattern="[A-Z0-9][A-Z0-9\-]{1,19}" maxLength={20} dir="ltr" className={inputClass} />
            </Field>
            <Field label={c.delivery}>
              <select name="delivery" required defaultValue="classroom" className={inputClass}>
                {deliveries.map((d) => (
                  <option key={d} value={d}>
                    {t.delivery[d]}
                  </option>
                ))}
              </select>
            </Field>
            <Field label={c.ownerUnit}>
              <select name="ownerUnitId" required defaultValue="" className={inputClass}>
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
            <Field label={c.owner}>
              {/* Anyone within the reader's training reach, searched and paged: it starts on the reader. */}
              <PersonSelect name="ownerId" required purpose="training" title={c.owner} value={{ id: session.user.id, name: session.user.name }} known={[{ id: session.user.id, name: session.user.name }]} />
            </Field>
            <Field label={c.duration}>
              <input name="durationMinutes" type="number" min={1} max={10000} required dir="ltr" defaultValue={60} className={inputClass} />
            </Field>
            <Field label={c.renewal} help={c.renewalHelp}>
              <input name="renewalMonths" type="number" min={1} max={120} dir="ltr" className={inputClass} />
            </Field>
          </div>
          <LocalizedField label={c.name} name="name" locales={session.tenant.locales} required={session.tenant.defaultLocale} maxLength={200} />
          <LocalizedField label={c.descriptionLabel} name="description" locales={session.tenant.locales} multiline maxLength={2000} />
          <fieldset className="flex flex-col gap-1">
            <legend className="mb-1 text-sm font-medium">{c.locales}</legend>
            <p className="text-meta text-muted">{c.localesHelp}</p>
            {session.tenant.locales.map((l) => (
              <label key={l} className="flex min-h-9 items-center gap-2 text-sm">
                <input type="checkbox" name={`locale-${l}`} defaultChecked={l === session.tenant.defaultLocale} className="size-4 accent-accent" />
                {hasLocale(l) ? localeNames[l] : l}
              </label>
            ))}
          </fieldset>
          {error && (
            <p role="alert" className="text-sm text-danger">
              {error}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={busy}>
              {c.create}
            </Button>
            <Button variant="secondary" onClick={() => setCreating(false)}>
              {t.cancel}
            </Button>
          </div>
        </form>
      )}
      <form
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          setQ(String(new FormData(e.currentTarget).get("q") ?? "").trim());
        }}
        className="mt-6 flex max-w-md items-end gap-2"
      >
        <div className="min-w-0 flex-1">
          <Field label={c.search}>
            <input name="q" type="search" dir="auto" maxLength={200} className={inputClass} />
          </Field>
        </div>
        <Button type="submit" variant="secondary">
          {c.searchButton}
        </Button>
      </form>
      <div className="mt-4">
        <Panel>
          {failed ? (
            <ErrorState>{problemText(t, failed)}</ErrorState>
          ) : !items ? (
            <Skeleton label={t.loading} />
          ) : items.length === 0 ? (
            <EmptyState>{c.empty}</EmptyState>
          ) : (
            <ul>
              {items.map((x) => (
                <li key={x.id} className="border-b border-line px-4 py-3 last:border-b-0">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                    <Link href={coursePath(lang, x.id)} className="font-medium text-accent-text hover:underline">
                      <bdi dir="ltr">{x.code}</bdi>
                    </Link>
                    <Pill tone="neutral">{t.delivery[x.delivery]}</Pill>
                    {!x.publishedVersion && <Pill tone="warn">{c.unpublished}</Pill>}
                    {!x.active && <Pill tone="neutral">{c.inactive}</Pill>}
                  </div>
                  <p className="mt-1 text-sm font-medium">
                    <bdi>{inLang(x.name)}</bdi>
                  </p>
                  <p className="mt-0.5 text-meta text-muted">
                    {durationFormat(lang)(x.durationMinutes, "minute")}
                    {x.renewalMonths && <> · {fill(c.renewEvery, { months: durationFormat(lang)(x.renewalMonths, "month") })}</>}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>
    </>
  );
}

/** One course: what it is, its documents and versions; for managers, the draft and publishing. */
export function CoursePage({ lang, t }: { lang: string; t: TrainingText }) {
  const session = useSession();
  const { id } = useParams<{ id: string }>();
  const [course, setCourse] = useState<Course | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [changing, setChanging] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [said, setSaid] = useState<{ ok: boolean; text: string } | null>(null);
  const toast = useToast();
  const [blocks, setBlocks] = useState<number>(1);
  const rings = useRings(lang);
  const [retrain, setRetrain] = useState(false);
  // An open assignment of this course for the reader: online, they complete it here.
  const [asked, setAsked] = useState<Assignment | null>(null);
  const [round, setRound] = useState(0);
  const explain = useExplain(t);
  const moments = dateTimeFormat(lang, session.tenant.timeZone);
  const inLang = (x: Localized | null | undefined) => pick(x, lang, session.tenant.defaultLocale);
  const c = t.courses;
  useLayoutEffect(
    () => () => {
      setEditing(false);
      setChanging(false);
      setPublishing(false);
      setSaid(null);
    },
    [],
  );

  useEffect(() => {
    let current = true;
    api<Course>(`/training/courses/${id}`)
      .then((next) => {
        if (!current) return;
        setCourse(next);
        setBlocks(Math.max(1, (next.draft ?? next.published)?.content.length ?? 1));
      })
      .catch((err) => current && setProblem(statusOf(err) === 404 ? c.notFound : t.loadError));
    return () => {
      current = false;
    };
  }, [id, t, c.notFound]);

  useEffect(() => {
    let current = true;
    api<{ items: Assignment[] }>("/training/me").then(
      (next) => current && setAsked(next.items.find((a) => a.course.id === id && (a.state === "due" || a.state === "overdue" || a.state === "expired")) ?? null),
      () => {},
    );
    return () => {
      current = false;
    };
  }, [id, round]);

  if (problem || !course || course.id !== id) return problem ? <ErrorState>{problem}</ErrorState> : <Skeleton label={t.loading} rows={6} />;
  const reloadCourse = () =>
    void api<Course>(`/training/courses/${id}`).then(
      (next) => setCourse(next),
      () => {},
    );
  const moves = isReviewer(session) ? [] : (course.moves ?? []);
  const shown = course.published ?? course.draft ?? null;
  const locales = course.locales;
  const person = (pid: string | null) => (pid && inLang(course.people?.[pid]?.name)) || t.someone;

  async function saveDraft(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!course) return;
    const data = new FormData(e.currentTarget);
    try {
      const next = await api<Course>(`/training/courses/${course.id}/versions/draft`, {
        method: "PUT",
        body: {
          name: localizedOf(data, "name", locales),
          content: Array.from({ length: blocks }, (_, i) => ({
            heading: localizedOf(data, `heading${i}`, locales),
            text: localizedOf(data, `text${i}`, locales) ?? {},
          })).filter((b) => Object.keys(b.text).length > 0),
          changeSummary: localizedOf(data, "changeSummary", locales),
          revision: course.revision,
        },
      });
      setCourse(next);
      setEditing(false);
      setSaid(null);
      toast(t.saved);
    } catch (err) {
      setSaid({ ok: false, text: explain(err) });
    }
  }

  return (
    <>
      <RecordHeader
        reference={course.code}
        title={inLang(course.name)}
        ring={asked && rings ? rings.time({ from: asked.assignedAt, on: asked.dueOn, mine: true }) : null}
        status={
          <>
            <Pill tone="neutral">{t.delivery[course.delivery]}</Pill>
            {course.published ? (
              <Pill tone="good">{fill(c.versionPublished, { version: numberFormat(lang).format(course.published.version) })}</Pill>
            ) : (
              <Pill tone="warn">{c.unpublished}</Pill>
            )}
            {course.draft && <Pill tone="neutral">{c.draftInProgress}</Pill>}
          </>
        }
        facts={[
          { label: c.owner, value: <bdi>{person(course.ownerId)}</bdi> },
          { label: c.length, value: durationFormat(lang)(course.durationMinutes, "minute") },
          { label: c.renewalLabel, value: course.renewalMonths ? durationFormat(lang)(course.renewalMonths, "month") : c.noRenewal },
        ]}
      />
      {said && (
        <p role={said.ok ? "status" : "alert"} className={`mt-4 rounded-md border px-3 py-2 text-sm ${said.ok ? "border-accent bg-accent-soft" : "border-danger bg-danger-soft"}`}>
          {said.text}
        </p>
      )}
      {moves.length > 0 && (
        <div className="mt-4 flex flex-wrap gap-2">
          {moves.includes("edit") && (
            <Button
              variant="secondary"
              onClick={() => {
                setSaid(null);
                setChanging(!changing);
              }}
              aria-expanded={changing}
            >
              {c.editDetails}
            </Button>
          )}
          {moves.includes("edit_draft") && (
            <Button variant={course.draft ? "secondary" : "primary"} onClick={() => { setSaid(null); setEditing(!editing); }} aria-expanded={editing}>
              {course.draft ? c.editDraft : c.startDraft}
            </Button>
          )}
          {moves.includes("publish") && course.draft && (
            <Button onClick={() => { setSaid(null); setPublishing(!publishing); }} aria-expanded={publishing}>
              {c.publish}
            </Button>
          )}
        </div>
      )}
      {changing && (
        <CourseDetailsForm
          lang={lang}
          t={t}
          course={course}
          onCancel={() => setChanging(false)}
          onSaved={(next) => {
            setCourse(next);
            setChanging(false);
            setSaid(null);
            toast(c.detailsSaved);
          }}
        />
      )}
      {editing && (
        <form onSubmit={saveDraft} className="mt-4 flex flex-col gap-4 rounded-panel border border-line bg-sunken p-4">
          <h2 className="text-base font-semibold">{course.draft ? c.editDraft : c.startDraft}</h2>
          <p className="text-sm text-muted">{c.draftHelp}</p>
          <LocalizedField label={c.name} name="name" locales={locales} required maxLength={200} value={(course.draft ?? course.published)?.name ?? course.name} />
          {Array.from({ length: blocks }, (_, i) => (
            <fieldset key={i} className="flex flex-col gap-3 rounded-md border border-line bg-panel p-3">
              <legend className="px-1 text-sm font-medium">{fill(c.part, { n: numberFormat(lang).format(i + 1) })}</legend>
              <LocalizedField label={c.heading} name={`heading${i}`} locales={locales} maxLength={200} value={(course.draft ?? course.published)?.content[i]?.heading ?? null} />
              <LocalizedField label={c.text} name={`text${i}`} locales={locales} multiline maxLength={8000} value={(course.draft ?? course.published)?.content[i]?.text ?? null} />
            </fieldset>
          ))}
          <div>
            <Button variant="secondary" onClick={() => setBlocks(blocks + 1)}>
              {c.addPart}
            </Button>
          </div>
          <LocalizedField label={c.changeSummary} name="changeSummary" locales={locales} multiline maxLength={1000} value={course.draft?.changeSummary} />
          <div className="flex flex-wrap gap-2">
            <Button type="submit">{t.save}</Button>
            <Button variant="secondary" onClick={() => setEditing(false)}>
              {t.cancel}
            </Button>
          </div>
        </form>
      )}
      {publishing && course.draft && (
        <div className="mt-4">
          <SignaturePrompt
            words={{ ...t.signature, cancel: t.cancel }}
            intro={
              <div className="flex flex-col gap-1">
                <p className="font-medium">{fill(c.publishTitle, { version: numberFormat(lang).format(course.draft.version) })}</p>
                <p>{c.publishIntro}</p>
              </div>
            }
            confirm={c.publish}
            explainError={explain}
            onCancel={() => setPublishing(false)}
            submit={async (password) => {
              const next = await api<Course>(`/training/courses/${course.id}/versions/draft/publish`, {
                method: "POST",
                body: { retrainingNeeded: retrain, password, revision: course.revision },
              });
              setCourse(next);
              setPublishing(false);
              setSaid(null);
              toast(c.published);
            }}
          >
            {course.published && (
              <fieldset className="flex flex-col gap-1 text-sm">
                <legend className="mb-1 font-medium">{c.retrainQuestion}</legend>
                {(["no", "yes"] as const).map((v) => (
                  <label key={v} className="flex min-h-9 items-center gap-2">
                    <input
                      type="radio"
                      name="retrainingNeeded"
                      value={v}
                      checked={retrain === (v === "yes")}
                      onChange={() => setRetrain(v === "yes")}
                      className="accent-accent"
                    />
                    {c.retrain[v]}
                  </label>
                ))}
              </fieldset>
            )}
          </SignaturePrompt>
        </div>
      )}
      <div className="mt-6 grid items-start gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
<div className="flex min-w-0 flex-col gap-6">
                  <Panel title={c.about}>
          <div className="flex flex-col gap-3 p-4 text-sm">
            {course.description && (
              <p dir="auto" className="whitespace-pre-line">{inLang(course.description)}</p>
            )}
            {shown ? (
              shown.content.map((b, i) => (
                <section key={i} className="flex flex-col gap-1">
                  {b.heading && <h3 className="font-medium"><bdi>{inLang(b.heading)}</bdi></h3>}
                  <p dir="auto" className="whitespace-pre-line">{inLang(b.text)}</p>
                </section>
              ))
            ) : (
              <p className="text-muted">{c.noContent}</p>
            )}
          </div>
        </Panel>
          {/* Read again once a version is published: its quiz is the one taken now. */}
          <QuizPanel key={course.published?.id ?? "none"} lang={lang} t={t} course={course} onCourseChanged={reloadCourse} />
          {asked && course.published && (course.delivery === "online" || course.delivery === "blended") && !isReviewer(session) && (
            <section id="complete" className="scroll-mt-20">
              <Panel title={t.records.completeTitle}>
                <div className="p-4">
                  <CompleteOnline
                    t={t}
                    courseId={course.id}
                    statement={fill(t.records.completeStatement, {
                      course: inLang(course.published.name),
                      code: course.code,
                      version: numberFormat(lang).format(course.published.version),
                    })}
                    onDone={() => {
                      setSaid(null);
                      toast(t.records.completed);
                      setRound((n) => n + 1);
                    }}
                  />
                </div>
              </Panel>
            </section>
          )}
        </div>
        <div className="flex flex-col gap-6">
          <Panel title={c.details}>
            <dl className="flex flex-col gap-3 p-4 text-sm">
              <div>
                <dt className="text-meta text-muted">{c.owner}</dt>
                <dd><bdi>{person(course.ownerId)}</bdi></dd>
              </div>
              <div>
                <dt className="text-meta text-muted">{c.length}</dt>
                <dd>{durationFormat(lang)(course.durationMinutes, "minute")}</dd>
              </div>
              <div>
                <dt className="text-meta text-muted">{c.renewalLabel}</dt>
                <dd>{course.renewalMonths ? durationFormat(lang)(course.renewalMonths, "month") : c.noRenewal}</dd>
              </div>
              <div>
                <dt className="text-meta text-muted">{c.locales}</dt>
                <dd>{course.locales.map((l) => (hasLocale(l) ? localeNames[l] : l)).join(" · ")}</dd>
              </div>
            </dl>
          </Panel>
          {(course.documents?.length ?? 0) > 0 && (
            <Panel title={c.documents}>
              <ul className="flex flex-col gap-1 p-4 text-sm">
                {course.documents!.map((d) => (
                  <li key={d.id}>
                    {d.title ? (
                      <Link href={`/${lang}/policies/${d.id}`} className="text-accent-text hover:underline">
                        <bdi dir="ltr">{d.number}</bdi> <bdi>{inLang(d.title)}</bdi>
                      </Link>
                    ) : (
                      <span className="text-muted">{c.restricted}</span>
                    )}
                  </li>
                ))}
              </ul>
            </Panel>
          )}
          {(course.versions?.length ?? 0) > 0 && (
            <Panel title={c.versions}>
              <ul className="flex flex-col gap-1 p-4 text-sm">
                {course.versions!.map((v) => (
                  <li key={v.id}>
                    {fill(c.versionLine, {
                      version: numberFormat(lang).format(v.version),
                      status: (c.versionStatus as Record<string, string>)[v.status] ?? v.status,
                    })}
                    {v.publishedAt && (
                      <span className="text-meta text-muted"> · {moments.format(momentFrom(v.publishedAt) ?? new Date())}</span>
                    )}
                  </li>
                ))}
              </ul>
            </Panel>
          )}
        </div>
      </div>
    </>
  );
}
