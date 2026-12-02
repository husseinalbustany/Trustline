"use client";

import { Download } from "lucide-react";
import { useState } from "react";
import { FormDialog, localizedIn } from "@/components/actions/parts";
import { useSession } from "@/components/shell/session";
import type { SignatureWords } from "@/components/signing/signature-prompt";
import { SigningDialog } from "@/components/signing/signing-dialog";
import { Banner } from "@/components/ui/banner";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, inputClass } from "@/components/ui/field";
import { LocalizedField } from "@/components/ui/localized-field";
import { Panel } from "@/components/ui/panel";
import { Pill } from "@/components/ui/pill";
import { Tag } from "@/components/ui/tag";
import { codeOf, detailsOf, download, statusOf } from "@/lib/api";
import { fill, languageNameIn } from "@/lib/format";
import { isReviewer } from "@/lib/identity";
import type { Report, ReportText } from "@/lib/investigations";
import type { Ctx } from "./analysis";

const parts = ["summary", "findings", "conclusions"] as const;
const reasons = ["noRecommendationReason", "noStrongActionReason"] as const;
const submissionTone = { in_review: "info", approved: "good", returned: "warn" } as const;
const stepTone = { waiting: "neutral", pending: "info", approved: "good", returned: "warn", skipped: "neutral" } as const;
const short = (hash: string) => `${hash.slice(0, 8)}…${hash.slice(-8)}`;

/**
 * The report (decision 14): written as a draft by the team, submitted
 * (its content is then fixed and fingerprinted), and decided step by step
 * with a signature. A reader off the team reads it as submitted, never
 * the draft. The PDF is the API's, in one language or two side by side.
 */
export function ReportPanel({ c, report, reference, signature }: { c: Ctx; report: Report; reference: string; signature: SignatureWords }) {
  const session = useSession();
  const w = c.t.report;
  const reviewer = isReviewer(session);
  const [open, setOpen] = useState<"draft" | "submit" | "approve" | "return" | "pdf" | null>(null);
  const [pdfBusy, setPdfBusy] = useState(false);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const languageName = languageNameIn(c.lang);
  const text: ReportText | null = report.draft ?? report.current?.content ?? null;
  const canEdit = report.canEdit && !reviewer;
  const canDecide = report.canDecide && !reviewer;
  const fingerprint = report.current?.contentHash ?? null;
  const sign = (path: "approve" | "return") => (password: string, comment: string) =>
    c.write(`/report/${path}`, "POST", { revision: report.revision, password, ...(comment.trim() ? { comment } : {}) }).then(() => undefined);

  async function pdf(data: Record<string, unknown>) {
    setPdfBusy(true);
    setPdfError(null);
    try {
      const second = data.second && data.second !== data.locale ? `&second=${data.second}` : "";
      await download(`/investigations/${c.id}/report/pdf?locale=${data.locale}${second}`);
      setOpen(null);
    } catch (err) {
      setPdfError(statusOf(err) === 503 ? w.pdfError : c.explain(err));
    }
    setPdfBusy(false);
  }

  return (
    <Panel
      title={w.title}
      actions={
        <span className="flex flex-wrap gap-2">
          {report.current && (
            <Button variant="secondary" size="sm" onClick={() => setOpen("pdf")}>
              <Download className="size-4" aria-hidden />
              {w.pdf}
            </Button>
          )}
          {canEdit && (
            <Button variant="secondary" size="sm" onClick={() => setOpen("draft")}>
              {w.editDraft}
            </Button>
          )}
        </span>
      }
    >
      <div className="flex flex-col gap-5 p-4 lg:p-5">
        {!text ? (
          <p className="text-sm text-muted">{w.notSubmitted}</p>
        ) : (
          <>
            <p className="text-meta text-muted">{report.draft ? (report.status === "open" ? w.draft : w.asSubmitted) : w.asSubmitted}</p>
            {parts.map((part) => (
              <div key={part} className="max-w-3xl">
                <h3 className="text-sm font-semibold">{w[part]}</h3>
                {c.inLang(text[part]) ? (
                  <p className="mt-1 text-sm break-words whitespace-pre-wrap">
                    <bdi>{c.inLang(text[part])}</bdi>
                  </p>
                ) : (
                  <p className="mt-1 text-sm text-muted">{w.notWritten}</p>
                )}
              </div>
            ))}
            {/* The stated reasons, where the report has them: part of what is signed. */}
            {reasons.map(
              (part) =>
                c.inLang(text[part]) && (
                  <div key={part} className="max-w-3xl">
                    <h3 className="text-sm font-semibold">{w[part]}</h3>
                    <p className="mt-1 text-sm break-words whitespace-pre-wrap">
                      <bdi>{c.inLang(text[part])}</bdi>
                    </p>
                  </div>
                ),
            )}
            {/* On the report as submitted: that its weaker recommendations were acknowledged, as the PDF says. */}
            {(!report.draft || report.status !== "open") && report.current?.content.weakOnlyAcknowledged && <p className="max-w-3xl text-sm text-muted">{w.weakOnlyAcknowledged}</p>}
          </>
        )}

        {canEdit && report.missing.length > 0 && (
          <Banner tone="info" title={w.missingTitle}>
            <ul className="list-disc ps-5">
              {report.missing.map((m) => (
                <li key={m}>{(w.missing as Record<string, string>)[m] ?? w.missing.other}</li>
              ))}
            </ul>
          </Banner>
        )}
        {canEdit && (
          <div>
            <Button onClick={() => setOpen("submit")} disabled={!report.canSubmit}>
              {w.submit}
            </Button>
          </div>
        )}

        {canDecide && (
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => setOpen("approve")}>{w.approve}</Button>
            <Button variant="secondary" onClick={() => setOpen("return")}>
              {w.returnButton}
            </Button>
          </div>
        )}
        {!canDecide && report.status === "in_review" && report.decisionBlocked && session.permissions.includes("investigations.manage") && (
          <p className="text-sm text-muted">{w.blocked[report.decisionBlocked]}</p>
        )}
      </div>

      {report.submissions.length > 0 && (
        <div className="border-t border-line">
          <h3 className="px-4 pt-4 text-sm font-semibold lg:px-5">{w.submissions}</h3>
          <ul>
            {report.submissions.map((s) => (
              <li key={s.id} className="flex flex-col gap-2 border-b border-line px-4 py-3 last:border-b-0 lg:px-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm font-medium">{fill(w.submission, { n: s.number })}</p>
                  <Pill tone={submissionTone[s.status]}>{w.submissionStatus[s.status]}</Pill>
                </div>
                <p className="text-meta text-muted">
                  {fill(w.submittedBy, { name: c.inLang(s.submittedBy?.name) || c.t.someone, date: c.moment(s.submittedAt) })}
                </p>
                <p className="text-meta text-muted" title={s.contentHash}>
                  {fill(c.t.labelled, { label: w.fingerprint, value: short(s.contentHash) })}
                </p>
                <ol className="flex flex-col gap-2 border-s-2 border-line ps-3">
                  {s.steps.map((step) => (
                    <li key={step.position} className="flex flex-col gap-0.5 text-sm">
                      <span className="flex flex-wrap items-center gap-2">
                        <span className="font-medium">{fill(w.step, { n: step.position })}</span>
                        <Tag>{w.stepKinds[step.kind]}</Tag>
                        <Pill tone={stepTone[step.status]}>{w.stepStatus[step.status]}</Pill>
                      </span>
                      {step.decidedAt ? (
                        <span className="text-meta text-muted">{fill(w.decidedBy, { name: c.inLang(step.decidedBy?.name) || c.t.someone, date: c.moment(step.decidedAt) })}</span>
                      ) : (
                        step.status === "pending" && step.dueAt && <span className="text-meta text-muted">{fill(w.dueAt, { date: c.moment(step.dueAt) })}</span>
                      )}
                      {step.comment && (
                        <span dir="auto" className="break-words whitespace-pre-wrap">
                          {step.comment}
                        </span>
                      )}
                    </li>
                  ))}
                </ol>
              </li>
            ))}
          </ul>
        </div>
      )}

      <FormDialog
        open={open === "draft"}
        onClose={() => setOpen(null)}
        title={w.editDraft}
        intro={w.draftHelp}
        confirm={c.t.save}
        busyLabel={c.t.saving}
        wide
        explain={c.explain}
        done={w.draftSaved}
        onSubmit={async (data) => {
          await c.write("/report", "PATCH", { ...Object.fromEntries([...parts, ...reasons].map((p) => [p, localizedIn(data[p])])), revision: report.revision });
        }}
      >
        {parts.map((part) => (
          <LocalizedField key={part} label={w[part]} name={part} locales={c.locales} multiline maxLength={20000} value={report.draft?.[part]} />
        ))}
        {reasons.map((part) => (
          <LocalizedField key={part} label={w[part]} name={part} locales={c.locales} multiline maxLength={2000} value={report.draft?.[part]} help={w.reasonHelp} />
        ))}
      </FormDialog>

      <FormDialog
        open={open === "submit"}
        onClose={() => setOpen(null)}
        title={w.submit}
        intro={w.submitBody}
        confirm={w.submit}
        busyLabel={w.submitting}
        // Nobody left to decide a step: said with its reason.
        explain={(err) => {
          const reason = codeOf(err) === "no_assignee" ? detailsOf(err).reason : null;
          return typeof reason === "string" && Object.hasOwn(w.noAssignee, reason) ? w.noAssignee[reason as keyof typeof w.noAssignee] : c.explain(err);
        }}
        done={w.submitted}
        onSubmit={async (data) => {
          await c.write("/report/submit", "POST", { revision: report.revision, ...(data.acknowledgeWeakOnly ? { acknowledgeWeakOnly: true } : {}) });
        }}
      >
        {report.weakOnly && (
          <label className="flex items-start gap-3 text-sm">
            <input type="checkbox" name="acknowledgeWeakOnly" required className="mt-0.5 size-4 shrink-0 accent-accent" />
            {w.acknowledgeWeakOnly}
          </label>
        )}
      </FormDialog>

      <SigningDialog
        open={open === "approve"}
        onClose={() => setOpen(null)}
        title={w.approveTitle}
        signer={c.inLang(session.user.name)}
        subject={{ reference, fingerprint }}
        meaning={w.approveMeaning}
        confirm={w.approveConfirm}
        words={signature}
        explainError={c.explain}
        comment={{ label: w.comment }}
        done={w.approved}
        submit={sign("approve")}
      />
      <SigningDialog
        open={open === "return"}
        onClose={() => setOpen(null)}
        title={w.returnTitle}
        signer={c.inLang(session.user.name)}
        subject={{ reference, fingerprint }}
        meaning={w.returnMeaning}
        confirm={w.returnConfirm}
        words={signature}
        explainError={c.explain}
        comment={{ label: w.returnComment, required: true }}
        done={w.returned}
        submit={sign("return")}
      />

      <Dialog open={open === "pdf"} onClose={() => !pdfBusy && setOpen(null)} title={w.pdfTitle} locked={pdfBusy}>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void pdf(Object.fromEntries(new FormData(e.currentTarget)));
          }}
          className="flex flex-col gap-5"
        >
          {report.current?.status !== "approved" && <p className="text-sm text-muted">{w.pdfNotApproved}</p>}
          <Field label={w.pdfLanguage}>
            <select name="locale" defaultValue={c.locales.includes(c.lang) ? c.lang : c.defaultLocale} className={inputClass}>
              {c.locales.map((l) => (
                <option key={l} value={l}>
                  {languageName(l)}
                </option>
              ))}
            </select>
          </Field>
          {c.locales.length > 1 && (
            <Field label={w.pdfSecond} optional>
              <select name="second" defaultValue="" className={inputClass}>
                <option value="">{w.pdfNone}</option>
                {c.locales.map((l) => (
                  <option key={l} value={l}>
                    {languageName(l)}
                  </option>
                ))}
              </select>
            </Field>
          )}
          {pdfError && (
            <p role="alert" className="rounded-control border border-danger/40 bg-danger-soft px-3 py-2 text-sm text-danger">
              {pdfError}
            </p>
          )}
          <div className="flex justify-end">
            <Button type="submit" busy={pdfBusy}>
              {pdfBusy ? w.pdfMaking : w.pdfDownload}
            </Button>
          </div>
        </form>
      </Dialog>
    </Panel>
  );
}
