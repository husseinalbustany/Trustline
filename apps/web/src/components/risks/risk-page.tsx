"use client";

import { DiscussedAt, type DiscussedWords } from "@/components/committees/discussed-at";
import { AuditTrailLink } from "@/components/shell/audit-trail-link";
import { Printer } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useLayoutEffect, useState } from "react";
import { useSession } from "@/components/shell/session";
import { hasModule } from "@/components/shell/subscription";
import { Button } from "@/components/ui/button";
import { ButtonLink } from "@/components/ui/button-link";
import { Banner } from "@/components/ui/banner";
import { PageHeader } from "@/components/ui/page-header";
import { Drawer } from "@/components/ui/drawer";
import { scoreRing } from "@/lib/record-ring";
import { RecordHeader } from "@/components/ui/record-header";
import { ErrorState, Skeleton } from "@/components/ui/states";
import { EmptyState, Panel } from "@/components/ui/panel";
import { api, statusOf } from "@/lib/api";
import {
  dateTimeFormat,
  dayFormat,
  durationFormat,
  momentFrom,
  numberFormat,
} from "@/lib/format";
import { isReviewer } from "@/lib/identity";
import type {
  Control,
  Move,
  Risk,
  RiskAnswer,
  RiskInBrief,
  RiskGone,
} from "@/lib/risks";
import {
  RatingPill,
  StandingPill,
  StatusPill,
  useBandWord,
  useNamer,
  usePick,
  useRiskSettings,
} from "./bits";
import { RiskAssessments } from "./assessments";
import type { RiskContext } from "./context";
import { ControlForm, LinkIncidentForm, AddActionForm, MoveFormFor, type FormMove } from "./risk-moves";
import { InDrawer } from "./move-form";
import {
  ActionRow,
  ActionsSection,
  ApprovalsSection,
  ControlsSection,
  Correct,
  IncidentsSection,
  NotesSection,
  Plain,
  RatingsSection,
  ReviewsSection,
  RiskDetails,
  TimelineSection,
} from "./risk-sections";
import type { RisksProps } from "./types";
import { useExplain } from "./use-explain";

/** The order the moves are offered in, most pressing first. */
const moveOrder: Move[] = [
  "accept_proposal",
  "reject_proposal",
  "approve_acceptance",
  "return_acceptance",
  "approve_closure",
  "return_closure",
  "review",
  "rate",
  "add_control",
  "add_action",
  "escalate",
  "de_escalate",
  "request_acceptance",
  "withdraw_acceptance",
  "link_incident",
  "close",
  "request_closure",
  "reopen",
];

/** Moves whose form sits in the section it changes. */
const inSection = new Set<FormMove>(["add_control", "edit_control", "add_action", "link_incident"]);

/** One risk: what it is, how it is rated and treated, and what can be done. */
export function RiskPage({ lang, t, discussed }: RisksProps & { discussed: DiscussedWords }) {
  const session = useSession();
  const { id } = useParams<{ id: string }>();
  const [answer, setAnswer] = useState<RiskAnswer | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [stale, setStale] = useState(false);
  const [behind, setBehind] = useState(false);
  const [open, setOpen] = useState<FormMove | null>(null);
  const [editing, setEditing] = useState<Control | null>(null);
  const [correcting, setCorrecting] = useState(false);
  const { settings } = useRiskSettings();
  const word = useBandWord(t, lang, settings?.matrix);
  const inLang = usePick(lang);
  const explain = useExplain(t, lang);
  const day = dayFormat(lang);
  const moments = dateTimeFormat(lang, session.tenant.timeZone);
  const numbers = numberFormat(lang);

  useEffect(() => {
    let current = true;
    api<RiskAnswer>(`/risks/${id}`)
      .then((next) => {
        if (!current) return;
        setAnswer(next);
        setProblem(null);
      })
      .catch((err) => current && setProblem(statusOf(err) === 404 ? t.notFound : t.loadError));
    return () => {
      current = false;
    };
  }, [id, t]);

  // Hidden pages stay mounted: no form, and no notice, waits there.
  useLayoutEffect(
    () => () => {
      setOpen(null);
      setEditing(null);
      setStale(false);
      setCorrecting(false);
    },
    [],
  );

  const reload = async (changed = false) => {
    try {
      const next = await api<RiskAnswer>(`/risks/${id}`);
      setAnswer(next);
      setStale(changed);
      setBehind(false);
    } catch (err) {
      if (statusOf(err) === 404) setProblem(t.notFound);
      else setBehind(true);
    }
  };
  const adopt = (next: RiskAnswer) => {
    setAnswer(next);
    setStale(false);
  };

  const names = answer && answer.access === "full" ? answer : {};
  const name = useNamer(lang, names, t);

  const back = (
    <p className="mt-6 text-sm">
      <Link href={`/${lang}/risks`} className="text-accent-text hover:underline">
        {t.back}
      </Link>
    </p>
  );

  const shown = answer?.id === id ? answer : null;
  if (problem || !shown) {
    return problem ? (
      <>
        <ErrorState>{problem}</ErrorState>
        <div className="text-center">{back}</div>
      </>
    ) : (
      <Skeleton label={t.loading} rows={6} />
    );
  }
  if (shown.access === "none") return <Gone t={t} lang={lang} risk={shown} back={back} />;
  if (shown.access === "summary") {
    return <InBrief t={t} lang={lang} risk={shown} word={word} inLang={inLang} back={back} />;
  }

  const risk: Risk = shown;
  const c: RiskContext = {
    t,
    lang,
    risk,
    settings,
    matrix: settings?.matrix ?? null,
    word,
    inLang,
    name,
    day,
    moment: (iso) => {
      const at = momentFrom(iso);
      return at ? moments.format(at) : "";
    },
    number: (n) => numbers.format(n),
    explain,
    adopt,
    reload,
    readOnly: isReviewer(session),
    suspended: session.tenant.subscription?.status === "suspended",
    timeZone: session.tenant.timeZone,
    months: (n) => durationFormat(lang)(n, "month"),
    policiesOn: hasModule(session, "policies"),
    correcting,
  };
  const moves = c.readOnly ? [] : moveOrder.filter((m) => risk.moves.includes(m));
  const close = () => {
    setOpen(null);
    setEditing(null);
  };
  const moveName = (move: string) =>
    move === "close" ? t.closure.close : move === "request_closure" ? t.closure.request : t.moves[move as keyof typeof t.moves];
  const choose = (move: FormMove) => {
    setEditing(null);
    setOpen(move);
  };
  const form =
    open && !inSection.has(open) ? <MoveFormFor c={c} move={open} onClose={close} /> : null;

  return (
    <>
      <RecordHeader
        reference={risk.reference}
        ring={
          risk.current && risk.status !== "rejected"
            ? {
                // Red for the worst band or a review missed, amber while something is to be done about it.
                mood:
                  risk.status !== "open"
                    ? "calm"
                    : risk.current.band === "extreme" || risk.review === "overdue"
                      ? "late"
                      : risk.standing === "above_not_addressed" || risk.review === "due" || risk.current.band === "high"
                        ? "waiting"
                        : "calm",
                arcs: scoreRing({ was: risk.inherent?.score ?? null, now: risk.current.score, goal: risk.target?.score ?? null }, 25),
                big: numbers.format(risk.current.score),
                small: word(risk.current.band),
                label: `${t.ratingKind.current} ${numbers.format(risk.current.score)}, ${word(risk.current.band)}`,
              }
            : null
        }
        title={inLang(risk.title)}
        // Two pills (ui-refresh 5.5): where it stands, then its current
        // rating. On the register, where it stands is its standing.
        status={
          risk.status === "open" && risk.standing ? (
            <StandingPill t={t} standing={risk.standing} acceptedUntil={risk.acceptedUntil} lang={lang} />
          ) : (
            <StatusPill t={t} status={risk.status} />
          )
        }
        severity={
          risk.current ? (
            <RatingPill rating={risk.current} word={word} lang={lang} label={t.ratingKind.current} />
          ) : (
            <span className="text-sm text-muted">{t.notRated}</span>
          )
        }
        facts={[
          { label: t.fields.owner, value: <bdi>{name.person(risk.ownerId)}</bdi> },
          { label: t.fields.unit, value: <bdi>{name.unit(risk.orgUnitId)}</bdi> },
          {
            label: t.list.nextReviewLabel,
            // Its review state is said here, in the date's colour and words.
            value:
              risk.nextReviewOn && risk.status === "open" ? (
                <span className={risk.review === "overdue" ? "font-medium text-danger" : risk.review ? "font-medium text-warn" : ""}>
                  {day(risk.nextReviewOn)}
                  {risk.review && <span className="ms-1">({t.review[risk.review]})</span>}
                </span>
              ) : (
                "–"
              ),
          },
          {
            label: t.list.openActionsLabel,
            // On a risk's page its actions come as a list.
            value: numbers.format(
              (risk.actions as unknown as { status: string }[]).filter((a) => a.status === "open" || a.status === "in_progress").length,
            ),
          },
        ]}
        aside={
          <>
            <AuditTrailLink reference={risk.reference} />
            <ButtonLink variant="secondary" href={`/${lang}/risks/${risk.id}/print`}>
              <Printer className="size-4" aria-hidden />
              {t.print.risk}
            </ButtonLink>
            {!c.readOnly && risk.moves.includes("edit") && (
              <ButtonLink variant="secondary" href={`/${lang}/risks/${risk.id}/edit`}>
                {t.moves.edit}
              </ButtonLink>
            )}
          </>
        }
        primary={
          moves[0] && (
            <Button aria-expanded={open === moves[0]} onClick={() => (open === moves[0] ? close() : choose(moves[0] as FormMove))}>
              {moveName(moves[0])}
            </Button>
          )
        }
        secondary={moves.slice(1, 3).map((move) => (
          <Button
            key={move}
            variant="secondary"
            aria-expanded={open === move}
            onClick={() => (open === move ? close() : choose(move as FormMove))}
          >
            {moveName(move)}
          </Button>
        ))}
        more={[
          ...moves.slice(3).map((move) => ({ key: move, label: moveName(move), onSelect: () => choose(move as FormMove) })),
          ...(risk.moves.includes("correct") && !c.readOnly && !correcting
            ? [{ key: "correct", label: t.correct.mode, onSelect: () => setCorrecting(true) }]
            : []),
        ]}
      />

      {correcting && (
        <Banner tone="info" className="mt-4">
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1">
            {t.correct.modeOn}
            <Button size="sm" variant="secondary" onClick={() => setCorrecting(false)}>
              {t.correct.modeDone}
            </Button>
          </p>
        </Banner>
      )}
      {stale && (
        <Banner tone="warn" className="mt-4">
          <p>{t.stale}</p>
        </Banner>
      )}
      {behind && (
        <Banner tone="danger" className="mt-4">
          <p role="alert">{t.behind}</p>
        </Banner>
      )}
      {risk.status === "proposed" && (
        <Banner tone="info" className="mt-4">
          <p>{t.proposal.waiting}</p>
        </Banner>
      )}
      {risk.status === "rejected" && (
        <Banner tone="info" className="mt-4" title={t.proposal.rejected}>
          {risk.rejectReason && <Plain text={risk.rejectReason} />}
          {risk.rejectReason && <Correct c={c} what={{ kind: "reject_reason", value: risk.rejectReason }} />}
        </Banner>
      )}

      {/* A move opens over the page, from the inline end; the record stays
          where it is (ui-refresh 5.4). */}
      <Drawer open={!!form} onClose={close} title={open ? moveName(open) : ""} wide>
        <InDrawer.Provider value>{form}</InDrawer.Provider>
      </Drawer>

      <div className="mt-6 grid items-start gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className="flex min-w-0 flex-col gap-6">
          <RiskDetails c={c} />
          <RatingsSection c={c} onMove={choose} />
          <ControlsSection
            c={c}
            onEdit={(control) => {
              setOpen("edit_control");
              setEditing(control);
            }}
            editing={
              open === "add_control" ? (
                <ControlForm c={c} onClose={close} />
              ) : open === "edit_control" && editing ? (
                <ControlForm key={editing.id} c={c} onClose={close} control={editing} />
              ) : null
            }
          />
          <ActionsSection
            c={c}
            adding={open === "add_action" ? <AddActionForm c={c} onClose={close} /> : null}
          />
          <ReviewsSection c={c} />
        </div>
        <div className="flex min-w-0 flex-col gap-6">
          <ApprovalsSection c={c} />
          <RiskAssessments t={t} lang={lang} items={risk.assessments} />
          <IncidentsSection
            c={c}
            linking={open === "link_incident" ? <LinkIncidentForm c={c} onClose={close} /> : null}
          />
          {/* The signed minutes that named it (quality review 8): hidden when none. */}
          <DiscussedAt lang={lang} t={discussed} type="risk" id={risk.id} />
          <NotesSection c={c} />
          <TimelineSection c={c} />
        </div>
      </div>
    </>
  );
}

/** What one of its actions' owners reads of a risk: that much, and their actions. */
function InBrief({
  t,
  lang,
  risk,
  word,
  inLang,
  back,
}: RisksProps & {
  risk: RiskInBrief;
  word: RiskContext["word"];
  inLang: RiskContext["inLang"];
  back: React.ReactNode;
}) {
  const name = useNamer(lang, { people: risk.people ?? {}, units: risk.units ?? {} }, t);
  const day = dayFormat(lang);
  return (
    <>
      <PageHeader
        title={
          <span className="flex flex-wrap items-baseline gap-x-3">
            <bdi dir="ltr" className="text-muted">{risk.reference}</bdi>
            <bdi>{inLang(risk.title)}</bdi>
          </span>
        }
        description={
          <span className="mt-1 flex flex-wrap items-center gap-2">
            <StatusPill t={t} status={risk.status} />
            <RatingPill rating={risk.current} word={word} lang={lang} label={t.ratingKind.current} />
          </span>
        }
      />
      <p className="mt-4 rounded-md border border-line bg-sunken px-3 py-2 text-sm">{t.inBrief}</p>
      <div className="mt-6">
        <Panel title={t.actions.yours}>
          {risk.actions.length === 0 ? (
            <EmptyState>{t.actions.empty}</EmptyState>
          ) : (
            <ul>
              {risk.actions.map((a) => (
                <ActionRow key={a.id} t={t} lang={lang} action={a} person={name.person} day={day} inLang={inLang} />
              ))}
            </ul>
          )}
        </Panel>
      </div>
      {back}
    </>
  );
}

/** A risk the reader no longer sees, after their own decision or move. */
function Gone({
  t,
  lang,
  risk,
  back,
}: RisksProps & { risk: RiskGone; back: React.ReactNode }) {
  return (
    <>
      <PageHeader title={<bdi dir="ltr">{risk.reference}</bdi>} />
      <p role="status" className="mt-4 rounded-md border border-line bg-sunken px-3 py-2 text-sm">
        {t.gone}
      </p>
      {back}
      <p className="text-sm">
        <Link href={`/${lang}/risks/mine`} className="text-accent-text hover:underline">
          {t.mine.title}
        </Link>
      </p>
    </>
  );
}
