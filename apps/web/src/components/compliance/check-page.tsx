"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { FormDialog, localizedIn } from "@/components/actions/parts";
import { AttachmentsPanel } from "@/components/attachments/attachments-panel";
import { useSession } from "@/components/shell/session";
import { Button } from "@/components/ui/button";
import { CardNotice, useCardNotice } from "@/components/ui/card-notice";
import { Field, inputClass } from "@/components/ui/field";
import { Panel } from "@/components/ui/panel";
import { Pill } from "@/components/ui/pill";
import { RecordHeader } from "@/components/ui/record-header";
import { ErrorState, Skeleton } from "@/components/ui/states";
import { api, codeOf, statusOf } from "@/lib/api";
import type { AttachmentList } from "@/lib/attachments";
import { checkResults, compliancePath, RECORDED_LATER_MEANING, type Check, type Occurrence } from "@/lib/compliance";
import { dateTimeFormat, dayFormat, durationFormat, fill } from "@/lib/format";
import { pick, type Localized } from "@/lib/localized";
import { IncidentActions } from "@/components/actions/incident-actions";
import { LocalizedField } from "@/components/ui/localized-field";
import type { ActionsText } from "@/lib/actions";
import { CheckDialog } from "./check-dialog";
import { CheckState, PerformanceTags, useComplianceRefusal, type ComplianceText } from "./parts";
import { RecordLaterDrawer } from "./record-later";

const areaClass = "w-full rounded-control border border-line-strong bg-panel px-3 py-2 text-sm font-normal";
const resultTone = { done: "good", done_with_issues: "warn", not_done: "danger" } as const;

/**
 * One control check: its details and people, the occurrence now due with
 * "Record the result" for its performer or "Review and sign" for its
 * reviewer (with their password), and the signed history.
 */
export function CheckPage({ lang, t, a }: { lang: string; t: ComplianceText; a: ActionsText }) {
  const { id } = useParams<{ id: string }>();
  const session = useSession();
  const explain = useComplianceRefusal(t, lang);
  const cardNotice = useCardNotice();
  const inLang = (x: Localized | null | undefined) => pick(x, lang, session.tenant.defaultLocale);
  const day = dayFormat(lang);
  const when = dateTimeFormat(lang, session.tenant.timeZone, { dateStyle: "medium", timeStyle: "short" });
  const [loaded, setLoaded] = useState<Check | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [round, setRound] = useState(0);
  const [open, setOpen] = useState<"edit" | "end" | "remediation" | { perform: Occurrence } | { sign: Occurrence } | { recordLater: Occurrence } | null>(null);
  // The files the reviewer is shown in the sign dialog: the signature covers exactly these (security review 38).
  const [seen, setSeen] = useState<{ key: string; ids: string[] } | null>(null);
  const signingId = open && typeof open === "object" && "sign" in open ? open.sign.id : null;
  useEffect(() => {
    if (!signingId) return;
    let live = true;
    const key = `${signingId}-${round}`;
    api<AttachmentList>(`/attachments?recordType=control_check_occurrence&recordId=${signingId}`)
      .then((l) => live && setSeen({ key, ids: l.items.filter((a) => !a.removed).map((a) => a.id) }))
      .catch(() => live && setSeen({ key, ids: [] }));
    return () => {
      live = false;
    };
  }, [signingId, round]);
  const seenFiles = signingId && seen?.key === `${signingId}-${round}` ? seen.ids : null;

  useEffect(() => {
    let current = true;
    api<Check>(`/compliance/checks/${id}`).then(
      (c) => {
        if (!current) return;
        setLoaded(c);
        setProblem(null);
      },
      (err) => current && setProblem(statusOf(err) === 404 ? t.notFound : t.loadErrorOne),
    );
    return () => {
      current = false;
    };
  }, [id, round, t]);

  const back = (
    <p className="mt-6 text-sm">
      <Link href={compliancePath(lang)} className="text-accent-text hover:underline">
        {t.back}
      </Link>
    </p>
  );
  const c = loaded?.id === id ? loaded : null;
  if (problem) {
    return (
      <>
        <ErrorState onRetry={() => setRound((r) => r + 1)}>{problem}</ErrorState>
        {back}
      </>
    );
  }
  if (!c) return <Skeleton label={t.loading} rows={6} />;

  const done = (next: Check) => {
    setLoaded(next);
    setOpen(null);
  };
  // In the reader's language when the client uses it, else in its own.
  const noteLang = session.tenant.locales.includes(lang) ? lang : session.tenant.defaultLocale;
  const note = (text: unknown) => (String(text ?? "").trim() ? { [noteLang]: String(text).trim() } : null);
  const current = c.occurrences.find((o) => o.status !== "signed") ?? null;
  const history = c.occurrences.filter((o) => o.status === "signed");
  const manages = c.you.manages && c.active;
  const performing = open && typeof open === "object" && "perform" in open ? open.perform : null;
  const asked = open && typeof open === "object" && "sign" in open ? open.sign : null;
  const recording = open && typeof open === "object" && "recordLater" in open ? open.recordLater : null;
  // Offered where the check says it may be, while the window is open (decision 12); the API decides.
  const mayRecordLater = !!current?.mayRecordLater && c.recordLater.open;
  // As last read: once read again after a refusal, the dialog shows the new result.
  const signing = asked ? (c.occurrences.find((o) => o.id === asked.id) ?? asked) : null;

  return (
    <>
      <RecordHeader
        reference={c.reference}
        title={<bdi>{inLang(c.title)}</bdi>}
        status={<CheckState t={t} item={c} day={day} />}
        primary={
          current?.mayPerform ? (
            <Button aria-haspopup="dialog" onClick={() => setOpen({ perform: current })}>
              {current.status === "performed" ? t.perform.again : t.perform.button}
            </Button>
          ) : current?.maySign ? (
            <Button aria-haspopup="dialog" onClick={() => setOpen({ sign: current })}>
              {t.sign.button}
            </Button>
          ) : undefined
        }
        secondary={
          manages
            ? [
                <Button key="edit" variant="secondary" aria-haspopup="dialog" onClick={() => setOpen("edit")}>
                  {t.edit}
                </Button>,
              ]
            : []
        }
        more={manages ? [{ key: "end", label: t.end.button, onSelect: () => setOpen("end") }] : []}
        facts={[
          { label: t.col.every, value: fill(t.every, { months: durationFormat(lang)(c.frequencyMonths, "month") }) },
          { label: t.col.requirements, value: c.requirements.length ? <bdi dir="ltr">{c.requirements.join(t.listSeparator)}</bdi> : "–" },
          { label: t.col.next, value: day(c.nextDueOn) ?? "–" },
        ]}
      />
      <p className="mt-3 text-sm text-muted">
        {fill(t.people, { performer: inLang(c.performer.name), reviewer: inLang(c.reviewer.name) })}
      </p>
      {c.endedAt && (
        <p className="mt-3 rounded-control border border-line bg-sunken px-3 py-2 text-sm">
          {fill(t.end.fact, { date: when.format(new Date(c.endedAt)), reason: inLang(c.endedReason) })}
        </p>
      )}
      {inLang(c.description) && (
        <p dir="auto" className="mt-3 max-w-3xl text-sm break-words whitespace-pre-line">
          {inLang(c.description)}
        </p>
      )}

      <div className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] lg:items-start">
        <Panel title={t.current.title}>
          <div className="flex flex-col gap-2 p-4 text-sm">
            {!current ? (
              <p className="text-muted">{t.current.none}</p>
            ) : (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium">{fill(t.current.due, { date: day(current.dueOn) ?? "" })}</span>
                  {current.overdue && current.status === "open" ? <Pill tone="danger">{t.state.overdue}</Pill> : <Pill tone={current.status === "performed" ? "info" : "neutral"}>{t.state[current.status === "performed" ? "performed" : "open"]}</Pill>}
                </div>
                {current.result && <OccurrenceFacts t={t} o={current} inLang={inLang} when={when} day={day} />}
                {!current.mayPerform && !current.maySign && (
                  <p className="text-muted">
                    {current.status === "open"
                      ? fill(t.current.waitPerformer, { name: inLang(c.performer.name) })
                      : fill(t.current.waitReviewer, { name: inLang(c.reviewer.name) })}
                  </p>
                )}
                <div className="flex flex-wrap gap-2">
                  {current.mayPerform && (
                    <Button variant={current.status === "performed" ? "secondary" : "primary"} size="sm" aria-haspopup="dialog" onClick={() => setOpen({ perform: current })}>
                      {current.status === "performed" ? t.perform.again : t.perform.button}
                    </Button>
                  )}
                  {current.maySign && (
                    <Button size="sm" aria-haspopup="dialog" onClick={() => setOpen({ sign: current })}>
                      {t.sign.button}
                    </Button>
                  )}
                  {mayRecordLater && (
                    <Button variant="secondary" size="sm" aria-haspopup="dialog" onClick={() => setOpen({ recordLater: current })}>
                      {t.recordLater.button}
                    </Button>
                  )}
                </div>
                {/* Its evidence files: added by the performer or a compliance manager until it is signed. */}
                <AttachmentsPanel lang={lang} recordType="control_check_occurrence" recordId={current.id} bare />
                {current.result && current.needsRemediation && (
                  <section aria-label={t.remediation.title} className="mt-2 flex flex-col gap-2 rounded-control border border-line p-3">
                    <h4 className="text-meta font-medium text-muted">{t.remediation.title}</h4>
                    <p className="text-meta text-muted">{t.remediation.intro}</p>
                    {inLang(current.remediationNote) ? (
                      <p dir="auto" className="break-words whitespace-pre-line">
                        {inLang(current.remediationNote)}
                      </p>
                    ) : (
                      <p className="text-muted">{t.remediation.noNote}</p>
                    )}
                    {(current.mayPerform || c.you.manages) && (
                      <p>
                        <Button variant="secondary" size="sm" aria-haspopup="dialog" onClick={() => setOpen("remediation")}>
                          {current.remediationNote ? t.remediation.edit : t.remediation.write}
                        </Button>
                      </p>
                    )}
                  </section>
                )}
              </>
            )}
          </div>
        </Panel>

        {/* The actions raised from a result not done or done with issues (12.4.2.1): at least one before signing. */}
        {current?.result && current.needsRemediation && (
          <div className="lg:order-last lg:col-span-1">
            <IncidentActions
              lang={lang}
              t={a}
              incidentId={current.id}
              path={`/compliance/occurrences/${current.id}/actions`}
              title={t.remediation.actions}
              revision={1}
              staff={[]}
              onAdded={() => setRound((r) => r + 1)}
            />
          </div>
        )}

        <Panel title={t.history.title}>
          {history.length === 0 ? (
            <p className="p-4 text-sm text-muted">{t.history.none}</p>
          ) : (
            <ol className="divide-y divide-line">
              {history.map((o) => (
                <li key={o.id} className="flex flex-col gap-1.5 px-4 py-3 text-sm">
                  <span className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-medium">{fill(t.current.due, { date: day(o.dueOn) ?? "" })}</span>
                    <Pill tone="good">{t.state.signed}</Pill>
                  </span>
                  <OccurrenceFacts t={t} o={o} inLang={inLang} when={when} day={day} />
                  <AttachmentsPanel lang={lang} recordType="control_check_occurrence" recordId={o.id} bare />
                </li>
              ))}
            </ol>
          )}
        </Panel>
      </div>
      {back}

      {open === "edit" && <CheckDialog lang={lang} t={t} check={c} onClose={() => setOpen(null)} onSaved={done} />}

      <FormDialog
        open={!!performing}
        onClose={() => setOpen(null)}
        title={fill(t.perform.title, { reference: c.reference })}
        intro={t.perform.intro}
        confirm={t.save}
        busyLabel={t.saving}
        explain={explain}
        done={t.perform.recorded}
        onSubmit={async (data) => {
          if (!performing) return;
          done(
            await api<Check>(`/compliance/occurrences/${performing.id}/perform`, {
              method: "POST",
              body: { result: data.result, note: note(data.note), evidenceReference: String(data.evidenceReference ?? "").trim() || null },
            }),
          );
        }}
      >
        <CardNotice text={cardNotice} />
        <fieldset className="flex flex-col gap-1 text-sm">
          <legend className="mb-1 font-medium">{t.perform.result}</legend>
          {checkResults.map((r) => (
            <label key={r} className="flex min-h-9 items-center gap-2">
              <input type="radio" name="result" value={r} required defaultChecked={performing?.result === r} className="size-4 accent-accent" />
              {t.results[r]}
            </label>
          ))}
        </fieldset>
        <Field label={t.perform.note} optional>
          <textarea name="note" rows={3} maxLength={2000} dir="auto" defaultValue={inLang(performing?.note) ?? ""} className={areaClass} />
        </Field>
        <Field label={t.perform.evidence} help={t.perform.evidenceHelp} optional>
          <input name="evidenceReference" maxLength={500} dir="auto" defaultValue={performing?.evidenceReference ?? ""} className={inputClass} />
        </Field>
      </FormDialog>

      <FormDialog
        open={!!signing}
        onClose={() => setOpen(null)}
        title={fill(t.sign.title, { reference: c.reference })}
        intro={t.sign.intro}
        confirm={t.sign.button}
        busyLabel={t.saving}
        explain={explain}
        done={t.sign.signed}
        onSubmit={async (data, form) => {
          if (!signing) return;
          try {
            done(
              await api<Check>(`/compliance/occurrences/${signing.id}/sign`, {
                method: "POST",
                // The signature binds to the result the reviewer was shown.
                body: { password: data.password, reviewNote: note(data.reviewNote), performedAt: signing.performedAt, attachmentIds: seenFiles ?? [] },
              }),
            );
          } catch (err) {
            // Recorded again meanwhile: read it again, so the reviewer sees the new result before signing.
            if (codeOf(err) === "occurrence_changed") setRound((r) => r + 1);
            throw err;
          } finally {
            // A password is never left in a form, signed or refused.
            const box = form.elements.namedItem("password");
            if (box instanceof HTMLInputElement) box.value = "";
          }
        }}
      >
        {signing && <OccurrenceFacts t={t} o={signing} inLang={inLang} when={when} day={day} />}
        {/* One recorded later is signed with its own meaning, whose statement names both days (decision 12). */}
        {signing?.recordedLate && (
          <section aria-label={t.recordedLater.statementLabel} className="flex flex-col gap-1.5 rounded-control border border-line bg-sunken px-3 py-2 text-sm">
            <h3 className="text-meta font-medium text-muted">{t.recordedLater.statementLabel}</h3>
            <p className="break-words">
              {fill(t.recordedLater.statement, {
                performedOn: day(signing.performedOn) ?? "",
                recordedOn: day(signing.recordedOn) ?? "",
                evidenceReference: signing.evidenceReference ?? "",
              })}
            </p>
            <p className="text-meta text-muted">{fill(t.history.meaning, { meaning: t.meanings[RECORDED_LATER_MEANING] })}</p>
          </section>
        )}
        {signing && <AttachmentsPanel key={`${signing.id}-${round}`} lang={lang} recordType="control_check_occurrence" recordId={signing.id} bare readOnly />}
        <Field label={t.sign.note} optional>
          <textarea name="reviewNote" rows={2} maxLength={2000} dir="auto" className={areaClass} />
        </Field>
        <Field label={t.sign.password}>
          <input type="password" name="password" required autoComplete="current-password" dir="ltr" className={`${inputClass} sm:max-w-72`} />
        </Field>
      </FormDialog>

      {current && (
        <FormDialog
          open={open === "remediation"}
          onClose={() => setOpen(null)}
          title={t.remediation.title}
          intro={t.remediation.intro}
          confirm={t.save}
          busyLabel={t.saving}
          wide
          explain={explain}
          done={t.remediation.saved}
          onSubmit={async (data) => {
            await api(`/compliance/occurrences/${current.id}/remediation`, { method: "POST", body: { note: localizedIn(data.note) ?? {} } });
            setOpen(null);
            setRound((r) => r + 1);
          }}
        >
          <CardNotice text={cardNotice} />
          <LocalizedField
            label={t.remediation.note}
            name="note"
            locales={session.tenant.locales}
            required={session.tenant.defaultLocale}
            multiline
            maxLength={4000}
            value={current.remediationNote}
            help={t.remediation.noteHelp}
          />
        </FormDialog>
      )}

      <FormDialog
        open={open === "end"}
        onClose={() => setOpen(null)}
        title={t.end.button}
        intro={t.end.body}
        confirm={t.end.button}
        busyLabel={t.saving}
        danger
        explain={explain}
        done={t.end.ended}
        onSubmit={async (data) => {
          done(await api<Check>(`/compliance/checks/${c.id}/end`, { method: "POST", body: { reason: localizedIn({ [noteLang]: data.reason }) ?? {}, revision: c.revision } }));
        }}
      >
        <Field label={t.end.reason}>
          <textarea name="reason" required rows={3} maxLength={1000} dir="auto" className={areaClass} />
        </Field>
      </FormDialog>

      <RecordLaterDrawer lang={lang} t={t} check={c} occurrence={recording} onClose={() => setOpen(null)} onRecorded={done} />
    </>
  );
}

/** What was recorded, and who signed it. */
function OccurrenceFacts({
  t,
  o,
  inLang,
  when,
  day,
}: {
  t: ComplianceText;
  o: Occurrence;
  inLang: (x: Localized | null | undefined) => string;
  when: Intl.DateTimeFormat;
  day: (d: string | null | undefined) => string | null;
}) {
  const meaning = o.signature ? (t.meanings as Record<string, string>)[o.signature.meaning] : undefined;
  return (
    <div className="flex flex-col gap-1 text-sm">
      {o.result && (
        <span>
          <Pill tone={resultTone[o.result]}>{t.results[o.result]}</Pill>
        </span>
      )}
      <PerformanceTags t={t} p={o} day={day} />
      {o.recordedLate && inLang(o.lateReason) && (
        <div className="flex flex-col">
          <span className="text-meta font-medium text-muted">{t.recordLater.reason}</span>
          <p dir="auto" className="break-words whitespace-pre-line">
            {inLang(o.lateReason)}
          </p>
        </div>
      )}
      {inLang(o.note) && (
        <p dir="auto" className="break-words whitespace-pre-line">
          {inLang(o.note)}
        </p>
      )}
      {o.evidenceReference && (
        <p className="text-meta text-muted">
          {fill(t.history.evidence, { reference: o.evidenceReference })}
        </p>
      )}
      {o.performedBy && o.performedAt && (
        <p className="text-meta text-muted">
          {fill(o.recordedLate ? t.recordedLater.recordedBy : t.history.performed, { name: inLang(o.performedBy.name), date: when.format(new Date(o.performedAt)) })}
        </p>
      )}
      {o.reviewedBy && o.reviewedAt && (
        <p className="text-meta text-muted">{fill(t.history.signed, { name: inLang(o.reviewedBy.name), date: when.format(new Date(o.reviewedAt)) })}</p>
      )}
      {inLang(o.reviewNote) && (
        <p dir="auto" className="text-meta break-words whitespace-pre-line">
          {inLang(o.reviewNote)}
        </p>
      )}
      {meaning && <p className="text-meta text-muted">{fill(t.history.meaning, { meaning })}</p>}
      {o.signature && (
        <p className="text-meta text-muted">
          {t.history.fingerprint}{" "}
          <code dir="ltr" title={o.signature.contentHash} className="rounded-sm bg-sunken px-1">
            {o.signature.contentHash.slice(0, 16)}
          </code>
        </p>
      )}
    </div>
  );
}
