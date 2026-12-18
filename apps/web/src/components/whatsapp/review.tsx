"use client";

import Link from "next/link";
import { useEffect, useId, useState, type FormEvent } from "react";
import { useSession } from "@/components/shell/session";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, inputClass } from "@/components/ui/field";
import { PageHeader } from "@/components/ui/page-header";
import { Panel } from "@/components/ui/panel";
import { Pill } from "@/components/ui/pill";
import { ErrorState, Skeleton } from "@/components/ui/states";
import { textareaClass } from "@/components/incidents/types";
import { api, codeOf, statusOf } from "@/lib/api";
import { dateTimeFormat, fill } from "@/lib/format";
import { harmLevels, incidentTypes, type HarmLevel, type IncidentCategory, type IncidentType } from "@/lib/incidents";
import type { OrgUnit } from "@/lib/identity";
import { pick } from "@/lib/localized";
import { unitOptions } from "@/lib/org-units";
import { momentOf, wallClock } from "@/lib/time-zone";
import { audioPath, LOW_CONFIDENCE, type ReadField, type WhatsAppReport } from "@/lib/whatsapp";
import type { Dictionary } from "@/i18n/dictionaries";

type Text = Dictionary["whatsapp"]["review"];
type IncidentText = Dictionary["incidents"];

/** A field the AI was not sure of, or did not read at all. */
const unsure = (field: ReadField<unknown> | undefined) => !field || field.value === null || field.confidence < LOW_CONFIDENCE;

/**
 * One WhatsApp report, for the reviewer (docs/specs/whatsapp-reporting.md,
 * "Review"): what was sent, with voice notes to listen to and their
 * transcripts; the report as the AI read it, every field to check and
 * correct; and confirming it as an incident, or rejecting it with a reason
 * the sender is told.
 */
export function WhatsAppReview({ lang, id, t, inc }: { lang: string; id: string; t: Text; inc: IncidentText }) {
  const session = useSession();
  const zone = session.tenant.timeZone;
  const [report, setReport] = useState<WhatsAppReport | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [round, setRound] = useState(0);
  const [categories, setCategories] = useState<IncidentCategory[]>([]);
  const [units, setUnits] = useState<OrgUnit[]>([]);
  const [rejecting, setRejecting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [type, setType] = useState<IncidentType | "">("");
  const [harm, setHarm] = useState<HarmLevel | "">("");
  const errorId = useId();
  const when = dateTimeFormat(lang, zone, { dateStyle: "medium", timeStyle: "short" });
  const inLang = (text: OrgUnit["name"]) => pick(text, lang, session.tenant.defaultLocale);

  useEffect(() => {
    let current = true;
    api<WhatsAppReport>(`/whatsapp/reports/${encodeURIComponent(id)}`).then(
      (x) => {
        if (!current) return;
        setReport(x);
        setProblem(null);
        setType(x.extraction?.type.value ?? "");
        setHarm(x.extraction?.harmLevelSuggestion.value ?? "");
      },
      (err) => current && setProblem(statusOf(err) === 404 ? t.errors.notFound : t.errors.generic),
    );
    return () => {
      current = false;
    };
  }, [id, round, t]);

  useEffect(() => {
    api<IncidentCategory[]>("/incident-categories").then(setCategories, () => setCategories([]));
    api<OrgUnit[]>("/org-units").then(setUnits, () => setUnits([]));
  }, []);

  const explain = (err: unknown) => {
    const code = codeOf(err);
    if (code === "report_not_pending" || code === "reporter_not_active") return t.errors[code];
    if (statusOf(err) === 400) return t.errors.invalid;
    if (statusOf(err) === 404) return t.errors.notFound;
    return t.errors.generic;
  };

  async function confirm(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!report) return;
    const data = new FormData(e.currentTarget);
    const occurred = momentOf(String(data.get("occurredAt") ?? ""), zone);
    if (!occurred) return setError(t.errors.invalid);
    setBusy(true);
    setError(null);
    try {
      await api(`/whatsapp/reports/${encodeURIComponent(report.id)}/confirm`, {
        method: "POST",
        body: {
          type,
          categoryId: data.get("categoryId"),
          orgUnitId: data.get("orgUnitId"),
          occurredAt: occurred.toISOString(),
          description: String(data.get("description") ?? "").trim(),
          immediateAction: String(data.get("immediateAction") ?? "").trim() || null,
          harmLevel: type === "incident" ? harm : "none",
        },
      });
      setRound((r) => r + 1);
    } catch (err) {
      setError(explain(err));
    }
    setBusy(false);
  }

  async function reject(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!report) return;
    const reason = String(new FormData(e.currentTarget).get("reason") ?? "").trim();
    if (!reason) return;
    setBusy(true);
    setError(null);
    try {
      await api(`/whatsapp/reports/${encodeURIComponent(report.id)}/reject`, { method: "POST", body: { reason } });
      setRejecting(false);
      setRound((r) => r + 1);
    } catch (err) {
      setError(explain(err));
    }
    setBusy(false);
  }

  const back = (
    <Link href={`/${lang}/incidents/whatsapp`} className="text-sm text-accent-text hover:underline">
      {t.back}
    </Link>
  );

  if (problem)
    return (
      <>
        {back}
        <div className="mt-4">
          <ErrorState onRetry={() => setRound((r) => r + 1)}>{problem}</ErrorState>
        </div>
      </>
    );
  if (!report) return <Skeleton label={t.loading} />;

  const x = report.extraction;
  const categoryOf = categories.find((c) => c.code === x?.categoryCode.value)?.id ?? "";
  const unitOf = units.some((u) => u.id === x?.orgUnitId.value && u.active) ? (x?.orgUnitId.value ?? "") : "";
  const occurredMoment = x?.occurredAt.value ? new Date(x.occurredAt.value) : null;
  const occurredWall = wallClock(occurredMoment && !Number.isNaN(occurredMoment.getTime()) ? occurredMoment : new Date(report.createdAt), zone);
  const pending = report.status === "pending_review";

  /** What the AI rests a field on, and a mark when it was unsure: said under the field. */
  const read = (field: ReadField<unknown> | undefined): string | undefined => {
    if (!x) return undefined;
    const parts = [unsure(field) ? t.checkThis : null, field?.evidence ? fill(t.evidence, { text: field.evidence }) : null];
    return parts.filter(Boolean).join(". ") || undefined;
  };

  return (
    <>
      {back}
      <div className="mt-3">
        <PageHeader
          title={
            <>
              {t.title.split("{code}").map((part, index) => (
                <span key={index}>
                  {index > 0 && (
                    <bdi dir="ltr" className="font-mono">
                      {report.code}
                    </bdi>
                  )}
                  {part}
                </span>
              ))}
            </>
          }
          description={
            report.anonymous
              ? t.anonymous
              : report.reporter && `${t.from}: ${pick(report.reporter.name, lang, session.tenant.defaultLocale)}`
          }
        />
      </div>

      {report.status === "confirmed" && report.incident && (
        <p role="status" className="mt-4 flex flex-wrap items-center gap-3 rounded-panel border border-good/40 bg-good-soft px-4 py-3 text-sm">
          <span>{fill(t.confirmed, { reference: report.incident.reference })}</span>
          <Link href={`/${lang}/incidents/${report.incident.id}`} className="font-medium text-accent-text hover:underline">
            {t.openIncident}
          </Link>
        </p>
      )}
      {report.status === "rejected" && (
        <p role="status" dir="auto" className="mt-4 rounded-panel border border-line bg-panel px-4 py-3 text-sm">
          {fill(t.rejected, { reason: report.rejectReason ?? "" })}
        </p>
      )}
      {report.status === "collecting" && <p className="mt-4 rounded-panel border border-info/40 bg-info-soft px-4 py-3 text-sm">{t.collecting}</p>}
      {report.purged && <p className="mt-4 text-sm text-muted">{t.purged}</p>}

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <Panel title={t.conversation}>
          <ol className="flex flex-col gap-3 p-4 text-sm">
            {report.messages.map((m) => (
              <li key={m.id} className="rounded-panel border border-line p-3">
                <p className="mb-1 text-meta text-muted">{when.format(new Date(m.sentAt))}</p>
                {m.kind === "text" && (
                  <p dir="auto" className="whitespace-pre-line">
                    {m.body}
                  </p>
                )}
                {m.kind === "audio" && (
                  <div className="flex flex-col gap-2">
                    <p className="font-medium">{t.voiceNote}</p>
                    {m.hasAudio ? (
                      // Played on demand only: each time it is fetched is audited.
                      <audio controls preload="none" src={audioPath(report.id, m.id)} className="w-full" />
                    ) : (
                      <p className="text-muted">{t.noAudio}</p>
                    )}
                    <p className="text-meta text-muted">{t.transcript}</p>
                    {m.transcript ? (
                      <p dir="auto" className="whitespace-pre-line">
                        {m.transcript}
                      </p>
                    ) : (
                      <p className="text-muted">{t.noTranscript}</p>
                    )}
                  </div>
                )}
                {m.kind === "other" && <p className="text-muted">{t.other}</p>}
              </li>
            ))}
          </ol>
        </Panel>

        <Panel title={t.aiTitle}>
          <div className="flex flex-col gap-4 p-4 text-sm">
            {x ? (
              <>
                <p className="text-muted">{t.aiHelp}</p>
                {x.summaryEnglish && (
                  <p>
                    <span className="block text-meta text-muted">{t.summary}</span>
                    <span dir="ltr">{x.summaryEnglish}</span>
                  </p>
                )}
              </>
            ) : (
              report.extractionFailed && <p className="text-warn">{t.aiFailed}</p>
            )}
            {x?.mayIdentifyPatient && (
              <p role="note" className="rounded-panel border border-warn/40 bg-warn-soft px-3 py-2 font-medium">
                {t.mayIdentifyPatient}
              </p>
            )}

            {pending && (
              <form onSubmit={confirm} className="flex flex-col gap-4">
                <fieldset>
                  <legend className="mb-1.5 text-sm font-medium">{inc.form.type}</legend>
                  <div className="flex flex-wrap gap-3">
                    {incidentTypes.map((option) => (
                      <label key={option} className="flex items-center gap-2">
                        <input type="radio" name="type" value={option} required checked={type === option} onChange={() => setType(option)} className="accent-accent" />
                        {inc.type[option]}
                      </label>
                    ))}
                  </div>
                  {read(x?.type) && <p dir="auto" className="mt-1.5 text-meta text-muted">{read(x?.type)}</p>}
                </fieldset>

                <Field label={inc.form.category} help={read(x?.categoryCode)}>
                  <select key={`c${categoryOf}`} name="categoryId" required defaultValue={categoryOf} className={inputClass}>
                    <option value="" disabled>
                      {inc.form.choose}
                    </option>
                    {categories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {inLang(c.name)}
                      </option>
                    ))}
                  </select>
                </Field>

                <Field label={inc.form.where} help={read(x?.orgUnitId)}>
                  <select key={`u${unitOf}`} name="orgUnitId" required defaultValue={unitOf} className={inputClass}>
                    <option value="" disabled>
                      {inc.form.choose}
                    </option>
                    {unitOptions(units, (u) => inLang(u.name)).map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.label}
                      </option>
                    ))}
                  </select>
                </Field>

                <Field label={inc.form.occurredAt} help={read(x?.occurredAt)}>
                  <input
                    type="datetime-local"
                    name="occurredAt"
                    required
                    dir="ltr"
                    min="1900-01-01T00:00"
                    max={wallClock(new Date(), zone)}
                    defaultValue={occurredWall}
                    className={`${inputClass} sm:max-w-xs`}
                  />
                </Field>

                <Field label={inc.form.description} help={read(x?.description)}>
                  <textarea name="description" required rows={5} maxLength={5000} dir="auto" defaultValue={x?.description.value ?? ""} className={textareaClass} />
                </Field>

                <Field label={inc.form.immediateAction} help={read(x?.immediateAction)}>
                  <textarea name="immediateAction" rows={2} maxLength={2000} dir="auto" defaultValue={x?.immediateAction.value ?? ""} className={textareaClass} />
                </Field>

                {type === "incident" && (
                  <Field label={inc.form.harmLevel} help={read(x?.harmLevelSuggestion)}>
                    <select name="harmLevel" required value={harm} onChange={(e) => setHarm(e.target.value as HarmLevel)} className={inputClass}>
                      <option value="" disabled>
                        {inc.form.choose}
                      </option>
                      {harmLevels.map((level) => (
                        <option key={level} value={level}>
                          {inc.harm[level]}
                        </option>
                      ))}
                    </select>
                  </Field>
                )}

                <p className="text-muted">{t.confirmHelp}</p>
                {error && !rejecting && (
                  <p role="alert" id={errorId} className="text-danger">
                    {error}
                  </p>
                )}
                <div className="flex flex-wrap gap-2">
                  <Button type="submit" disabled={busy}>
                    {t.confirm}
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    aria-haspopup="dialog"
                    disabled={busy}
                    onClick={() => {
                      setError(null);
                      setRejecting(true);
                    }}
                  >
                    {t.reject}
                  </Button>
                </div>
              </form>
            )}
          </div>
        </Panel>
      </div>

      <Dialog open={rejecting} onClose={() => setRejecting(false)} locked={busy} title={t.rejectTitle}>
        <form onSubmit={reject} className="flex flex-col gap-3">
          <Field label={t.rejectReason} invalid={!!error} describedBy={error ? errorId : undefined}>
            <textarea name="reason" required rows={3} maxLength={1000} dir="auto" className={textareaClass} />
          </Field>
          {error && (
            <p role="alert" id={errorId} className="text-sm text-danger">
              {error}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" variant="danger" disabled={busy}>
              {t.rejectSubmit}
            </Button>
            <Button type="button" variant="quiet" disabled={busy} onClick={() => setRejecting(false)}>
              {t.cancel}
            </Button>
          </div>
        </form>
      </Dialog>
    </>
  );
}
