"use client";

import { Plus } from "lucide-react";
import { useEffect, useState } from "react";
import { FormDialog } from "@/components/actions/parts";
import { useSession } from "@/components/shell/session";
import { Button } from "@/components/ui/button";
import { CardNotice, useCardNotice } from "@/components/ui/card-notice";
import { Field, inputClass } from "@/components/ui/field";
import { Panel } from "@/components/ui/panel";
import { Pill } from "@/components/ui/pill";
import { api, codeOf, statusOf } from "@/lib/api";
import { dateTimeFormat, fill } from "@/lib/format";
import { pick, type Localized } from "@/lib/localized";
import { momentOf, wallClock } from "@/lib/time-zone";
import type { IncidentsText } from "./types";

const recipientTypes = ["card_brand", "acquirer", "customer_bank", "regulator", "data_protection_authority", "other"] as const;
const methods = ["email", "portal", "phone", "letter", "other"] as const;
type RecipientType = (typeof recipientTypes)[number];
type Method = (typeof methods)[number];

type Notice = {
  id: string;
  recipientType: RecipientType;
  name: string;
  dueHours: number | null;
  dueAt: string;
  status: "pending" | "sent" | "not_required";
  sentAt: string | null;
  sentBy: { id: string; name: Localized | null } | null;
  method: Method | null;
  theirReference: string | null;
  notRequiredReason: string | null;
  note: string | null;
  suggested: boolean;
  overdue: boolean;
  revision: number;
};
type NoticeLog = { suspectedAt: string; mayKeep: boolean; items: Notice[] };

const areaClass = "w-full rounded-control border border-line-strong bg-panel px-3 py-2 text-sm font-normal";
const statusTone = { pending: "neutral", sent: "good", not_required: "neutral" } as const;

/**
 * The incident's external notifications (docs/specs/incident-notifications.md,
 * PCI DSS 12.10.1): when it was suspected, who must be told by when, and
 * when each was told, how, and under which reference. Times are on the
 * organization's clock. Kept by those who triage it; read by its handlers.
 * Nothing is drawn for a reader the API does not answer.
 */
export function IncidentNotices({ lang, t, incidentId }: { lang: string; t: IncidentsText; incidentId: string }) {
  const session = useSession();
  const cardNotice = useCardNotice();
  const w = t.notices;
  const zone = session.tenant.timeZone;
  const when = dateTimeFormat(lang, zone, { dateStyle: "medium", timeStyle: "short" });
  const inLang = (x: Localized | null | undefined) => pick(x, lang, session.tenant.defaultLocale);
  const [log, setLog] = useState<{ key: string; data: NoticeLog } | null>(null);
  const [failed, setFailed] = useState<{ key: string; hidden: boolean } | null>(null);
  const [round, setRound] = useState(0);
  const [open, setOpen] = useState<"clock" | "add" | { sent: Notice } | { notRequired: Notice } | { edit: Notice } | null>(null);
  const key = `${incidentId}:${round}`;

  useEffect(() => {
    let current = true;
    api<NoticeLog>(`/incidents/${incidentId}/notices`).then(
      (data) => current && setLog({ key, data }),
      (err) => current && setFailed({ key, hidden: statusOf(err) === 404 || statusOf(err) === 403 }),
    );
    return () => {
      current = false;
    };
  }, [incidentId, key]);

  const explain = (err: unknown) => {
    const code = codeOf(err);
    const e = w.errors as Record<string, string>;
    if (code && Object.hasOwn(e, code)) return e[code];
    const status = statusOf(err);
    if (status === 409) setRound((r) => r + 1);
    if (status === 401) return w.errors.signedOut;
    if (status === 404) return w.errors.notFound;
    if (status === 403) return w.errors.missing_permission;
    return status === 400 ? w.errors.invalid : w.errors.generic;
  };
  // A moment typed on the organization's clock, as the API takes it.
  const iso = (wall: unknown) => momentOf(String(wall ?? ""), zone)?.toISOString() ?? "";
  const now = wallClock(new Date(), zone);
  const changed = () => {
    setOpen(null);
    setRound((r) => r + 1);
  };

  const failedHere = failed?.key === key ? failed : null;
  if (failedHere?.hidden) return null;
  const data = log?.data ?? null;
  const keep = !!data?.mayKeep;
  const target = open && typeof open === "object" ? Object.values(open)[0] : null;

  const patch = async (n: Notice, body: object) =>
    api(`/incidents/${incidentId}/notices/${n.id}`, { method: "PATCH", body: { revision: n.revision, ...body } });

  return (
    <Panel
      title={w.title}
      actions={
        keep && (
          <Button variant="secondary" size="sm" aria-haspopup="dialog" onClick={() => setOpen("add")}>
            <Plus className="size-4" aria-hidden />
            {w.add}
          </Button>
        )
      }
    >
      <div className="flex flex-col gap-3 p-4 text-sm">
        <p className="text-meta text-muted">{w.intro}</p>
        {failedHere ? (
          <div className="flex flex-wrap items-center gap-2">
            <p role="alert" className="text-danger">
              {w.loadError}
            </p>
            <Button variant="secondary" size="sm" onClick={() => setRound((r) => r + 1)}>
              {w.retry}
            </Button>
          </div>
        ) : !data ? (
          <p role="status" className="text-muted">
            {w.loading}
          </p>
        ) : (
          <>
            <div className="flex flex-wrap items-baseline justify-between gap-2 rounded-control border border-line bg-sunken px-3 py-2">
              <span>
                <span className="font-medium">{w.clock}:</span> {when.format(new Date(data.suspectedAt))}
                <span className="block text-meta text-muted">{w.clockHelp}</span>
              </span>
              {keep && (
                <Button variant="quiet" size="sm" aria-haspopup="dialog" onClick={() => setOpen("clock")}>
                  {w.changeClock}
                </Button>
              )}
            </div>
            {data.items.length === 0 ? (
              <p className="text-muted">{w.none}</p>
            ) : (
              <ul className="flex flex-col divide-y divide-line">
                {data.items.map((n) => (
                  <li key={n.id} className="flex flex-col gap-1 py-2.5">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <span>
                        <bdi className="font-medium">{n.name}</bdi>
                        <span className="text-meta text-muted"> · {w.types[n.recipientType]}</span>
                      </span>
                      <span className="flex flex-wrap gap-1.5">
                        {n.suggested && n.status === "pending" && <Pill tone="info">{w.suggested}</Pill>}
                        {n.overdue ? <Pill tone="danger">{w.overdue}</Pill> : <Pill tone={statusTone[n.status]}>{w.status[n.status]}</Pill>}
                      </span>
                    </div>
                    {n.status === "pending" && <p className="text-meta">{fill(w.due, { time: when.format(new Date(n.dueAt)) })}</p>}
                    {n.status === "sent" && n.sentAt && (
                      <p className="text-meta text-muted">
                        {fill(w.sentFact, { time: when.format(new Date(n.sentAt)), name: inLang(n.sentBy?.name) || "–", method: n.method ? w.methods[n.method] : "–" })}
                        {n.theirReference && (
                          <>
                            {" · "}
                            {fill(w.theirReference, { reference: n.theirReference })}
                          </>
                        )}
                      </p>
                    )}
                    {n.status === "not_required" && n.notRequiredReason && (
                      <p className="text-meta text-muted">
                        {fill(w.notRequiredFact, { reason: n.notRequiredReason })}
                      </p>
                    )}
                    {n.note && (
                      <p dir="auto" className="text-meta break-words whitespace-pre-line">
                        {n.note}
                      </p>
                    )}
                    {keep && n.status === "pending" && (
                      <div className="flex flex-wrap gap-2">
                        <Button size="sm" aria-haspopup="dialog" onClick={() => setOpen({ sent: n })}>
                          {w.markSent}
                        </Button>
                        <Button variant="secondary" size="sm" aria-haspopup="dialog" onClick={() => setOpen({ notRequired: n })}>
                          {w.notRequired}
                        </Button>
                        <Button variant="quiet" size="sm" aria-haspopup="dialog" onClick={() => setOpen({ edit: n })}>
                          {w.edit}
                        </Button>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </div>

      <FormDialog
        open={open === "clock"}
        onClose={() => setOpen(null)}
        title={w.clockTitle}
        intro={w.clockBody}
        confirm={w.save}
        busyLabel={w.saving}
        explain={explain}
        done={w.clockSaved}
        onSubmit={async (d) => {
          await api(`/incidents/${incidentId}/notices/clock`, { method: "PUT", body: { suspectedAt: iso(d.suspectedAt) } });
          changed();
        }}
      >
        <Field label={w.clock} help={w.clockHelp}>
          <input type="datetime-local" name="suspectedAt" required max={now} defaultValue={data ? wallClock(new Date(data.suspectedAt), zone) : now} dir="ltr" className={`${inputClass} sm:max-w-72`} />
        </Field>
      </FormDialog>

      <FormDialog
        open={open === "add"}
        onClose={() => setOpen(null)}
        title={w.addTitle}
        confirm={w.add}
        busyLabel={w.saving}
        explain={explain}
        done={w.added}
        onSubmit={async (d) => {
          await api(`/incidents/${incidentId}/notices`, {
            method: "POST",
            body: { recipientType: d.recipientType, name: String(d.name).trim(), dueHours: Number(d.dueHours), note: String(d.note ?? "").trim() || null },
          });
          changed();
        }}
      >
        <CardNotice text={cardNotice} />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={w.recipientType}>
            <select name="recipientType" required defaultValue="customer_bank" className={inputClass}>
              {recipientTypes.map((r) => (
                <option key={r} value={r}>
                  {w.types[r]}
                </option>
              ))}
            </select>
          </Field>
          <Field label={w.name} help={w.nameHelp}>
            <input name="name" required maxLength={200} dir="auto" className={inputClass} />
          </Field>
        </div>
        <Field label={w.dueHours}>
          <input type="number" name="dueHours" required min={0} max={8760} defaultValue={24} dir="ltr" className={`${inputClass} max-w-32`} />
        </Field>
        <Field label={w.note} help={w.noteHelp} optional>
          <textarea name="note" rows={2} maxLength={2000} dir="auto" className={areaClass} />
        </Field>
      </FormDialog>

      <FormDialog
        open={!!(open && typeof open === "object" && "sent" in open)}
        onClose={() => setOpen(null)}
        title={fill(w.markSentTitle, { name: target?.name ?? "" })}
        confirm={w.markSent}
        busyLabel={w.saving}
        explain={explain}
        done={w.markedSent}
        onSubmit={async (d) => {
          if (!target) return;
          await patch(target, { sent: { at: iso(d.sentAt), method: d.method, theirReference: String(d.theirReference ?? "").trim() || null } });
          changed();
        }}
      >
        <CardNotice text={cardNotice} />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={w.sentAt}>
            <input type="datetime-local" name="sentAt" required max={now} defaultValue={now} dir="ltr" className={inputClass} />
          </Field>
          <Field label={w.method}>
            <select name="method" required defaultValue="email" className={inputClass}>
              {methods.map((m) => (
                <option key={m} value={m}>
                  {w.methods[m]}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <Field label={w.theirReferenceLabel} help={w.theirReferenceHelp} optional>
          <input name="theirReference" maxLength={200} dir="auto" className={inputClass} />
        </Field>
      </FormDialog>

      <FormDialog
        open={!!(open && typeof open === "object" && "notRequired" in open)}
        onClose={() => setOpen(null)}
        title={fill(w.notRequiredTitle, { name: target?.name ?? "" })}
        intro={w.notRequiredBody}
        confirm={w.notRequired}
        busyLabel={w.saving}
        explain={explain}
        done={w.markedNotRequired}
        onSubmit={async (d) => {
          if (!target) return;
          await patch(target, { notRequired: { reason: String(d.reason ?? "").trim() } });
          changed();
        }}
      >
        <Field label={w.reason}>
          <textarea name="reason" required rows={3} maxLength={1000} dir="auto" className={areaClass} />
        </Field>
      </FormDialog>

      <FormDialog
        open={!!(open && typeof open === "object" && "edit" in open)}
        onClose={() => setOpen(null)}
        title={fill(w.editTitle, { name: target?.name ?? "" })}
        confirm={w.save}
        busyLabel={w.saving}
        explain={explain}
        done={w.saved}
        onSubmit={async (d) => {
          if (!target) return;
          const due = iso(d.dueAt);
          await patch(target, {
            name: String(d.name).trim(),
            note: String(d.note ?? "").trim() || null,
            // Only a time changed by hand stops following the suspicion time.
            ...(due && due !== new Date(target.dueAt).toISOString() && String(d.dueAt) !== wallClock(new Date(target.dueAt), zone) ? { dueAt: due } : {}),
          });
          changed();
        }}
      >
        <CardNotice text={cardNotice} />
        <Field label={w.name}>
          <input name="name" required maxLength={200} dir="auto" defaultValue={target?.name ?? ""} className={inputClass} />
        </Field>
        <Field label={w.dueAt} help={w.dueAtHelp}>
          <input type="datetime-local" name="dueAt" required defaultValue={target ? wallClock(new Date(target.dueAt), zone) : ""} dir="ltr" className={`${inputClass} sm:max-w-72`} />
        </Field>
        <Field label={w.note} help={w.noteHelp} optional>
          <textarea name="note" rows={2} maxLength={2000} dir="auto" defaultValue={target?.note ?? ""} className={areaClass} />
        </Field>
      </FormDialog>
    </Panel>
  );
}
