"use client";

import { Plus } from "lucide-react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useSession } from "@/components/shell/session";
import { Button } from "@/components/ui/button";
import { Field, inputClass } from "@/components/ui/field";
import { LocalizedField } from "@/components/ui/localized-field";
import { PageHeader } from "@/components/ui/page-header";
import { EmptyState, Panel } from "@/components/ui/panel";
import { Pill } from "@/components/ui/pill";
import { api, detailsOf, statusOf } from "@/lib/api";
import { dateTimeFormat, dayFormat, durationFormat, fill, momentFrom, numberFormat } from "@/lib/format";
import { isReviewer, type OrgUnit } from "@/lib/identity";
import type { Localized } from "@/lib/localized";
import { unitOptions } from "@/lib/org-units";
import { todayIn } from "@/lib/policies";
import {
  assessmentPath,
  bandAt,
  hierarchies,
  isStale,
  riskPath,
  type Assessment,
  type AssessmentForm,
  type AssessmentHead,
  type AssessmentRow,
  type AssessmentStatus,
  type Hierarchy,
  type Matrix,
  type RiskList,
} from "@/lib/risks";
import { BandPill, Notice, Wording, useBandWord, usePick, useRiskSettings } from "./bits";
import { usePeople } from "./context";
import { localizedOf, textOf } from "./move-form";
import { ActionFields } from "./risk-moves";
import { ActionRow } from "./risk-sections";
import type { RisksProps, RisksText } from "./types";
import { useExplain } from "./use-explain";

const statusTone: Record<AssessmentStatus, "neutral" | "good"> = {
  draft: "neutral",
  completed: "neutral",
  approved: "good",
  superseded: "neutral",
};

/** Whether an approved assessment's review day has passed. */
const dueForReview = (a: AssessmentHead, today: string) =>
  a.status === "approved" && !!a.reviewDueOn && a.reviewDueOn < today;

export function AssessmentStatusPill({
  t,
  lang,
  a,
  today,
}: {
  t: RisksText;
  lang: string;
  a: AssessmentHead;
  today: string;
}) {
  const day = dayFormat(lang);
  return (
    <>
      <Pill tone={statusTone[a.status]}>{t.assessments.status[a.status]}</Pill>
      {dueForReview(a, today) && (
        <Pill tone="danger">{fill(t.assessments.dueForReview, { day: day(a.reviewDueOn) ?? "" })}</Pill>
      )}
    </>
  );
}

function useForms() {
  const [forms, setForms] = useState<AssessmentForm[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let current = true;
    api<{ items: AssessmentForm[] }>("/risks/assessments/forms")
      .then((next) => current && setForms(next.items))
      .catch(() => current && setFailed(true));
    return () => {
      current = false;
    };
  }, []);
  return { forms, failed };
}

function useUnits() {
  const [units, setUnits] = useState<OrgUnit[]>([]);
  useEffect(() => {
    let current = true;
    api<OrgUnit[]>("/org-units")
      .then((next) => current && setUnits(next))
      .catch(() => {});
    return () => {
      current = false;
    };
  }, []);
  return units;
}

/** The assessments the reader reads, newest first, and a new one for managers. */
export function AssessmentList({ lang, t }: RisksProps) {
  const session = useSession();
  const [items, setItems] = useState<AssessmentHead[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [creating, setCreating] = useState(false);
  const { forms } = useForms();
  const units = useUnits();
  const inLang = usePick(lang);
  const day = dayFormat(lang);
  const today = todayIn(session.tenant.timeZone);
  const reach = session.scope?.["risks.manage"];
  const manages = !!reach && !isReviewer(session);
  const a = t.assessments;
  useLayoutEffect(() => () => setCreating(false), []);

  useEffect(() => {
    let current = true;
    api<{ items: AssessmentHead[] }>("/risks/assessments")
      .then((next) => {
        if (!current) return;
        setItems(next.items);
        setFailed(false);
      })
      .catch(() => current && setFailed(true));
    return () => {
      current = false;
    };
  }, []);

  const unitName = (id: string) => inLang(units.find((u) => u.id === id)?.name) || t.someUnit;
  const formName = (id: string) => inLang(forms?.find((f) => f.id === id)?.name);

  return (
    <>
      <PageHeader
        title={a.title}
        description={a.description}
        actions={
          manages &&
          !creating && (
            <Button onClick={() => setCreating(true)}>
              <Plus className="size-4" aria-hidden />
              {a.new}
            </Button>
          )
        }
      />
      {creating && forms && (
        <div className="mt-6">
          <NewAssessment
            lang={lang}
            t={t}
            forms={forms}
            units={units}
            existing={items ?? []}
            onClose={() => setCreating(false)}
          />
        </div>
      )}
      <div className="mt-6">
        <Panel>
          {failed ? (
            <EmptyState>{t.loadError}</EmptyState>
          ) : !items ? (
            <EmptyState>{t.loading}</EmptyState>
          ) : items.length === 0 ? (
            <EmptyState>{a.empty}</EmptyState>
          ) : (
            <ul>
              {items.map((x) => (
                <li key={x.id} className="border-b border-line px-4 py-3 last:border-b-0">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                    <Link href={assessmentPath(lang, x.id)} className="font-medium text-accent-text hover:underline">
                      <bdi dir="ltr" className="whitespace-nowrap">
                        {x.reference}
                      </bdi>
                    </Link>
                    <AssessmentStatusPill t={t} lang={lang} a={x} today={today} />
                  </div>
                  <p className="mt-1.5 text-sm font-medium break-words">
                    <Link href={assessmentPath(lang, x.id)} className="hover:underline">
                      <bdi>{inLang(x.subject)}</bdi>
                    </Link>
                  </p>
                  <p className="mt-1 text-sm text-muted">
                    <bdi>{unitName(x.orgUnitId)}</bdi>
                    {formName(x.formId) && (
                      <>
                        {" "}
                        <span className="inline-block">
                          {"· "}
                          <bdi>{formName(x.formId)}</bdi>
                        </span>
                      </>
                    )}
                    {x.reviewDueOn && x.status === "approved" && (
                      <>
                        {" "}
                        <span className="inline-block">
                          {"· "}
                          {fill(a.reviewOn, { day: day(x.reviewDueOn) ?? "" })}
                        </span>
                      </>
                    )}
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

function NewAssessment({
  lang,
  t,
  forms,
  units,
  existing,
  onClose,
}: RisksProps & {
  forms: AssessmentForm[];
  units: OrgUnit[];
  existing: AssessmentHead[];
  onClose: () => void;
}) {
  const session = useSession();
  const router = useRouter();
  const explain = useExplain(t, lang);
  const people = usePeople();
  const inLang = usePick(lang);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [formId, setFormId] = useState("");
  const [unitId, setUnitId] = useState("");
  const reach = session.scope?.["risks.manage"];
  const allowed = units.filter((u) => reach === "all" || (Array.isArray(reach) && reach.includes(u.id)));
  const a = t.assessments;
  const replaceable = existing.filter((x) => x.status === "approved" && x.formId === formId && x.orgUnitId === unitId);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const el = e.currentTarget;
    const data = new FormData(el);
    setBusy(true);
    setError(null);
    try {
      const made = await api<Assessment>("/risks/assessments", {
        method: "POST",
        body: {
          formId,
          orgUnitId: unitId,
          subject: localizedOf(data, "subject", session.tenant.locales),
          ...(textOf(data, "assessorId") ? { assessorId: textOf(data, "assessorId") } : {}),
          ...(textOf(data, "supersedesId") ? { supersedesId: textOf(data, "supersedesId") } : {}),
        },
      });
      el.reset();
      router.push(assessmentPath(lang, made.id));
      return;
    } catch (err) {
      setError(explain(err));
    }
    setBusy(false);
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-4 rounded-panel border border-line bg-sunken p-4">
      <h2 className="text-base font-semibold">{a.new}</h2>
      <p className="text-sm text-muted">{t.form.noPersonalDetails}</p>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={a.form}>
          <select required value={formId} onChange={(e) => setFormId(e.target.value)} className={inputClass}>
            <option value="" disabled>
              {t.choose}
            </option>
            {forms
              .filter((f) => f.active)
              .map((f) => (
                <option key={f.id} value={f.id}>
                  {inLang(f.name)}
                </option>
              ))}
          </select>
        </Field>
        <Field label={t.fields.unit}>
          <select required value={unitId} onChange={(e) => setUnitId(e.target.value)} className={inputClass}>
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
        <Field label={a.assessor} help={a.assessorHelp}>
          <select name="assessorId" defaultValue="" className={inputClass}>
            <option value="">{a.me}</option>
            {people
              .filter((p) => p.id !== session.user.id)
              .map((p) => (
                <option key={p.id} value={p.id}>
                  {inLang(p.name) || t.someone}
                </option>
              ))}
          </select>
        </Field>
        {replaceable.length > 0 && (
          <Field label={a.supersedes}>
            <select name="supersedesId" defaultValue="" className={inputClass}>
              <option value="">{t.none}</option>
              {replaceable.map((x) => (
                <option key={x.id} value={x.id}>
                  {`${x.reference} · ⁨${inLang(x.subject)}⁩`}
                </option>
              ))}
            </select>
          </Field>
        )}
      </div>
      <LocalizedField
        label={a.subject}
        name="subject"
        locales={session.tenant.locales}
        required={session.tenant.defaultLocale}
        maxLength={300}
      />
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={busy}>
          {busy ? t.saving : a.start}
        </Button>
        <Button variant="secondary" onClick={onClose} disabled={busy}>
          {t.cancel}
        </Button>
      </div>
    </form>
  );
}

type Open = { row: string; what: "edit" | "raise" | "link" | "action" } | null;

/** One assessment: its rows, rated and carried to the register, and its actions. */
export function AssessmentPage({ lang, t }: RisksProps) {
  const session = useSession();
  const { id } = useParams<{ id: string }>();
  const [a, setA] = useState<Assessment | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [open, setOpen] = useState<Open>(null);
  const [adding, setAdding] = useState(false);
  const [said, setSaid] = useState<{ ok: boolean; text: string } | null>(null);
  const [flagged, setFlagged] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const { forms } = useForms();
  const units = useUnits();
  const { settings } = useRiskSettings();
  const word = useBandWord(t, lang, settings?.matrix);
  const inLang = usePick(lang);
  const explain = useExplain(t, lang);
  const people = usePeople();
  const day = dayFormat(lang);
  const moments = dateTimeFormat(lang, session.tenant.timeZone);
  const today = todayIn(session.tenant.timeZone);
  const k = t.assessments;
  useLayoutEffect(
    () => () => {
      setOpen(null);
      setAdding(false);
      setSaid(null);
      setFlagged([]);
    },
    [],
  );

  const reload = async () => {
    try {
      setA(await api<Assessment>(`/risks/assessments/${id}`));
    } catch (err) {
      setProblem(statusOf(err) === 404 ? k.notFound : t.loadError);
    }
  };
  useEffect(() => {
    let current = true;
    api<Assessment>(`/risks/assessments/${id}`)
      .then((next) => {
        if (!current) return;
        setA(next);
        setProblem(null);
      })
      .catch((err) => current && setProblem(statusOf(err) === 404 ? k.notFound : t.loadError));
    return () => {
      current = false;
    };
  }, [id, t, k.notFound]);

  if (problem || !a || a.id !== id) return <EmptyState>{problem ?? t.loading}</EmptyState>;
  const form = forms?.find((f) => f.id === a.formId);
  const matrix = settings?.matrix ?? null;
  const edits = a.moves.includes("edit") && !isReviewer(session);
  const person = (pid: string | null | undefined) =>
    (pid && inLang(people.find((p) => p.id === pid)?.name)) || (pid === session.user.id ? inLang(session.user.name) : t.someone);
  const moment = (iso: string | null) => {
    const at = momentFrom(iso);
    return at ? moments.format(at) : "";
  };

  // After any change: read it whole again (the answers to changes carry no actions).
  const done = async (text?: string) => {
    setOpen(null);
    setAdding(false);
    await reload();
    if (text) setSaid({ ok: true, text });
  };
  const refused = async (err: unknown) => {
    if (isStale(err)) {
      await reload();
      setSaid({ ok: false, text: t.stale });
      return;
    }
    const rowIds = detailsOf(err).rowIds;
    setFlagged(Array.isArray(rowIds) ? (rowIds as string[]) : []);
    setSaid({ ok: false, text: explain(err) });
  };

  async function step(path: "complete" | "approve") {
    if (!a) return;
    setBusy(true);
    setSaid(null);
    setFlagged([]);
    try {
      await api(`/risks/assessments/${a.id}/${path}`, { method: "POST", body: { revision: a.revision } });
      await done(path === "complete" ? k.completed : k.approved);
    } catch (err) {
      await refused(err);
    }
    setBusy(false);
  }

  const threshold = settings?.assessmentThresholdBand ?? "high";
  const order = ["low", "medium", "high", "extreme"];
  const mustCarry = (r: AssessmentRow) => !!r.band && order.indexOf(r.band) >= order.indexOf(threshold) && !r.riskId;

  return (
    <>
      <PageHeader
        title={
          <span className="flex flex-wrap items-baseline gap-x-3">
            <bdi dir="ltr" className="text-muted">{a.reference}</bdi>
            <bdi className="break-words">{inLang(a.subject)}</bdi>
          </span>
        }
        description={
          <span className="mt-1 flex flex-wrap items-center gap-2">
            <AssessmentStatusPill t={t} lang={lang} a={a} today={today} />
            {form && <Pill tone="neutral"><bdi>{inLang(form.name)}</bdi></Pill>}
          </span>
        }
        actions={
          !isReviewer(session) && (
            <div className="flex flex-wrap gap-2">
              {a.moves.includes("complete") && (
                <Button disabled={busy} onClick={() => void step("complete")}>
                  {k.complete}
                </Button>
              )}
              {a.moves.includes("approve") && (
                <Button disabled={busy} onClick={() => void step("approve")}>
                  {k.approve}
                </Button>
              )}
            </div>
          )
        }
      />
      {said && (
        <p
          role={said.ok ? "status" : "alert"}
          className={`mt-4 rounded-md border px-3 py-2 text-sm ${said.ok ? "border-accent bg-accent-soft" : "border-danger bg-danger-soft"}`}
        >
          {said.text}
        </p>
      )}
      {form?.description && (
        <div className="mt-4 text-muted">
          <Wording t={t} text={form.description} lang={lang} />
        </div>
      )}
      <dl className="mt-4 grid gap-4 text-sm sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <dt className="text-meta text-muted">{t.fields.unit}</dt>
          <dd><bdi>{inLang(units.find((u) => u.id === a.orgUnitId)?.name) || t.someUnit}</bdi></dd>
        </div>
        <div>
          <dt className="text-meta text-muted">{k.assessor}</dt>
          <dd><bdi>{person(a.assessorId)}</bdi></dd>
        </div>
        {a.completedAt && (
          <div>
            <dt className="text-meta text-muted">{k.status.completed}</dt>
            <dd>{fill(t.byOn, { name: person(a.completedBy), date: moment(a.completedAt) })}</dd>
          </div>
        )}
        {a.approvedAt && (
          <div>
            <dt className="text-meta text-muted">{k.status.approved}</dt>
            <dd>
              {fill(t.byOn, { name: person(a.approvedBy), date: moment(a.approvedAt) })}
              {a.reviewDueOn && <span className="block text-meta text-muted">{fill(k.reviewOn, { day: day(a.reviewDueOn) ?? "" })}</span>}
            </dd>
          </div>
        )}
      </dl>
      {a.status === "draft" && (
        <p className="mt-4 text-sm text-muted">{fill(k.thresholdHelp, { band: word(threshold) })}</p>
      )}

      <div className="mt-6 flex flex-col gap-4">
        {a.rows.length === 0 && <Panel><EmptyState>{k.noRows}</EmptyState></Panel>}
        {a.rows.map((row) => (
          <RowCard
            key={row.id}
            t={t}
            lang={lang}
            a={a}
            row={row}
            matrix={matrix}
            word={word}
            person={person}
            flagged={flagged.includes(row.id)}
            mustCarry={mustCarry(row)}
            edits={edits}
            open={open?.row === row.id ? open.what : null}
            onOpen={(what) => setOpen(what ? { row: row.id, what } : null)}
            onDone={done}
            onRefused={refused}
            people={people}
            actions={a.actions.filter((x) => x.rowId === row.id)}
          />
        ))}
        {edits && (
          adding ? (
            <RowForm t={t} lang={lang} a={a} matrix={matrix} word={word} people={people} onDone={done} onRefused={refused} onClose={() => setAdding(false)} />
          ) : (
            <div>
              <Button variant="secondary" onClick={() => setAdding(true)}>
                <Plus className="size-4" aria-hidden />
                {k.addRow}
              </Button>
            </div>
          )
        )}
      </div>
      <p className="mt-6 text-sm">
        <Link href={`/${lang}/risks/assessments`} className="text-accent-text hover:underline">
          {k.back}
        </Link>
      </p>
    </>
  );
}

type People = ReturnType<typeof usePeople>;

function Rated({
  t,
  lang,
  word,
  likelihood,
  impact,
  band,
  score,
  label,
}: {
  t: RisksText;
  lang: string;
  word: (b: NonNullable<AssessmentRow["band"]>) => string;
  likelihood: number | null;
  impact: number | null;
  band: AssessmentRow["band"];
  score: number | null;
  label: string;
}) {
  if (!band || score === null) return null;
  const numbers = numberFormat(lang);
  return (
    <span className="flex flex-wrap items-center gap-2 text-sm">
      <BandPill band={band} score={score} word={word} lang={lang} label={label} />
      <span className="text-meta text-muted">
        {fill(t.rating.levels, { likelihood: numbers.format(likelihood ?? 0), impact: numbers.format(impact ?? 0) })}
      </span>
    </span>
  );
}

function RowCard({
  t,
  lang,
  a,
  row,
  matrix,
  word,
  person,
  flagged,
  mustCarry,
  edits,
  open,
  onOpen,
  onDone,
  onRefused,
  people,
  actions,
}: {
  t: RisksText;
  lang: string;
  a: Assessment;
  row: AssessmentRow;
  matrix: Matrix | null;
  word: (b: NonNullable<AssessmentRow["band"]>) => string;
  person: (id: string | null | undefined) => string;
  flagged: boolean;
  mustCarry: boolean;
  edits: boolean;
  open: "edit" | "raise" | "link" | "action" | null;
  onOpen: (what: "edit" | "raise" | "link" | "action" | null) => void;
  onDone: (text?: string) => Promise<void>;
  onRefused: (err: unknown) => Promise<void>;
  people: People;
  actions: Assessment["actions"];
}) {
  const session = useSession();
  const inLang = usePick(lang);
  const day = dayFormat(lang);
  const k = t.assessments;
  const manages = (() => {
    const reach = session.scope?.["risks.manage"];
    return reach === "all" || (Array.isArray(reach) && reach.includes(a.orgUnitId));
  })();
  const live = a.status !== "superseded" && !isReviewer(session);
  const mayAct = live && (manages || a.assessorId === session.user.id);
  const tool = "text-meta font-medium text-accent-text hover:underline";

  return (
    <section
      aria-label={inLang(row.hazard)}
      className={`rounded-lg border bg-panel ${flagged ? "border-danger" : "border-line"}`}
    >
      <div className="flex flex-col gap-2 p-4">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-meta text-muted tabular-nums">{numberFormat(lang).format(row.position)}</span>
          <h3 className="min-w-0 text-sm font-semibold break-words">
            <bdi>{inLang(row.hazard)}</bdi>
          </h3>
          {row.answer && <Pill tone={row.answer === "risk" ? "warn" : "neutral"}>{k.answer[row.answer]}</Pill>}
          {row.risk && (
            <Pill tone="good">
              {row.carried === "raised" ? k.raised : k.linked}{" "}
              {row.risk.reference && <bdi dir="ltr">{row.risk.reference}</bdi>}
            </Pill>
          )}
          {mustCarry && a.status === "draft" && <Pill tone="danger">{k.mustCarry}</Pill>}
        </div>
        <Rated t={t} lang={lang} word={word} likelihood={row.likelihood} impact={row.impact} band={row.band} score={row.score} label={k.rating} />
        {row.task && (
          <div>
            <h4 className="text-meta text-muted">{k.task}</h4>
            <Wording t={t} text={row.task} lang={lang} />
          </div>
        )}
        {row.whoHarmed && (
          <div>
            <h4 className="text-meta text-muted">{k.whoHarmed}</h4>
            <Wording t={t} text={row.whoHarmed} lang={lang} />
          </div>
        )}
        {row.existingControls && (
          <div>
            <h4 className="text-meta text-muted">{k.existingControls}</h4>
            <Wording t={t} text={row.existingControls} lang={lang} />
          </div>
        )}
        {(row.furtherControls?.length ?? 0) > 0 && (
          <div>
            <h4 className="text-meta text-muted">{k.furtherControls}</h4>
            <ul className="mt-1 flex list-disc flex-col gap-1 ps-5 text-sm">
              {row.furtherControls!.map((c, i) => (
                <li key={i}>
                  <span className="text-muted">{t.control.hierarchy[c.hierarchy]}:</span> <bdi>{inLang(c.description)}</bdi>
                </li>
              ))}
            </ul>
          </div>
        )}
        <Rated
          t={t}
          lang={lang}
          word={word}
          likelihood={row.expectedLikelihood}
          impact={row.expectedImpact}
          band={row.expectedBand}
          score={row.expectedScore}
          label={k.expected}
        />
        {row.ownerId && <p className="text-meta text-muted">{fill(k.ownerIs, { name: person(row.ownerId) })}</p>}
        {row.risk && (
          <p className="text-sm">
            <Link href={riskPath(lang, row.risk.id)} className="text-accent-text hover:underline">
              {k.openRisk}
            </Link>
          </p>
        )}
        {(edits || (mayAct && (row.band || (row.furtherControls?.length ?? 0) > 0))) && open === null && (
          <div className="flex flex-wrap gap-x-4 gap-y-1">
            {edits && !row.riskId && (
              <button type="button" className={tool} onClick={() => onOpen("edit")}>
                {k.editRow}
              </button>
            )}
            {edits && manages && !row.riskId && row.band && (
              <button type="button" className={tool} onClick={() => onOpen("raise")}>
                {k.raise}
              </button>
            )}
            {edits && !row.riskId && row.band && (
              <button type="button" className={tool} onClick={() => onOpen("link")}>
                {k.link}
              </button>
            )}
            {mayAct && (row.band || (row.furtherControls?.length ?? 0) > 0) && (
              <button type="button" className={tool} onClick={() => onOpen("action")}>
                {k.addAction}
              </button>
            )}
          </div>
        )}
      </div>
      {open && (
        <div className="border-t border-line p-4">
          {open === "edit" ? (
            <RowForm t={t} lang={lang} a={a} row={row} matrix={matrix} word={word} people={people} onDone={onDone} onRefused={onRefused} onClose={() => onOpen(null)} />
          ) : open === "raise" ? (
            <RaiseForm t={t} lang={lang} a={a} row={row} people={people} onDone={onDone} onRefused={onRefused} onClose={() => onOpen(null)} />
          ) : open === "link" ? (
            <LinkForm t={t} lang={lang} a={a} row={row} onDone={onDone} onRefused={onRefused} onClose={() => onOpen(null)} />
          ) : (
            <RowActionForm t={t} lang={lang} a={a} row={row} people={people} onDone={onDone} onRefused={onRefused} onClose={() => onOpen(null)} />
          )}
        </div>
      )}
      {actions.length > 0 && (
        <ul className="border-t border-line">
          {actions.map((x) => (
            <ActionRow key={x.id} t={t} lang={lang} action={x} person={(pid) => person(pid)} day={day} inLang={inLang} />
          ))}
        </ul>
      )}
    </section>
  );
}

/** A small form of the page: sends, resets once done, says why when refused. */
function Small({
  t,
  title,
  confirm,
  onSubmit,
  onClose,
  onRefused,
  children,
}: {
  t: RisksText;
  title: string;
  confirm: string;
  onSubmit: (data: FormData) => Promise<void>;
  onClose: () => void;
  onRefused: (err: unknown) => Promise<void>;
  children: ReactNode;
}) {
  const ref = useRef<HTMLFormElement>(null);
  const [busy, setBusy] = useState(false);
  useLayoutEffect(() => {
    const kept = ref.current;
    return () => kept?.reset();
  }, []);
  return (
    <form
      ref={ref}
      onSubmit={async (e) => {
        e.preventDefault();
        const el = e.currentTarget;
        setBusy(true);
        try {
          await onSubmit(new FormData(el));
          el.reset();
        } catch (err) {
          await onRefused(err);
        }
        setBusy(false);
      }}
      className="flex flex-col gap-4"
    >
      <h4 className="text-sm font-semibold">{title}</h4>
      {children}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={busy}>
          {busy ? t.saving : confirm}
        </Button>
        <Button variant="secondary" onClick={onClose} disabled={busy}>
          {t.cancel}
        </Button>
      </div>
    </form>
  );
}

function LevelPicker({
  t,
  lang,
  matrix,
  word,
  name,
  label,
  initial,
}: {
  t: RisksText;
  lang: string;
  matrix: Matrix;
  word: (b: NonNullable<AssessmentRow["band"]>) => string;
  name: string;
  label: string;
  initial: { likelihood: number | null; impact: number | null };
}) {
  const inLang = usePick(lang);
  const numbers = numberFormat(lang);
  const [l, setL] = useState(initial.likelihood ?? 0);
  const [i, setI] = useState(initial.impact ?? 0);
  const band = l && i ? bandAt(matrix, l, i) : null;
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-1 text-sm font-medium">{label}</legend>
      <div className="grid gap-3 sm:grid-cols-3 sm:items-end">
        <Field label={t.axis.likelihood}>
          <select name={`${name}L`} value={l} onChange={(e) => setL(Number(e.target.value))} className={inputClass}>
            <option value={0}>{t.none}</option>
            {matrix.likelihood.map((x) => (
              <option key={x.level} value={x.level}>
                {`${numbers.format(x.level)} · ⁨${inLang(x.label)}⁩`}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t.axis.impact}>
          <select name={`${name}I`} value={i} onChange={(e) => setI(Number(e.target.value))} className={inputClass}>
            <option value={0}>{t.none}</option>
            {matrix.impact.map((x) => (
              <option key={x.level} value={x.level}>
                {`${numbers.format(x.level)} · ⁨${inLang(x.label)}⁩`}
              </option>
            ))}
          </select>
        </Field>
        <p aria-live="polite" className="min-h-10 text-sm">
          {band ? <BandPill band={band} score={l * i} word={word} lang={lang} /> : <span className="text-muted">{t.notRated}</span>}
        </p>
      </div>
    </fieldset>
  );
}

const levelsOf = (data: FormData, name: string) => {
  const likelihood = Number(data.get(`${name}L`));
  const impact = Number(data.get(`${name}I`));
  return likelihood && impact ? { likelihood, impact } : null;
};

/** A row added, or changed: what it is, how it is rated, what more is to be done. */
function RowForm({
  t,
  lang,
  a,
  row,
  matrix,
  word,
  people,
  onDone,
  onRefused,
  onClose,
}: {
  t: RisksText;
  lang: string;
  a: Assessment;
  row?: AssessmentRow;
  matrix: Matrix | null;
  word: (b: NonNullable<AssessmentRow["band"]>) => string;
  people: People;
  onDone: (text?: string) => Promise<void>;
  onRefused: (err: unknown) => Promise<void>;
  onClose: () => void;
}) {
  const session = useSession();
  const locales = session.tenant.locales;
  const inLang = usePick(lang);
  const k = t.assessments;
  const [answer, setAnswer] = useState(row?.answer ?? null);
  const [further, setFurther] = useState<{ hierarchy: Hierarchy; description: Localized }[]>(row?.furtherControls ?? []);
  const rates = a.kind === "hira" || answer === "risk";
  return (
    <Small
      t={t}
      title={row ? k.editRow : k.addRow}
      confirm={t.save}
      onClose={onClose}
      onRefused={onRefused}
      onSubmit={async (data) => {
        const extra = further
          .map((c, i) => ({ hierarchy: c.hierarchy, description: localizedOf(data, `further${i}`, locales) }))
          .filter((c): c is { hierarchy: Hierarchy; description: Localized } => !!c.description);
        const body = {
          revision: a.revision,
          ...(!row || !row.hazardKey ? { hazard: localizedOf(data, "hazard", locales) } : {}),
          task: localizedOf(data, "task", locales),
          whoHarmed: localizedOf(data, "whoHarmed", locales),
          existingControls: localizedOf(data, "existingControls", locales),
          ...(a.kind === "area" ? { answer } : {}),
          rating: rates ? levelsOf(data, "r") : null,
          furtherControls: rates ? extra : [],
          expected: rates ? levelsOf(data, "x") : null,
          ownerId: textOf(data, "ownerId") ?? null,
        };
        await api(`/risks/assessments/${a.id}/rows${row ? `/${row.id}` : ""}`, {
          method: row ? "PATCH" : "POST",
          body,
        });
        await onDone(t.saved);
      }}
    >
      <p className="text-sm text-muted">{t.form.noPersonalDetails}</p>
      {(!row || !row.hazardKey) && (
        <LocalizedField label={k.hazard} name="hazard" locales={locales} required={session.tenant.defaultLocale} maxLength={300} value={row?.hazard} />
      )}
      {a.kind === "area" && (
        <fieldset>
          <legend className="mb-2 text-sm font-medium">{k.answerLabel}</legend>
          <div className="flex flex-wrap gap-x-5 gap-y-2">
            {(["not_present", "controlled", "risk"] as const).map((x) => (
              <label key={x} className="flex min-h-9 items-center gap-2 text-sm">
                <input type="radio" name="answer" value={x} checked={answer === x} onChange={() => setAnswer(x)} className="accent-accent" />
                {k.answer[x]}
              </label>
            ))}
          </div>
        </fieldset>
      )}
      {a.kind === "hira" && (
        <LocalizedField label={k.task} name="task" locales={locales} multiline maxLength={1000} value={row?.task} />
      )}
      {rates && (
        <>
          <LocalizedField label={k.whoHarmed} name="whoHarmed" locales={locales} multiline maxLength={1000} value={row?.whoHarmed} />
          <LocalizedField label={k.existingControls} name="existingControls" locales={locales} multiline maxLength={2000} value={row?.existingControls} />
          {matrix ? (
            <LevelPicker t={t} lang={lang} matrix={matrix} word={word} name="r" label={k.rating} initial={{ likelihood: row?.likelihood ?? null, impact: row?.impact ?? null }} />
          ) : (
            <Notice>{t.noMatrix}</Notice>
          )}
          <fieldset className="flex flex-col gap-3">
            <legend className="mb-1 text-sm font-medium">{k.furtherControls}</legend>
            {further.map((c, i) => (
              <div key={i} className="flex flex-col gap-2 rounded-md border border-line p-3">
                <Field label={t.controls.hierarchyLabel}>
                  <select
                    value={c.hierarchy}
                    onChange={(e) => setFurther(further.map((x, j) => (j === i ? { ...x, hierarchy: e.target.value as Hierarchy } : x)))}
                    className={`${inputClass} sm:max-w-72`}
                  >
                    {hierarchies.map((h) => (
                      <option key={h} value={h}>
                        {t.control.hierarchy[h]}
                      </option>
                    ))}
                  </select>
                </Field>
                <LocalizedField label={k.furtherControl} name={`further${i}`} locales={locales} required={session.tenant.defaultLocale} maxLength={1000} value={c.description} />
                <div>
                  <Button variant="secondary" onClick={() => setFurther(further.filter((_, j) => j !== i))}>
                    {k.removeControl}
                  </Button>
                </div>
              </div>
            ))}
            <div>
              <Button variant="secondary" disabled={further.length >= 20} onClick={() => setFurther([...further, { hierarchy: "administrative", description: {} }])}>
                {k.addControl}
              </Button>
            </div>
          </fieldset>
          {matrix && (
            <LevelPicker t={t} lang={lang} matrix={matrix} word={word} name="x" label={k.expected} initial={{ likelihood: row?.expectedLikelihood ?? null, impact: row?.expectedImpact ?? null }} />
          )}
          <Field label={k.owner}>
            <select name="ownerId" defaultValue={row?.ownerId ?? ""} className={`${inputClass} sm:max-w-md`}>
              <option value="">{t.none}</option>
              {people.map((p) => (
                <option key={p.id} value={p.id}>
                  {inLang(p.name) || t.someone}
                </option>
              ))}
            </select>
          </Field>
        </>
      )}
    </Small>
  );
}

function RaiseForm({
  t,
  lang,
  a,
  row,
  people,
  onDone,
  onRefused,
  onClose,
}: {
  t: RisksText;
  lang: string;
  a: Assessment;
  row: AssessmentRow;
  people: People;
  onDone: (text?: string) => Promise<void>;
  onRefused: (err: unknown) => Promise<void>;
  onClose: () => void;
}) {
  const session = useSession();
  const { settings } = useRiskSettings();
  const inLang = usePick(lang);
  const k = t.assessments;
  return (
    <Small
      t={t}
      title={k.raise}
      confirm={k.raise}
      onClose={onClose}
      onRefused={onRefused}
      onSubmit={async (data) => {
        await api(`/risks/assessments/${a.id}/rows/${row.id}/raise`, {
          method: "POST",
          body: {
            revision: a.revision,
            title: localizedOf(data, "title", session.tenant.locales),
            categoryId: textOf(data, "categoryId"),
            ownerId: textOf(data, "ownerId"),
          },
        });
        await onDone(k.raisedDone);
      }}
    >
      <p className="text-sm text-muted">{k.raiseHelp}</p>
      <LocalizedField label={t.form.title} name="title" locales={session.tenant.locales} required={session.tenant.defaultLocale} maxLength={300} value={row.hazard} />
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t.fields.category}>
          <select name="categoryId" required defaultValue="" className={inputClass}>
            <option value="" disabled>
              {t.choose}
            </option>
            {(settings?.categories ?? []).map((c) => (
              <option key={c.id} value={c.id}>
                {inLang(c.name)}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t.fields.owner}>
          <select name="ownerId" required defaultValue={row.ownerId ?? ""} className={inputClass}>
            <option value="" disabled>
              {t.choose}
            </option>
            {people.map((p) => (
              <option key={p.id} value={p.id}>
                {inLang(p.name) || t.someone}
              </option>
            ))}
          </select>
        </Field>
      </div>
    </Small>
  );
}

function LinkForm({
  t,
  lang,
  a,
  row,
  onDone,
  onRefused,
  onClose,
}: {
  t: RisksText;
  lang: string;
  a: Assessment;
  row: AssessmentRow;
  onDone: (text?: string) => Promise<void>;
  onRefused: (err: unknown) => Promise<void>;
  onClose: () => void;
}) {
  const inLang = usePick(lang);
  const [found, setFound] = useState<RiskList["items"] | null>(null);
  const [chosen, setChosen] = useState("");
  const k = t.assessments;
  async function look(q: string) {
    if (!q.trim()) return;
    try {
      const list = await api<RiskList>(`/risks?${new URLSearchParams({ q: q.trim(), pageSize: "10" })}`);
      setFound(list.items);
      setChosen(list.items[0]?.id ?? "");
    } catch {
      setFound([]);
    }
  }
  return (
    <Small
      t={t}
      title={k.link}
      confirm={k.link}
      onClose={onClose}
      onRefused={onRefused}
      onSubmit={async () => {
        await api(`/risks/assessments/${a.id}/rows/${row.id}/link`, {
          method: "POST",
          body: { revision: a.revision, riskId: chosen },
        });
        await onDone(k.linkedDone);
      }}
    >
      <Field label={t.incidents.findRisk}>
        <input
          name="q"
          type="search"
          dir="auto"
          maxLength={200}
          autoComplete="off"
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              void look(e.currentTarget.value);
            }
          }}
          onBlur={(e) => void look(e.currentTarget.value)}
          className={`${inputClass} sm:max-w-md`}
        />
      </Field>
      {found && found.length === 0 && <p className="text-sm text-muted">{t.list.empty}</p>}
      {found && found.length > 0 && (
        <Field label={t.incidents.chooseRisk}>
          <select required value={chosen} onChange={(e) => setChosen(e.target.value)} className={`${inputClass} sm:max-w-md`}>
            {found.map((x) => (
              <option key={x.id} value={x.id}>
                {`${x.reference} · ⁨${inLang(x.title)}⁩`}
              </option>
            ))}
          </select>
        </Field>
      )}
    </Small>
  );
}

function RowActionForm({
  t,
  lang,
  a,
  row,
  people,
  onDone,
  onRefused,
  onClose,
}: {
  t: RisksText;
  lang: string;
  a: Assessment;
  row: AssessmentRow;
  people: People;
  onDone: (text?: string) => Promise<void>;
  onRefused: (err: unknown) => Promise<void>;
  onClose: () => void;
}) {
  const session = useSession();
  const inLang = usePick(lang);
  const locales = session.tenant.locales;
  // The row's further controls, as a starting title.
  const first = row.furtherControls?.[0];
  return (
    <Small
      t={t}
      title={t.actions.add}
      confirm={t.actions.add}
      onClose={onClose}
      onRefused={onRefused}
      onSubmit={async (data) => {
        await api(`/risks/assessments/${a.id}/rows/${row.id}/actions`, {
          method: "POST",
          body: {
            revision: a.revision,
            title: localizedOf(data, "title", locales),
            description: localizedOf(data, "description", locales),
            ownerId: textOf(data, "ownerId"),
            dueOn: textOf(data, "dueOn"),
            strength: textOf(data, "strength"),
            hierarchy: textOf(data, "hierarchy") ?? null,
          },
        });
        await onDone(t.assessments.actionAdded);
      }}
    >
      <p className="text-sm text-muted">{t.form.noPersonalDetails}</p>
      <ActionFields
        c={{ t, inLang, timeZone: session.tenant.timeZone }}
        people={people}
        action={
          first
            ? ({
                title: first.description,
                description: null,
                ownerId: row.ownerId ?? "",
                dueOn: "",
                strength: first.hierarchy === "administrative" || first.hierarchy === "protective_equipment" ? "weaker" : "stronger",
                hierarchy: first.hierarchy,
                editable: "all",
              } as never)
            : undefined
        }
      />
    </Small>
  );
}

/** The forms of assessment, in the risk settings: wording, hazards, review period. */
export function AssessmentFormsSettings({ lang, t, writes }: RisksProps & { writes: boolean }) {
  const session = useSession();
  const locales = session.tenant.locales;
  const inLang = usePick(lang);
  const explain = useExplain(t, lang);
  const [forms, setForms] = useState<AssessmentForm[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [round, setRound] = useState(0);
  const [editing, setEditing] = useState<string | null>(null);
  const [said, setSaid] = useState<{ ok: boolean; text: string; at: string } | null>(null);
  const [hazards, setHazards] = useState<{ key: string; label: Localized }[]>([]);
  const k = t.settings.forms;
  useLayoutEffect(() => () => setSaid(null), []);

  useEffect(() => {
    let current = true;
    api<{ items: AssessmentForm[] }>("/risks/assessments/forms")
      .then((next) => {
        if (!current) return;
        setForms(next.items);
        setFailed(false);
      })
      .catch(() => current && setFailed(true));
    return () => {
      current = false;
    };
  }, [round]);

  if (failed) return <EmptyState>{t.loadError}</EmptyState>;
  if (!forms) return <EmptyState>{t.loading}</EmptyState>;

  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-muted">{k.description}</p>
      {forms.map((f) => (
        <Panel key={f.id} title={inLang(f.name)}>
          <div className="flex flex-col gap-3 p-4 text-sm">
            <p className="flex flex-wrap gap-2">
              <Pill tone="neutral">{k.kind[f.kind]}</Pill>
              {!f.active && <Pill tone="neutral">{t.settings.categories.inactive}</Pill>}
              <span className="text-muted">{fill(k.reviewEvery, { months: durationFormat(lang)(f.reviewMonths, "month") })}</span>
            </p>
            {f.description && <Wording t={t} text={f.description} lang={lang} />}
            {f.kind === "area" && f.hazards.length > 0 && (
              <details>
                <summary className="cursor-pointer text-accent-text">{fill(k.hazardsCount, { count: numberFormat(lang).format(f.hazards.length) })}</summary>
                <ul className="mt-2 flex list-disc flex-col gap-1 ps-5">
                  {f.hazards.map((h) => (
                    <li key={h.key}><bdi>{inLang(h.label)}</bdi></li>
                  ))}
                </ul>
              </details>
            )}
            {said?.at === f.id && (
              <p role={said.ok ? "status" : "alert"} className={said.ok ? "text-accent-text" : "text-danger"}>
                {said.text}
              </p>
            )}
            {writes && editing !== f.id && (
              <div>
                <button
                  type="button"
                  onClick={() => {
                    setEditing(f.id);
                    setHazards(f.hazards);
                    setSaid(null);
                  }}
                  className="text-meta font-medium text-accent-text hover:underline"
                >
                  {t.moves.edit}
                </button>
              </div>
            )}
            {writes && editing === f.id && (
              <form
                key={`${f.id}-${f.revision}`}
                onSubmit={async (e) => {
                  e.preventDefault();
                  const data = new FormData(e.currentTarget);
                  try {
                    await api(`/risks/settings/assessment-forms/${f.id}`, {
                      method: "PATCH",
                      body: {
                        revision: f.revision,
                        name: localizedOf(data, "name", locales),
                        description: localizedOf(data, "description", locales),
                        reviewMonths: Number(data.get("reviewMonths")),
                        active: data.get("active") === "on",
                        ...(f.kind === "area"
                          ? {
                              hazards: hazards.map((h, i) => ({
                                key: h.key,
                                label: localizedOf(data, `hazard${i}`, locales) ?? h.label,
                              })),
                            }
                          : {}),
                      },
                    });
                    setEditing(null);
                    setSaid({ ok: true, text: t.saved, at: f.id });
                    setRound((n) => n + 1);
                  } catch (err) {
                    setSaid({ ok: false, text: isStale(err) ? t.stale : explain(err), at: f.id });
                    if (isStale(err)) setRound((n) => n + 1);
                  }
                }}
                className="flex flex-col gap-4 rounded-md border border-line bg-sunken p-3"
              >
                <LocalizedField label={t.settings.categories.name} name="name" locales={locales} required={session.tenant.defaultLocale} value={f.name} />
                <LocalizedField label={k.descriptionLabel} name="description" locales={locales} multiline maxLength={1000} value={f.description} />
                <Field label={k.reviewMonths} help={k.reviewMonthsHelp}>
                  <input type="number" name="reviewMonths" min={1} max={60} required dir="ltr" defaultValue={f.reviewMonths} className={`${inputClass} sm:max-w-32`} />
                </Field>
                {f.kind === "area" && (
                  <fieldset className="flex flex-col gap-3">
                    <legend className="mb-1 font-medium">{k.hazards}</legend>
                    {hazards.map((h, i) => (
                      <div key={h.key} className="flex flex-col gap-2 rounded-md border border-line bg-panel p-3">
                        <p className="text-meta text-muted"><bdi dir="ltr">{h.key}</bdi></p>
                        <LocalizedField label={k.hazardLabel} name={`hazard${i}`} locales={locales} required={session.tenant.defaultLocale} maxLength={300} value={h.label} />
                        <div>
                          <Button variant="secondary" onClick={() => setHazards(hazards.filter((_, j) => j !== i))}>
                            {k.removeHazard}
                          </Button>
                        </div>
                      </div>
                    ))}
                    <AddHazard t={t} existing={hazards.map((h) => h.key)} onAdd={(key) => setHazards([...hazards, { key, label: {} }])} />
                  </fieldset>
                )}
                <label className="flex min-h-9 items-center gap-2">
                  <input type="checkbox" name="active" defaultChecked={f.active} className="size-4 accent-accent" />
                  {t.settings.categories.active}
                </label>
                <div className="flex flex-wrap gap-2">
                  <Button type="submit">{t.save}</Button>
                  <Button variant="secondary" onClick={() => setEditing(null)}>
                    {t.cancel}
                  </Button>
                </div>
              </form>
            )}
          </div>
        </Panel>
      ))}
    </div>
  );
}

function AddHazard({ t, existing, onAdd }: { t: RisksText; existing: string[]; onAdd: (key: string) => void }) {
  const [key, setKey] = useState("");
  const k = t.settings.forms;
  const valid = /^[a-z][a-z0-9_]{1,39}$/.test(key) && !existing.includes(key);
  return (
    <div className="flex flex-wrap items-end gap-2">
      <Field label={k.newHazardKey} help={t.settings.categories.codeHelp}>
        <input value={key} onChange={(e) => setKey(e.target.value)} maxLength={40} dir="ltr" className={`${inputClass} sm:max-w-64`} />
      </Field>
      <Button
        variant="secondary"
        disabled={!valid}
        onClick={() => {
          onAdd(key);
          setKey("");
        }}
      >
        {k.addHazard}
      </Button>
    </div>
  );
}

/** On a risk's page: the assessments behind it. */
export function RiskAssessments({
  t,
  lang,
  items,
}: {
  t: RisksText;
  lang: string;
  items: { id: string; reference: string; subject: Localized; status: AssessmentStatus }[] | undefined;
}) {
  const inLang = usePick(lang);
  if (!items || items.length === 0) return null;
  return (
    <Panel title={t.assessments.behind}>
      <ul>
        {items.map((x) => (
          <li key={x.id} className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-3 last:border-b-0 text-sm">
            <Link href={assessmentPath(lang, x.id)} className="font-medium text-accent-text hover:underline">
              <bdi dir="ltr">{x.reference}</bdi>
            </Link>
            <Pill tone={statusTone[x.status]}>{t.assessments.status[x.status]}</Pill>
            <bdi className="min-w-0 break-words">{inLang(x.subject)}</bdi>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

