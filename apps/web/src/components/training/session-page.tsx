"use client";

import { ErrorState, Skeleton } from "@/components/ui/states";
import Link from "next/link";
import { useParams } from "next/navigation";
import { QRCodeSVG } from "qrcode.react";
import { useEffect, useLayoutEffect, useState, type FormEvent } from "react";
import { useSession } from "@/components/shell/session";
import { SignaturePrompt } from "@/components/signing/signature-prompt";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/dialog";
import { Field, inputClass } from "@/components/ui/field";
import { useRings } from "@/components/now/use-ring";
import { RecordHeader } from "@/components/ui/record-header";
import { EmptyState, Panel } from "@/components/ui/panel";
import { Pill } from "@/components/ui/pill";
import { useToast } from "@/components/ui/toast";
import { api, statusOf } from "@/lib/api";
import { dateTimeFormat, fill, momentFrom, numberFormat } from "@/lib/format";
import { isReviewer } from "@/lib/identity";
import { pick, type Localized } from "@/lib/localized";
import { coursePath, type SessionPersonState, type TrainingSession } from "@/lib/training";
import { useExplain, type TrainingText } from "./common";
import { PeoplePicker } from "./people-picker";
import { SessionSheet } from "./session-sheet";
import { statusTone } from "./sessions";

const personTone = { invited: "neutral", attended: "good", absent: "danger", excused: "neutral", not_yet: "info" } as const;

/** The sentence an attendee signs, in the reader's language. */
export function useStatement(t: TrainingText, lang: string, s: TrainingSession | null) {
  const session = useSession();
  const inLang = (x: Localized | null | undefined) => pick(x, lang, session.tenant.defaultLocale);
  const day = dateTimeFormat(lang, session.tenant.timeZone, { dateStyle: "long" });
  if (!s) return "";
  // On the job: the person was watched doing the task, not taught it.
  return fill(s.course.delivery === "on_the_job" ? t.sessions.statementObserved : t.sessions.statement, {
    course: inLang(s.course.name),
    code: s.course.code,
    version: numberFormat(lang).format(s.course.version),
    day: day.format(momentFrom(s.startsAt) ?? new Date()),
    trainers: s.trainers.map((x) => inLang(x.name)).join(t.separator),
  });
}

/** The check-in code while signing is open, renewed before it runs out. */
function CheckInCode({ t, lang, id }: { t: TrainingText; lang: string; id: string }) {
  const [code, setCode] = useState<{ code: string; validForMs: number } | null>(null);
  const [failed, setFailed] = useState(false);
  const [round, setRound] = useState(0);
  useEffect(() => {
    let current = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    api<{ code: string; validForMs: number }>(`/training/sessions/${id}/qr`)
      .then((next) => {
        if (!current) return;
        setCode(next);
        setFailed(false);
        timer = setTimeout(() => setRound((n) => n + 1), Math.max(5_000, next.validForMs - 2_000));
      })
      .catch(() => current && setFailed(true));
    return () => {
      current = false;
      if (timer) clearTimeout(timer);
    };
  }, [id, round]);
  if (failed) return <p className="text-sm text-danger">{t.loadError}</p>;
  if (!code) return <p className="text-sm text-muted">{t.loading}</p>;
  const url = `${window.location.origin}/${lang}/training/check-in/${id}?c=${encodeURIComponent(code.code)}`;
  return (
    <div className="flex flex-col items-center gap-2 p-4">
      <div className="qr-plate">
        <QRCodeSVG value={url} size={240} marginSize={1} />
      </div>
      <p className="max-w-sm text-center text-sm text-muted">{t.sessions.qrHelp}</p>
    </div>
  );
}

/** A session: when and where, who teaches it, its list and signed attendance. */
export function SessionPage({ lang, t }: { lang: string; t: TrainingText }) {
  const session = useSession();
  const { id } = useParams<{ id: string }>();
  const [s, setS] = useState<TrainingSession | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [said, setSaid] = useState<{ ok: boolean; text: string } | null>(null);
  const [open, setOpen] = useState<null | "people" | "cancel" | "qr" | "shared" | "signOff" | "sign">(null);
  const [row, setRow] = useState<null | { userId: string; what: "strike" | "paper" | "state" }>(null);
  const [signer, setSigner] = useState("");
  const [busy, setBusy] = useState(false);
  const explain = useExplain(t);
  const toast = useToast();
  const rings = useRings(lang);
  const moments = dateTimeFormat(lang, session.tenant.timeZone);
  const inLang = (x: Localized | null | undefined) => pick(x, lang, session.tenant.defaultLocale);
  const statement = useStatement(t, lang, s);
  const x = t.sessions;
  const [adding, setAdding] = useState<Map<string, Localized>>(new Map());
  useLayoutEffect(
    () => () => {
      setOpen(null);
      setRow(null);
      setSigner("");
      setAdding(new Map());
      setSaid(null);
    },
    [],
  );

  useEffect(() => {
    let current = true;
    api<TrainingSession>(`/training/sessions/${id}`)
      .then((next) => current && setS(next))
      .catch((err) => current && setProblem(statusOf(err) === 404 ? x.notFound : t.loadError));
    return () => {
      current = false;
    };
  }, [id, t, x.notFound]);

  if (problem || !s || s.id !== id) return problem ? <ErrorState>{problem}</ErrorState> : <Skeleton label={t.loading} rows={6} />;
  const moves = isReviewer(session) ? [] : s.moves;
  const current = s;

  /** Sends a move; throws what the API answered. */
  async function send(path: string, body: Record<string, unknown>) {
    const next = await api<TrainingSession>(`/training/sessions/${current.id}${path}`, {
      method: path === "/people" || path === "/states" ? "PUT" : path === "" ? "PATCH" : "POST",
      body: { ...body, revision: current.revision },
    });
    setS(next);
    setOpen(null);
    setRow(null);
    setAdding(new Map());
  }

  async function step(path: string, body: Record<string, unknown>, done: string) {
    setBusy(true);
    setSaid(null);
    try {
      await send(path, body);
      toast(done);
    } catch (err) {
      setSaid({ ok: false, text: explain(err) });
    }
    setBusy(false);
  }

  const reload = async () => setS(await api<TrainingSession>(`/training/sessions/${current.id}`));
  const toggle = (what: NonNullable<typeof open>) => {
    setSaid(null);
    setOpen(open === what ? null : what);
  };
  const observed = s.course.delivery === "on_the_job";
  const stateWord = (st: SessionPersonState) => (observed && st === "not_yet" ? x.notYetCompetent : x.personState[st]);
  const signedOffBy = s.signedOffBy ? s.trainers.find((tr) => tr.id === s.signedOffBy) : null;
  const waiting = (s.list ?? []).filter((p) => p.state === "invited" || p.state === "not_yet");
  // What the API offers now, the signing moves first.
  const offered: { key: string; label: string; run: () => void; expands?: boolean }[] = [
    ...(moves.includes("sign") ? [{ key: "sign", label: x.signMine, run: () => toggle("sign") }] : []),
    ...(moves.includes("sign_off") ? [{ key: "signOff", label: x.signOff, run: () => toggle("signOff") }] : []),
    ...(moves.includes("open_signing")
      ? [{ key: "open_signing", label: x.openSigning, run: () => void step("/signing/open", {}, x.signingOpened) }]
      : []),
    ...(moves.includes("qr") ? [{ key: "qr", label: x.showQr, run: () => toggle("qr"), expands: true }] : []),
    ...(moves.includes("sign_for_attendee") ? [{ key: "shared", label: x.sharedDevice, run: () => toggle("shared"), expands: true }] : []),
    ...(moves.includes("people") ? [{ key: "people", label: x.changeList, run: () => toggle("people"), expands: true }] : []),
    ...(moves.includes("cancel") ? [{ key: "cancel", label: x.cancel, run: () => toggle("cancel") }] : []),
  ];
  const button = (m: (typeof offered)[number], variant: "primary" | "secondary") => (
    <Button
      key={m.key}
      variant={variant}
      disabled={busy && m.key === "open_signing"}
      aria-expanded={m.expands ? open === m.key : undefined}
      onClick={m.run}
    >
      {m.label}
    </Button>
  );

  return (
    <>
      <RecordHeader
        reference={s.reference}
        ring={
          s.status === "cancelled"
            ? null
            : rings?.stages({ at: ["planned", "signing", "held"].indexOf(s.status), of: 3, mine: offered.length > 0, word: x.status[s.status] })
        }
        title={inLang(s.course.name)}
        status={<Pill tone={statusTone[s.status]}>{x.status[s.status]}</Pill>}
        facts={[
          { label: x.startsAt, value: moments.format(momentFrom(s.startsAt) ?? new Date()) },
          { label: x.place, value: <bdi>{inLang(s.place)}</bdi> },
          {
            label: x.trainers,
            value: s.trainers.length ? s.trainers.map((tr) => inLang(tr.name)).join(t.separator) : "–",
          },
        ]}
        primary={offered[0] && button(offered[0], "primary")}
        secondary={offered.slice(1, 3).map((m) => button(m, "secondary"))}
        more={offered.slice(3).map((m) => ({ key: m.key, label: m.label, onSelect: m.run }))}
      />
      {s.status === "held" && s.signedOffAt && (
        <p className="mt-4 text-sm text-muted">
          {fill(x.signedOffBy, {
            name: signedOffBy ? inLang(signedOffBy.name) : t.someone,
            at: moments.format(momentFrom(s.signedOffAt) ?? new Date()),
          })}
        </p>
      )}
      {said && !said.ok && (
        <p role="alert" className="mt-4 rounded-control border border-danger/40 bg-danger-soft px-3 py-2 text-sm text-danger">
          {said.text}
        </p>
      )}

      {open === "sign" && (
        <div className="mt-4">
          <SignaturePrompt
            words={{ ...t.signature, cancel: t.cancel }}
            intro={<p>{statement}</p>}
            confirm={x.sign}
            explainError={explain}
            onCancel={() => setOpen(null)}
            submit={async (password) => {
              await api(`/training/sessions/${current.id}/attendance`, { method: "POST", body: { password } });
              setOpen(null);
              toast(x.signed);
              await reload();
            }}
          />
        </div>
      )}
      {open === "qr" && (
        <div className="mt-4">
          <Panel title={x.showQr}>
            <CheckInCode t={t} lang={lang} id={s.id} />
          </Panel>
        </div>
      )}
      {open === "shared" && (
        <div className="mt-4 flex flex-col gap-3 rounded-panel border border-line bg-sunken p-4">
          <p className="text-sm text-muted">{x.sharedHelp}</p>
          <Field label={x.who}>
            <select value={signer} onChange={(e) => setSigner(e.target.value)} className={`${inputClass} sm:max-w-md`}>
              <option value="">{t.choose}</option>
              {waiting.map((p) => (
                <option key={p.userId} value={p.userId}>
                  {inLang(p.name)}
                </option>
              ))}
            </select>
          </Field>
          {signer && (
            <SignaturePrompt
              key={signer}
              words={{ ...t.signature, cancel: t.cancel }}
              intro={<p>{statement}</p>}
              confirm={x.sign}
              explainError={explain}
              onCancel={() => setSigner("")}
              submit={async (password) => {
                await api(`/training/sessions/${current.id}/attendance`, { method: "POST", body: { userId: signer, password } });
                // Nothing of the last person stays on the shared screen.
                setSigner("");
                toast(x.sharedSigned);
                await reload();
              }}
            />
          )}
        </div>
      )}
      {open === "people" && (
        <form
          onSubmit={(e: FormEvent<HTMLFormElement>) => {
            e.preventDefault();
            const data = new FormData(e.currentTarget);
            const on = new Set((s.list ?? []).map((p) => p.userId));
            const add = [...adding.keys()].filter((id) => !on.has(id));
            const remove = (s.list ?? []).filter((p) => data.get(`p-${p.userId}`) !== "on").map((p) => p.userId);
            void step("/people", { add, remove, ...(data.get("fromAssignments") === "on" ? { fromAssignments: true } : {}) }, x.listSaved);
          }}
          className="mt-4 flex flex-col gap-3 rounded-panel border border-line bg-sunken p-4"
        >
          <label className="flex min-h-9 items-center gap-2 text-sm">
            <input type="checkbox" name="fromAssignments" className="size-4 accent-accent" />
            {x.fromAssignments}
          </label>
          {(s.list ?? []).length > 0 && (
            <fieldset className="flex flex-col gap-1">
              <legend className="mb-1 text-sm font-medium">{x.people}</legend>
              <div className="flex max-h-72 flex-col overflow-y-auto">
                {(s.list ?? []).map((p) => (
                  <label key={p.userId} className="flex min-h-9 items-center gap-2 text-sm">
                    <input type="checkbox" name={`p-${p.userId}`} defaultChecked className="size-4 accent-accent" />
                    <bdi>{inLang(p.name)}</bdi>
                  </label>
                ))}
              </div>
            </fieldset>
          )}
          <PeoplePicker
            lang={lang}
            t={t}
            legend={x.addPeople}
            chosen={adding}
            onChange={setAdding}
            exclude={[...s.trainers.map((tr) => tr.id), ...(s.list ?? []).map((p) => p.userId)]}
          />
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={busy}>{t.save}</Button>
            <Button variant="secondary" onClick={() => setOpen(null)}>{t.cancel}</Button>
          </div>
        </form>
      )}
      {open === "signOff" && (
        <div className="mt-4">
          <SignaturePrompt
            words={{ ...t.signature, cancel: t.cancel }}
            intro={<p>{observed ? x.signOffIntroObserved : x.signOffIntro}</p>}
            confirm={x.signOff}
            explainError={explain}
            onCancel={() => setOpen(null)}
            submit={async (password) => {
              const next = await api<TrainingSession>(`/training/sessions/${current.id}/sign-off`, {
                method: "POST",
                body: { password, revision: current.revision },
              });
              setS(next);
              setOpen(null);
              toast(x.signedOff);
            }}
          />
        </div>
      )}
      <ConfirmDialog
        open={open === "cancel"}
        onClose={() => setOpen(null)}
        title={x.cancel}
        confirm={x.cancel}
        danger
        reason={{ label: x.cancelReason }}
        explain={explain}
        onConfirm={async (reason) => {
          await send("/cancel", { reason });
          setSaid(null);
          toast(x.cancelled);
        }}
      >
        <p>
          <bdi dir="ltr" className="font-medium">{s.reference}</bdi> <bdi>{inLang(s.course.name)}</bdi>
          <span className="block text-muted">
            {fill(x.when, { starts: moments.format(momentFrom(s.startsAt) ?? new Date()), place: inLang(s.place) })}
          </span>
        </p>
      </ConfirmDialog>
      {(() => {
        const p = row?.what === "strike" ? (s.list ?? []).find((q) => q.userId === row.userId) : undefined;
        return (
          <ConfirmDialog
            open={!!p}
            onClose={() => setRow(null)}
            title={x.strike}
            confirm={x.strike}
            danger
            reason={{ label: x.strikeReason }}
            explain={explain}
            onConfirm={async (reason) => {
              if (!p) return;
              await send(`/attendance/${p.attendanceId}/strike`, { reason });
              setSaid(null);
              toast(x.struckDone);
            }}
          >
            {p && (
              <p>
                <bdi className="font-medium">{inLang(p.name)}</bdi>
                {p.signedAt && (
                  <span className="block text-muted">
                    {fill(p.how === "paper" ? x.enteredAt : x.signedAt, {
                      at: moments.format(momentFrom(p.signedAt) ?? new Date()),
                      how: (x.how as Record<string, string>)[p.how ?? ""] ?? "",
                    })}
                  </span>
                )}
              </p>
            )}
          </ConfirmDialog>
        );
      })()}

      <div className="mt-6 grid items-start gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <Panel title={x.list}>
          {!s.list ? (
            <div className="p-4 text-sm">
              {s.me ? (
                <p>
                  {x.yourState} <Pill tone={personTone[s.me.state]}>{stateWord(s.me.state)}</Pill>
                </p>
              ) : (
                <p className="text-muted">{x.listHidden}</p>
              )}
            </div>
          ) : s.list.length === 0 ? (
            <EmptyState>{x.listEmpty}</EmptyState>
          ) : (
            <ul>
              {s.list.map((p) => (
                <li key={p.userId} className="flex flex-col gap-2 border-b border-line px-4 py-3 text-sm last:border-b-0">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                    <bdi className={`font-medium ${p.struck ? "line-through" : ""}`}>{inLang(p.name)}</bdi>
                    <Pill tone={p.struck ? "danger" : p.how === "paper" ? "neutral" : personTone[p.state]}>
                      {p.struck
                        ? x.struck
                        : p.how === "paper"
                          ? p.paperReference
                            ? fill(x.fromPaperSheet, { sheet: p.paperReference })
                            : x.fromPaper
                          : stateWord(p.state)}
                    </Pill>
                    {p.signedAt && (
                      <span className="text-meta text-muted">
                        {fill(p.how === "paper" ? x.enteredAt : x.signedAt, {
                          at: moments.format(momentFrom(p.signedAt) ?? new Date()),
                          how: (x.how as Record<string, string>)[p.how ?? ""] ?? "",
                        })}
                      </span>
                    )}
                  </div>
                  {p.struck && p.strikeReason && (
                    <p className="text-meta text-muted">{fill(x.struckBecause, { reason: p.strikeReason })}</p>
                  )}
                  {row?.userId === p.userId && row.what !== "strike" ? (
                    <form
                      onSubmit={(e: FormEvent<HTMLFormElement>) => {
                        e.preventDefault();
                        const data = new FormData(e.currentTarget);
                        if (row.what === "paper")
                          void step("/paper", { userId: p.userId, paperReference: String(data.get("paperReference") ?? "").trim() }, x.paperDone);
                        else void step("/states", { states: [{ userId: p.userId, state: String(data.get("state")) }] }, t.saved);
                      }}
                      className="flex flex-col gap-2"
                    >
                      {row.what === "paper" && (
                        <Field label={x.paperReference} help={x.paperHelp}>
                          <input name="paperReference" required maxLength={100} dir="ltr" className={`${inputClass} sm:max-w-64`} />
                        </Field>
                      )}
                      {row.what === "state" && (
                        <Field label={x.markAs}>
                          <select name="state" defaultValue="absent" className={`${inputClass} sm:max-w-64`}>
                            {(["absent", "excused", "not_yet"] as const).map((st) => (
                              <option key={st} value={st}>
                                {stateWord(st as SessionPersonState)}
                              </option>
                            ))}
                          </select>
                        </Field>
                      )}
                      <div className="flex flex-wrap gap-2">
                        <Button type="submit" variant="secondary" disabled={busy}>
                          {row.what === "paper" ? x.paper : t.save}
                        </Button>
                        <Button variant="secondary" onClick={() => setRow(null)}>{t.cancel}</Button>
                      </div>
                    </form>
                  ) : (
                    <div className="flex flex-wrap gap-x-4">
                      {moves.includes("strike") && p.attendanceId && !p.struck && (
                        <button type="button" onClick={() => setRow({ userId: p.userId, what: "strike" })} className="text-meta font-medium text-accent-text hover:underline">
                          {x.strike}
                        </button>
                      )}
                      {moves.includes("paper") && !p.attendanceId && (
                        <button type="button" onClick={() => setRow({ userId: p.userId, what: "paper" })} className="text-meta font-medium text-accent-text hover:underline">
                          {x.paper}
                        </button>
                      )}
                      {moves.includes("states") && !p.attendanceId && (
                        <button type="button" onClick={() => setRow({ userId: p.userId, what: "state" })} className="text-meta font-medium text-accent-text hover:underline">
                          {x.markAs}
                        </button>
                      )}
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Panel>
        <Panel title={t.courses.details}>
          <dl className="flex flex-col gap-3 p-4 text-sm">
            <div>
              <dt className="text-meta text-muted">{x.course}</dt>
              <dd>
                <Link href={coursePath(lang, s.course.id)} className="text-accent-text hover:underline">
                  <bdi dir="ltr">{s.course.code}</bdi>
                </Link>{" "}
                {fill(x.version, { version: numberFormat(lang).format(s.course.version) })}
              </dd>
            </div>
            <div>
              <dt className="text-meta text-muted">{x.trainers}</dt>
              <dd>{s.trainers.map((tr) => inLang(tr.name)).join(t.separator) || "—"}</dd>
            </div>
            <div>
              <dt className="text-meta text-muted">{x.endsAt}</dt>
              <dd>{moments.format(momentFrom(s.endsAt) ?? new Date())}</dd>
            </div>
            {s.capacity && (
              <div>
                <dt className="text-meta text-muted">{x.capacity}</dt>
                <dd>{numberFormat(lang).format(s.capacity)}</dd>
              </div>
            )}
          </dl>
        </Panel>
      </div>
      {s.status === "held" && (s.isTrainer || s.manages) && (
        <div className="mt-6">
          <SessionSheet lang={lang} t={t} sessionId={s.id} observed={observed} />
        </div>
      )}
    </>
  );
}
