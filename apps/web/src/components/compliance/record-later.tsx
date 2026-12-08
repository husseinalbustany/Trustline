"use client";

import { useState, type FormEvent } from "react";
import { localizedIn } from "@/components/actions/parts";
import { useSession } from "@/components/shell/session";
import { Button } from "@/components/ui/button";
import { CardNotice, useCardNotice } from "@/components/ui/card-notice";
import { Drawer } from "@/components/ui/drawer";
import { Field, inputClass } from "@/components/ui/field";
import { LocalizedField } from "@/components/ui/localized-field";
import { useToast } from "@/components/ui/toast";
import { useUiWords } from "@/components/ui/words";
import { api } from "@/lib/api";
import { checkResults, type Check, type Occurrence } from "@/lib/compliance";
import { dayFormat, fill, unbroken } from "@/lib/format";
import { pick, readForm } from "@/lib/localized";
import { useComplianceRefusal, type ComplianceText } from "./parts";

const areaClass = "w-full rounded-control border border-line-strong bg-panel px-3 py-2 text-sm font-normal";

/**
 * A check performed before the client used the calendar, recorded elsewhere,
 * brought in with its true day (docs/specs/compliance-calendar.md, decision
 * 12): the day, why it is recorded only now, and where the original record
 * is kept. The API decides whether it may be; the page offers it only where
 * the check says so. In a drawer, so the check stays in view.
 */
export function RecordLaterDrawer({
  lang,
  t,
  check,
  occurrence,
  onClose,
  onRecorded,
}: {
  lang: string;
  t: ComplianceText;
  check: Check;
  /** The occurrence to record; none when the drawer is closed. */
  occurrence: Occurrence | null;
  onClose: () => void;
  onRecorded: (next: Check) => void;
}) {
  const session = useSession();
  const w = useUiWords();
  const toast = useToast();
  const explain = useComplianceRefusal(t, lang);
  const cardNotice = useCardNotice();
  const day = dayFormat(lang);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const r = t.recordLater;
  const o = occurrence;
  // Recorded later already (and not signed): it is shown as it was, to change.
  const earlier = o?.recordedLate ? o : null;
  // The note in the reader's language when the client uses it, else in its own, as "Record the result" does.
  const noteLang = session.tenant.locales.includes(lang) ? lang : session.tenant.defaultLocale;

  const close = () => {
    if (busy) return;
    setError(null);
    onClose();
  };

  async function send(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!o) return;
    const data = readForm(e.currentTarget);
    const text = (key: string) => String(data[key] ?? "").trim();
    const performedOn = text("performedOn");
    setBusy(true);
    setError(null);
    try {
      const next = await api<Check>(`/compliance/occurrences/${o.id}/perform`, {
        method: "POST",
        body: {
          result: data.result,
          note: text("note") ? { [noteLang]: text("note") } : null,
          evidenceReference: text("evidenceReference") || null,
          performedOn,
          lateReason: localizedIn(data.lateReason) ?? {},
        },
      });
      setBusy(false);
      onRecorded(next);
      toast(fill(r.recorded, { date: day(performedOn) ?? performedOn }));
    } catch (err) {
      setError(explain(err));
      setBusy(false);
    }
  }

  return (
    <Drawer open={!!o} onClose={close} title={fill(r.title, { reference: `\u2066${unbroken(check.reference)}\u2069` })} wide>
      {o && (
        <form onSubmit={(e) => void send(e)} className="flex flex-col gap-5">
          <p className="text-sm text-muted">{r.intro}</p>
          <CardNotice text={cardNotice} />
          <p className="text-sm font-medium">{fill(t.current.due, { date: day(o.dueOn) ?? "" })}</p>
          <Field
            label={r.performedOn}
            help={fill(r.performedOnHelp, { startedOn: day(check.recordLater.startedOn) ?? "", closesOn: day(check.recordLater.closesOn) ?? "" })}
          >
            <input
              type="date"
              name="performedOn"
              required
              max={check.recordLater.latestPerformedOn}
              defaultValue={earlier?.performedOn ?? ""}
              dir="ltr"
              className={`${inputClass} sm:max-w-56`}
            />
          </Field>
          <fieldset className="flex flex-col gap-1 text-sm">
            <legend className="mb-1 font-medium">{t.perform.result}</legend>
            {checkResults.map((result) => (
              <label key={result} className="flex min-h-9 items-center gap-2">
                <input type="radio" name="result" value={result} required defaultChecked={o.result === result} className="size-4 accent-accent" />
                {t.results[result]}
              </label>
            ))}
          </fieldset>
          <LocalizedField
            label={r.reason}
            name="lateReason"
            locales={session.tenant.locales}
            required={session.tenant.defaultLocale}
            multiline
            maxLength={1000}
            value={earlier?.lateReason}
          />
          <Field label={r.evidence} help={r.evidenceHelp}>
            <input name="evidenceReference" required maxLength={500} dir="auto" defaultValue={o.evidenceReference ?? ""} className={inputClass} />
          </Field>
          <Field label={t.perform.note} help={r.noteHelp} optional>
            <textarea name="note" rows={3} maxLength={2000} dir="auto" defaultValue={pick(o.note, lang, session.tenant.defaultLocale)} className={areaClass} />
          </Field>
          {/* The refusal sits with the buttons, so it is seen however far the form is scrolled. */}
          <div className="sticky bottom-0 -mx-5 flex flex-wrap gap-2 border-t border-line bg-raised px-5 py-3">
            {error && (
              <p role="alert" className="w-full rounded-control border border-danger/40 bg-danger-soft px-3 py-2 text-sm text-danger">
                {error}
              </p>
            )}
            <Button type="submit" busy={busy}>
              {busy ? t.saving : r.save}
            </Button>
            <Button variant="secondary" onClick={close} disabled={busy}>
              {w?.cancel}
            </Button>
          </div>
        </form>
      )}
    </Drawer>
  );
}
