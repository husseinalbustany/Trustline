"use client";

import Link from "next/link";
import { useEffect, useId, useState, type ReactNode } from "react";
import { useSession } from "@/components/shell/session";
import { Banner } from "@/components/ui/banner";
import { Button } from "@/components/ui/button";
import { Field, inputClass } from "@/components/ui/field";
import { PageHeader } from "@/components/ui/page-header";
import { Panel } from "@/components/ui/panel";
import { Pill } from "@/components/ui/pill";
import { EmptyState, ErrorState, Skeleton } from "@/components/ui/states";
import { useToast } from "@/components/ui/toast";
import type { Dictionary } from "@/i18n/dictionaries";
import { api, codeOf } from "@/lib/api";
import { durationFormat, fill } from "@/lib/format";
import type { OrgUnit } from "@/lib/identity";
import { pick, type Localized } from "@/lib/localized";
import { unitOptions } from "@/lib/org-units";
import { documentPath } from "@/lib/policies";
import { riskPath } from "@/lib/risks";
import { coursePath } from "@/lib/training";

type StarterText = Dictionary["starter"];
type Loaded = { id: string; reference: string | null };
type Risk = { key: string; title: Localized; category: Localized | null; controls: Localized; requirements: string[]; loaded: Loaded | null };
type Doc = {
  key: string;
  kind: "document" | "playbook";
  typeCode: "policy" | "procedure";
  title: Localized;
  owners: Localized[];
  audience: Localized[];
  reviewMonths: number;
  reviewAlso: Localized | null;
  requirements: string[];
  loaded: Loaded | null;
};
type Course = {
  key: string;
  name: Localized;
  description: Localized;
  audience: Localized[];
  due: "at_hire" | "on_appointment" | "before_cde_access";
  renewalMonths: number;
  requirements: string[];
  loaded: Loaded | null;
  /** Not loaded from here, but a course of the catalogue already holds its code. */
  inCatalogue: Loaded | null;
};
type Starter = { available: boolean; risks: Risk[] | null; documents: Doc[] | null; courses: Course[] | null };
type Result = { loaded: { key: string }[]; skipped: { key: string; reason: "already_loaded" | "code_taken" }[] };
type Kind = "risks" | "documents" | "courses";

/**
 * Starter content (docs/specs/starter-content.md): what the client's
 * industry profile offers, a section per kind the reader manages for the
 * whole organization. The API decides which sections there are, what is
 * loaded already and what a load makes; this only lets the reader choose.
 */
export function StarterContent({ lang, t }: { lang: string; t: StarterText }) {
  const session = useSession();
  const [round, setRound] = useState(0);
  const [answer, setAnswer] = useState<{ round: number; data: Starter } | null>(null);
  const [failed, setFailed] = useState<{ round: number; code?: string } | null>(null);
  const [units, setUnits] = useState<OrgUnit[]>([]);

  useEffect(() => {
    let current = true;
    api<Starter>("/starter").then(
      (data) => current && setAnswer({ round, data }),
      (err) => current && setFailed({ round, code: codeOf(err) }),
    );
    return () => {
      current = false;
    };
  }, [round]);
  const needsUnits = Boolean(answer?.data.documents);
  useEffect(() => {
    if (!needsUnits) return;
    let current = true;
    api<OrgUnit[]>("/org-units").then(
      (u) => current && setUnits(u),
      () => {},
    );
    return () => {
      current = false;
    };
  }, [needsUnits]);

  const header = <PageHeader title={t.title} description={t.description} />;
  if (failed?.round === round) {
    return (
      <>
        {header}
        {failed.code === "missing_permission" ? <EmptyState>{t.noAccess}</EmptyState> : <ErrorState onRetry={() => setRound((n) => n + 1)}>{t.loadError}</ErrorState>}
      </>
    );
  }
  if (!answer) {
    return (
      <>
        {header}
        <Skeleton label={t.loading} rows={6} />
      </>
    );
  }
  const { data } = answer;
  if (!data.available) {
    return (
      <>
        {header}
        <EmptyState>{t.none}</EmptyState>
      </>
    );
  }

  const inLang = (x: Localized | null | undefined) => pick(x, lang, session.tenant.defaultLocale);
  const months = (n: number) => durationFormat(lang)(n, "month");
  const names = (list: Localized[]) => list.map(inLang).join(t.listSeparator);
  const reload = () => setRound((n) => n + 1);
  const busy = answer.round !== round;
  const line = (label: string, value: ReactNode) => (
    <span>
      <span className="text-muted">{label}</span> {value}
    </span>
  );
  const requirements = (list: string[]) =>
    list.length > 0 &&
    line(
      t.requirements,
      <bdi dir="ltr" className="tabular-nums">
        {list.join(t.listSeparator)}
      </bdi>,
    );

  return (
    <>
      {header}
      <div className={`mt-5 flex flex-col gap-6 ${busy ? "opacity-60" : ""}`} aria-busy={busy || undefined}>
        {data.risks && (
          <Section
            kind="risks"
            t={t}
            words={t.risks}
            items={data.risks.map((r) => ({
              key: r.key,
              loaded: r.loaded,
              href: r.loaded ? riskPath(lang, r.loaded.id) : null,
              title: inLang(r.title),
              details: (
                <>
                  {r.category && line(t.category, <bdi>{inLang(r.category)}</bdi>)}
                  {line(t.controls, <bdi>{inLang(r.controls)}</bdi>)}
                  {requirements(r.requirements)}
                </>
              ),
            }))}
            onDone={reload}
          />
        )}
        {data.documents && (
          <Section
            kind="documents"
            t={t}
            words={t.documents}
            units={unitOptions(units, (u) => inLang(u.name))}
            items={data.documents.map((d) => ({
              key: d.key,
              loaded: d.loaded,
              href: d.loaded ? documentPath(lang, d.loaded.id) : null,
              title: inLang(d.title),
              tag: d.kind === "playbook" ? t.playbook : t.type[d.typeCode],
              details: (
                <>
                  {line(t.owners, <bdi>{names(d.owners)}</bdi>)}
                  {line(t.audience, <bdi>{names(d.audience)}</bdi>)}
                  {line(
                    t.review,
                    <>
                      {fill(t.every, { months: months(d.reviewMonths) })}
                      {d.reviewAlso && <> {inLang(d.reviewAlso)}</>}
                    </>,
                  )}
                  {requirements(d.requirements)}
                </>
              ),
            }))}
            onDone={reload}
          />
        )}
        {data.courses && (
          <Section
            kind="courses"
            t={t}
            words={t.courses}
            items={data.courses.map((c) => ({
              key: c.key,
              // A course whose code is in use counts as there: it is not offered again.
              loaded: c.loaded ?? c.inCatalogue,
              already: !c.loaded && !!c.inCatalogue,
              href: c.loaded || c.inCatalogue ? coursePath(lang, (c.loaded ?? c.inCatalogue)!.id) : null,
              title: inLang(c.name),
              details: (
                <>
                  <span>
                    <bdi>{inLang(c.description)}</bdi>
                  </span>
                  {line(t.audience, <bdi>{names(c.audience)}</bdi>)}
                  {line(t.due, t.dueWhen[c.due])}
                  {line(t.renewal, fill(t.every, { months: months(c.renewalMonths) }))}
                  {requirements(c.requirements)}
                </>
              ),
            }))}
            onDone={reload}
          />
        )}
      </div>
    </>
  );
}

type Row = { key: string; loaded: Loaded | null; already?: boolean; href: string | null; title: string; tag?: string; details: ReactNode };

/** One kind: its items, each ticked or shown as added, and the button that adds the ticked ones. */
function Section({
  kind,
  t,
  words,
  items,
  units,
  onDone,
}: {
  kind: Kind;
  t: StarterText;
  words: { title: string; intro: string; load: string; unit?: string; unitHelp?: string };
  items: Row[];
  /** For documents: the units to choose from. */
  units?: { id: string; label: string }[];
  onDone: () => void;
}) {
  const toast = useToast();
  const errorId = useId();
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [unitId, setUnitId] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [taken, setTaken] = useState<string[]>([]);

  const open = items.filter((i) => !i.loaded);
  // A choice is kept only while its item can still be added.
  const ticked = open.filter((i) => chosen.has(i.key));
  const all = open.length > 0 && ticked.length === open.length;
  const toggle = (key: string, on: boolean) =>
    setChosen((was) => {
      const next = new Set(was);
      if (on) next.add(key);
      else next.delete(key);
      return next;
    });

  const send = () => {
    if (ticked.length === 0) return setError(t.errors.chooseOne);
    if (units && !unitId) return setError(t.errors.unit_required);
    setError(null);
    setTaken([]);
    setSending(true);
    api<Result>(`/starter/${kind}`, { method: "POST", body: { keys: ticked.map((i) => i.key), ...(units ? { unitId } : {}) } }).then(
      (result) => {
        setSending(false);
        setChosen(new Set());
        const already = result.skipped.filter((s) => s.reason === "already_loaded").length;
        toast([fill(t.done, { n: result.loaded.length }), already > 0 ? fill(t.doneAlready, { n: already }) : ""].filter(Boolean).join(" "));
        setTaken(result.skipped.filter((s) => s.reason === "code_taken").map((s) => items.find((i) => i.key === s.key)?.title ?? s.key));
        onDone();
      },
      (err) => {
        setSending(false);
        const code = codeOf(err) as keyof typeof t.errors | undefined;
        setError((code && t.errors[code]) || t.errors.failed);
        // Some may have been added before the one that failed.
        onDone();
      },
    );
  };

  return (
    <Panel title={words.title} actions={<span className="text-sm text-muted">{fill(t.progress, { n: items.length - open.length, total: items.length })}</span>}>
      <div className="flex flex-col gap-4 px-4 py-4 lg:px-5">
        <p className="text-sm text-muted">{words.intro}</p>
        {taken.length > 0 && (
          <Banner tone="warn" title={t.codeTaken}>
            <ul className="list-disc ps-5">
              {taken.map((name) => (
                <li key={name}>
                  <bdi>{name}</bdi>
                </li>
              ))}
            </ul>
          </Banner>
        )}
        {open.length > 1 && (
          <label className="flex items-center gap-2 text-sm font-medium">
            <input
              type="checkbox"
              className="size-4 accent-accent"
              checked={all}
              onChange={(e) => setChosen(e.target.checked ? new Set(open.map((i) => i.key)) : new Set())}
            />
            {t.selectAll}
          </label>
        )}
        <ul className="divide-y divide-line rounded-md border border-line">
          {items.map((item) => (
            <li key={item.key} className="px-3 py-3">
              {item.loaded ? (
                <div className="flex flex-col gap-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    {item.already ? <Pill tone="neutral">{t.inCatalogue}</Pill> : <Pill tone="good">{t.added}</Pill>}
                    <span className="text-sm font-medium">
                      <bdi>{item.title}</bdi>
                    </span>
                    {item.href && (
                      <Link href={item.href} className="text-sm font-medium text-accent-text hover:underline">
                        <bdi dir="ltr" className="whitespace-nowrap">
                          {item.loaded.reference ?? t.open}
                        </bdi>
                      </Link>
                    )}
                  </div>
                  <div className="flex flex-col gap-1 text-meta text-muted">{item.details}</div>
                </div>
              ) : (
                <label className="flex items-start gap-3">
                  <input
                    type="checkbox"
                    className="mt-0.5 size-4 shrink-0 accent-accent"
                    checked={chosen.has(item.key)}
                    onChange={(e) => toggle(item.key, e.target.checked)}
                  />
                  <span className="flex min-w-0 flex-col gap-1.5">
                    <span className="flex flex-wrap items-center gap-2 text-sm font-medium">
                      <bdi>{item.title}</bdi>
                      {item.tag && <span className="text-meta font-normal text-muted">{item.tag}</span>}
                    </span>
                    <span className="flex flex-col gap-1 text-meta font-normal text-muted">{item.details}</span>
                  </span>
                </label>
              )}
            </li>
          ))}
        </ul>
        {open.length === 0 ? (
          <p className="text-sm text-muted">{t.allAdded}</p>
        ) : (
          <div className="flex flex-col gap-3">
            {units && (
              <div className="max-w-md">
                <Field label={words.unit ?? ""} help={words.unitHelp}>
                  <select value={unitId} onChange={(e) => setUnitId(e.target.value)} className={inputClass}>
                    <option value="">{t.chooseUnit}</option>
                    {units.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.label}
                      </option>
                    ))}
                  </select>
                </Field>
              </div>
            )}
            {error && (
              <p id={errorId} role="alert" className="text-sm font-medium text-danger">
                {error}
              </p>
            )}
            <div>
              <Button onClick={send} disabled={sending} aria-describedby={error ? errorId : undefined}>
                {sending ? t.adding : words.load}
              </Button>
            </div>
          </div>
        )}
      </div>
    </Panel>
  );
}
