"use client";

import Link from "next/link";
import { useEffect, useLayoutEffect, useState } from "react";
import { useSession } from "@/components/shell/session";
import { hasModule, useSubscriptionRefusal } from "@/components/shell/subscription";
import { Button } from "@/components/ui/button";
import { Field, inputClass } from "@/components/ui/field";
import { Pill } from "@/components/ui/pill";
import type { Dictionary } from "@/i18n/dictionaries";
import {
  closureSummaryFrom,
  notedKinds,
  suggestionKinds,
  type InsightPanel,
  type Suggestion,
  type SuggestionKind,
} from "@/lib/ai";
import { api, codeOf, detailsOf, statusOf } from "@/lib/api";
import { dateTimeFormat, dayFormat, fill, momentFrom, numberFormat } from "@/lib/format";
import { isReviewer } from "@/lib/identity";
import { pick } from "@/lib/localized";
import { AiMark } from "./ai-mark";

export type InsightsText = Dictionary["insights"];

type Draft = { key: string; categoryId: string | null; harmLevel: string | null };

/** A refusal of the insight routes, in words. */
function useExplain(t: InsightsText, lang: string) {
  const refusal = useSubscriptionRefusal();
  return (err: unknown) => {
    const said = refusal(err);
    if (said) return said;
    const code = codeOf(err);
    const d = detailsOf(err);
    const e = t.errors as Record<string, string>;
    if (code === "ai_allowance_reached" && typeof d.resetsOn === "string")
      return fill(t.errors.ai_allowance_reached_on, { date: dayFormat(lang)(d.resetsOn) ?? d.resetsOn });
    if (code === "ai_not_offered" && typeof d.reason === "string" && Object.hasOwn(t.notOffered, d.reason))
      return t.notOffered[d.reason as keyof typeof t.notOffered];
    if (code && Object.hasOwn(e, code)) return e[code];
    const status = statusOf(err);
    if (status === 404) return t.errors.notFound;
    if (status === 403) return t.errors.missing_permission;
    return status === 400 ? t.errors.invalid : t.errors.generic;
  };
}

/**
 * AI suggestions on an incident, for whoever may triage it: in their own
 * panel beside the record, never mixed into it, each with the fixed notice,
 * its evidence, Use and Dismiss. Using fills the triage form; nothing is
 * saved by using it.
 */
export function InsightsPanel({
  lang,
  t,
  incidentId,
  incidentStatus,
  onUseTriage,
  people,
}: {
  lang: string;
  t: InsightsText;
  incidentId: string;
  /** The closure summary is offered once the incident is in progress or later. */
  incidentStatus: string;
  onUseTriage: (draft: Draft) => void;
  /** Who may be named as the specialist who reviewed a suggestion. */
  people: { id: string; name: Record<string, string | undefined> }[];
}) {
  const session = useSession();
  const on = hasModule(session, "ai_assistant") && session.permissions.includes("incidents.triage");
  const infosec = session.tenant.industryProfile === "infosec";
  const [panel, setPanel] = useState<InsightPanel | null>(null);
  // AI not offered here, or switched off: the panel is left out altogether.
  const [absent, setAbsent] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [causes, setCauses] = useState(false);
  const [round, setRound] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);
  const [said, setSaid] = useState<{ ok: boolean; text: string } | null>(null);
  const [asking, setAsking] = useState<SuggestionKind | null>(null);
  const [used, setUsed] = useState<{ id: string; text: string } | null>(null);
  const explain = useExplain(t, lang);
  const readOnly = isReviewer(session);
  // The notices and what the assistant writes in the screen's language,
  // when the organization works in it; the API's choice otherwise.
  const reader = session.tenant.locales.includes(lang) ? lang : undefined;
  useLayoutEffect(
    () => () => {
      setSaid(null);
      setAsking(null);
      setUsed(null);
    },
    [],
  );

  useEffect(() => {
    if (!on) return;
    let current = true;
    api<InsightPanel>(
      `/ai/insights/incidents/${incidentId}/suggestions?causes=${causes ? "shown" : "hidden"}${reader ? `&locale=${reader}` : ""}`,
    )
      .then((next) => {
        if (!current) return;
        setPanel(next);
        setProblem(null);
        setAbsent(!next.used && next.reason !== "medical_decision");
      })
      .catch((err) => {
        if (!current) return;
        if (codeOf(err) === "ai_not_offered") return setAbsent(true);
        // Insights not offered or switched off are said plainly, not as faults.
        setProblem(explain(err));
      });
    return () => {
      current = false;
    };
    // `explain` follows the words only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [on, incidentId, causes, round]);

  if (!on || absent) return null;

  async function ask(kind: SuggestionKind, ownView?: string) {
    setBusy(kind);
    setSaid(null);
    try {
      const answer = await api<InsightPanel & { suggestion: Suggestion | null }>(
        `/ai/insights/incidents/${incidentId}/suggestions`,
        { method: "POST", body: { kind, ...(ownView ? { ownView } : {}), ...(reader ? { locale: reader } : {}) } },
      );
      // The answer holds the new suggestion, not the list: the panel's own
      // fields at once, then the list read again, as after using one.
      setPanel((before) => (before ? { ...before, ...answer, suggestions: before.suggestions } : before));
      setRound((n) => n + 1);
      setAsking(null);
      if (!answer.suggestion) setSaid({ ok: true, text: t.nothing });
      if (kind === "cause_hypotheses") setCauses(true);
    } catch (err) {
      setSaid({ ok: false, text: explain(err) });
    }
    setBusy(null);
  }

  async function decide(s: Suggestion, how: "use" | "dismiss", extra: Record<string, unknown>) {
    setBusy(s.id);
    setSaid(null);
    try {
      const answer = await api<{ suggestion: Suggestion; draft: Suggestion["content"] }>(
        `/ai/insights/suggestions/${s.id}/${how}`,
        { method: "POST", body: { ...extra, ...(reader ? { locale: reader } : {}) } },
      );
      if (how === "use" && answer.draft) {
        if (s.kind === "triage" && "harmLevel" in answer.draft) {
          onUseTriage({ key: s.id, categoryId: answer.draft.categoryId, harmLevel: answer.draft.harmLevel });
          setSaid({ ok: true, text: t.usedTriage });
        } else if ("summary" in answer.draft) {
          setUsed({ id: s.id, text: answer.draft.summary });
          setSaid({ ok: true, text: t.usedSummary });
        } else setSaid({ ok: true, text: notedKinds.includes(s.kind) ? t.notedSaid : t.usedOther });
      } else if (how === "dismiss") setSaid({ ok: true, text: t.dismissed });
      setRound((n) => n + 1);
    } catch (err) {
      setSaid({ ok: false, text: explain(err) });
      if (codeOf(err) === "suggestion_decided") setRound((n) => n + 1);
    }
    setBusy(null);
  }

  return (
    <section
      aria-label={t.title}
      className="flex flex-col gap-3 rounded-panel border border-line border-s-4 border-s-ai bg-panel p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-medium">{t.title}</h2>
        <AiMark>{t.mark}</AiMark>
      </div>
      {problem ? (
        <p className="text-sm text-muted">{problem}</p>
      ) : !panel ? (
        <p className="text-sm text-muted">{t.loading}</p>
      ) : !panel.used ? (
        <>
          <p className="text-sm text-muted">
            {panel.reason ? t.notUsed[panel.reason] : t.notUsed.not_offered}
          </p>
          {/* Marked as needing a medical decision: the mark can be taken off again. */}
          {panel.reason === "medical_decision" && (
            <MedicalDecision t={t} incidentId={incidentId} medical onChanged={() => setRound((n) => n + 1)} />
          )}
        </>
      ) : (
        <>
          {/* The fixed notice, always shown, with the medical one beside it.
              Printed, each card carries its own: the panel's is left off then. */}
          <p className={`text-sm ${panel.suggestions.length > 0 ? "print:hidden" : ""}`}>{panel.notice}</p>
          {panel.medicalNotice && (
            <p className="rounded-control border border-warn bg-warn-soft px-3 py-2 text-sm">{panel.medicalNotice}</p>
          )}
          {said && (
            <p role={said.ok ? "status" : "alert"} className={`text-sm ${said.ok ? "text-accent-text" : "text-danger"}`}>
              {said.text}
            </p>
          )}
          {used && (
            <div className="flex flex-col gap-2">
              <Field label={t.summaryDraft} help={t.summaryDraftHelp}>
                <textarea
                  readOnly
                  rows={5}
                  dir="auto"
                  value={used.text}
                  className="w-full rounded-control border border-line-strong bg-sunken px-3 py-2 text-sm"
                />
              </Field>
            </div>
          )}
          {panel.suggestions.length === 0 && <p className="text-sm text-muted">{t.none}</p>}
          <ul className="flex flex-col gap-3">
            {panel.suggestions.map((s) => (
              <SuggestionCard
                key={s.id}
                t={t}
                lang={lang}
                s={s}
                busy={busy === s.id}
                readOnly={readOnly}
                people={people}
                onDecide={(how, extra) => void decide(s, how, extra)}
              />
            ))}
          </ul>
          {panel.hiddenCauses > 0 && !causes && (
            <div>
              <Button variant="secondary" onClick={() => setCauses(true)}>
                {fill(t.showCauses, { count: numberFormat(lang).format(panel.hiddenCauses) })}
              </Button>
            </div>
          )}
          {!readOnly && (
            <div className="flex flex-col gap-2 border-t border-line pt-3 print:hidden">
              <p className="text-meta font-medium text-muted">{t.askLabel}</p>
              <div className="flex flex-wrap gap-2">
                {suggestionKinds
                  .filter((k) => panel.kinds[k])
                  .filter((k) => k !== "closure_summary" || (closureSummaryFrom as readonly string[]).includes(incidentStatus))
                  .map((k) => (
                    <Button
                      key={k}
                      variant="secondary"
                      disabled={!!busy}
                      aria-expanded={k === "cause_hypotheses" ? asking === k : undefined}
                      onClick={() => (k === "cause_hypotheses" ? setAsking(asking === k ? null : k) : void ask(k))}
                    >
                      {busy === k ? t.asking : t.ask[k]}
                    </Button>
                  ))}
              </div>
              {asking === "cause_hypotheses" && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const view = String(new FormData(e.currentTarget).get("ownView") ?? "").trim();
                    if (view) void ask("cause_hypotheses", view);
                  }}
                  className="flex flex-col gap-2"
                >
                  <Field label={t.ownViewQuestion} help={t.ownViewHelp}>
                    <textarea
                      name="ownView"
                      required
                      rows={3}
                      maxLength={4000}
                      dir="auto"
                      className="w-full rounded-control border border-line-strong bg-panel px-3 py-2 text-sm"
                    />
                  </Field>
                  <div>
                    <Button type="submit" disabled={!!busy}>
                      {t.ask.cause_hypotheses}
                    </Button>
                  </div>
                </form>
              )}
            </div>
          )}
          {/* Healthcare only (industry profiles, decision 7). */}
          {!infosec && <MedicalDecision t={t} incidentId={incidentId} medical={panel.medical} onChanged={() => setRound((n) => n + 1)} />}
        </>
      )}
    </section>
  );
}

function SuggestionCard({
  t,
  lang,
  s,
  busy,
  readOnly,
  people,
  onDecide,
}: {
  t: InsightsText;
  lang: string;
  s: Suggestion;
  busy: boolean;
  readOnly: boolean;
  people: { id: string; name: Record<string, string | undefined> }[];
  onDecide: (how: "use" | "dismiss", extra: Record<string, unknown>) => void;
}) {
  const session = useSession();
  const inLang = (x: Record<string, string | undefined> | null | undefined) =>
    pick(x, lang, session.tenant.defaultLocale);
  const moments = dateTimeFormat(lang, session.tenant.timeZone);
  const [dismissing, setDismissing] = useState(false);
  const [specialist, setSpecialist] = useState("");
  const c = s.content;
  const open = s.status === "open" && !readOnly;
  const quote = (text: string, i: number) => (
    <blockquote key={i} dir="auto" className="border-s-2 border-line ps-2 text-meta text-muted whitespace-pre-line">
      {text}
    </blockquote>
  );
  return (
    <li className="flex flex-col gap-2 rounded-control border border-line p-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium">{t.kinds[s.kind]}</span>
        {s.confidence && <Pill tone="neutral">{t.confidence[s.confidence]}</Pill>}
        {s.trigger !== "request" && <Pill tone="neutral">{t.trigger.automatic}</Pill>}
        {s.status !== "open" && <Pill tone={s.status === "used" || s.status === "noted" ? "good" : "neutral"}>{t.status[s.status]}</Pill>}
      </div>
      {/* On screen the panel's notice covers every card; printed, each card carries its own. */}
      <p className="hidden text-meta text-muted print:block">{s.notice}</p>
      {s.medicalNotice && <p className="text-meta text-warn">{s.medicalNotice}</p>}
      {s.status === "empty" || !c ? (
        <p className="text-muted">{t.empty}</p>
      ) : "harmLevel" in c ? (
        <dl className="grid gap-2 sm:grid-cols-2">
          <div>
            <dt className="text-meta text-muted">{t.category}</dt>
            <dd><bdi>{inLang(c.categoryName) || t.noValue}</bdi></dd>
          </div>
          <div>
            <dt className="text-meta text-muted">{t.harm}</dt>
            <dd>{c.harmLevel ? ((t.harmLevels as Record<string, string>)[c.harmLevel] ?? c.harmLevel) : t.noValue}</dd>
          </div>
          <p dir="auto" className="sm:col-span-2 whitespace-pre-line">{c.reason}</p>
        </dl>
      ) : "matches" in c ? (
        <ul className="flex flex-col gap-2">
          {c.matches.map((m) => (
            <li key={m.incidentId} className="flex flex-col gap-1">
              <Link href={`/${lang}/incidents/${m.incidentId}`} className="text-accent-text hover:underline">
                <bdi dir="ltr">{m.reference}</bdi>
              </Link>
              <p dir="auto" className="whitespace-pre-line">{m.reason}</p>
              {m.passages.map(quote)}
            </li>
          ))}
        </ul>
      ) : "summary" in c ? (
        <p dir="auto" className="whitespace-pre-line">{c.summary}</p>
      ) : (
        <ol className="flex list-decimal flex-col gap-2 ps-5">
          {c.hypotheses.map((h, i) => (
            <li key={i} className="flex flex-col gap-1">
              <p dir="auto" className="font-medium">{h.cause}</p>
              <p className="text-meta text-muted">{(t.factors as Record<string, string>)[h.factor] ?? h.factor}</p>
              <p dir="auto"><span className="text-muted">{t.confirmIf}</span> {h.confirmIf}</p>
              <p dir="auto"><span className="text-muted">{t.ruleOutIf}</span> {h.ruleOutIf}</p>
              {h.passages.map(quote)}
            </li>
          ))}
        </ol>
      )}
      {s.evidence.length > 0 && (
        <div className="flex flex-col gap-1">
          <p className="text-meta font-medium text-muted">{t.evidence}</p>
          {s.evidence.map((e, i) =>
            e.kind === "incident" ? (
              <Link key={i} href={`/${lang}/incidents/${e.incidentId}`} className="text-meta text-accent-text hover:underline">
                <bdi dir="ltr">{e.reference}</bdi>
              </Link>
            ) : (
              quote(e.text, i)
            ),
          )}
        </div>
      )}
      {s.ownView && (
        <p dir="auto" className="text-meta text-muted">
          {fill(t.ownViewWas, { view: s.ownView })}
        </p>
      )}
      {s.decidedBy && s.decidedAt && (
        <p className="text-meta text-muted">
          {fill(t.decidedBy, {
            name: inLang(s.decidedBy.name),
            date: moments.format(momentFrom(s.decidedAt) ?? new Date()),
          })}
          {s.dismissReason && <> · <bdi>{s.dismissReason}</bdi></>}
          {s.specialist && <> · {fill(t.specialistWas, { name: inLang(s.specialist.name) })}</>}
        </p>
      )}
      {open && s.content && (
        <div className="flex flex-col gap-2">
          {s.medical && (
            <Field label={t.specialistQuestion}>
              <select value={specialist} onChange={(e) => setSpecialist(e.target.value)} className={`${inputClass} sm:max-w-md`}>
                <option value="">{t.choose}</option>
                {people.map((p) => (
                  <option key={p.id} value={p.id}>
                    {inLang(p.name)}
                  </option>
                ))}
              </select>
            </Field>
          )}
          {dismissing ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const reason = String(new FormData(e.currentTarget).get("reason") ?? "").trim();
                onDecide("dismiss", reason ? { reason } : {});
              }}
              className="flex flex-col gap-2"
            >
              <Field label={t.dismissReason}>
                <input name="reason" maxLength={500} dir="auto" className={inputClass} />
              </Field>
              <div className="flex flex-wrap gap-2">
                <Button type="submit" variant="secondary" disabled={busy}>
                  {t.dismiss}
                </Button>
                <Button variant="secondary" onClick={() => setDismissing(false)}>
                  {t.cancel}
                </Button>
              </div>
            </form>
          ) : (
            <div className="flex flex-wrap gap-2">
              <Button
                disabled={busy || (s.medical && !specialist)}
                onClick={() => onDecide("use", s.medical ? { specialistId: specialist } : {})}
              >
                {notedKinds.includes(s.kind) ? t.noted : t.use}
              </Button>
              <Button variant="secondary" disabled={busy} onClick={() => setDismissing(true)}>
                {t.dismiss}
              </Button>
            </div>
          )}
        </div>
      )}
      <p className="text-meta text-muted">{moments.format(momentFrom(s.createdAt) ?? new Date())}</p>
    </li>
  );
}

/** "Needs a medical decision": then the AI assistant is not used on it. */
function MedicalDecision({
  t,
  incidentId,
  medical,
  onChanged,
}: {
  t: InsightsText;
  incidentId: string;
  medical: boolean;
  onChanged: () => void;
}) {
  const session = useSession();
  const [busy, setBusy] = useState(false);
  const [clinical, setClinical] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (isReviewer(session)) return null;
  return (
    <div className="flex flex-col gap-1 border-t border-line pt-3 text-sm">
      <label className="flex min-h-9 items-start gap-2">
        <input
          type="checkbox"
          checked={medical}
          disabled={busy}
          onChange={async (e) => {
            setBusy(true);
            setError(null);
            try {
              const answer = await api<{ needsMedicalDecision: boolean; clinicalCategory: boolean }>(
                `/incidents/${incidentId}/medical-decision`,
                { method: "POST", body: { needed: e.target.checked } },
              );
              setClinical(answer.clinicalCategory);
              onChanged();
            } catch {
              setError(t.errors.generic);
            }
            setBusy(false);
          }}
          className="mt-0.5 size-4 accent-accent"
        />
        <span>
          <span className="font-medium">{t.medicalDecision}</span>
          <span className="block text-meta text-muted">{t.medicalDecisionHelp}</span>
        </span>
      </label>
      {clinical && <p className="text-meta text-muted">{t.clinicalCategory}</p>}
      {error && <p role="alert" className="text-meta text-danger">{error}</p>}
    </div>
  );
}
