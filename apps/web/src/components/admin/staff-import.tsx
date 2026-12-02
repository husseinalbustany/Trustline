"use client";

import { Download, FileUp } from "lucide-react";
import Link from "next/link";
import { useLayoutEffect, useState, type ChangeEvent } from "react";
import { useSession } from "@/components/shell/session";
import { useReadOnly } from "@/components/shell/subscription";
import { Banner } from "@/components/ui/banner";
import { Button } from "@/components/ui/button";
import { ButtonLink } from "@/components/ui/button-link";
import { DataList } from "@/components/ui/data-list";
import { PageHeader } from "@/components/ui/page-header";
import { Panel } from "@/components/ui/panel";
import { Pill } from "@/components/ui/pill";
import { useToast } from "@/components/ui/toast";
import { api, codeOf, detailsOf, statusOf } from "@/lib/api";
import { fill, numberFormat } from "@/lib/format";
import { pick, type Localized } from "@/lib/localized";
import type { AdminProps } from "./types";

type Problem = keyof AdminProps["t"]["users"]["import"]["problems"];

type Row = {
  line: number;
  name: string;
  email: string;
  employeeNumber: string;
  unit: { id: string; code: string; name: Localized } | null;
  roles: { code: string; id: string | null; name: Localized | null; place: { code: string; id: string } | null; written: string }[];
  jobRole: { id: string; code: string; name: Localized } | null;
  jobRoleCode: string | null;
  problems: string[];
};
type Checked = {
  rows: Row[];
  total: number;
  problems: number;
  limit: { max: number | null; used: number; adding: number; fits: boolean };
  /** The most people who can be emailed a link in one import (security review 30). */
  maxInvitations?: number;
  listHash: string;
};
type Done = {
  created: { line: number; id: string; email: string; employeeNumber: string }[];
  invitations: { sent: number; notSent: string[] } | null;
};

const COLUMNS = ["name", "email", "employee_number", "unit_code", "roles", "job_role"] as const;
/** Security review 30: a file of at most about 100 kB, and at most 100 invitations an import. */
const MAX_BYTES = 100 * 1024;
const MAX_INVITES = 100;

/**
 * Staff from a CSV (staff-import API contract): choose the file, check it
 * (nothing is written), read each row with its unit, roles and problems
 * and whether the plan's named users can take them, then import every row
 * or none, emailing each person a link if asked.
 */
export function StaffImport({ lang, t }: AdminProps) {
  const session = useSession();
  const readOnly = useReadOnly();
  const toast = useToast();
  const w = t.users.import;
  const numbers = numberFormat(lang);
  const inLang = (x: Localized | null | undefined) => pick(x, lang, session.tenant.defaultLocale);
  const [csv, setCsv] = useState<string | null>(null);
  const [fileName, setFileName] = useState("");
  const [checked, setChecked] = useState<Checked | null>(null);
  const [sendInvites, setSendInvites] = useState(true);
  const [busy, setBusy] = useState<"check" | "import" | null>(null);
  const [refused, setRefused] = useState<string | null>(null);
  const [done, setDone] = useState<Done | null>(null);
  // A hidden page drops the file and what was checked: nothing waits there.
  useLayoutEffect(
    () => () => {
      setCsv(null);
      setChecked(null);
      setRefused(null);
      setDone(null);
    },
    [],
  );

  const words = (err: unknown) => {
    const code = codeOf(err);
    const d = detailsOf(err);
    const e = w.errors;
    if (code === "csv_headings")
      return fill(e.csv_headings, {
        expected: (Array.isArray(d.expected) ? (d.expected as string[]) : COLUMNS.slice(0, 5)).join(", "),
        optional: (Array.isArray(d.optional) ? (d.optional as string[]) : ["job_role"]).join(", "),
      });
    if (code === "csv_too_long") return fill(e.csv_too_long, { limit: numbers.format(Number(d.limit ?? 500)) });
    if (code === "limit_reached") return fill(e.limit_reached, { max: numbers.format(Number(d.max ?? 0)) });
    if (code === "too_many_invitations") return fill(e.too_many_invitations, { limit: numbers.format(Number(d.limit ?? MAX_INVITES)) });
    // Over the size the API takes: no code, only the status.
    if (statusOf(err) === 413) return e.too_large;
    if (code && Object.hasOwn(e, code)) return e[code as keyof typeof e];
    return e.other;
  };

  async function choose(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    setChecked(null);
    setRefused(null);
    setDone(null);
    if (!file) return;
    setFileName(file.name);
    // Too big to send: said here, before any upload, with what to do.
    if (file.size > MAX_BYTES) {
      setCsv(null);
      setRefused(fill(w.tooBig, { size: new Intl.NumberFormat(lang, { style: "unit", unit: "kilobyte", maximumFractionDigits: 0 }).format(file.size / 1024) }));
      return;
    }
    setCsv(await file.text());
  }

  async function check() {
    if (csv === null) return;
    setBusy("check");
    setRefused(null);
    try {
      setChecked(await api<Checked>("/staff-imports/check", { method: "POST", body: { csv } }));
    } catch (err) {
      setChecked(null);
      setRefused(words(err));
    }
    setBusy(null);
  }

  async function run() {
    if (!checked || csv === null) return;
    setBusy("import");
    setRefused(null);
    try {
      const answer = await api<Done>("/staff-imports", { method: "POST", body: { csv, listHash: checked.listHash, sendInvites: inviting } });
      setDone(answer);
      setChecked(null);
      setCsv(null);
      setFileName("");
      toast(fill(w.done, { count: numbers.format(answer.created.length) }));
    } catch (err) {
      setRefused(words(err));
      // Changed since the check, or rows found wrong: check again.
      if (codeOf(err) === "list_changed" || codeOf(err) === "import_has_problems") setChecked(null);
      if (statusOf(err) === 400 && codeOf(err) === "import_has_problems") void check();
    }
    setBusy(null);
  }

  // The example file, made here from the words of this language.
  const example = () => {
    const blob = new Blob(["﻿", w.exampleFile, "\n"], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = w.exampleName;
    a.click();
    URL.revokeObjectURL(url);
  };

  const roleLine = (r: Row["roles"][number]) => {
    const name = inLang(r.name) || r.code;
    if (!r.id) return fill(w.unknown, { code: r.written || r.code });
    if (r.place) return fill(w.roleIn, { role: name, place: r.place.code });
    // No place: the whole organization only when written so; else a place
    // not found (named in the row's problems), or the person's unknown unit.
    const at = r.written.split("@")[1];
    if (at?.toLowerCase() === "all") return fill(w.roleAll, { role: name });
    return at ? fill(w.unknown, { code: r.written }) : name;
  };
  const problemWords = (row: Row) =>
    row.problems.map((p) => (Object.hasOwn(w.problems, p) ? w.problems[p as Problem] : p));
  // More people than links can be emailed to at once: they are imported
  // without links, and the box says so (security review 30).
  const maxInvites = checked?.maxInvitations ?? MAX_INVITES;
  const tooManyInvites = !!checked && checked.total > maxInvites;
  const inviting = sendInvites && !tooManyInvites;
  const canImport = !!checked && checked.problems === 0 && checked.limit.fits && checked.total > 0 && !readOnly;

  return (
    <>
      <PageHeader title={w.title} description={w.description} />

      {done ? (
        <div className="mt-6 flex flex-col gap-4">
          <Banner tone="info" title={fill(w.done, { count: numbers.format(done.created.length) })}>
            <p>{done.invitations ? fill(w.doneSent, { count: numbers.format(done.invitations.sent) }) : w.doneNoInvites}</p>
          </Banner>
          {done.invitations && done.invitations.notSent.length > 0 && (
            <Banner tone="warn" title={w.notSentTitle}>
              <p>{w.notSentHelp}</p>
              <ul className="mt-1 flex flex-col gap-1">
                {done.invitations.notSent.map((id) => {
                  const who = done.created.find((c) => c.id === id);
                  return (
                    <li key={id}>
                      <Link href={`/${lang}/admin/users/${id}`} className="font-medium text-accent-text hover:underline">
                        <bdi dir="ltr">{who?.email ?? id}</bdi>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </Banner>
          )}
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" onClick={() => setDone(null)}>
              {w.another}
            </Button>
            <ButtonLink variant="secondary" href={`/${lang}/admin/users`}>
              {w.backToUsers}
            </ButtonLink>
          </div>
        </div>
      ) : (
        <div className="mt-6 grid items-start gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
          <Panel title={w.file}>
            <div className="flex flex-col gap-4 p-4 lg:p-5">
              {/* The browser's own file button speaks its own language: this one speaks the page's. */}
              <div className="flex flex-col gap-1.5">
                <label className="inline-flex h-10 w-fit cursor-pointer items-center gap-2 rounded-control border border-line-strong bg-panel px-3 text-sm font-medium hover:bg-hover has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-accent">
                  <FileUp className="size-4" aria-hidden />
                  {w.chooseFile}
                  <input type="file" accept=".csv,text/csv" onChange={(e) => void choose(e)} className="sr-only" />
                </label>
                <p className="text-meta text-muted">{fileName ? fill(w.chosen, { name: fileName }) : w.noFile}</p>
                <p className="text-meta text-muted">{w.fileHelp}</p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button onClick={() => void check()} disabled={csv === null || readOnly} busy={busy === "check"}>
                  <FileUp className="size-4" aria-hidden />
                  {busy === "check" ? w.checking : w.check}
                </Button>
                <Button variant="secondary" onClick={example}>
                  <Download className="size-4" aria-hidden />
                  {w.example}
                </Button>
              </div>
              <p className="text-meta text-muted">{w.exampleHelp}</p>
              {refused && (
                <Banner tone="danger">
                  <p role="alert">{refused}</p>
                </Banner>
              )}
            </div>
          </Panel>

          {/* What each column holds, and how roles are written, in plain words. */}
          <Panel title={w.columnsTitle}>
            <div className="flex flex-col gap-4 p-4 text-sm lg:p-5">
              <p className="text-muted">{w.columnsHelp}</p>
              <dl className="flex flex-col gap-2">
                {COLUMNS.map((c) => (
                  <div key={c}>
                    <dt className="font-medium">
                      <code dir="ltr" className="rounded bg-sunken px-1 text-meta">
                        {c}
                      </code>{" "}
                      <span className="text-meta font-normal text-muted">({c === "job_role" ? w.optional : w.required})</span>
                    </dt>
                    <dd className="text-muted">{w.columns[c]}</dd>
                  </div>
                ))}
              </dl>
              <div className="flex flex-col gap-1.5">
                <h3 className="font-medium">{w.rolesTitle}</h3>
                <ul className="flex list-disc flex-col gap-1 ps-5 text-muted">
                  <li>{w.rolesOwn}</li>
                  <li>{w.rolesAt}</li>
                  <li>{w.rolesAll}</li>
                  <li>{w.rolesMany}</li>
                  <li>{w.rolesExternal}</li>
                </ul>
              </div>
            </div>
          </Panel>
        </div>
      )}

      {checked && !done && (
        <section aria-label={w.checkedTitle} className="mt-6 flex flex-col gap-4">
          <h2 className="text-section font-semibold">{w.checkedTitle}</h2>
          <p className="flex flex-wrap items-center gap-2 text-sm">
            {fill(w.summary, { total: numbers.format(checked.total), problems: numbers.format(checked.problems) })}
            {checked.problems === 0 && <Pill tone="good">{w.allGood}</Pill>}
          </p>
          {checked.problems > 0 && (
            <Banner tone="danger">
              <p>{w.fixFirst}</p>
            </Banner>
          )}
          <Banner tone={checked.limit.fits ? "info" : "danger"}>
            <p>
              {checked.limit.max === null
                ? fill(w.limitNone, { adding: numbers.format(checked.limit.adding) })
                : fill(w.limit, {
                    used: numbers.format(checked.limit.used),
                    max: numbers.format(checked.limit.max),
                    adding: numbers.format(checked.limit.adding),
                  })}
            </p>
            {!checked.limit.fits && <p className="font-medium">{w.limitOver}</p>}
          </Banner>

          <Panel>
            <DataList
              caption={w.checkedTitle}
              rows={checked.rows}
              rowKey={(r) => String(r.line)}
              state="ready"
              loadingLabel={w.checking}
              empty={null}
              columns={[
                { key: "line", header: w.col.line, align: "end", cell: (r) => numbers.format(r.line) },
                {
                  key: "person",
                  header: w.col.person,
                  cell: (r) => (
                    <span className="flex flex-col">
                      <bdi className="font-medium">{r.name}</bdi>
                      {/* Each on its own line, at the page's start, kept left to right. */}
                      <span className="block text-meta text-muted">
                        <bdi dir="ltr">{r.email}</bdi>
                      </span>
                      <span className="block text-meta text-muted">
                        <bdi dir="ltr">{r.employeeNumber}</bdi>
                      </span>
                    </span>
                  ),
                },
                { key: "unit", header: w.col.unit, cell: (r) => (r.unit ? <bdi>{inLang(r.unit.name)}</bdi> : <span className="text-muted">–</span>) },
                {
                  key: "roles",
                  header: w.col.roles,
                  cell: (r) => (
                    <ul className="flex flex-col gap-0.5">
                      {r.roles.map((role, i) => (
                        <li key={`${role.written}${i}`}>
                          <bdi>{roleLine(role)}</bdi>
                        </li>
                      ))}
                    </ul>
                  ),
                },
                {
                  key: "jobRole",
                  header: w.col.jobRole,
                  cell: (r) =>
                    r.jobRole ? <bdi>{inLang(r.jobRole.name)}</bdi> : r.jobRoleCode ? fill(w.unknown, { code: r.jobRoleCode }) : <span className="text-muted">{w.none}</span>,
                },
                {
                  key: "problems",
                  header: w.col.problems,
                  cell: (r) =>
                    r.problems.length === 0 ? (
                      <Pill tone="good">{w.rowOk}</Pill>
                    ) : (
                      <ul className="flex flex-col gap-1 text-danger">
                        {problemWords(r).map((p) => (
                          <li key={p}>{p}</li>
                        ))}
                      </ul>
                    ),
                },
              ]}
              card={(r) => (
                <div className="flex flex-col gap-1 px-4 py-3 text-sm">
                  <p className="flex flex-wrap items-center gap-2">
                    <span className="text-meta text-muted">{fill(w.lineNumber, { line: numbers.format(r.line) })}</span>
                    <bdi className="font-medium">{r.name}</bdi>
                    {r.problems.length === 0 && <Pill tone="good">{w.rowOk}</Pill>}
                  </p>
                  <p className="text-meta text-muted">
                    <bdi dir="ltr">{r.email}</bdi>
                  </p>
                  <p className="text-meta text-muted">
                    <bdi dir="ltr">{r.employeeNumber}</bdi>
                  </p>
                  <p>{r.unit ? <bdi>{inLang(r.unit.name)}</bdi> : "–"}</p>
                  <ul className="text-muted">
                    {r.roles.map((role, i) => (
                      <li key={`${role.written}${i}`}>
                        <bdi>{roleLine(role)}</bdi>
                      </li>
                    ))}
                  </ul>
                  {r.problems.length > 0 && (
                    <ul className="mt-1 flex flex-col gap-1 text-danger">
                      {problemWords(r).map((p) => (
                        <li key={p}>{p}</li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            />
          </Panel>

          <div className="flex flex-col gap-3">
            <label className="flex min-h-11 items-start gap-3 text-sm">
              <input
                type="checkbox"
                checked={inviting}
                disabled={tooManyInvites}
                onChange={(e) => setSendInvites(e.target.checked)}
                className="mt-0.5 size-4 accent-accent disabled:opacity-60"
              />
              <span>
                <span className="font-medium">{w.sendInvites}</span>
                <span className="block text-meta text-muted">{w.sendInvitesHelp}</span>
              </span>
            </label>
            {tooManyInvites && (
              <Banner tone="warn">
                <p>{fill(w.tooManyInvites, { count: numbers.format(checked.total), limit: numbers.format(maxInvites) })}</p>
              </Banner>
            )}
            <div>
              <Button onClick={() => void run()} disabled={!canImport} busy={busy === "import"}>
                {busy === "import" ? w.importing : w.import}
              </Button>
            </div>
          </div>
        </section>
      )}
    </>
  );
}
