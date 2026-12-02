"use client";

import { ErrorState, Skeleton } from "@/components/ui/states";
import { FileDown } from "lucide-react";
import Link from "next/link";
import { useEffect, useLayoutEffect, useState } from "react";
import { can, useSession } from "@/components/shell/session";
import { SignaturePrompt } from "@/components/signing/signature-prompt";
import { Button } from "@/components/ui/button";
import { Field, inputClass } from "@/components/ui/field";
import { EmptyState, Panel } from "@/components/ui/panel";
import { Pill } from "@/components/ui/pill";
import { api, download } from "@/lib/api";
import { dayFormat, fill, languageNameIn, numberFormat } from "@/lib/format";
import { isReviewer } from "@/lib/identity";
import { pick, type Localized } from "@/lib/localized";
import { todayIn } from "@/lib/policies";
import { recordStanding, type Course, type TrainingRecord } from "@/lib/training";
import { loadProblem, problemText, useExplain, type TrainingText } from "./common";

const tones = { valid: "good", expired: "danger", superseded: "neutral", voided: "danger" } as const;

/**
 * "Complete" at the end of an online or blended course's page: the person
 * reads the full statement (the course, its code and version, and that
 * they understood it) and signs it.
 */
export function CompleteOnline({ t, courseId, statement, onDone }: { t: TrainingText; courseId: string; statement: string; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const explain = useExplain(t);
  const r = t.records;
  useLayoutEffect(() => () => setOpen(false), []);
  if (!open)
    return (
      <div>
        <Button onClick={() => setOpen(true)}>{r.complete}</Button>
      </div>
    );
  return (
    <SignaturePrompt
      words={{ ...t.signature, cancel: t.cancel }}
      intro={<p>{statement}</p>}
      confirm={r.complete}
      explainError={explain}
      onCancel={() => setOpen(false)}
      submit={async (password) => {
        await api(`/training/courses/${courseId}/complete`, { method: "POST", body: { password } });
        setOpen(false);
        onDone();
      }}
    />
  );
}

/**
 * "Download certificate" for one record, made by the server: in one of the
 * client's languages, or two side by side, starting with the reader's.
 */
function CertificateDownload({ lang, t, recordId, onClose }: { lang: string; t: TrainingText; recordId: string; onClose: () => void }) {
  const session = useSession();
  const explain = useExplain(t);
  const r = t.records;
  const name = languageNameIn(lang);
  const locales = session.tenant.locales;
  const first = locales.includes(lang) ? lang : session.tenant.defaultLocale;
  const options = [
    ...[first, ...locales.filter((l) => l !== first)].map((l) => ({ value: l, label: name(l) })),
    ...locales
      .filter((l) => l !== first)
      .map((l) => ({ value: `${first},${l}`, label: fill(r.sideBySide, { first: name(first), second: name(l) }) })),
  ];
  const [choice, setChoice] = useState(options[0]?.value ?? first);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function make() {
    const [locale, second] = choice.split(",");
    setBusy(true);
    setError(null);
    try {
      await download(
        `/training/records/${recordId}/certificate?${new URLSearchParams({ locale, ...(second ? { second } : {}) })}`,
      );
    } catch (err) {
      setError(explain(err));
    }
    setBusy(false);
  }

  return (
    <div className="flex flex-col gap-1 print:hidden">
      <div className="flex flex-wrap items-end gap-2">
        {options.length > 1 && (
          <div className="min-w-0 basis-56">
            <Field label={r.certificateLanguage}>
              <select value={choice} onChange={(e) => setChoice(e.target.value)} className={inputClass}>
                {options.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </Field>
          </div>
        )}
        <Button variant="secondary" disabled={busy} onClick={() => void make()} className="h-10">
          <FileDown className="size-4" aria-hidden />
          {busy ? r.making : r.download}
        </Button>
        <Button variant="secondary" onClick={onClose} className="h-10">
          {t.cancel}
        </Button>
      </div>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
    </div>
  );
}

/**
 * A person's training records, newest first, each with where it stands.
 * On their own page, or their account's, for whoever reads their training;
 * a manager of the course may void one, never their own.
 */
export function TrainingRecords({
  lang,
  t,
  userId,
  round = 0,
  title,
  quietWhenRefused = false,
}: {
  lang: string;
  t: TrainingText;
  userId: string;
  round?: number;
  title: string;
  /** On an account's page: no panel at all for one who may not read their training. */
  quietWhenRefused?: boolean;
}) {
  const session = useSession();
  const [items, setItems] = useState<TrainingRecord[] | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [voiding, setVoiding] = useState<string | null>(null);
  const [certificate, setCertificate] = useState<string | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  const [again, setAgain] = useState(0);
  const explain = useExplain(t);
  const day = dayFormat(lang);
  const numbers = numberFormat(lang);
  const today = todayIn(session.tenant.timeZone);
  const inLang = (x: Localized | null | undefined) => pick(x, lang, session.tenant.defaultLocale);
  const r = t.records;
  const mayVoid = can(session, "training.manage") && !isReviewer(session) && userId !== session.user.id;
  useLayoutEffect(
    () => () => {
      setVoiding(null);
      setCertificate(null);
      setSaid(null);
    },
    [],
  );

  useEffect(() => {
    let current = true;
    api<{ items: TrainingRecord[] }>(`/training/people/${userId}/records`)
      .then((next) => {
        if (!current) return;
        setItems(next.items);
        setFailed(null);
      })
      .catch((err) => current && setFailed(loadProblem(err)));
    return () => {
      current = false;
    };
  }, [userId, round, again]);

  if (quietWhenRefused && failed === "denied") return null;
  return (
    <Panel title={title}>
      {said && (
        <p role="status" className="px-4 pt-3 text-sm text-accent-text">
          {said}
        </p>
      )}
      {failed ? (
        <ErrorState>{problemText(t, failed)}</ErrorState>
      ) : !items ? (
        <Skeleton label={t.loading} />
      ) : items.length === 0 ? (
        <EmptyState>{r.empty}</EmptyState>
      ) : (
        <ul>
          {items.map((x) => {
            const standing = recordStanding(x, today);
            return (
              <li key={x.id} className="flex flex-col gap-1 border-b border-line px-4 py-3 text-sm last:border-b-0">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                  <bdi dir="ltr" className="font-medium">
                    {x.course.code}
                  </bdi>
                  <bdi className={x.voided ? "line-through" : undefined}>{inLang(x.course.name)}</bdi>
                  <Pill tone={tones[standing]}>{r.standing[standing]}</Pill>
                </div>
                <p className="text-meta text-muted">
                  {fill(r.line, {
                    date: day(x.completedOn) ?? "",
                    version: numbers.format(x.version),
                    how: (r.how as Record<string, string>)[x.how] ?? r.how.other,
                  })}
                  {x.expiresOn && <> · {fill(r.expires, { date: day(x.expiresOn) ?? "" })}</>}
                </p>
                <p className="text-meta text-muted">
                  {r.certificate} <bdi dir="ltr" className="whitespace-nowrap">{x.certificateNumber}</bdi>
                  {x.externalIssuer && (
                    <span className="block">{fill(r.issuedBy, { issuer: x.externalIssuer, number: x.externalNumber ?? "" })}</span>
                  )}
                </p>
                {!x.voided &&
                  (certificate === x.id ? (
                    <CertificateDownload lang={lang} t={t} recordId={x.id} onClose={() => setCertificate(null)} />
                  ) : (
                    <div>
                      <button
                        type="button"
                        onClick={() => setCertificate(x.id)}
                        className="inline-flex items-center gap-1 text-meta font-medium text-accent-text hover:underline"
                      >
                        <FileDown className="size-3.5" aria-hidden />
                        {r.download}
                      </button>
                    </div>
                  ))}
                {mayVoid && !x.voided &&
                  (voiding === x.id ? (
                    <div className="mt-2">
                      <SignaturePrompt
                        words={{ ...t.signature, cancel: t.cancel }}
                        intro={<p>{r.voidIntro}</p>}
                        confirm={r.void}
                        comment={{ label: r.voidReason, required: true }}
                        explainError={explain}
                        onCancel={() => setVoiding(null)}
                        submit={async (password, reason) => {
                          await api(`/training/records/${x.id}/void`, { method: "POST", body: { reason: reason.trim(), password } });
                          setVoiding(null);
                          setSaid(r.voided);
                          setAgain((n) => n + 1);
                        }}
                      />
                    </div>
                  ) : (
                    <div>
                      <button
                        type="button"
                        onClick={() => {
                          setSaid(null);
                          setVoiding(x.id);
                        }}
                        className="text-meta font-medium text-accent-text hover:underline"
                      >
                        {r.void}
                      </button>
                    </div>
                  ))}
              </li>
            );
          })}
        </ul>
      )}
      <p className="border-t border-line px-4 py-3 text-sm">
        <Link href={`/${lang}/training/people/${userId}`} className="text-accent-text hover:underline">
          {r.openFile}
        </Link>
      </p>
    </Panel>
  );
}

/** On a person's page: their records, and training they did elsewhere, recorded by a manager. */
export function PersonTrainingRecords({ lang, t, userId }: { lang: string; t: TrainingText; userId: string }) {
  const session = useSession();
  const [round, setRound] = useState(0);
  const [adding, setAdding] = useState(false);
  const [courses, setCourses] = useState<Course[]>([]);
  const [said, setSaid] = useState<string | null>(null);
  const empty = { courseId: "", completedOn: "", expiresOn: "", issuer: "", number: "" };
  const [fields, setFields] = useState(empty);
  const explain = useExplain(t);
  const inLang = (x: Localized | null | undefined) => pick(x, lang, session.tenant.defaultLocale);
  const today = todayIn(session.tenant.timeZone);
  const r = t.records;
  const mayRecord = can(session, "training.manage") && !isReviewer(session) && userId !== session.user.id;
  useLayoutEffect(
    () => () => {
      setAdding(false);
      setSaid(null);
      setFields({ courseId: "", completedOn: "", expiresOn: "", issuer: "", number: "" });
    },
    [],
  );

  useEffect(() => {
    if (!adding) return;
    let current = true;
    api<{ items: Course[] }>("/training/courses?pageSize=100")
      .then((next) => current && setCourses(next.items.filter((c) => c.publishedVersion != null && c.active)))
      .catch(() => {});
    return () => {
      current = false;
    };
  }, [adding]);

  const set = (k: keyof typeof empty) => (e: { target: { value: string } }) => setFields((f) => ({ ...f, [k]: e.target.value }));

  return (
    <div className="flex flex-col gap-3">
      <TrainingRecords lang={lang} t={t} userId={userId} round={round} title={r.ofPerson} quietWhenRefused />
      {said && (
        <p role="status" className="text-sm text-accent-text">
          {said}
        </p>
      )}
      {mayRecord &&
        (adding ? (
          <div className="rounded-panel border border-line bg-sunken p-4">
            <h3 className="mb-3 text-sm font-semibold">{r.external}</h3>
            <SignaturePrompt
              words={{ ...t.signature, cancel: t.cancel }}
              intro={<p>{r.externalIntro}</p>}
              confirm={r.record}
              explainError={explain}
              onCancel={() => setAdding(false)}
              submit={async (password) => {
                await api("/training/records/external", {
                  method: "POST",
                  body: {
                    userId,
                    courseId: fields.courseId,
                    completedOn: fields.completedOn,
                    expiresOn: fields.expiresOn || null,
                    issuer: fields.issuer.trim(),
                    number: fields.number.trim(),
                    password,
                  },
                });
                setFields(empty);
                setAdding(false);
                setSaid(r.recorded);
                setRound((n) => n + 1);
              }}
            >
              <div className="flex flex-col gap-3">
                <Field label={r.course}>
                  <select required value={fields.courseId} onChange={set("courseId")} className={inputClass}>
                    <option value="" disabled>
                      {t.choose}
                    </option>
                    {courses.map((c) => (
                      <option key={c.id} value={c.id}>
                        {`${c.code} · \u2068${inLang(c.name)}\u2069`}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label={r.completedOn}>
                  <input type="date" required max={today} dir="ltr" value={fields.completedOn} onChange={set("completedOn")} className={inputClass} />
                </Field>
                <Field label={r.expiresOn} help={r.expiresHelp}>
                  <input type="date" min={fields.completedOn || undefined} dir="ltr" value={fields.expiresOn} onChange={set("expiresOn")} className={inputClass} />
                </Field>
                <Field label={r.issuer}>
                  <input required maxLength={200} dir="auto" value={fields.issuer} onChange={set("issuer")} className={inputClass} />
                </Field>
                <Field label={r.number}>
                  <input required maxLength={100} dir="ltr" value={fields.number} onChange={set("number")} className={inputClass} />
                </Field>
              </div>
            </SignaturePrompt>
          </div>
        ) : (
          <div>
            <Button
              variant="secondary"
              onClick={() => {
                setSaid(null);
                setAdding(true);
              }}
            >
              {r.external}
            </Button>
          </div>
        ))}
    </div>
  );
}
