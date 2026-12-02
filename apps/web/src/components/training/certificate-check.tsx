"use client";

import { ErrorState, Skeleton } from "@/components/ui/states";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { useSession } from "@/components/shell/session";
import { PageHeader } from "@/components/ui/page-header";
import { Panel } from "@/components/ui/panel";
import { Pill } from "@/components/ui/pill";
import { api, statusOf } from "@/lib/api";
import { dayFormat, fill, numberFormat } from "@/lib/format";
import { pick, type Localized } from "@/lib/localized";
import type { TrainingText } from "./common";

type Check = {
  certificateNumber: string;
  status: "valid" | "expired" | "voided";
  person: { id: string; name: Localized };
  course: { code: string; name: Localized; version: number };
  completedOn: string;
  expiresOn: string | null;
  recordId: string;
};

const tones = { valid: "good", expired: "danger", voided: "danger" } as const;

/**
 * Where the QR code on a certificate leads: whether the certificate is
 * valid, expired or voided, as the records say now. For the person and
 * the readers of their training; anyone else is told nothing.
 */
export function CertificateCheck({ lang, t }: { lang: string; t: TrainingText }) {
  const session = useSession();
  const { number } = useParams<{ number: string }>();
  const [check, setCheck] = useState<Check | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const day = dayFormat(lang);
  const inLang = (x: Localized | null | undefined) => pick(x, lang, session.tenant.defaultLocale);
  const c = t.certificateCheck;

  useEffect(() => {
    let current = true;
    api<Check>(`/training/certificates/${encodeURIComponent(number)}`)
      .then((next) => current && setCheck(next))
      .catch((err) => current && setProblem(statusOf(err) === 404 ? c.notFound : t.loadError));
    return () => {
      current = false;
    };
  }, [number, t, c.notFound]);

  return (
    <>
      <PageHeader title={c.title} description={c.description} />
      <div className="mt-6 max-w-2xl">
        <Panel>
          {problem || !check || check.certificateNumber !== decodeURIComponent(number) ? (
            problem ? <ErrorState>{problem}</ErrorState> : <Skeleton label={t.loading} />
          ) : (
            <div className="flex flex-col gap-4 p-4 text-sm">
              <p className="flex flex-wrap items-center gap-3">
                <bdi dir="ltr" className="text-base font-semibold whitespace-nowrap">
                  {check.certificateNumber}
                </bdi>
                <Pill tone={tones[check.status]}>{c.status[check.status]}</Pill>
              </p>
              <p>{c.verdict[check.status]}</p>
              <dl className="grid gap-3 sm:grid-cols-2">
                <div>
                  <dt className="text-meta text-muted">{c.person}</dt>
                  <dd>
                    <bdi>{inLang(check.person.name)}</bdi>
                  </dd>
                </div>
                <div>
                  <dt className="text-meta text-muted">{c.course}</dt>
                  <dd>
                    <bdi dir="ltr">{check.course.code}</bdi> <bdi>{inLang(check.course.name)}</bdi>{" "}
                    <span className="text-muted">{fill(t.sessions.version, { version: numberFormat(lang).format(check.course.version) })}</span>
                  </dd>
                </div>
                <div>
                  <dt className="text-meta text-muted">{c.completedOn}</dt>
                  <dd>{day(check.completedOn)}</dd>
                </div>
                <div>
                  <dt className="text-meta text-muted">{c.validUntil}</dt>
                  <dd>{check.expiresOn ? day(check.expiresOn) : c.noExpiry}</dd>
                </div>
              </dl>
              <p>
                <Link href={`/${lang}/training`} className="text-accent-text hover:underline">
                  {c.back}
                </Link>
              </p>
            </div>
          )}
        </Panel>
      </div>
    </>
  );
}
