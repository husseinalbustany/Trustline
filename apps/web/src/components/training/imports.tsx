"use client";

import { useToast } from "@/components/ui/toast";
import { useLayoutEffect, useState, type ChangeEvent } from "react";
import { useSession } from "@/components/shell/session";
import { SignaturePrompt } from "@/components/signing/signature-prompt";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { PageHeader } from "@/components/ui/page-header";
import { EmptyState, Panel } from "@/components/ui/panel";
import { Pill } from "@/components/ui/pill";
import { api, codeOf, detailsOf } from "@/lib/api";
import { dayFormat, fill, numberFormat } from "@/lib/format";
import { isReviewer } from "@/lib/identity";
import { pick, type Localized } from "@/lib/localized";
import { useExplain, type TrainingText } from "./common";

type Row = {
  line: number;
  employeeNumber: string;
  person: { id: string; name: Localized } | null;
  problems: string[];
  jobRoleCode?: string;
  jobRole?: { code: string; name: Localized } | null;
  held?: boolean;
  courseCode?: string;
  course?: { code: string; name: Localized; version: number } | null;
  completedOn?: string;
  expiresOn?: string | null;
  reference?: string | null;
};
type Checked = { rows: Row[]; total: number; problems: number; listHash: string };

/**
 * One import: choose the CSV file, check it (nothing is written), see the
 * rows with their problems, then import all of them or none, with the
 * check's fingerprint; past records are also signed.
 */
function Import({ lang, t, kind }: { lang: string; t: TrainingText; kind: "jobRoles" | "records" }) {
  const session = useSession();
  const [csv, setCsv] = useState<string | null>(null);
  const [fileName, setFileName] = useState("");
  const [checked, setChecked] = useState<Checked | null>(null);
  const [said, setSaid] = useState<{ ok: boolean; text: string } | null>(null);
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [signing, setSigning] = useState(false);
  const explain = useExplain(t);
  const numbers = numberFormat(lang);
  const day = dayFormat(lang);
  const inLang = (x: Localized | null | undefined) => pick(x, lang, session.tenant.defaultLocale);
  const im = t.imports;
  const k = im[kind];
  const base = kind === "jobRoles" ? "/job-roles/imports" : "/training/records/imports";
  useLayoutEffect(
    () => () => {
      setCsv(null);
      setChecked(null);
      setSaid(null);
      setSigning(false);
    },
    [],
  );

  const words = (err: unknown) => {
    const code = codeOf(err);
    const d = detailsOf(err);
    if (code === "csv_headings" && Array.isArray(d.expected)) return fill(im.errors.csv_headings, { expected: (d.expected as string[]).join(", ") });
    if (code === "csv_too_long") return fill(im.errors.csv_too_long, { limit: numbers.format(Number(d.limit ?? 500)) });
    return code && code in im.errors ? im.errors[code as keyof typeof im.errors] : explain(err);
  };

  async function choose(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    setChecked(null);
    setSaid(null);
    setSigning(false);
    if (!file) return;
    setFileName(file.name);
    setCsv(await file.text());
  }

  async function check() {
    if (csv === null) return;
    setBusy(true);
    setSaid(null);
    try {
      setChecked(await api<Checked>(`${base}/check`, { method: "POST", body: { csv } }));
    } catch (err) {
      setChecked(null);
      setSaid({ ok: false, text: words(err) });
    }
    setBusy(false);
  }

  const done = (text: string) => {
    setCsv(null);
    setChecked(null);
    setSigning(false);
    setFileName("");
    setSaid(null);
    toast(text);
  };

  async function importRoles() {
    if (!checked || csv === null) return;
    setBusy(true);
    setSaid(null);
    try {
      const r = await api<{ people: number; added: number }>(base, { method: "POST", body: { csv, listHash: checked.listHash } });
      done(fill(k.done, { added: numbers.format(r.added), people: numbers.format(r.people) }));
    } catch (err) {
      setSaid({ ok: false, text: words(err) });
    }
    setBusy(false);
  }

  const what = (r: Row) =>
    kind === "jobRoles"
      ? r.jobRole
        ? inLang(r.jobRole.name)
        : r.jobRoleCode
      : r.course
        ? `${r.course.code} · ${inLang(r.course.name)}`
        : r.courseCode;
  const cell = "border-b border-line px-3 py-2 text-start align-top";
  const writes = !isReviewer(session);

  return (
    <Panel title={k.title}>
      <div className="flex flex-col gap-3 p-4 text-sm">
        <p className="text-muted">{k.help}</p>
        <p className="text-meta text-muted">
          {k.headings} <bdi dir="ltr" className="font-mono">{k.columns}</bdi>
        </p>
        <div className="flex flex-wrap items-end gap-2">
          <Field label={im.file}>
            <input key={fileName || "empty"} type="file" accept=".csv,text/csv" onChange={(e) => void choose(e)} className="text-sm" />
          </Field>
          <Button variant="secondary" disabled={csv === null || busy || !writes} onClick={() => void check()}>
            {im.check}
          </Button>
        </div>
        {said && (
          <p role={said.ok ? "status" : "alert"} className={said.ok ? "text-accent-text" : "text-danger"}>
            {said.text}
          </p>
        )}
        {checked && (
          <>
            <p className="flex flex-wrap items-center gap-2">
              <span>{fill(im.rows, { count: numbers.format(checked.total) })}</span>
              {checked.problems > 0 ? (
                <Pill tone="danger">{fill(im.problemRows, { count: numbers.format(checked.problems) })}</Pill>
              ) : (
                <Pill tone="good">{im.noProblems}</Pill>
              )}
            </p>
            {checked.problems > 0 && <p className="text-muted">{im.fixFirst}</p>}
            <div className="max-h-96 overflow-auto">
              <table className="w-full min-w-[36rem] border-collapse">
                <thead>
                  <tr className="text-meta text-muted">
                    <th scope="col" className={cell}>{im.line}</th>
                    <th scope="col" className={cell}>{im.person}</th>
                    <th scope="col" className={cell}>{k.what}</th>
                    {kind === "records" && <th scope="col" className={cell}>{im.dates}</th>}
                    <th scope="col" className={cell}>{im.problems}</th>
                  </tr>
                </thead>
                <tbody>
                  {[...checked.rows]
                    .sort((a, b) => Number(b.problems.length > 0) - Number(a.problems.length > 0) || a.line - b.line)
                    .map((r) => (
                      <tr key={r.line} className={r.problems.length > 0 ? "bg-danger-soft" : ""}>
                        <td className={cell}>{numbers.format(r.line)}</td>
                        <td className={cell}>
                          {r.person ? <bdi>{inLang(r.person.name)}</bdi> : null}{" "}
                          <bdi dir="ltr" className="text-meta text-muted">{r.employeeNumber}</bdi>
                        </td>
                        <td className={cell}>
                          <bdi>{what(r)}</bdi>
                          {r.held && <span className="block text-meta text-muted">{im.jobRoles.held}</span>}
                        </td>
                        {kind === "records" && (
                          <td className={cell}>
                            {day(r.completedOn ?? null) ?? r.completedOn}
                            {r.expiresOn && <span className="block text-meta text-muted">{fill(t.records.expires, { date: day(r.expiresOn) ?? r.expiresOn })}</span>}
                          </td>
                        )}
                        <td className={cell}>
                          {r.problems.length === 0 ? (
                            <span className="text-muted">—</span>
                          ) : (
                            <ul>
                              {r.problems.map((code) => (
                                <li key={code} className="text-danger">
                                  {(im.problemCodes as Record<string, string>)[code] ?? code}
                                </li>
                              ))}
                            </ul>
                          )}
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
            {checked.problems === 0 &&
              writes &&
              (kind === "jobRoles" ? (
                <div>
                  <Button disabled={busy} onClick={() => void importRoles()}>
                    {fill(k.import, { count: numbers.format(checked.total) })}
                  </Button>
                </div>
              ) : signing ? (
                <SignaturePrompt
                  words={{ ...t.signature, cancel: t.cancel }}
                  intro={<p>{fill(im.records.signIntro, { count: numbers.format(checked.total) })}</p>}
                  confirm={fill(k.import, { count: numbers.format(checked.total) })}
                  explainError={words}
                  onCancel={() => setSigning(false)}
                  submit={async (password) => {
                    const r = await api<{ imported: number; assignmentsCompleted: number }>(base, {
                      method: "POST",
                      body: { csv, listHash: checked.listHash, password },
                    });
                    done(fill(k.done, { imported: numbers.format(r.imported), completed: numbers.format(r.assignmentsCompleted) }));
                  }}
                />
              ) : (
                <div>
                  <Button onClick={() => setSigning(true)}>{fill(k.import, { count: numbers.format(checked.total) })}</Button>
                </div>
              ))}
          </>
        )}
      </div>
    </Panel>
  );
}

/** Loading what a hospital already has, before go-live: who holds which job role, and past training records. */
export function Imports({ lang, t }: { lang: string; t: TrainingText }) {
  const session = useSession();
  const roles = session.scope?.["users.manage"] === "all";
  const records = session.scope?.["training.manage"] === "all";
  return (
    <>
      <PageHeader title={t.imports.title} description={t.imports.description} />
      <div className="mt-6 flex max-w-5xl flex-col gap-6">
        {!roles && !records && (
          <Panel>
            <EmptyState>{t.errors.missing_permission}</EmptyState>
          </Panel>
        )}
        {roles && <Import lang={lang} t={t} kind="jobRoles" />}
        {records && <Import lang={lang} t={t} kind="records" />}
      </div>
    </>
  );
}
