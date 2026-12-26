"use client";

import { useToast } from "@/components/ui/toast";
import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { useSession } from "@/components/shell/session";
import { LightHead } from "@/components/now/light-head";
import { useUiWords } from "@/components/ui/words";
import { countRing } from "@/lib/record-ring";
import { Button } from "@/components/ui/button";
import { Field, inputClass } from "@/components/ui/field";
import { LocalizedField } from "@/components/ui/localized-field";
import { Panel } from "@/components/ui/panel";
import { Pill } from "@/components/ui/pill";
import { api, detailsOf } from "@/lib/api";
import { dateTimeFormat, fill, momentFrom, numberFormat } from "@/lib/format";
import { isReviewer } from "@/lib/identity";
import { pick, type Localized } from "@/lib/localized";
import type { Attempt, AttemptResult, Course, QuizKind, QuizState } from "@/lib/training";
import { loadProblem, useExplain, type TrainingText } from "./common";
import { useStaff } from "./sessions";

const keys = "abcdefgh".split("");
const kinds: QuizKind[] = ["single", "multiple", "true_false"];

const localizedOf = (data: FormData, name: string, locales: string[]): Localized | null => {
  const out: Localized = {};
  for (const l of locales) {
    const v = String(data.get(`${name}.${l}`) ?? "").trim();
    if (v) out[l] = v;
  }
  return Object.keys(out).length ? out : null;
};

type Draft = { kind: QuizKind; options: number };

/** The quiz of a course's draft, for its managers and owner: its rules and questions. */
function QuizEditor({
  t,
  course,
  state,
  onSaved,
  onCancel,
}: {
  t: TrainingText;
  course: Course;
  state: QuizState;
  onSaved: () => void;
  onCancel: () => void;
}) {
  const q = t.quiz;
  const base = state.draft ?? state.published;
  const [shape, setShape] = useState<Draft[]>(
    base?.questions?.length
      ? base.questions.map((x) => ({ kind: x.kind, options: x.options.length }))
      : [{ kind: "single", options: 3 }],
  );
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const explain = useExplain(t);
  const locales = course.locales;
  const old = (i: number) => base?.questions?.[i];

  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const num = (n: string) => (String(data.get(n) ?? "").trim() === "" ? null : Number(data.get(n)));
    const questions = shape.map((s, i) => {
      const n = s.kind === "true_false" ? 2 : s.options;
      const right = (k: string) =>
        s.kind === "multiple" ? data.get(`correct${i}-${k}`) === "on" : data.get(`correct${i}`) === k;
      return {
        kind: s.kind,
        prompt: localizedOf(data, `prompt${i}`, locales),
        options: keys.slice(0, n).map((k) => ({ key: k, label: localizedOf(data, `option${i}-${k}`, locales), correct: right(k) })),
        explanation: localizedOf(data, `explanation${i}`, locales),
      };
    });
    setBusy(true);
    setError(null);
    try {
      await api(`/training/courses/${course.id}/quiz`, {
        method: "PUT",
        body: {
          passMark: num("passMark") ?? 80,
          questionsPerAttempt: num("questionsPerAttempt"),
          maxAttempts: num("maxAttempts") ?? 3,
          waitMinutes: num("waitMinutes") ?? 0,
          timeLimitMinutes: num("timeLimitMinutes"),
          questions,
          revision: course.revision,
        },
      });
      onSaved();
    } catch (err) {
      setError(explain(err));
      setBusy(false);
    }
  }

  return (
    <form onSubmit={save} className="flex flex-col gap-4 p-4">
      <p className="text-sm text-muted">{q.editorHelp}</p>
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label={q.passMark}>
          <input name="passMark" type="number" min={1} max={100} required dir="ltr" defaultValue={base?.passMark ?? 80} className={inputClass} />
        </Field>
        <Field label={q.maxAttempts}>
          <input name="maxAttempts" type="number" min={1} max={10} required dir="ltr" defaultValue={base?.maxAttempts ?? 3} className={inputClass} />
        </Field>
        <Field label={q.waitMinutes} help={q.waitMinutesHelp}>
          <input name="waitMinutes" type="number" min={0} max={10080} required dir="ltr" defaultValue={base?.waitMinutes ?? 0} className={inputClass} />
        </Field>
        <Field label={q.timeLimit} help={q.emptyNoLimit}>
          <input name="timeLimitMinutes" type="number" min={1} max={240} dir="ltr" defaultValue={base?.timeLimitMinutes ?? ""} className={inputClass} />
        </Field>
        <Field label={q.perAttempt} help={q.perAttemptHelp}>
          <input name="questionsPerAttempt" type="number" min={1} max={100} dir="ltr" defaultValue={base?.questionsPerAttempt ?? ""} className={inputClass} />
        </Field>
      </div>
      {shape.map((s, i) => {
        const n = s.kind === "true_false" ? 2 : s.options;
        const was = old(i);
        return (
          <fieldset key={i} className="flex flex-col gap-3 rounded-md border border-line bg-panel p-3">
            <legend className="px-1 text-sm font-medium">{fill(q.question, { n: String(i + 1) })}</legend>
            <Field label={q.kind}>
              <select
                value={s.kind}
                onChange={(e) => setShape(shape.map((x, j) => (j === i ? { ...x, kind: e.target.value as QuizKind } : x)))}
                className={`${inputClass} sm:max-w-64`}
              >
                {kinds.map((k) => (
                  <option key={k} value={k}>
                    {q.kinds[k]}
                  </option>
                ))}
              </select>
            </Field>
            <LocalizedField label={q.prompt} name={`prompt${i}`} locales={course.locales} required multiline maxLength={1000} value={was?.prompt} />
            {keys.slice(0, n).map((k, j) => (
              <div key={k} className="flex flex-col gap-2 rounded-md border border-line p-2">
                <LocalizedField
                  label={fill(q.option, { n: String(j + 1) })}
                  name={`option${i}-${k}`}
                  locales={course.locales}
                  required
                  maxLength={500}
                  value={was?.options[j]?.label ?? (s.kind === "true_false" ? null : undefined)}
                />
                <label className="flex min-h-9 items-center gap-2 text-sm">
                  {s.kind === "multiple" ? (
                    <input type="checkbox" name={`correct${i}-${k}`} defaultChecked={!!was?.options[j]?.correct} className="size-4 accent-accent" />
                  ) : (
                    <input type="radio" name={`correct${i}`} value={k} required defaultChecked={!!was?.options[j]?.correct} className="size-4 accent-accent" />
                  )}
                  {q.right}
                </label>
              </div>
            ))}
            {s.kind !== "true_false" && (
              <div className="flex flex-wrap gap-2">
                {n < 8 && (
                  <Button variant="secondary" onClick={() => setShape(shape.map((x, j) => (j === i ? { ...x, options: x.options + 1 } : x)))}>
                    {q.addOption}
                  </Button>
                )}
                {n > 2 && (
                  <Button variant="secondary" onClick={() => setShape(shape.map((x, j) => (j === i ? { ...x, options: x.options - 1 } : x)))}>
                    {q.removeOption}
                  </Button>
                )}
              </div>
            )}
            <LocalizedField label={q.explanation} name={`explanation${i}`} locales={course.locales} multiline maxLength={1000} value={was?.explanation} />
            {shape.length > 1 && (
              <div>
                <Button variant="secondary" onClick={() => setShape(shape.filter((_, j) => j !== i))}>
                  {q.removeQuestion}
                </Button>
              </div>
            )}
          </fieldset>
        );
      })}
      <div>
        <Button variant="secondary" onClick={() => setShape([...shape, { kind: "single", options: 3 }])}>
          {q.addQuestion}
        </Button>
      </div>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={busy}>
          {t.save}
        </Button>
        <Button variant="secondary" onClick={onCancel}>
          {t.cancel}
        </Button>
      </div>
    </form>
  );
}

/** An attempt being taken: the questions in the order given, then the answer. */
function TakeAttempt({ lang, t, attempt, onDone }: { lang: string; t: TrainingText; attempt: Attempt; onDone: (r: AttemptResult) => void }) {
  const session = useSession();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // The question in the light, and which have an answer.
  const [at, setAt] = useState(0);
  const [answered, setAnswered] = useState<boolean[]>(() => attempt.questions.map(() => false));
  const form = useRef<HTMLFormElement>(null);
  const explain = useExplain(t);
  const ui = useUiWords();
  const inLang = (x: Localized | null | undefined) => pick(x, lang, session.tenant.defaultLocale);
  const moments = dateTimeFormat(lang, session.tenant.timeZone, { timeStyle: "short" });
  const numbers = numberFormat(lang);
  const q = t.quiz;
  const last = attempt.questions.length - 1;

  /** Shows a question and puts the reader at its start: what they were on is gone from the page. */
  const go = (to: number) => {
    setAt(to);
    requestAnimationFrame(() => form.current?.querySelector<HTMLElement>(`[data-question="${to}"]`)?.focus());
  };

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    // Enter on an answer goes on to the next question; only the last one sends.
    if (at < last) return go(at + 1);
    const data = new FormData(e.currentTarget);
    const answers = Object.fromEntries(
      attempt.questions.map((x) => [
        x.id,
        x.kind === "multiple"
          ? x.options.filter((o) => data.get(`a-${x.id}-${o.key}`) === "on").map((o) => o.key)
          : data.get(`a-${x.id}`)
            ? [String(data.get(`a-${x.id}`))]
            : [],
      ]),
    );
    setBusy(true);
    setError(null);
    try {
      onDone(await api<AttemptResult>(`/training/attempts/${attempt.id}/submit`, { method: "POST", body: { answers } }));
    } catch (err) {
      setError(explain(err));
      setBusy(false);
    }
  }

  return (
    <form
      ref={form}
      onSubmit={submit}
      onChange={(e) => {
        const data = new FormData(e.currentTarget);
        setAnswered(attempt.questions.map((x) => (x.kind === "multiple" ? x.options.some((o) => data.get(`a-${x.id}-${o.key}`) === "on") : data.has(`a-${x.id}`))));
      }}
      className="p-2 lg:p-4"
    >
      <LightHead
        className="quiz-stage"
        ring={{
          mood: "calm",
          arcs: countRing(answered),
          big: `${numbers.format(at + 1)}/${numbers.format(last + 1)}`,
          small: q.title,
          label: fill(q.question, { n: `${numbers.format(at + 1)}/${numbers.format(last + 1)}` }),
        }}
      >
        <div className="light-words">
          <p className="text-sm text-muted">
            {fill(q.attemptLine, { n: numbers.format(attempt.number) })}
            {attempt.deadlineAt && <> · {fill(q.deadline, { time: moments.format(momentFrom(attempt.deadlineAt) ?? new Date()) })}</>}
          </p>
          {/* Every question stays in the form, so an answer given is kept; one is shown. */}
          {attempt.questions.map((x, i) => (
            <fieldset key={x.id} hidden={i !== at}>
              <legend data-question={i} tabIndex={-1} className="mt-2 outline-none">
                <span className="block text-sm font-medium text-muted">{fill(q.question, { n: numbers.format(i + 1) })}</span>
                <span dir="auto" className="mt-1 block text-xl font-semibold whitespace-pre-line lg:text-2xl">{inLang(x.prompt)}</span>
              </legend>
              {x.kind === "multiple" && <p className="mt-1 text-sm text-muted">{q.chooseAll}</p>}
              <div className="light-facts mt-4 grid gap-2.5 lg:clear-none">
                {x.options.map((o) => (
                  <label key={o.key} className="quiz-answer">
                    {x.kind === "multiple" ? (
                      <input type="checkbox" name={`a-${x.id}-${o.key}`} className="mt-0.5 size-5 shrink-0 accent-accent" />
                    ) : (
                      <input type="radio" name={`a-${x.id}`} value={o.key} className="mt-0.5 size-5 shrink-0 accent-accent" />
                    )}
                    <bdi>{inLang(o.label)}</bdi>
                  </label>
                ))}
              </div>
            </fieldset>
          ))}
          {error && (
            <p role="alert" className="mt-4 text-sm font-medium">
              {error}
            </p>
          )}
          <div className="mt-5 flex flex-wrap gap-2">
            {at > 0 && (
              <Button variant="secondary" size="lg" onClick={() => go(at - 1)}>
                {ui?.previous}
              </Button>
            )}
            {at < last ? (
              <Button key="next" size="lg" onClick={() => go(at + 1)}>
                {ui?.next}
              </Button>
            ) : (
              <Button key="send" type="submit" size="lg" disabled={busy}>
                {q.submit}
              </Button>
            )}
          </div>
        </div>
      </LightHead>
    </form>
  );
}

/** Extra attempts for someone who used theirs, given by a manager with a reason. */
function GrantAttempts({ lang, t, courseId, onDone }: { lang: string; t: TrainingText; courseId: string; onDone: (text: string) => void }) {
  const session = useSession();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const people = useStaff(open);
  const explain = useExplain(t);
  const inLang = (x: Localized | null | undefined) => pick(x, lang, session.tenant.defaultLocale);
  const q = t.quiz;
  if (!open)
    return (
      <div className="border-t border-line p-4">
        <Button variant="secondary" onClick={() => setOpen(true)}>
          {q.grant}
        </Button>
      </div>
    );
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        setError(null);
        try {
          const next = await api<{ left: number }>(`/training/courses/${courseId}/attempts/grant`, {
            method: "POST",
            body: { userId: String(data.get("userId")), extra: Number(data.get("extra")), reason: String(data.get("reason") ?? "").trim() },
          });
          setOpen(false);
          onDone(fill(q.granted, { left: numberFormat(lang).format(next.left) }));
        } catch (err) {
          setError(explain(err));
        }
      }}
      className="flex flex-col gap-3 border-t border-line p-4"
    >
      <Field label={q.person}>
        <select name="userId" required defaultValue="" className={`${inputClass} sm:max-w-md`}>
          <option value="" disabled>
            {t.choose}
          </option>
          {people
            .filter((p) => p.id !== session.user.id)
            .map((p) => (
              <option key={p.id} value={p.id}>
                {inLang(p.name)}
              </option>
            ))}
        </select>
      </Field>
      <Field label={q.extra}>
        <input name="extra" type="number" min={1} max={10} required defaultValue={1} dir="ltr" className={`${inputClass} sm:max-w-32`} />
      </Field>
      <Field label={q.grantReason}>
        <input name="reason" required maxLength={1000} dir="auto" className={inputClass} />
      </Field>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="submit">{q.grant}</Button>
        <Button variant="secondary" onClick={() => setOpen(false)}>
          {t.cancel}
        </Button>
      </div>
    </form>
  );
}

/**
 * On a course's page: its quiz. Managers and the owner write it on a
 * draft and give extra attempts; a person asked to take the course
 * starts an attempt, answers, and sees the result.
 */
export function QuizPanel({ lang, t, course, onCourseChanged }: { lang: string; t: TrainingText; course: Course; onCourseChanged: () => void }) {
  const session = useSession();
  const [state, setState] = useState<QuizState | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [round, setRound] = useState(0);
  const [editing, setEditing] = useState(false);
  const [attempt, setAttempt] = useState<Attempt | null>(null);
  const [result, setResult] = useState<AttemptResult | null>(null);
  const [said, setSaid] = useState<{ ok: boolean; text: string } | null>(null);
  const toast = useToast();
  const explain = useExplain(t);
  const numbers = numberFormat(lang);
  const q = t.quiz;
  const reviewer = isReviewer(session);
  useLayoutEffect(
    () => () => {
      setEditing(false);
      setAttempt(null);
      setResult(null);
      setSaid(null);
    },
    [],
  );

  useEffect(() => {
    let current = true;
    api<QuizState>(`/training/courses/${course.id}/quiz`)
      .then((next) => {
        if (!current) return;
        setState(next);
        setFailed(null);
      })
      .catch((err) => current && setFailed(loadProblem(err)));
    return () => {
      current = false;
    };
  }, [course.id, round]);

  if (failed) return null;
  if (!state) return null;
  const quiz = state.published;
  const mine = state.mine;
  const writes = state.manages && !reviewer && !!course.draft;
  if (!quiz && !writes && !state.draft) return null;

  async function start() {
    setSaid(null);
    setResult(null);
    try {
      setAttempt(await api<Attempt>(`/training/courses/${course.id}/attempts`, { method: "POST" }));
    } catch (err) {
      const until = detailsOf(err).until;
      setSaid({
        ok: false,
        text: typeof until === "string"
          ? fill(q.waitUntil, { at: dateTimeFormat(lang, session.tenant.timeZone).format(momentFrom(until) ?? new Date()) })
          : explain(err),
      });
    }
  }

  return (
    <Panel title={q.title}>
      {said && (
        <p role={said.ok ? "status" : "alert"} className={`px-4 pt-3 text-sm ${said.ok ? "text-accent-text" : "text-danger"}`}>
          {said.text}
        </p>
      )}
      {editing ? (
        <QuizEditor
          t={t}
          course={course}
          state={state}
          onCancel={() => setEditing(false)}
          onSaved={() => {
            setEditing(false);
            setSaid(null);
            toast(q.saved);
            setRound((n) => n + 1);
            onCourseChanged();
          }}
        />
      ) : attempt ? (
        <TakeAttempt
          lang={lang}
          t={t}
          attempt={attempt}
          onDone={(r) => {
            setAttempt(null);
            setResult(r);
            setRound((n) => n + 1);
          }}
        />
      ) : (
        <div className="flex flex-col gap-3 p-4 text-sm">
          {quiz ? (
            <p>
              {fill(q.rules, {
                count: numbers.format(quiz.questionsPerAttempt ?? quiz.questionCount),
                mark: numbers.format(quiz.passMark),
                attempts: numbers.format(quiz.maxAttempts),
              })}
              {quiz.timeLimitMinutes && <> {fill(q.timeRule, { minutes: numbers.format(quiz.timeLimitMinutes) })}</>}
            </p>
          ) : (
            <p className="text-muted">{q.noneYet}</p>
          )}
          {state.draft && state.manages && (
            <p className="text-meta text-muted">{fill(q.draftCount, { count: numbers.format(state.draft.questionCount) })}</p>
          )}
          {result && (
            <div className={`rounded-md border px-3 py-2 ${result.passed ? "border-accent bg-accent-soft" : "border-danger bg-danger-soft"}`} role="status">
              <p className="font-medium">
                {result.timeUp
                  ? q.timeUp
                  : fill(result.passed ? q.passed : q.failed, { score: numbers.format(result.score), mark: numbers.format(result.passMark) })}
              </p>
              {result.wrong.length > 0 && <p>{fill(q.wrongCount, { count: numbers.format(result.wrong.length) })}</p>}
            </div>
          )}
          {mine && (
            <div className="flex flex-col gap-1">
              <p className="flex flex-wrap items-center gap-2">
                {mine.passed ? <Pill tone="good">{q.youPassed}</Pill> : <span>{fill(q.left, { left: numbers.format(mine.left), allowed: numbers.format(mine.allowed) })}</span>}
              </p>
              {mine.attempts.filter((a) => a.submittedAt).length > 0 && (
                <ul className="text-meta text-muted">
                  {mine.attempts
                    .filter((a) => a.submittedAt)
                    .map((a) => (
                      <li key={a.id}>
                        {fill(q.attemptScore, {
                          n: numbers.format(a.number),
                          score: numbers.format(a.score ?? 0),
                          outcome: a.passed ? q.outcomePassed : q.outcomeFailed,
                        })}
                      </li>
                    ))}
                </ul>
              )}
              {!mine.passed && mine.left > 0 && quiz && !reviewer && (
                <div className="mt-1">
                  <Button onClick={() => void start()}>
                    {mine.attempts.some((a) => !a.submittedAt) ? q.resume : q.start}
                  </Button>
                </div>
              )}
            </div>
          )}
          {writes && (
            <div>
              <Button variant="secondary" onClick={() => setEditing(true)}>
                {state.draft?.questionCount ? q.edit : q.write}
              </Button>
            </div>
          )}
        </div>
      )}
      {state.manages && !reviewer && quiz && !editing && !attempt && (
        <GrantAttempts lang={lang} t={t} courseId={course.id} onDone={(text) => {
          setSaid(null);
          toast(text);
        }} />
      )}
    </Panel>
  );
}

