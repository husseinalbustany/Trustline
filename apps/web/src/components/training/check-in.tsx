"use client";

import { ErrorState, Skeleton } from "@/components/ui/states";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { SignaturePrompt } from "@/components/signing/signature-prompt";
import { PageHeader } from "@/components/ui/page-header";
import { EmptyState, Panel } from "@/components/ui/panel";
import { api, statusOf } from "@/lib/api";
import { sessionPath, type TrainingSession } from "@/lib/training";
import { useExplain, type TrainingText } from "./common";
import { useStatement } from "./session-page";

/**
 * After scanning the code a trainer shows: the attendee, signed in on their
 * own device, reads what they sign and signs with their password or PIN.
 */
export function CheckIn({ lang, t }: { lang: string; t: TrainingText }) {
  const { sessionId } = useParams<{ sessionId: string }>();
  const code = useSearchParams().get("c") ?? "";
  const [s, setS] = useState<TrainingSession | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const explain = useExplain(t);
  const statement = useStatement(t, lang, s);
  const x = t.sessions;

  useEffect(() => {
    let current = true;
    api<TrainingSession>(`/training/sessions/${sessionId}`)
      .then((next) => current && setS(next))
      .catch((err) => current && setProblem(statusOf(err) === 404 ? x.checkInUnknown : t.loadError));
    return () => {
      current = false;
    };
  }, [sessionId, t, x.checkInUnknown]);

  const signedAlready = !!s?.me?.attendance;
  return (
    <>
      <PageHeader title={x.checkInTitle} description={x.checkInDescription} />
      <div className="mt-6 max-w-xl">
        {problem || !s || s.id !== sessionId ? (
          <Panel>
            {problem ? <ErrorState>{problem}</ErrorState> : <Skeleton label={t.loading} />}
          </Panel>
        ) : done || signedAlready ? (
          <p role="status" className="rounded-md border border-accent bg-accent-soft px-3 py-2 text-sm">
            {done ?? x.alreadySigned}{" "}
            <Link href={sessionPath(lang, s.id)} className="text-accent-text hover:underline">
              {x.open}
            </Link>
          </p>
        ) : !code ? (
          <Panel>
            <EmptyState>{x.checkInUnknown}</EmptyState>
          </Panel>
        ) : (
          <SignaturePrompt
            words={{ ...t.signature, cancel: t.cancel }}
            intro={<p>{statement}</p>}
            confirm={x.sign}
            explainError={(err) => (statusOf(err) === 404 ? x.checkInOld : explain(err))}
            submit={async (password) => {
              await api("/training/check-in", { method: "POST", body: { sessionId, code, password } });
              setDone(x.signed);
            }}
          />
        )}
      </div>
    </>
  );
}
