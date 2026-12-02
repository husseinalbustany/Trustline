"use client";

import { ErrorState, Skeleton } from "@/components/ui/states";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { useSession } from "@/components/shell/session";
import { PageHeader } from "@/components/ui/page-header";
import { EmptyState, Panel } from "@/components/ui/panel";
import { Pill } from "@/components/ui/pill";
import { api, statusOf } from "@/lib/api";
import { dateTimeFormat, dayFormat, fill, momentFrom, numberFormat } from "@/lib/format";
import { pick, type Localized } from "@/lib/localized";
import { sessionPath, type AssignmentState } from "@/lib/training";
import { StatePill, type TrainingText } from "./common";
import { Downloads } from "./file-downloads";

type Named = { code: string; name: Localized };
type TrainingFile = {
  person: { id: string; name: Localized; employeeNumber: string | null; unitName: Localized | null; active: boolean; jobRoles: Named[] };
  asOf: string;
  assignments: { id: string; course: Named; state: AssignmentState; reasons: string[]; dueOn: string; assignedAt: string; completedAt: string | null; withdrawnAt: string | null }[];
  records: { id: string; course: Named; version: number; how: string; completedOn: string; expiresOn: string | null; expired: boolean; certificateNumber: string; externalIssuer: string | null; voided: boolean }[];
  quizzes: { id: string; course: Named; attempt: number; startedAt: string; submittedAt: string | null; score: number | null; passed: boolean | null }[];
  attendance: {
    id: string;
    session: { id: string; reference: string; startsAt: string };
    course: Named;
    how: string;
    at: string;
    paperReference: string | null;
    signatureId: string | null;
    struck: { at: string; reason: string } | null;
  }[];
};

export const personFilePath = (lang: string, id: string) => `/${lang}/training/people/${id}`;

/**
 * A person's training file, as a surveyor asks for it: what is asked of
 * them, their records, quiz attempts and signed attendance, with CSV and
 * PDF of the whole. Paper attendance is never shown as signed.
 */
export function PersonFile({ lang, t }: { lang: string; t: TrainingText }) {
  const session = useSession();
  const { id } = useParams<{ id: string }>();
  const [file, setFile] = useState<TrainingFile | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const day = dayFormat(lang);
  const moments = dateTimeFormat(lang, session.tenant.timeZone);
  const numbers = numberFormat(lang);
  const inLang = (x: Localized | null | undefined) => pick(x, lang, session.tenant.defaultLocale);
  const f = t.file;

  useEffect(() => {
    let current = true;
    api<TrainingFile>(`/training/people/${id}/file`)
      .then((next) => current && setFile(next))
      .catch((err) => current && setProblem(statusOf(err) === 404 ? f.notFound : t.loadError));
    return () => {
      current = false;
    };
  }, [id, t, f.notFound]);

  if (problem || !file || file.person.id !== id) return problem ? <ErrorState>{problem}</ErrorState> : <Skeleton label={t.loading} rows={6} />;
  const p = file.person;
  const course = (c: Named) => (
    <>
      <bdi dir="ltr" className="font-medium whitespace-nowrap">
        {c.code}
      </bdi>{" "}
      <bdi>{inLang(c.name)}</bdi>
    </>
  );
  const list = (title: string, empty: string, rows: ReactNode[]) => (
    <Panel title={title}>
      {rows.length === 0 ? <EmptyState>{empty}</EmptyState> : <ul>{rows}</ul>}
    </Panel>
  );
  const row = "flex flex-col gap-1 border-b border-line px-4 py-3 text-sm last:border-b-0";

  return (
    <>
      <PageHeader
        title={inLang(p.name)}
        description={
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            {p.employeeNumber && <span>{fill(f.employeeNumber, { number: p.employeeNumber })}</span>}
            {p.unitName && <bdi>{inLang(p.unitName)}</bdi>}
            {p.jobRoles.length > 0 && <span>{p.jobRoles.map((r) => inLang(r.name)).join(t.separator)}</span>}
            {!p.active && <Pill tone="neutral">{f.inactive}</Pill>}
            <span>{fill(f.asOf, { at: moments.format(momentFrom(file.asOf) ?? new Date()) })}</span>
          </span>
        }
      />
      <div className="mt-4">
        <Downloads lang={lang} t={t} path={`/training/people/${p.id}/file/export`} />
      </div>
      <div className="mt-6 grid items-start gap-6 lg:grid-cols-2">
        {list(
          f.assignments,
          f.none,
          file.assignments.map((a) => (
            <li key={a.id} className={row}>
              <span className="flex flex-wrap items-center gap-2">
                {course(a.course)} <StatePill t={t} state={a.state} />
              </span>
              <span className="text-meta text-muted">
                {a.completedAt
                  ? fill(t.mine.completedOn, { date: day(a.completedAt.slice(0, 10)) ?? "" })
                  : fill(t.mine.dueOn, { date: day(a.dueOn) ?? "" })}
              </span>
            </li>
          )),
        )}
        {list(
          f.records,
          t.records.empty,
          file.records.map((r) => (
            <li key={r.id} className={row}>
              <span className="flex flex-wrap items-center gap-2">
                <span className={r.voided ? "line-through" : ""}>{course(r.course)}</span>
                <Pill tone={r.voided ? "danger" : r.expired ? "danger" : "good"}>
                  {r.voided ? t.records.standing.voided : r.expired ? t.records.standing.expired : t.records.standing.valid}
                </Pill>
              </span>
              <span className="text-meta text-muted">
                {fill(t.records.line, {
                  date: day(r.completedOn) ?? "",
                  version: numbers.format(r.version),
                  how: (t.records.how as Record<string, string>)[r.how] ?? t.records.how.other,
                })}
                {r.expiresOn && <> · {fill(t.records.expires, { date: day(r.expiresOn) ?? "" })}</>}
              </span>
              <span className="text-meta text-muted">
                {t.records.certificate}{" "}
                <Link href={`/${lang}/training/certificates/${r.certificateNumber}`} className="text-accent-text hover:underline">
                  <bdi dir="ltr" className="whitespace-nowrap">
                    {r.certificateNumber}
                  </bdi>
                </Link>
                {r.externalIssuer && <> · <bdi>{r.externalIssuer}</bdi></>}
              </span>
            </li>
          )),
        )}
        {list(
          f.attendance,
          f.none,
          file.attendance.map((a) => (
            <li key={a.id} className={row}>
              <span className="flex flex-wrap items-center gap-2">
                <Link href={sessionPath(lang, a.session.id)} className="text-accent-text hover:underline">
                  <bdi dir="ltr" className="whitespace-nowrap">
                    {a.session.reference}
                  </bdi>
                </Link>
                <span className={a.struck ? "line-through" : ""}>{course(a.course)}</span>
                {a.struck && <Pill tone="danger">{t.sessions.struck}</Pill>}
              </span>
              <span className="text-meta text-muted">
                {a.how === "paper"
                  ? a.paperReference
                    ? fill(t.sessions.fromPaperSheet, { sheet: a.paperReference })
                    : t.sessions.fromPaper
                  : fill(t.sessions.signedAt, {
                      at: moments.format(momentFrom(a.at) ?? new Date()),
                      how: (t.sessions.how as Record<string, string>)[a.how] ?? "",
                    })}
              </span>
              {a.struck && <span className="text-meta text-muted">{fill(t.sessions.struckBecause, { reason: a.struck.reason })}</span>}
            </li>
          )),
        )}
        {list(
          f.quizzes,
          f.none,
          file.quizzes.map((q) => (
            <li key={q.id} className={row}>
              <span>{course(q.course)}</span>
              <span className="text-meta text-muted">
                {q.submittedAt
                  ? fill(t.quiz.attemptScore, {
                      n: numbers.format(q.attempt),
                      score: numbers.format(q.score ?? 0),
                      outcome: q.passed ? t.quiz.outcomePassed : t.quiz.outcomeFailed,
                    })
                  : fill(f.attemptOpen, { n: numbers.format(q.attempt) })}
              </span>
            </li>
          )),
        )}
      </div>
    </>
  );
}
