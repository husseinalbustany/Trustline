"use client";

import { useEffect, useLayoutEffect, useState, type FormEvent } from "react";
import { useSession } from "@/components/shell/session";
import { Button } from "@/components/ui/button";
import { Field, inputClass } from "@/components/ui/field";
import { Panel } from "@/components/ui/panel";
import { Pill } from "@/components/ui/pill";
import type { Dictionary } from "@/i18n/dictionaries";
import type { AssistantSettings, InsightSettings } from "@/lib/ai";
import { api, codeOf } from "@/lib/api";
import { dateTimeFormat, fill, momentFrom, numberFormat } from "@/lib/format";
import { pick } from "@/lib/localized";

export type FeatureSettingsText = Dictionary["aiSettings"];

const kindKeys = ["triage", "duplicates", "closureSummary", "causeHypotheses"] as const;

/** Settings, AI, "Suggestions on incidents": which kinds, when, and the clinical categories. */
export function InsightSettingsPanel({ lang, t }: { lang: string; t: FeatureSettingsText }) {
  const session = useSession();
  const [s, setS] = useState<InsightSettings | null>(null);
  const [failed, setFailed] = useState(false);
  const [said, setSaid] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const inLang = (x: Record<string, string | undefined>) => pick(x, lang, session.tenant.defaultLocale);
  const numbers = numberFormat(lang);
  const moments = dateTimeFormat(lang, session.tenant.timeZone);
  const k = t.insights;
  useLayoutEffect(() => () => setSaid(null), []);

  useEffect(() => {
    let current = true;
    api<InsightSettings>("/ai/insights/settings")
      .then((next) => current && setS(next))
      .catch(() => current && setFailed(true));
    return () => {
      current = false;
    };
  }, []);

  if (failed) return <Panel title={k.title}><p className="p-4 text-sm text-muted">{t.loadError}</p></Panel>;
  if (!s) return <Panel title={k.title}><p className="p-4 text-sm text-muted">{t.loading}</p></Panel>;

  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!s) return;
    const data = new FormData(e.currentTarget);
    setBusy(true);
    setSaid(null);
    try {
      const next = await api<InsightSettings>("/ai/insights/settings", {
        method: "PUT",
        body: {
          kinds: Object.fromEntries(kindKeys.map((x) => [x, data.get(`kind-${x}`) === "on"])),
          runs: String(data.get("runs")),
          clinicalCategoryIds: s.categories.filter((c) => data.get(`clinical-${c.id}`) === "on").map((c) => c.id),
          medicalOption: data.get("medicalOption") === "on",
          revision: s.revision,
        },
      });
      setS(next);
      setSaid({ ok: true, text: t.saved });
    } catch (err) {
      setSaid({ ok: false, text: (t.errors as Record<string, string>)[codeOf(err) ?? ""] ?? t.errors.generic });
    }
    setBusy(false);
  }

  const m = s.medicalOption;
  return (
    <Panel title={k.title}>
      {!s.offered ? (
        <p className="p-4 text-sm text-muted">{(t.notOffered as Record<string, string>)[s.reason ?? ""] ?? t.notOffered.not_offered}</p>
      ) : (
        <form key={s.revision} onSubmit={save} className="flex flex-col gap-4 p-4 text-sm">
          <fieldset className="flex flex-col gap-1">
            <legend className="mb-1 font-medium">{k.kinds}</legend>
            {kindKeys.map((x) => (
              <label key={x} className="flex min-h-9 items-start gap-2">
                <input type="checkbox" name={`kind-${x}`} defaultChecked={s.kinds[x]} className="mt-0.5 size-4 accent-accent" />
                <span>
                  {k.kind[x]}
                  <span className="block text-xs text-muted">{k.kindHelp[x]}</span>
                </span>
              </label>
            ))}
          </fieldset>
          <Field label={k.runs} help={k.runsHelp}>
            <select name="runs" defaultValue={s.runs} className={`${inputClass} sm:max-w-md`}>
              {(["on_request", "on_arrival", "daily"] as const).map((r) => (
                <option key={r} value={r}>
                  {k.run[r]}
                </option>
              ))}
            </select>
          </Field>
          <fieldset className="flex flex-col gap-1">
            <legend className="mb-1 font-medium">{k.clinical}</legend>
            <p className="text-xs text-muted">{k.clinicalHelp}</p>
            {s.categories.filter((c) => c.active).map((c) => (
              <label key={c.id} className="flex min-h-9 items-center gap-2">
                <input type="checkbox" name={`clinical-${c.id}`} defaultChecked={c.clinical} className="size-4 accent-accent" />
                <bdi>{inLang(c.name)}</bdi>
              </label>
            ))}
          </fieldset>
          {/* Shown only when Trustline offers the option to the client. */}
          {m && (
            <fieldset className="flex flex-col gap-1 rounded-md border border-line p-3">
              <legend className="px-1 font-medium">{k.medical}</legend>
              <label className="flex min-h-9 items-start gap-2">
                <input type="checkbox" name="medicalOption" defaultChecked={m.switchedOn} className="mt-0.5 size-4 accent-accent" />
                <span>
                  {k.medicalSwitch}
                  <span className="block text-xs text-muted">{k.medicalHelp}</span>
                </span>
              </label>
              {m.switchedOn && !m.effective && (
                <p className="rounded-md border border-warn bg-warn-soft px-3 py-2">
                  {!m.agreement.signed
                    ? k.medicalNeedsSigning
                    : !m.agreement.signed.current
                      ? k.medicalNeedsNewVersion
                      : !m.agreement.signed.confirmedByTrustline
                        ? k.medicalNeedsConfirmation
                        : k.medicalNotEffective}
                </p>
              )}
              {m.agreement.signed && (
                <p className="text-xs text-muted">
                  {fill(k.signedBy, {
                    name: inLang(m.agreement.signed.signedBy.name),
                    date: moments.format(momentFrom(m.agreement.signed.signedAt) ?? new Date()),
                    version: m.agreement.signed.version,
                  })}
                </p>
              )}
              {m.agreement.draft && <Pill tone="warn">{k.draftAgreement}</Pill>}
            </fieldset>
          )}
          {said && (
            <p role={said.ok ? "status" : "alert"} className={said.ok ? "text-accent" : "text-danger"}>
              {said.text}
            </p>
          )}
          <div>
            <Button type="submit" disabled={busy}>
              {busy ? t.saving : t.save}
            </Button>
          </div>
          <div className="border-t border-line pt-3">
            <p className="font-medium">{fill(k.outcomes, { month: s.outcomes.month })}</p>
            <ul className="mt-1 flex flex-col gap-0.5 text-xs text-muted">
              {Object.entries(s.outcomes.byKind).map(([kind, o]) => (
                <li key={kind}>
                  {(k.kindByCode as Record<string, string>)[kind] ?? kind}:{" "}
                  {fill(k.outcomeLine, {
                    shown: numbers.format(o.shown ?? 0),
                    used: numbers.format(o.used ?? 0),
                    dismissed: numbers.format(o.dismissed ?? 0),
                    empty: numbers.format(o.empty ?? 0),
                  })}
                </li>
              ))}
            </ul>
          </div>
        </form>
      )}
    </Panel>
  );
}

/** Settings, AI, "Chat assistant": answers, actions and how long conversations are kept. */
export function AssistantSettingsPanel({ lang, t }: { lang: string; t: FeatureSettingsText }) {
  const [s, setS] = useState<AssistantSettings | null>(null);
  const [failed, setFailed] = useState(false);
  const [answers, setAnswers] = useState(false);
  const [said, setSaid] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const k = t.assistant;
  useLayoutEffect(() => () => setSaid(null), []);
  void lang;

  useEffect(() => {
    let current = true;
    api<AssistantSettings>("/ai/assistant/settings")
      .then((next) => {
        if (!current) return;
        setS(next);
        setAnswers(next.answers);
      })
      .catch(() => current && setFailed(true));
    return () => {
      current = false;
    };
  }, []);

  if (failed) return <Panel title={k.title}><p className="p-4 text-sm text-muted">{t.loadError}</p></Panel>;
  if (!s) return <Panel title={k.title}><p className="p-4 text-sm text-muted">{t.loading}</p></Panel>;

  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!s) return;
    const data = new FormData(e.currentTarget);
    setBusy(true);
    setSaid(null);
    try {
      const next = await api<AssistantSettings>("/ai/assistant/settings", {
        method: "PUT",
        body: {
          answers: data.get("answers") === "on",
          actions: data.get("answers") === "on" && data.get("actions") === "on",
          retentionDays: Number(data.get("retentionDays")),
          revision: s.revision,
        },
      });
      setS(next);
      setSaid({ ok: true, text: t.saved });
    } catch (err) {
      setSaid({ ok: false, text: (t.errors as Record<string, string>)[codeOf(err) ?? ""] ?? t.errors.generic });
    }
    setBusy(false);
  }

  return (
    <Panel title={k.title}>
      {!s.offered ? (
        <p className="p-4 text-sm text-muted">{(t.notOffered as Record<string, string>)[s.reason ?? ""] ?? t.notOffered.not_offered}</p>
      ) : (
        <form key={s.revision} onSubmit={save} className="flex flex-col gap-4 p-4 text-sm">
          <ul className="flex list-disc flex-col gap-1 ps-5 text-muted">
            <li>{k.whoUses}</li>
            <li>{k.nobodyReads}</li>
          </ul>
          <label className="flex min-h-9 items-start gap-2">
            <input
              type="checkbox"
              name="answers"
              checked={answers}
              onChange={(e) => setAnswers(e.target.checked)}
              className="mt-0.5 size-4 accent-accent"
            />
            <span>
              {k.answers}
              <span className="block text-xs text-muted">{k.answersHelp}</span>
            </span>
          </label>
          <label className="flex min-h-9 items-start gap-2">
            <input type="checkbox" name="actions" defaultChecked={s.actions} disabled={!answers} className="mt-0.5 size-4 accent-accent" />
            <span>
              {k.actions}
              <span className="block text-xs text-muted">{k.actionsHelp}</span>
            </span>
          </label>
          <Field label={k.retention} help={k.retentionHelp}>
            <input
              type="number"
              name="retentionDays"
              min={7}
              max={365}
              required
              dir="ltr"
              defaultValue={s.retentionDays}
              className={`${inputClass} sm:max-w-32`}
            />
          </Field>
          {said && (
            <p role={said.ok ? "status" : "alert"} className={said.ok ? "text-accent" : "text-danger"}>
              {said.text}
            </p>
          )}
          <div>
            <Button type="submit" disabled={busy}>
              {busy ? t.saving : t.save}
            </Button>
          </div>
        </form>
      )}
    </Panel>
  );
}
