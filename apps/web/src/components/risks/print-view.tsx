"use client";

import { Printer } from "lucide-react";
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
  type RegisterPrint,
  type Risk,
  type RiskInBrief,
} from "@/lib/risks";
import {
  RatingPill,
  RiskRow,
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
    <div className="mx-auto flex max-w-6xl flex-col gap-4">
      <PageSetup landscape />
      <Toolbar t={t} back={registerPath(lang, filters)} label={t.back} />
      <header className="flex flex-col gap-1 border-b border-line pb-3">
        <p className="text-sm text-muted">
          <bdi>{inLang(data.organization)}</bdi>
        </p>
        <h1 className="text-xl font-semibold">{t.title}</h1>
        <p className="text-sm">{said.length > 0 ? said.join(" · ") : t.print.allRisks}</p>
        <p className="text-xs text-muted">
          {fill(t.print.printedOn, { day: day(data.printedOn) ?? "" })} ·{" "}
          {data.truncated
            ? fill(t.print.truncated, { shown: numbers.format(data.items.length), total: numbers.format(data.total) })
            : fill(t.heatMap.total, { count: numbers.format(data.total) })}
        </p>
      </header>
      <section className="break-inside-avoid">
        <h2 className="mb-2 text-base font-semibold">
          {t.heatMap.title} · {t.heatMap.rating[data.heatMap.rating]}
        </h2>
        <HeatMapGrid t={t} lang={lang} map={data.heatMap} linked={false} />
      </section>
      <section className="break-before-page">
        <ul className="rounded-lg border border-line">
          {data.items.map((risk) => (
            <RiskRow key={risk.id} t={t} lang={lang} risk={risk} names={data} word={word} />
          ))}
        </ul>
      </section>
    </div>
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
    <div className="mx-auto flex max-w-3xl flex-col gap-4">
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
        <p className="text-xs text-muted">{fill(t.print.printedOn, { day: day(risk.printedOn) ?? "" })}</p>
      </header>
      {full && (
        <>
          <dl className="grid gap-3 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-xs text-muted">{t.fields.unit}</dt>
              <dd><bdi>{name.unit(full.orgUnitId)}</bdi></dd>
            </div>
            <div>
              <dt className="text-xs text-muted">{t.fields.category}</dt>
              <dd><bdi>{name.category(full.categoryId)}</bdi></dd>
            </div>
            <div>
              <dt className="text-xs text-muted">{t.fields.owner}</dt>
              <dd><bdi>{name.person(full.ownerId)}</bdi></dd>
            </div>
            <div>
              <dt className="text-xs text-muted">{t.fields.treatment}</dt>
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
                    <p className="text-xs text-muted">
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
