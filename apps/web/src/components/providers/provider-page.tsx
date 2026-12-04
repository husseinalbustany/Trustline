"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { FormDialog, useExplain } from "@/components/actions/parts";
import { useSession } from "@/components/shell/session";
import { Button } from "@/components/ui/button";
import { CardNotice, useCardNotice } from "@/components/ui/card-notice";
import { Field, inputClass } from "@/components/ui/field";
import { Panel } from "@/components/ui/panel";
import { Pill } from "@/components/ui/pill";
import { RecordHeader } from "@/components/ui/record-header";
import { ErrorState, Skeleton } from "@/components/ui/states";
import { api, statusOf } from "@/lib/api";
import { dateTimeFormat, dayFormat, fill } from "@/lib/format";
import { pick, type Localized } from "@/lib/localized";
import { todayIn } from "@/lib/policies";
import {
  pciRequirements,
  providersPath,
  responsibilities,
  reviewOutcomes,
  type PciRequirement,
  type Provider,
  type Responsibility,
} from "@/lib/providers";
import { AttachmentsPanel } from "@/components/attachments/attachments-panel";
import { ProviderDialog } from "./provider-dialog";
import { providerRights, StandingPills, statusTone, type ProvidersText } from "./parts";

const areaClass = "w-full rounded-control border border-line-strong bg-panel px-3 py-2 text-sm font-normal";
const yearAfter = (day: string) => {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCFullYear(d.getUTCFullYear() + 1);
  return d.toISOString().slice(0, 10);
};
const responsibilityTone: Record<Responsibility, "info" | "good" | "warn" | "neutral"> = {
  provider: "info",
  client: "good",
  shared: "warn",
  not_applicable: "neutral",
};

/**
 * One provider (spec 3–5): its facts and standing, the responsibility
 * matrix for the twelve PCI DSS requirements, and its reviews. Those who
 * manage providers edit it, record the yearly review, and end it.
 */
export function ProviderPage({ lang, t }: { lang: string; t: ProvidersText }) {
  const { id } = useParams<{ id: string }>();
  // Its owner may read it without the right to view the register (contract: owner access).
  const session = useSession();
  const rights = providerRights(session);
  const explain = useExplain(t.errors);
  const cardNotice = useCardNotice();
  const inLang = (x: Localized | null | undefined) => pick(x, lang, session.tenant.defaultLocale);
  const day = dayFormat(lang);
  const today = todayIn(session.tenant.timeZone);
  const [loaded, setLoaded] = useState<Provider | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [round, setRound] = useState(0);
  const [open, setOpen] = useState<"edit" | "review" | "end" | "matrix" | null>(null);
  const [newAoc, setNewAoc] = useState(false);
  const [aocDate, setAocDate] = useState("");

  useEffect(() => {
    let current = true;
    api<Provider>(`/providers/${id}`).then(
      (p) => {
        if (!current) return;
        setLoaded(p);
        setProblem(null);
      },
      (err) => current && setProblem(statusOf(err) === 404 ? t.notFound : statusOf(err) === 403 ? t.noAccess : t.loadErrorOne),
    );
    return () => {
      current = false;
    };
  }, [id, round, t]);

  const back = (
    <p className="mt-6 text-sm">
      <Link href={providersPath(lang)} className="text-accent-text hover:underline">
        {t.back}
      </Link>
    </p>
  );
  const p = loaded?.id === id ? loaded : null;
  if (problem) {
    return (
      <>
        <ErrorState onRetry={() => setRound((n) => n + 1)}>{problem}</ErrorState>
        {back}
      </>
    );
  }
  if (!p) return <Skeleton label={t.loading} rows={6} />;

  const f = t.fields;
  const changed = () => {
    setOpen(null);
    setRound((n) => n + 1);
  };
  // A refusal because someone changed it meanwhile: read it again, then say so.
  const write = async (path: string, method: string, body: object) => {
    try {
      await api(`/providers/${p.id}${path}`, { method, body: { ...body, revision: p.revision } });
    } catch (err) {
      if (statusOf(err) === 409) setRound((n) => n + 1);
      throw err;
    }
  };
  const live = p.status !== "ended";
  // A note in one box is kept in the reader's language when the client uses it, else in its own.
  const noteLang = session.tenant.locales.includes(lang) ? lang : session.tenant.defaultLocale;
  const may = rights.manage && live;
  const lines = new Map(p.responsibilities.map((l) => [l.requirement, l]));
  const when = dateTimeFormat(lang, session.tenant.timeZone, { dateStyle: "medium" });

  return (
    <>
      <RecordHeader
        reference={p.reference}
        title={<bdi>{inLang(p.name)}</bdi>}
        status={
          <span className="flex flex-wrap gap-1.5">
            <Pill tone={statusTone[p.status]}>{t.status[p.status]}</Pill>
            <StandingPills t={t} item={p} today={today} day={day} calm />
          </span>
        }
        primary={
          may && (
            <Button aria-haspopup="dialog" onClick={() => setOpen("review")}>
              {t.reviews.add}
            </Button>
          )
        }
        secondary={
          may
            ? [
                <Button key="edit" variant="secondary" aria-haspopup="dialog" onClick={() => setOpen("edit")}>
                  {t.edit}
                </Button>,
              ]
            : []
        }
        more={may ? [{ key: "end", label: t.end.button, onSelect: () => setOpen("end") }] : []}
        facts={[
          { label: f.relation, value: t.relation[p.accountData] },
          { label: f.owner, value: p.owner ? <bdi>{inLang(p.owner.name)}</bdi> : t.none },
          { label: f.compliance, value: t.compliance[p.compliance] },
          { label: f.nextReviewOn, value: day(p.nextReviewOn) ?? t.none },
        ]}
      />

      {p.ended && (
        <p className="mt-4 rounded-control border border-line bg-sunken px-3 py-2 text-sm">
          {fill(t.end.endedFact, { date: day(p.ended?.on) ?? "", reason: inLang(p.ended?.reason) })}
        </p>
      )}

      <div className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] lg:items-start">
        <div className="flex min-w-0 flex-col gap-6">
          <Panel title={t.sections.details}>
            <dl className="grid gap-x-6 gap-y-3 p-4 text-sm sm:grid-cols-2">
              <div className="sm:col-span-2">
                <dt className="text-meta text-muted">{f.services}</dt>
                <dd dir="auto" className="break-words whitespace-pre-line">{inLang(p.services) || t.none}</dd>
              </div>
              <div>
                <dt className="text-meta text-muted">{f.dueDiligenceOn}</dt>
                <dd>{day(p.dueDiligenceOn) ?? t.none}</dd>
              </div>
              <div>
                <dt className="text-meta text-muted">{f.agreement}</dt>
                <dd>
                  {p.writtenAcknowledgement ? f.yes : f.no}
                  {p.writtenAcknowledgement && p.agreementSignedOn && <> · {day(p.agreementSignedOn)}</>}
                  {p.writtenAcknowledgement && p.agreementReference && (
                    <>
                      {" · "}
                      <bdi dir="ltr">{p.agreementReference}</bdi>
                    </>
                  )}
                </dd>
              </div>
              {inLang(p.dueDiligenceNote) && (
                <div className="sm:col-span-2">
                  <dt className="text-meta text-muted">{f.dueDiligenceNote}</dt>
                  <dd dir="auto" className="break-words whitespace-pre-line">{inLang(p.dueDiligenceNote)}</dd>
                </div>
              )}
              {p.compliance === "aoc" && (
                <>
                  <div>
                    <dt className="text-meta text-muted">{f.aocDate}</dt>
                    <dd>{day(p.aocDate) ?? t.none}</dd>
                  </div>
                  <div>
                    <dt className="text-meta text-muted">{f.aocExpiresOn}</dt>
                    <dd>{day(p.aocExpiresOn) ?? t.none}</dd>
                  </div>
                </>
              )}
            </dl>
          </Panel>

          <Panel
            title={t.matrix.title}
            actions={
              may && (
                <Button variant="secondary" size="sm" aria-haspopup="dialog" onClick={() => setOpen("matrix")}>
                  {t.matrix.edit}
                </Button>
              )
            }
          >
            <p className="px-4 pt-3 text-meta text-muted">{t.matrix.intro}</p>
            <table className="mt-2 w-full text-sm">
              <caption className="sr-only">{t.matrix.title}</caption>
              <thead>
                <tr className="border-b border-line text-meta text-muted">
                  <th scope="col" className="px-4 py-2 text-start font-medium">
                    {t.matrix.requirement}
                  </th>
                  <th scope="col" className="px-4 py-2 text-start font-medium">
                    {t.matrix.responsibility}
                  </th>
                </tr>
              </thead>
              <tbody>
                {pciRequirements.map((r) => {
                  const line = lines.get(r);
                  return (
                    <tr key={r} className="border-b border-line align-top last:border-b-0">
                      <th scope="row" className="px-4 py-2 text-start font-normal">
                        {t.matrix.requirements[r]}
                      </th>
                      <td className="px-4 py-2">
                        {line?.responsibility ? <Pill tone={responsibilityTone[line.responsibility]}>{t.matrix.values[line.responsibility]}</Pill> : <span className="text-muted">{t.matrix.notStated}</span>}
                        {line?.note && inLang(line.note) && (
                          <span dir="auto" className="mt-1 block text-meta text-muted">
                            {inLang(line.note)}
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </Panel>
        </div>

        <Panel
          title={t.reviews.title}
          actions={
            may && (
              <Button variant="secondary" size="sm" aria-haspopup="dialog" onClick={() => setOpen("review")}>
                {t.reviews.add}
              </Button>
            )
          }
        >
          {p.reviews.length === 0 ? (
            <p className="p-4 text-sm text-muted">{t.reviews.none}</p>
          ) : (
            <ol className="divide-y divide-line">
              {p.reviews.map((r) => (
                <li key={r.id} className="flex flex-col gap-1 px-4 py-3 text-sm">
                  <span className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-medium">{day(r.reviewedOn)}</span>
                    <Pill tone={r.outcome === "compliant" ? "good" : "danger"}>{t.reviews.outcomes[r.outcome]}</Pill>
                  </span>
                  {r.aocDate && (
                    <span className="text-meta text-muted">
                      {f.aocDate}: {day(r.aocDate)} · {f.aocExpiresOn}: {day(r.aocExpiresOn) ?? t.none}
                    </span>
                  )}
                  {inLang(r.note) && (
                    <p dir="auto" className="break-words whitespace-pre-line">
                      {inLang(r.note)}
                    </p>
                  )}
                  {r.reviewedBy && (
                    <span className="text-meta text-muted">
                      {fill(t.reviews.by, { name: inLang(r.reviewedBy.name), date: when.format(new Date(r.recordedAt)) })}
                    </span>
                  )}
                  {/* Its evidence, for example the AOC received (12.8.4). */}
                  <AttachmentsPanel lang={lang} recordType="provider_review" recordId={r.id} bare />
                </li>
              ))}
            </ol>
          )}
        </Panel>
      </div>
      {back}

      {open === "edit" && <ProviderDialog lang={lang} t={t} open provider={p} onClose={() => setOpen(null)} onSaved={changed} />}

      <FormDialog
        open={open === "review"}
        onClose={() => setOpen(null)}
        title={t.reviews.dialogTitle}
        intro={t.reviews.intro}
        confirm={t.reviews.add}
        busyLabel={t.saving}
        explain={explain}
        done={t.reviews.recorded}
        onSubmit={async (data) => {
          await write("/reviews", "POST", {
            reviewedOn: data.reviewedOn,
            outcome: data.outcome,
            ...(newAoc ? { aocDate: data.aocDate || null, aocExpiresOn: data.aocExpiresOn || null } : {}),
            note: String(data.note ?? "").trim() ? { [noteLang]: String(data.note).trim() } : null,
          });
          setNewAoc(false);
          changed();
        }}
      >
        <CardNotice text={cardNotice} />
        <Field label={t.reviews.reviewedOn}>
          <input type="date" name="reviewedOn" required max={today} defaultValue={today} dir="ltr" className={`${inputClass} sm:max-w-56`} />
        </Field>
        <fieldset className="flex flex-col gap-1 text-sm">
          <legend className="mb-1 font-medium">{t.reviews.outcome}</legend>
          {reviewOutcomes.map((o) => (
            <label key={o} className="flex min-h-9 items-center gap-2">
              <input type="radio" name="outcome" value={o} required className="size-4 accent-accent" />
              {t.reviews.outcomes[o]}
            </label>
          ))}
        </fieldset>
        <label className="flex min-h-9 items-center gap-2 text-sm">
          <input type="checkbox" checked={newAoc} onChange={(e) => setNewAoc(e.target.checked)} className="size-4 accent-accent" />
          {t.reviews.newAoc}
        </label>
        {newAoc && (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={f.aocDate}>
              <input type="date" name="aocDate" required value={aocDate} onChange={(e) => setAocDate(e.target.value)} dir="ltr" className={inputClass} />
            </Field>
            <Field label={f.aocExpiresOn} help={f.aocExpiresHelp}>
              <input key={aocDate} type="date" name="aocExpiresOn" required min={aocDate || undefined} defaultValue={aocDate ? yearAfter(aocDate) : ""} dir="ltr" className={inputClass} />
            </Field>
          </div>
        )}
        <Field label={t.reviews.note} optional>
          <textarea name="note" rows={3} maxLength={2000} dir="auto" className={areaClass} />
        </Field>
      </FormDialog>

      <FormDialog
        open={open === "matrix"}
        onClose={() => setOpen(null)}
        title={t.matrix.edit}
        intro={t.matrix.intro}
        confirm={t.save}
        busyLabel={t.saving}
        wide
        explain={explain}
        done={t.matrix.saved}
        onSubmit={async (data) => {
          const out = pciRequirements.flatMap((r) => {
            const responsibility = String(data[`r${r}`] ?? "");
            if (!responsibility) return [];
            const note = String(data[`n${r}`] ?? "").trim();
            const before = lines.get(r)?.note ?? null;
            return [{ requirement: r, responsibility, note: note ? { ...(before ?? {}), [noteLang]: note } : null }];
          });
          await write("/responsibilities", "PUT", { lines: out });
          changed();
        }}
      >
        <CardNotice text={cardNotice} />
        <ul className="flex flex-col gap-4">
          {pciRequirements.map((r: PciRequirement) => {
            const line = lines.get(r);
            return (
              <li key={r} className="grid gap-2 border-b border-line pb-4 last:border-b-0 sm:grid-cols-[minmax(0,1fr)_12rem]">
                <Field label={t.matrix.requirements[r]}>
                  <select name={`r${r}`} defaultValue={line?.responsibility ?? ""} className={inputClass}>
                    <option value="">{t.matrix.notStated}</option>
                    {responsibilities.map((v) => (
                      <option key={v} value={v}>
                        {t.matrix.values[v]}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label={t.matrix.note} optional>
                  <input name={`n${r}`} maxLength={500} dir="auto" defaultValue={inLang(line?.note) ?? ""} className={inputClass} />
                </Field>
              </li>
            );
          })}
        </ul>
      </FormDialog>

      <FormDialog
        open={open === "end"}
        onClose={() => setOpen(null)}
        title={fill(t.end.title, { name: inLang(p.name) })}
        intro={t.end.body}
        confirm={t.end.button}
        busyLabel={t.saving}
        danger
        explain={explain}
        done={t.end.ended}
        onSubmit={async (data) => {
          await write("/end", "POST", { endedOn: data.endedOn, reason: { [noteLang]: String(data.reason ?? "").trim() } });
          changed();
        }}
      >
        <Field label={t.end.endedOn}>
          <input type="date" name="endedOn" required max={today} defaultValue={today} dir="ltr" className={`${inputClass} sm:max-w-56`} />
        </Field>
        <Field label={t.end.reason}>
          <textarea name="reason" required rows={3} maxLength={2000} dir="auto" className={areaClass} />
        </Field>
      </FormDialog>
    </>
  );
}
