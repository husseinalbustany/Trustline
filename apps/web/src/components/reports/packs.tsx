"use client";

import { ErrorState, Skeleton } from "@/components/ui/states";
import { FileDown, Plus } from "lucide-react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useLayoutEffect, useState, type FormEvent, type ReactNode } from "react";
import { useSession } from "@/components/shell/session";
import { useSubscriptionRefusal } from "@/components/shell/subscription";
import { SignaturePrompt } from "@/components/signing/signature-prompt";
import { Button } from "@/components/ui/button";
import { Field, inputClass } from "@/components/ui/field";
import { LocalizedField } from "@/components/ui/localized-field";
import { PageHeader } from "@/components/ui/page-header";
import { EmptyState, Panel } from "@/components/ui/panel";
import { Pill } from "@/components/ui/pill";
import type { Dictionary } from "@/i18n/dictionaries";
import { api, codeOf, download, statusOf } from "@/lib/api";
import { dateTimeFormat, dayFormat, fill, momentFrom, numberFormat } from "@/lib/format";
import { isReviewer, type OrgUnit } from "@/lib/identity";
import { pick, type Localized } from "@/lib/localized";
import { unitOptions } from "@/lib/org-units";
import { todayIn } from "@/lib/policies";
import { addMonths, monthOf } from "@/lib/reports";
import { useFigures, type ReportsText } from "./reports-view";

export type PacksText = Dictionary["packs"];

type PackStatus = "draft" | "awaiting_signature" | "issued";
type Section = "measures" | "incidents" | "documents" | "risks";

type PackItem = {
  id: string;
  number: string;
  kind: string;
  month: string;
  orgUnitId: string | null;
  status: PackStatus;
  issuedAt: string | null;
  contentHash: string | null;
  revision: number;
  chair: string | null;
  awaitingMe: boolean;
};

type Person = { id: string; name: Localized | null } | null;
type Count = { count: number | null; fewerThanFive?: boolean };

type Pack = {
  id: string;
  number: string;
  kind: string;
  month: string;
  unitId: string | null;
  unitName: Localized | null;
  status: PackStatus;
  asAt: string;
  content: {
    sections: Section[];
    measures?: {
      code: string;
      direction: string;
      valueUnit: string;
      target: number | null;
      months: { month: string; value: number | null; target: number | null; met: boolean | null; status: string; method: string }[];
    }[];
    incidents?: {
      reported: number;
      byType: { type: string; count: number }[];
      byHarm: ({ level: string } & Count)[];
      serious: { reference: string; categoryId: string; orgUnitId: string; harmLevel: string; sentinel: boolean; status: string; triagedOnTime: boolean | null; closeDueAt: string | null }[];
      overdue: { reference: string; kind: "triage" | "closure"; dueAt: string }[];
      topCategories: ({ categoryId: string; share: number | null } & Count)[];
      topCategoriesFrom: string;
      categories: Record<string, Localized>;
      units: Record<string, Localized>;
    };
    documents?: {
      published: { number: string; version: number; title: Localized | null }[];
      retired: { number: string; title: Localized | null }[];
      dueForReviewNextMonth: { number: string; title: Localized | null; nextReviewOn: string }[];
      approvalStepsOverdue: number;
    };
    risks?: {
      seriousRisks: { reference: string; title: Localized; currentBand: string | null; targetBand: string | null; direction: string; standing: string | null; review: string | null }[];
      escalated: { reference: string; committeeId: string | null; automatic: boolean }[];
      deEscalated: { reference: string; committeeId: string | null }[];
      // Absent from packs frozen before closures were reported.
      closed?: { reference: string; title: Localized; highestBand: string | null; basis: "no_longer_exists" | "merged" | "treated" | null }[];
      acceptancesMade: { reference: string; band: string; untilOn: string }[];
      acceptancesLapsed: { reference: string; band: string; reason: string | null }[];
      overdueActions: { reference: string; riskReference: string | null; dueOn: string; status: string }[];
      committees: Record<string, Localized>;
    };
  };
  commentary: Partial<Record<Section, Localized>>;
  contentHash: string | null;
  preparedBy: Person;
  submittedBy: Person;
  submittedAt: string | null;
  chair: Person;
  issuedAt: string | null;
  signature: { id: string; signedAt: string; contentHash: string; meaning: string } | null;
  revision: number;
  may: { prepare: boolean; sendBack: boolean; sign: boolean };
};

function useExplain(t: PacksText) {
  const refusal = useSubscriptionRefusal();
  return (err: unknown) => {
    const said = refusal(err);
    if (said) return said;
    const code = codeOf(err);
    const e = t.errors as Record<string, string>;
    if (code && Object.hasOwn(e, code)) return e[code];
    const status = statusOf(err);
    if (status === 404) return e.notFound;
    if (status === 403) return e.missing_permission;
    return status === 400 ? e.invalid : e.generic;
  };
}

const statusTone = { draft: "neutral", awaiting_signature: "info", issued: "good" } as const;

/** The committee packs the reader may read, newest first, and a new draft for preparers. */
export function PackList({ lang, t }: { lang: string; t: PacksText }) {
  const session = useSession();
  const router = useRouter();
  const [items, setItems] = useState<PackItem[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [mine, setMine] = useState(false);
  const [creating, setCreating] = useState(false);
  const [units, setUnits] = useState<OrgUnit[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const explain = useExplain(t);
  const reach = session.scope?.["reports.manage"];
  const prepares = !!reach && !isReviewer(session);
  const thisMonth = monthOf(todayIn(session.tenant.timeZone));
  const months = Array.from({ length: 12 }, (_, i) => addMonths(thisMonth, -(i + 1)));
  const monthName = dateTimeFormat(lang, "UTC", { month: "long", year: "numeric" });
  const inLang = (x: Localized | null | undefined) => pick(x, lang, session.tenant.defaultLocale);
  useLayoutEffect(
    () => () => {
      setCreating(false);
      setError(null);
    },
    [],
  );

  useEffect(() => {
    let current = true;
    api<{ items: PackItem[] }>("/reports/packs?page=1&pageSize=100")
      .then((next) => current && setItems(next.items))
      .catch(() => current && setFailed(true));
    api<OrgUnit[]>("/org-units")
      .then((next) => current && setUnits(next))
      .catch(() => {});
    return () => {
      current = false;
    };
  }, []);

  async function create(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const unitId = String(data.get("unitId") ?? "");
    setBusy(true);
    setError(null);
    try {
      const made = await api<Pack>("/reports/packs", {
        method: "POST",
        body: { kind: "monthly_quality", month: String(data.get("month")), ...(unitId ? { unitId } : {}) },
      });
      router.push(`/${lang}/reports/packs/${made.id}`);
      return;
    } catch (err) {
      setError(explain(err));
    }
    setBusy(false);
  }

  const shown = (items ?? []).filter((x) => !mine || x.awaitingMe);
  const unitName = (id: string | null) =>
    id === null ? t.organization : inLang(units.find((u) => u.id === id)?.name) || t.someUnit;
  const allowedUnits = units.filter((u) => reach === "all" || (Array.isArray(reach) && reach.includes(u.id)));

  return (
    <>
      <PageHeader
        title={t.title}
        description={t.description}
        actions={
          prepares &&
          !creating && (
            <Button onClick={() => setCreating(true)}>
              <Plus className="size-4" aria-hidden />
              {t.new}
            </Button>
          )
        }
      />
      {creating && (
        <form onSubmit={create} className="mt-6 flex flex-col gap-4 rounded-panel border border-line bg-sunken p-4">
          <h2 className="text-base font-semibold">{t.new}</h2>
          <p className="text-sm text-muted">{t.newHelp}</p>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t.month}>
              <select name="month" required defaultValue={months[0]} className={inputClass}>
                {months.map((m) => (
                  <option key={m} value={m}>
                    {monthName.format(new Date(`${m}-01T00:00:00Z`))}
                  </option>
                ))}
              </select>
            </Field>
            <Field label={t.scope}>
              <select name="unitId" defaultValue="" className={inputClass}>
                {reach === "all" && <option value="">{t.organization}</option>}
                {unitOptions(allowedUnits, (u) => inLang(u.name)).map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.label}
                  </option>
                ))}
              </select>
            </Field>
          </div>
          {error && (
            <p role="alert" className="text-sm text-danger">
              {error}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={busy}>
              {busy ? t.preparing : t.create}
            </Button>
            <Button variant="secondary" onClick={() => setCreating(false)} disabled={busy}>
              {t.cancel}
            </Button>
          </div>
        </form>
      )}
      <label className="mt-6 flex min-h-9 items-center gap-2 text-sm">
        <input type="checkbox" checked={mine} onChange={(e) => setMine(e.target.checked)} className="size-4 accent-accent" />
        {t.awaitingMe}
      </label>
      <div className="mt-2">
        <Panel>
          {failed ? (
            <ErrorState>{t.loadError}</ErrorState>
          ) : !items ? (
            <Skeleton label={t.loading} />
          ) : shown.length === 0 ? (
            <EmptyState>{mine ? t.noneAwaiting : t.empty}</EmptyState>
          ) : (
            <ul>
              {shown.map((x) => (
                <li key={x.id} className="border-b border-line px-4 py-3 last:border-b-0">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                    <Link href={`/${lang}/reports/packs/${x.id}`} className="font-medium text-accent-text hover:underline">
                      <bdi dir="ltr" className="whitespace-nowrap">
                        {x.number}
                      </bdi>
                    </Link>
                    <Pill tone={statusTone[x.status]}>{t.status[x.status]}</Pill>
                    {x.awaitingMe && <Pill tone="warn">{t.yourSignature}</Pill>}
                  </div>
                  <p className="mt-1 text-sm">
                    {t.kinds.monthly_quality} · {monthName.format(new Date(`${x.month}-01T00:00:00Z`))}
                  </p>
                  <p className="mt-0.5 text-sm text-muted">
                    <bdi>{unitName(x.orgUnitId)}</bdi>
                  </p>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>
      <p className="mt-6 text-sm">
        <Link href={`/${lang}/reports`} className="text-accent-text hover:underline">
          {t.backToReports}
        </Link>
      </p>
    </>
  );
}

/** Active people the chair may be chosen from: the API says whether each is eligible. */
function useChairs(id: string, wanted: boolean) {
  const [people, setPeople] = useState<{ id: string; name: Localized }[]>([]);
  useEffect(() => {
    // Only a preparer chooses a chair: nobody else is asked for the list.
    if (!wanted) return;
    let current = true;
    api<{ chairs: { id: string; name: Localized }[] }>(`/reports/packs/${id}/chairs`)
      .then((next) => current && setPeople(next.chairs))
      .catch(() => {});
    return () => {
      current = false;
    };
  }, [id, wanted]);
  return people;
}

/** One pack: its sections and commentary, and the steps from draft to issued. */
export function PackPage({ lang, t, r }: { lang: string; t: PacksText; r: ReportsText }) {
  const session = useSession();
  const { id } = useParams<{ id: string }>();
  const [pack, setPack] = useState<Pack | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [said, setSaid] = useState<{ ok: boolean; text: string } | null>(null);
  const [open, setOpen] = useState<"submit" | "sendBack" | "sign" | Section | null>(null);
  const [busy, setBusy] = useState(false);
  const explain = useExplain(t);
  const chairs = useChairs(id, !!pack?.may.prepare);
  const moments = dateTimeFormat(lang, session.tenant.timeZone);
  const monthName = dateTimeFormat(lang, "UTC", { month: "long", year: "numeric" });
  const inLang = (x: Localized | null | undefined) => pick(x, lang, session.tenant.defaultLocale);
  const locales = session.tenant.locales;
  useLayoutEffect(
    () => () => {
      setSaid(null);
      setOpen(null);
    },
    [],
  );

  const load = async () => {
    try {
      setPack(await api<Pack>(`/reports/packs/${id}`));
      setProblem(null);
    } catch (err) {
      setProblem(statusOf(err) === 404 ? t.notFound : t.loadError);
    }
  };
  useEffect(() => {
    let current = true;
    api<Pack>(`/reports/packs/${id}`)
      .then((next) => current && setPack(next))
      .catch((err) => current && setProblem(statusOf(err) === 404 ? t.notFound : t.loadError));
    return () => {
      current = false;
    };
  }, [id, t]);

  if (problem || !pack || pack.id !== id) return problem ? <ErrorState>{problem}</ErrorState> : <Skeleton label={t.loading} rows={6} />;
  const moment = (iso: string | null) => {
    const at = momentFrom(iso);
    return at ? moments.format(at) : "";
  };
  const person = (p: Person) => inLang(p?.name) || t.someone;

  async function step(path: string, body: Record<string, unknown>, done: string) {
    if (!pack) return;
    setBusy(true);
    setSaid(null);
    try {
      setPack(await api<Pack>(`/reports/packs/${pack.id}${path}`, { method: path ? "POST" : "PATCH", body: { ...body, revision: pack.revision } }));
      setOpen(null);
      setSaid({ ok: true, text: done });
    } catch (err) {
      if (codeOf(err) === "stale_pack" || codeOf(err) === "not_draft" || codeOf(err) === "not_awaiting_signature") await load();
      setSaid({ ok: false, text: explain(err) });
    }
    setBusy(false);
  }

  const readOnly = isReviewer(session);
  const commentary = (s: Section) => {
    const text = pack.commentary?.[s];
    return (
      <div className="flex flex-col gap-2 border-t border-line pt-3">
        <h3 className="text-sm font-medium">{t.commentary}</h3>
        {text && inLang(text) ? (
          <p dir="auto" className="text-sm whitespace-pre-line">{inLang(text)}</p>
        ) : (
          <p className="text-sm text-muted">{t.noCommentary}</p>
        )}
        {pack.may.prepare && !readOnly && open !== s && (
          <div>
            <button type="button" onClick={() => setOpen(s)} className="text-xs font-medium text-accent-text hover:underline">
              {t.editCommentary}
            </button>
          </div>
        )}
        {open === s && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const data = new FormData(e.currentTarget);
              const value: Localized = {};
              for (const l of locales) {
                const v = String(data.get(`c.${l}`) ?? "").trim();
                if (v) value[l] = v;
              }
              void step("", { commentary: { [s]: Object.keys(value).length ? value : null } }, t.saved);
            }}
            className="flex flex-col gap-3"
          >
            <LocalizedField label={t.commentary} name="c" locales={locales} multiline maxLength={4000} value={text} />
            <div className="flex flex-wrap gap-2">
              <Button type="submit" disabled={busy}>
                {t.save}
              </Button>
              <Button variant="secondary" onClick={() => setOpen(null)}>
                {t.cancel}
              </Button>
            </div>
          </form>
        )}
      </div>
    );
  };

  return (
    <>
      <PageHeader
        title={
          <span className="flex flex-wrap items-baseline gap-x-3">
            <bdi dir="ltr" className="text-muted">{pack.number}</bdi>
            <span>{t.kinds.monthly_quality}</span>
          </span>
        }
        description={
          <span className="mt-1 flex flex-wrap items-center gap-2">
            <Pill tone={statusTone[pack.status]}>{t.status[pack.status]}</Pill>
            <span>{monthName.format(new Date(`${pack.month}-01T00:00:00Z`))}</span>
            <span>·</span>
            <bdi>{pack.unitId ? inLang(pack.unitName) : t.organization}</bdi>
          </span>
        }
        actions={pack.status === "issued" && <PdfButton lang={lang} t={t} pack={pack} />}
      />
      {said && (
        <p role={said.ok ? "status" : "alert"} className={`mt-4 rounded-md border px-3 py-2 text-sm ${said.ok ? "border-accent bg-accent-soft" : "border-danger bg-danger-soft"}`}>
          {said.text}
        </p>
      )}

      <dl className="mt-4 grid gap-4 text-sm sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <dt className="text-xs text-muted">{t.asAt}</dt>
          <dd>{moment(pack.asAt)}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted">{t.preparedBy}</dt>
          <dd><bdi>{person(pack.preparedBy)}</bdi></dd>
        </div>
        {pack.chair && (
          <div>
            <dt className="text-xs text-muted">{t.chair}</dt>
            <dd><bdi>{person(pack.chair)}</bdi></dd>
          </div>
        )}
        {pack.issuedAt && (
          <div>
            <dt className="text-xs text-muted">{t.issued}</dt>
            <dd>{moment(pack.issuedAt)}</dd>
          </div>
        )}
        {pack.contentHash && (
          <div className="sm:col-span-2 lg:col-span-4">
            <dt className="text-xs text-muted">{t.fingerprint}</dt>
            <dd>
              <code dir="ltr" className="block rounded-md bg-sunken px-2 py-1 text-xs break-all">{pack.contentHash}</code>
            </dd>
          </div>
        )}
      </dl>

      {/* What can be done now, as the API says. */}
      {!readOnly && (pack.may.prepare || pack.may.sendBack || pack.may.sign) && (
        <div className="mt-4 flex flex-col gap-3">
          <div className="flex flex-wrap gap-2">
            {pack.may.sign && (
              <Button onClick={() => setOpen("sign")} aria-expanded={open === "sign"}>
                {t.sign}
              </Button>
            )}
            {pack.may.prepare && (
              <>
                <Button onClick={() => setOpen("submit")} aria-expanded={open === "submit"}>
                  {t.submit}
                </Button>
                <Button variant="secondary" disabled={busy} onClick={() => void step("/refresh", {}, t.refreshed)}>
                  {t.refresh}
                </Button>
              </>
            )}
            {pack.may.sendBack && (
              <Button variant="secondary" onClick={() => setOpen("sendBack")} aria-expanded={open === "sendBack"}>
                {t.sendBack}
              </Button>
            )}
          </div>
          {open === "submit" && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const chairId = String(new FormData(e.currentTarget).get("chairId") ?? "");
                void step("/submit", { chairId }, t.submitted);
              }}
              className="flex flex-col gap-3 rounded-panel border border-line bg-sunken p-4"
            >
              <p className="text-sm">{t.submitHelp}</p>
              <Field label={t.chair} help={t.chairHelp}>
                <select name="chairId" required defaultValue="" className={`${inputClass} sm:max-w-md`}>
                  <option value="" disabled>
                    {t.choose}
                  </option>
                  {chairs
                    .filter((p) => p.id !== session.user.id)
                    .map((p) => (
                      <option key={p.id} value={p.id}>
                        {inLang(p.name)}
                      </option>
                    ))}
                </select>
              </Field>
              <div className="flex flex-wrap gap-2">
                <Button type="submit" disabled={busy}>
                  {t.submit}
                </Button>
                <Button variant="secondary" onClick={() => setOpen(null)}>
                  {t.cancel}
                </Button>
              </div>
            </form>
          )}
          {open === "sendBack" && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const reason = String(new FormData(e.currentTarget).get("reason") ?? "").trim();
                void step("/send-back", { reason }, t.sentBack);
              }}
              className="flex flex-col gap-3 rounded-panel border border-line bg-sunken p-4"
            >
              <Field label={t.sendBackReason}>
                <textarea
                  name="reason"
                  required
                  rows={3}
                  maxLength={1000}
                  dir="auto"
                  className="w-full rounded-control border border-line-strong bg-panel px-3 py-2 text-sm"
                />
              </Field>
              <div className="flex flex-wrap gap-2">
                <Button type="submit" disabled={busy}>
                  {t.sendBack}
                </Button>
                <Button variant="secondary" onClick={() => setOpen(null)}>
                  {t.cancel}
                </Button>
              </div>
            </form>
          )}
          {open === "sign" && pack.contentHash && (
            <SignaturePrompt
              words={{ ...t.signature, cancel: t.cancel }}
              intro={
                <div className="flex flex-col gap-2">
                  <p className="font-medium">{t.signTitle}</p>
                  <p>{t.signIntro}</p>
                  <p className="text-xs text-muted">{t.fingerprint}</p>
                  <code dir="ltr" className="block rounded-md bg-panel px-2 py-1 text-xs break-all">
                    {pack.contentHash}
                  </code>
                </div>
              }
              confirm={t.sign}
              explainError={explain}
              onCancel={() => setOpen(null)}
              submit={async (password) => {
                const issued = await api<Pack>(`/reports/packs/${pack.id}/sign`, {
                  method: "POST",
                  body: { password, contentHash: pack.contentHash },
                });
                setPack(issued);
                setOpen(null);
                setSaid({ ok: true, text: t.issuedDone });
              }}
            />
          )}
        </div>
      )}

      <div className="mt-6 flex flex-col gap-6">
        {pack.content.sections.map((s) => (
          <Panel key={s} title={t.sections[s]}>
            <div className="flex flex-col gap-4 p-4">
              <SectionBody lang={lang} t={t} r={r} pack={pack} section={s} />
              {commentary(s)}
            </div>
          </Panel>
        ))}
      </div>
      <p className="mt-6 text-sm">
        <Link href={`/${lang}/reports/packs`} className="text-accent-text hover:underline">
          {t.back}
        </Link>
      </p>
    </>
  );
}

function PdfButton({ lang, t, pack }: { lang: string; t: PacksText; pack: Pack }) {
  const session = useSession();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const explain = useExplain(t);
  const locale = session.tenant.locales.includes(lang) ? lang : session.tenant.defaultLocale;
  return (
    <div className="flex flex-col items-end gap-1">
      <Button
        variant="secondary"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          setError(null);
          try {
            await download(`/reports/packs/${pack.id}/pdf?locale=${locale}`);
          } catch (err) {
            setError(explain(err));
          }
          setBusy(false);
        }}
      >
        <FileDown className="size-4" aria-hidden />
        {busy ? t.making : t.pdf}
      </Button>
      {error && (
        <p role="alert" className="text-xs text-danger">
          {error}
        </p>
      )}
    </div>
  );
}

function SectionBody({
  lang,
  t,
  r,
  pack,
  section,
}: {
  lang: string;
  t: PacksText;
  r: ReportsText;
  pack: Pack;
  section: Section;
}) {
  const session = useSession();
  const f = useFigures(lang, r);
  const numbers = numberFormat(lang);
  const day = dayFormat(lang);
  const moments = dateTimeFormat(lang, session.tenant.timeZone);
  const inLang = (x: Localized | null | undefined) => pick(x, lang, session.tenant.defaultLocale);
  const c = pack.content;
  const count = (x: Count) => (x.count === null || x.fewerThanFive ? t.fewerThanFive : numbers.format(x.count));
  const row = (label: ReactNode, value: ReactNode, key: string) => (
    <li key={key} className="flex flex-wrap items-baseline justify-between gap-x-3 border-b border-line py-1.5 text-sm last:border-b-0">
      <span className="min-w-0">{label}</span>
      <span className="tabular-nums">{value}</span>
    </li>
  );
  const sub = (title: string) => <h3 className="mt-2 text-sm font-medium">{title}</h3>;
  const none = <p className="text-sm text-muted">{t.none}</p>;

  if (section === "measures" && c.measures) {
    if (c.measures.length === 0) return none;
    return (
      <ul className="flex flex-col">
        {c.measures.map((m) => {
          const last = m.months[m.months.length - 1];
          const words = (r.measures as Record<string, { name: string } | undefined>)[m.code];
          return row(
            <bdi>{words?.name ?? m.code}</bdi>,
            <>
              {last ? f.value(m.valueUnit, last.value) : "—"}
              <span className="ms-2 text-xs text-muted">
                {last?.met === true ? r.target.met : last?.met === false ? r.target.notMet : r.target.unknown}
              </span>
            </>,
            m.code,
          );
        })}
      </ul>
    );
  }
  if (section === "incidents" && c.incidents) {
    const i = c.incidents;
    return (
      <div className="flex flex-col gap-2">
        <p className="text-sm">{fill(t.reported, { count: numbers.format(i.reported) })}</p>
        {sub(t.byType)}
        <ul>{i.byType.map((x) => row((t.types as Record<string, string>)[x.type] ?? x.type, numbers.format(x.count), x.type))}</ul>
        {sub(t.byHarm)}
        <ul>{i.byHarm.map((x) => row((t.harms as Record<string, string>)[x.level] ?? x.level, count(x), x.level))}</ul>
        {sub(t.serious)}
        {i.serious.length === 0 ? (
          none
        ) : (
          <ul>
            {i.serious.map((s) =>
              row(
                <>
                  <bdi dir="ltr">{s.reference}</bdi> · <bdi>{inLang(i.categories[s.categoryId])}</bdi> · <bdi>{inLang(i.units[s.orgUnitId])}</bdi>
                </>,
                <>{(t.harms as Record<string, string>)[s.harmLevel] ?? s.harmLevel}{s.sentinel ? ` · ${t.sentinel}` : ""}</>,
                s.reference,
              ),
            )}
          </ul>
        )}
        {sub(t.overdue)}
        {i.overdue.length === 0 ? (
          none
        ) : (
          <ul>
            {i.overdue.map((o) => {
              const due = momentFrom(o.dueAt);
              return row(
                <bdi dir="ltr">{o.reference}</bdi>,
                fill(t.overdueRow, { kind: t.overdueKind[o.kind], date: due ? moments.format(due) : "—" }),
                o.reference + o.kind,
              );
            })}
          </ul>
        )}
        {sub(t.topCategories)}
        {i.topCategories.length === 0 ? (
          <p className="text-sm text-muted">{t.noneTopCategories}</p>
        ) : (
          <ul>{i.topCategories.map((x) => row(<bdi>{inLang(i.categories[x.categoryId])}</bdi>, <>{count(x)}{x.share !== null && <span className="ms-2 text-xs text-muted">{f.share(x.share)}</span>}</>, x.categoryId))}</ul>
        )}
      </div>
    );
  }
  if (section === "documents" && c.documents) {
    const d = c.documents;
    const doc = (x: { number: string; title: Localized | null }) => (
      <>
        <bdi dir="ltr">{x.number}</bdi> {x.title ? <bdi>{inLang(x.title)}</bdi> : <span className="text-muted">{t.restricted}</span>}
      </>
    );
    return (
      <div className="flex flex-col gap-2">
        {sub(t.published)}
        {d.published.length === 0 ? none : <ul>{d.published.map((x) => row(doc(x), fill(t.version, { version: numbers.format(x.version) }), x.number + x.version))}</ul>}
        {sub(t.retired)}
        {d.retired.length === 0 ? none : <ul>{d.retired.map((x) => row(doc(x), "", x.number))}</ul>}
        {sub(t.dueNextMonth)}
        {d.dueForReviewNextMonth.length === 0 ? <p className="text-sm text-muted">{t.noneDueNextMonth}</p> :<ul>{d.dueForReviewNextMonth.map((x) => row(doc(x), day(x.nextReviewOn), x.number))}</ul>}
        <p className="text-sm">{fill(t.stepsOverdue, { count: numbers.format(d.approvalStepsOverdue) })}</p>
      </div>
    );
  }
  if (section === "risks" && c.risks) {
    const k = c.risks;
    return (
      <div className="flex flex-col gap-2">
        {sub(t.seriousRisks)}
        {k.seriousRisks.length === 0 ? (
          none
        ) : (
          <ul>
            {k.seriousRisks.map((x) =>
              row(
                <>
                  <bdi dir="ltr">{x.reference}</bdi> <bdi>{inLang(x.title)}</bdi>
                </>,
                <>{(t.direction as Record<string, string>)[x.direction] ?? x.direction}</>,
                x.reference,
              ),
            )}
          </ul>
        )}
        <p className="text-sm">
          {fill(t.riskChanges, {
            escalated: numbers.format(k.escalated.length),
            deEscalated: numbers.format(k.deEscalated.length),
            accepted: numbers.format(k.acceptancesMade.length),
            lapsed: numbers.format(k.acceptancesLapsed.length),
          })}
        </p>
        {sub(t.closedRisks)}
        {(k.closed ?? []).length === 0 ? (
          none
        ) : (
          <ul>
            {(k.closed ?? []).map((x) =>
              row(
                <>
                  <bdi dir="ltr">{x.reference}</bdi> <bdi>{inLang(x.title)}</bdi>
                </>,
                x.basis ? t.closeBases[x.basis] : "—",
                x.reference,
              ),
            )}
          </ul>
        )}
        {sub(t.overdueActions)}
        {k.overdueActions.length === 0 ? none : <ul>{k.overdueActions.map((a) => row(<bdi dir="ltr">{a.reference}</bdi>, day(a.dueOn), a.reference))}</ul>}
      </div>
    );
  }
  return none;
}
