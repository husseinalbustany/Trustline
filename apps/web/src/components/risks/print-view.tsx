"use client";

import { Printer, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/panel";
import { api, statusOf } from "@/lib/api";
import { dayFormat, fill, numberFormat } from "@/lib/format";
import {
  filterQuery,
  readRegisterFilters,
  registerPath,
  riskPath,
  type Band,
  type Rating,
  type RegisterPrint,
  type Risk,
  type RiskInBrief,
} from "@/lib/risks";
import {
  RatingPill,
  StandingPill,
  StatusPill,
  Wording,
  useBandWord,
  useNamer,
  usePick,
  useRiskSettings,
} from "./bits";
import { HeatMapGrid } from "./heat-map";
import type { RisksProps, RisksText } from "./types";

/**
 * The page set for paper: A4 landscape, its number on every sheet. The
 * margin boxes follow the page's direction; CSS has no logical names for
 * them.
 */
function PageSetup({ landscape }: { landscape: boolean }) {
  return (
    <style>{`@page { size: A4 ${landscape ? "landscape" : "portrait"}; margin: 12mm; @bottom-center { content: counter(page) " / " counter(pages); font-size: 9pt; } }`}</style>
  );
}

function Toolbar({ t, back, label }: { t: RisksText; back: string; label: string }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
      <Link href={back} className="text-sm text-accent hover:underline">
        {label}
      </Link>
      <Button onClick={() => window.print()}>
        <Printer className="size-4" aria-hidden />
        {t.print.now}
      </Button>
    </div>
  );
}

/** The register as filtered, for paper: the organization, the scope, the heat map, then the rows. */
export function RegisterPrintView({ lang, t }: RisksProps) {
  const filters = readRegisterFilters(useSearchParams());
  const query = filterQuery(filters, ["sort", "cell"]);
  const [answer, setAnswer] = useState<{ query: string; data: RegisterPrint } | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const { settings } = useRiskSettings();
  const word = useBandWord(t, lang, settings?.matrix);
  const inLang = usePick(lang);
  const numbers = numberFormat(lang);
  const day = dayFormat(lang);

  useEffect(() => {
    let current = true;
    api<RegisterPrint>(`/risks/print${query ? `?${query}` : ""}`)
      .then((data) => current && setAnswer({ query, data }))
      .catch(() => current && setFailed(query));
    return () => {
      current = false;
    };
  }, [query]);

  const data = answer?.query === query ? answer.data : null;
  const name = useNamer(lang, data ?? {}, t);
  if (!data) return <EmptyState>{failed === query ? t.loadError : t.loading}</EmptyState>;

  // The filters in words, as the reader chose them.
  const said: string[] = [];
  if (filters.q) said.push(fill(t.print.searched, { q: filters.q }));
  if (filters.unitId) said.push(name.unit(filters.unitId === "whole" ? null : filters.unitId));
  if (filters.categoryId) said.push(name.category(filters.categoryId));
  if (filters.status) said.push(t.status[filters.status]);
  if (filters.band) said.push(word(filters.band));
  if (filters.ownerId) said.push(fill(t.list.owner, { name: name.person(filters.ownerId) }));
  if (filters.committeeId) said.push(name.committee(filters.committeeId));
  if (filters.mine) said.push(t.list.mine);
  if (filters.aboveTolerance) said.push(t.list.aboveTolerance);
  if (filters.notAddressed) said.push(t.list.notAddressed);
  if (filters.review) said.push(t.review[filters.review]);
  if (filters.likelihood && filters.impact)
    said.push(
      fill(t.list.cell, {
        rating: t.heatMap.rating[filters.rating],
        likelihood: numbers.format(filters.likelihood),
        impact: numbers.format(filters.impact),
      }),
    );

  return (
    // Paper, on screen as on paper: light in either theme.
    <div className="paper mx-auto flex w-full max-w-6xl flex-col gap-4 rounded-panel p-4 sm:p-8 print:rounded-none print:p-0">
      <PageSetup landscape />
      <Toolbar t={t} back={registerPath(lang, filters)} label={t.back} />
      <header className="flex flex-col gap-1 border-b border-line pb-3">
        <p className="text-sm text-muted">
          <bdi>{inLang(data.organization)}</bdi>
        </p>
        <h1 className="text-xl font-semibold">{t.title}</h1>
        <p className="text-sm">{said.length > 0 ? said.join(" · ") : t.print.allRisks}</p>
        <p className="text-meta text-muted">
          {fill(t.print.printedOn, { day: day(data.printedOn) ?? "" })} ·{" "}
          {data.truncated
            ? fill(t.print.truncated, { shown: numbers.format(data.items.length), total: numbers.format(data.total) })
            : fill(t.heatMap.total, { count: numbers.format(data.total) })}
        </p>
      </header>
      {/* Under the header on the first sheet: kept whole, it would leave that sheet blank. */}
      <section>
        <h2 className="mb-2 text-base font-semibold break-after-avoid">
          {t.heatMap.title} · {t.heatMap.rating[data.heatMap.rating]}
        </h2>
        <HeatMapGrid t={t} lang={lang} map={data.heatMap} linked={false} />
      </section>
      <section className="break-before-page overflow-x-auto print:overflow-visible">
        <RegisterTable t={t} lang={lang} data={data} word={word} />
      </section>
    </div>
  );
}

/**
 * The register as a table for paper, its columns as in the CSV file: the
 * risk, where it sits and who owns it, the cause, the ratings, where it
 * stands against tolerance, the controls, the treatment, the actions, the
 * reviews and an acceptance. Headings repeat on every sheet.
 */
function RegisterTable({
  t,
  lang,
  data,
  word,
}: {
  t: RisksText;
  lang: string;
  data: RegisterPrint;
  word: (band: Band) => string;
}) {
  const inLang = usePick(lang);
  const name = useNamer(lang, data, t);
  const numbers = numberFormat(lang);
  const day = dayFormat(lang);
  const c = t.print.columns;
  const rating = (r: Rating | null) => (r ? `${word(r.band)} · ${numbers.format(r.score)}` : t.notRated);
  const cell = "border border-line p-1.5 align-top";
  return (
    <table className="w-full min-w-[56rem] border-collapse text-meta print:min-w-0">
      <thead className="table-header-group">
        <tr className="bg-sunken">
          {[
            c.risk,
            c.where,
            c.cause,
            c.ratings,
            c.standing,
            c.controls,
            c.treatment,
            c.actions,
            c.reviews,
          ].map((h) => (
            <th key={h} scope="col" className={`${cell} text-start font-semibold`}>
              {h}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {data.items.map((r) => (
          <tr key={r.id} className="break-inside-avoid">
            <td className={cell}>
              <bdi dir="ltr" className="block font-semibold whitespace-nowrap">
                {r.reference}
              </bdi>
              <bdi className="block">{inLang(r.title)}</bdi>
              {r.status !== "open" && <span className="block text-muted">{t.status[r.status]}</span>}
              {r.escalatedToCommitteeId && (
                <span className="block text-muted">
                  <bdi>{name.committee(r.escalatedToCommitteeId)}</bdi>
                </span>
              )}
            </td>
            <td className={cell}>
              <bdi className="block">{name.unit(r.orgUnitId)}</bdi>
              <bdi className="block">{name.category(r.categoryId)}</bdi>
              <span className="block">{fill(t.list.owner, { name: name.person(r.ownerId) })}</span>
            </td>
            {(
              <td className={cell}>
                <bdi>{inLang(r.cause)}</bdi>
              </td>
            )}
            <td className={cell}>
              <span className="block whitespace-nowrap">{fill(c.inherent, { rating: rating(r.inherent) })}</span>
              <span className={`block whitespace-nowrap ${r.current?.band === "extreme" ? "font-bold" : ""}`}>
                {r.current?.band === "extreme" && <TriangleAlert className="me-1 inline size-3 align-[-2px]" aria-hidden />}
                {fill(c.current, { rating: rating(r.current) })}
              </span>
              <span className="block whitespace-nowrap">{fill(c.target, { rating: rating(r.target) })}</span>
            </td>
            <td className={cell}>
              <span className="block">{fill(c.tolerance, { band: word(r.tolerance) })}</span>
              {r.status === "open" && r.standing && (
                <span className="block">
                  {r.standing === "above_accepted"
                    ? fill(t.standing.above_accepted, { day: day(r.acceptedUntil ?? null) ?? "" })
                    : t.standing[r.standing]}
                </span>
              )}
            </td>
            {(
              <td className={cell}>
                {r.controls.length === 0 ? (
                  <span className="text-muted">{c.none}</span>
                ) : (
                  <ul>
                    {r.controls.map((x, i) => (
                      <li key={i}>
                        <bdi>{inLang(x.description)}</bdi> ({t.control.effectiveness[x.effectiveness]})
                      </li>
                    ))}
                  </ul>
                )}
              </td>
            )}
            {(
              <td className={cell}>
                {r.treatment ? <span className="block">{t.treatment[r.treatment]}</span> : <span className="text-muted">{c.none}</span>}
                {r.targetOn && <span className="block">{fill(c.targetOn, { date: day(r.targetOn) ?? "" })}</span>}
              </td>
            )}
            <td className={cell}>
              {r.actions.length === 0 ? (
                <span className="text-muted">{c.none}</span>
              ) : (
                <ul className="flex flex-col gap-1">
                  {r.actions.map((a) => (
                    <li key={a.reference}>
                      <bdi dir="ltr" className="font-medium whitespace-nowrap">
                        {a.reference}
                      </bdi>{" "}
                      <bdi>{inLang(a.title)}</bdi>
                      <span className="block text-muted">
                        {(t.actions.status as Record<string, string>)[a.status] ?? a.status} · {fill(c.dueOn, { date: day(a.dueOn) ?? "" })}
                      </span>
                    </li>
                  ))}
                  {r.actionsTotal > r.actions.length && (
                    <li className="text-muted">{fill(c.andMore, { count: numbers.format(r.actionsTotal - r.actions.length) })}</li>
                  )}
                </ul>
              )}
            </td>
            <td className={cell}>
              {r.lastReviewedOn && <span className="block">{fill(c.lastReview, { date: day(r.lastReviewedOn) ?? "" })}</span>}
              {r.nextReviewOn && r.status === "open" && (
                <span className={`block ${r.review === "overdue" ? "font-bold" : ""}`}>
                  {fill(t.list.nextReview, { date: day(r.nextReviewOn) ?? "" })}
                </span>
              )}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** One risk, for paper. */
export function RiskPrintView({ lang, t }: RisksProps) {
  const { id } = useParams<{ id: string }>();
  const [risk, setRisk] = useState<((Risk | RiskInBrief) & { organization: Record<string, string>; printedOn: string }) | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const { settings } = useRiskSettings();
  const word = useBandWord(t, lang, settings?.matrix);
  const inLang = usePick(lang);
  const day = dayFormat(lang);
  const name = useNamer(lang, risk && risk.access === "full" ? risk : {}, t);

  useEffect(() => {
    let current = true;
    api<(Risk | RiskInBrief) & { organization: Record<string, string>; printedOn: string }>(`/risks/${id}/print`)
      .then((next) => current && setRisk(next))
      .catch((err) => current && setProblem(statusOf(err) === 404 ? t.notFound : t.loadError));
    return () => {
      current = false;
    };
  }, [id, t]);

  if (problem || !risk || risk.id !== id) return <EmptyState>{problem ?? t.loading}</EmptyState>;
  const full = risk.access === "full" ? risk : null;

  return (
    // Paper, on screen as on paper: light in either theme.
    <div className="paper mx-auto flex w-full max-w-3xl flex-col gap-4 rounded-panel p-4 sm:p-8 print:rounded-none print:p-0">
      <PageSetup landscape={false} />
      <Toolbar t={t} back={riskPath(lang, id)} label={t.backToRisk} />
      <header className="flex flex-col gap-1 border-b border-line pb-3">
        <p className="text-sm text-muted">
          <bdi>{inLang(risk.organization)}</bdi>
        </p>
        <h1 className="text-xl font-semibold">
          <bdi dir="ltr">{risk.reference}</bdi> <bdi>{inLang(risk.title)}</bdi>
        </h1>
        <p className="flex flex-wrap items-center gap-2">
          <StatusPill t={t} status={risk.status} />
          <RatingPill rating={risk.current} word={word} lang={lang} label={t.ratingKind.current} />
          {full && <RatingPill rating={full.target} word={word} lang={lang} label={t.ratingKind.target} />}
          {full && <StandingPill t={t} standing={full.status === "open" ? full.standing : null} acceptedUntil={full.acceptedUntil} lang={lang} />}
        </p>
        <p className="text-meta text-muted">{fill(t.print.printedOn, { day: day(risk.printedOn) ?? "" })}</p>
      </header>
      {full && (
        <>
          <dl className="grid gap-3 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-meta text-muted">{t.fields.unit}</dt>
              <dd><bdi>{name.unit(full.orgUnitId)}</bdi></dd>
            </div>
            <div>
              <dt className="text-meta text-muted">{t.fields.category}</dt>
              <dd><bdi>{name.category(full.categoryId)}</bdi></dd>
            </div>
            <div>
              <dt className="text-meta text-muted">{t.fields.owner}</dt>
              <dd><bdi>{name.person(full.ownerId)}</bdi></dd>
            </div>
            <div>
              <dt className="text-meta text-muted">{t.fields.treatment}</dt>
              <dd>{full.treatment ? t.treatment[full.treatment] : t.none}</dd>
            </div>
          </dl>
          {(["cause", "event", "consequence"] as const).map((f) => (
            <section key={f} className="break-inside-avoid">
              <h2 className="text-sm font-semibold">{t.form[f]}</h2>
              <Wording t={t} text={full[f]} lang={lang} />
            </section>
          ))}
          <section className="break-inside-avoid">
            <h2 className="text-sm font-semibold">{t.sections.ratings}</h2>
            <ul className="mt-1 flex flex-col gap-1 text-sm">
              {(["inherent", "current", "target"] as const).map((k) => (
                <li key={k} className="flex flex-wrap items-center gap-2">
                  <span>{t.ratingKind[k]}</span>
                  {full[k] ? <RatingPill rating={full[k]} word={word} lang={lang} /> : <span className="text-muted">{t.notRated}</span>}
                </li>
              ))}
            </ul>
          </section>
          <section>
            <h2 className="text-sm font-semibold">{t.sections.controls}</h2>
            {full.controls.length === 0 ? (
              <p className="text-sm text-muted">{t.controls.empty}</p>
            ) : (
              <ul className="mt-1 flex list-disc flex-col gap-1 ps-5 text-sm">
                {full.controls.filter((c) => c.active).map((c) => (
                  <li key={c.id}>
                    <bdi>{inLang(c.description)}</bdi> · {t.control.effectiveness[c.effectiveness]}
                  </li>
                ))}
              </ul>
            )}
          </section>
          <section>
            <h2 className="text-sm font-semibold">{t.sections.treatment}</h2>
            {full.actions.length === 0 ? (
              <p className="text-sm text-muted">{t.actions.empty}</p>
            ) : (
              <ul className="mt-1 flex list-disc flex-col gap-1 ps-5 text-sm">
                {full.actions.map((a) => (
                  <li key={a.id}>
                    <bdi dir="ltr">{a.reference}</bdi> <bdi>{inLang(a.title)}</bdi> ·{" "}
                    {fill(t.actions.ownerDue, { name: name.person(a.ownerId), date: day(a.dueOn) ?? "" })} ·{" "}
                    {t.actions.status[a.status]}
                  </li>
                ))}
              </ul>
            )}
          </section>
          <section>
            <h2 className="text-sm font-semibold">{t.sections.reviews}</h2>
            {full.reviews.length === 0 ? (
              <p className="text-sm text-muted">{t.reviews.empty}</p>
            ) : (
              <ul className="mt-1 flex flex-col gap-2 text-sm">
                {full.reviews.map((r) => (
                  <li key={r.id}>
                    <p className="text-meta text-muted">
                      {fill(t.reviews.byOn, { name: name.person(r.reviewedBy), day: day(r.reviewedOn) ?? "" })} ·{" "}
                      {t.review.outcome[r.outcome]}
                    </p>
                    <p dir="auto" className="whitespace-pre-line">{r.comment}</p>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </div>
  );
}
