"use client";

import { useEffect, useState } from "react";
import { useSession } from "@/components/shell/session";
import { EmptyState, Panel } from "@/components/ui/panel";
import { api } from "@/lib/api";
import { dateTimeFormat, fill, momentFrom } from "@/lib/format";
import { pick, type Localized } from "@/lib/localized";
import type { SessionPersonState } from "@/lib/training";
import { loadProblem, problemText, type TrainingText } from "./common";
import { Downloads } from "./file-downloads";

type Entry = { name: Localized; employeeNumber: string | null; how: string | null; at: string | null; signatureId: string | null; paperReference: string | null };
type Sheet = {
  signOff: { by: Localized | string | null; at: string; listHash: string; signatureId: string };
  rows: (Entry & { state: SessionPersonState })[];
  struck: (Entry & { struckAt: string; reason: string; struckBy: Localized | string | null })[];
};

/**
 * The attendance sheet of a held session, as it will be filed: the
 * sign-off with the list's fingerprint, each person's outcome, then the
 * struck entries with their reasons; with CSV and PDF.
 */
export function SessionSheet({ lang, t, sessionId, observed }: { lang: string; t: TrainingText; sessionId: string; observed: boolean }) {
  const session = useSession();
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const moments = dateTimeFormat(lang, session.tenant.timeZone);
  const inLang = (x: Localized | string | null | undefined) =>
    typeof x === "string" ? x : pick(x, lang, session.tenant.defaultLocale);
  const x = t.sessions;
  const sh = t.sheet;

  useEffect(() => {
    let current = true;
    api<Sheet>(`/training/sessions/${sessionId}/sheet`)
      .then((next) => current && setSheet(next))
      .catch((err) => current && setFailed(loadProblem(err)));
    return () => {
      current = false;
    };
  }, [sessionId]);

  if (failed === "denied") return null;
  const when = (iso: string | null) => (iso ? moments.format(momentFrom(iso) ?? new Date()) : "");
  const outcome = (e: Entry & { state?: SessionPersonState }) =>
    e.how === "paper"
      ? e.paperReference
        ? fill(x.fromPaperSheet, { sheet: e.paperReference })
        : x.fromPaper
      : e.state === "invited"
        ? sh.didNotSign
        : e.state === "attended" || (!e.state && e.how)
          ? fill(x.signedAt, { at: when(e.at), how: (x.how as Record<string, string>)[e.how ?? ""] ?? "" })
          : observed && e.state === "not_yet"
            ? x.notYetCompetent
            : e.state
              ? x.personState[e.state]
              : "";
  const cell = "border-b border-line px-3 py-2 text-start align-top";

  return (
    // The sheet as it will be filed: light in either theme.
    <div className="paper rounded-lg">
    <Panel title={sh.title}>
      {failed ? (
        <EmptyState>{problemText(t, failed)}</EmptyState>
      ) : !sheet ? (
        <EmptyState>{t.loading}</EmptyState>
      ) : (
        <div className="flex flex-col gap-3 p-4 text-sm">
          <p>
            {fill(x.signedOffBy, { name: inLang(sheet.signOff.by) || t.someone, at: when(sheet.signOff.at) })}
            <span className="block text-meta text-muted">
              {sh.fingerprint}{" "}
              <bdi dir="ltr" className="font-mono break-all">
                {sheet.signOff.listHash}
              </bdi>
            </span>
          </p>
          <Downloads lang={lang} t={t} path={`/training/sessions/${sessionId}/sheet/export`} />
          <div className="overflow-x-auto">
            <table className="w-full min-w-[32rem] border-collapse text-sm">
              <thead>
                <tr className="text-meta text-muted">
                  <th scope="col" className={cell}>{sh.person}</th>
                  <th scope="col" className={cell}>{sh.number}</th>
                  <th scope="col" className={cell}>{sh.outcome}</th>
                </tr>
              </thead>
              <tbody>
                {sheet.rows.map((r, i) => (
                  <tr key={i}>
                    <td className={cell}><bdi>{inLang(r.name)}</bdi></td>
                    <td className={cell}><bdi dir="ltr">{r.employeeNumber ?? ""}</bdi></td>
                    <td className={cell}>{outcome(r)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {sheet.struck.length > 0 && (
            <div className="flex flex-col gap-1">
              <h3 className="font-medium">{sh.struck}</h3>
              <ul className="flex flex-col gap-2">
                {sheet.struck.map((s, i) => (
                  <li key={i}>
                    <bdi className="line-through">{inLang(s.name)}</bdi> · {outcome(s)}
                    <span className="block text-meta text-muted">
                      {fill(sh.struckLine, { by: inLang(s.struckBy) || t.someone, at: when(s.struckAt), reason: s.reason })}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </Panel>
    </div>
  );
}
