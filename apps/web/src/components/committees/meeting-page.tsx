"use client";

import { AuditTrailLink } from "@/components/shell/audit-trail-link";
import { ArrowDown, ArrowUp, Download, Plus } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { ActionFields, FormDialog, actionInput, areaClass, localizedIn, useExplain, usePeopleOptions, useUnits, type Person } from "@/components/actions/parts";
import { useSession } from "@/components/shell/session";
import type { SignatureWords } from "@/components/signing/signature-prompt";
import { SigningDialog } from "@/components/signing/signing-dialog";
import { Banner } from "@/components/ui/banner";
import { Filled } from "@/components/ui/filled";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/dialog";
import { Field, inputClass } from "@/components/ui/field";
import { LocalizedField } from "@/components/ui/localized-field";
import { PeopleChecklist } from "@/components/ui/person-select";
import { Pill } from "@/components/ui/pill";
import { Menu, type MenuItem } from "@/components/ui/menu";
import { EmptyState, Panel } from "@/components/ui/panel";
import { RecordHeader } from "@/components/ui/record-header";
import { ErrorState, Skeleton } from "@/components/ui/states";
import { Tag } from "@/components/ui/tag";
import { useToast } from "@/components/ui/toast";
import { api, codeOf, download, statusOf } from "@/lib/api";
import { committeePath, type CommitteePage, type Meeting, type MinuteItem, type ProposedAction } from "@/lib/committees";
import { dateTimeFormat, dayFormat, fill, languageNameIn, momentFrom, numberFormat } from "@/lib/format";
import { isReviewer } from "@/lib/identity";
import { useCopy } from "@/lib/use-copy";
import { ItemRecordsDialog, ItemRecordsList, recordTypesOn } from "./item-records";
import { ArisingList, ClockTime, MeetingPill, useInLang, type CommitteeWords } from "./parts";

type Open =
  | { kind: "edit" | "attendees" | "send" | "sign" | "return" | "cancel" | "addItem" }
  | { kind: "editItem" | "removeItem" | "addAfter" | "records"; item: MinuteItem }
  /** A proposed action of an item: a new one, or the one at `index`. */
  | { kind: "propose"; item: MinuteItem; index: number | null }
  | null;

/** The answers that mean the page is behind what is stored. */
const BEHIND = ["stale_meeting", "minutes_frozen", "content_changed", "items_mismatch", "not_awaiting_signature", "not_signed"];

/** A proposed action as the API takes it back, when its item's list is replaced. */
const kept = (p: ProposedAction) => ({
  title: p.title,
  description: p.description,
  ownerId: p.owner.id,
  dueOn: p.dueOn,
  orgUnitId: p.orgUnitId,
  strength: p.strength,
});

/**
 * One meeting of a committee (docs/specs/committees.md): planned, its
 * minutes written item by item, sent to a chair, signed, and from then on
 * fixed. What the reader may do is what the API's `you` says, on the
 * meeting and on its committee.
 */
export function MeetingPage({ lang, t, a, signature }: CommitteeWords & { signature: SignatureWords }) {
  const session = useSession();
  const toast = useToast();
  const { id } = useParams<{ id: string }>();
  const inLang = useInLang(lang);
  const day = dayFormat(lang);
  const n = numberFormat(lang);
  const moments = dateTimeFormat(lang, session.tenant.timeZone);
  const explain = useExplain(t.errors);
  const [meeting, setMeeting] = useState<Meeting | null>(null);
  const [committee, setCommittee] = useState<CommitteePage | null>(null);
  const [problem, setProblem] = useState<"missing" | "failed" | null>(null);
  const [round, setRound] = useState(0);
  const [open, setOpen] = useState<Open>(null);
  const [refused, setRefused] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  const [wholePrint, setWholePrint] = useState(false);
  const [copied, copy] = useCopy();
  const units = useUnits();

  useEffect(() => {
    let current = true;
    api<Meeting>(`/committees/meetings/${id}`)
      .then(async (next) => {
        // Its committee says who sits on it, and whether the reader prepares.
        const of = await api<CommitteePage>(`/committees/${next.committee.id}`).catch(() => null);
        if (!current) return;
        setMeeting(next);
        setCommittee(of);
        setProblem(null);
      })
      .catch((err) => current && setProblem(statusOf(err) === 404 ? "missing" : "failed"));
    return () => {
      current = false;
    };
  }, [id, round]);

  const sitting: Person[] = committee ? [...committee.members.chairs, ...committee.members.members] : [];
  const people = usePeopleOptions(
    [...sitting, ...(meeting?.items.flatMap((i) => i.proposedActions.map((p) => ({ id: p.owner.id, name: p.owner.name ?? {} }))) ?? [])],
    "committee",
    // Asked only of someone who writes these minutes or adds to them.
    !!meeting && (meeting.you.prepares || meeting.you.addsActions),
  );

  if (problem || !meeting || meeting.id !== id) {
    return problem ? (
      <ErrorState onRetry={problem === "failed" ? () => setRound((r) => r + 1) : undefined}>
        {problem === "missing" ? t.notFound : t.loadErrorOne}
      </ErrorState>
    ) : (
      <Skeleton label={t.loading} rows={6} />
    );
  }

  const reviewer = isReviewer(session);
  const prepares = meeting.you.prepares && !reviewer;
  const awaiting = meeting.status === "awaiting_signature";
  const signed = meeting.status === "signed";
  // Sending back and cancelling, as the API says the caller may.
  const maySendBack = meeting.you.maySendBack && !reviewer;
  const mayCancel = meeting.you.mayCancel && !reviewer;
  const moment = (iso: string | null | undefined) => {
    const at = momentFrom(iso);
    return at ? moments.format(at) : "";
  };
  const close = () => setOpen(null);
  const again = () => setRound((r) => r + 1);

  /** Sends a change to the meeting; a page that is behind is read again. */
  const change = async (path: string, method: string, body?: Record<string, unknown>) => {
    try {
      const next = await api<Meeting | undefined>(`/committees/meetings/${meeting.id}${path}`, { method, body });
      if (next && "items" in next) setMeeting(next);
      else again();
      setRefused(null);
    } catch (err) {
      if (BEHIND.includes(codeOf(err) ?? "")) again();
      throw err;
    }
  };
  /** A change with no form of its own: its refusal is said on the page. */
  const quietly = async (run: () => Promise<void>, done?: string) => {
    setWorking(true);
    try {
      await run();
      if (done) toast(done);
    } catch (err) {
      setRefused(explain(err));
    }
    setWorking(false);
  };
  const rev = { revision: meeting.revision };
  const proposedOf = (item: MinuteItem, next: ReturnType<typeof kept>[]) =>
    change(`/items/${item.id}/actions`, "PUT", { actions: next, ...rev });
  const move = (index: number, by: -1 | 1) => {
    const ids = meeting.items.map((i) => i.id);
    [ids[index], ids[index + by]] = [ids[index + by], ids[index]];
    return quietly(() => change("/items/order", "PUT", { itemIds: ids, ...rev }));
  };

  // The PDF in the reader's language where the client works in it.
  const { locales, defaultLocale } = session.tenant;
  const pdfLocale = locales.includes(lang) ? lang : defaultLocale;
  const languageName = languageNameIn(lang);
  const pdf = async (locale: string) => {
    setWorking(true);
    try {
      await download(`/committees/meetings/${meeting.id}/minutes.pdf?locale=${locale}`);
      setRefused(null);
    } catch (err) {
      // A PDF that could not be made is not a refusal of the reader.
      setRefused(statusOf(err) === 503 ? t.pdf.error : explain(err));
    }
    setWorking(false);
  };

  const more: MenuItem[] = [
    ...(signed ? locales.filter((l) => l !== pdfLocale).map((l) => ({ key: `pdf-${l}`, label: fill(t.pdf.inLanguage, { language: languageName(l) }), onSelect: () => void pdf(l) })) : []),
    ...(mayCancel ? [{ key: "cancel", label: t.cancel.button, danger: true, onSelect: () => setOpen({ kind: "cancel" }) }] : []),
  ];
  const chairs = (committee?.members.chairs ?? []).filter((c) => c.id !== session.user.id);
  const members = [...new Map([...sitting, ...meeting.attendees].map((p) => [p.id, p])).values()];
  const attendance = new Map(meeting.attendees.map((x) => [x.id, x.status]));
  const guests = meeting.inAttendance ?? [];
  const dt = "text-meta text-muted";
  const quiet = "inline-flex size-9 items-center justify-center rounded-control text-muted hover:bg-hover hover:text-foreground disabled:opacity-40 [@media(pointer:coarse)]:size-11";

  const itemFields = (item?: MinuteItem) => (
    <>
      {/* As on an investigation's notes (quality review 8). */}
      <Banner tone="info">{t.items.noNames}</Banner>
      <LocalizedField label={t.items.itemTitle} name="title" locales={locales} required={defaultLocale} maxLength={300} value={item?.title} />
      <LocalizedField label={t.items.discussion} name="discussion" locales={locales} multiline maxLength={8000} value={item?.discussion} />
      <LocalizedField label={t.items.decision} name="decision" locales={locales} multiline maxLength={4000} value={item?.decision} help={t.items.decisionHelp} />
    </>
  );
  const itemInput = (form: Record<string, unknown>) => ({
    title: localizedIn(form.title) ?? {},
    discussion: localizedIn(form.discussion),
    decision: localizedIn(form.decision),
    ...rev,
  });
  const proposing = open?.kind === "propose" ? open : null;
  // Naming records is offered only where the client has a kind of record to name.
  const namesRecords = prepares && recordTypesOn(session).length > 0;
  const naming = open?.kind === "records" ? open.item : null;

  return (
    <>
      <RecordHeader
        aside={<AuditTrailLink reference={meeting.reference} />}
        reference={meeting.reference}
        title={inLang(meeting.committee.name)}
        trail={[{ text: inLang(meeting.committee.name), href: `/committees/${meeting.committee.id}` }]}
        status={<MeetingPill t={t} status={meeting.status} />}
        facts={[
          { label: t.meeting.day, value: day(meeting.meetingOn) },
          ...(meeting.startsAtTime ? [{ label: t.meeting.time, value: <ClockTime time={meeting.startsAtTime} /> }] : []),
          { label: t.meeting.place, value: inLang(meeting.place) ? <bdi>{inLang(meeting.place)}</bdi> : t.meeting.noPlace },
          {
            label: t.meeting.pack,
            value: meeting.pack ? (
              <Link href={`/${lang}/reports/packs/${meeting.pack.id}`} className="text-accent-text hover:underline">
                <bdi dir="ltr">{meeting.pack.number}</bdi>
              </Link>
            ) : (
              t.meeting.noPack
            ),
          },
          { label: t.meeting.chair, value: meeting.chair ? <bdi>{inLang(meeting.chair.name) || t.someone}</bdi> : t.meeting.notSent },
        ]}
        primary={
          meeting.you.signs && !reviewer ? (
            <Button onClick={() => setOpen({ kind: "sign" })}>{t.sign.button}</Button>
          ) : prepares && meeting.items.length > 0 ? (
            <Button onClick={() => setOpen({ kind: "send" })}>{t.send.button}</Button>
          ) : signed ? (
            <Button onClick={() => void pdf(pdfLocale)} busy={working}>
              {!working && <Download className="size-4" aria-hidden />}
              {working ? t.pdf.making : t.pdf.button}
            </Button>
          ) : null
        }
        secondary={
          <>
            {prepares && (
              <Button variant="secondary" onClick={() => setOpen({ kind: "edit" })}>
                {t.meeting.edit}
              </Button>
            )}
            {maySendBack && (
              <Button variant="secondary" onClick={() => setOpen({ kind: "return" })}>
                {t.sendBack.button}
              </Button>
            )}
          </>
        }
        more={more}
      />

      <p className="mt-3 text-meta">
        <Link href={committeePath(lang, meeting.committee.id)} className="text-accent-text hover:underline">
          <bdi>{inLang(meeting.committee.name)}</bdi>
        </Link>
      </p>

      <div className="mt-4 flex flex-col gap-3 empty:hidden">
        {refused && (
          <Banner tone="danger">
            <p role="alert">{refused}</p>
          </Banner>
        )}
        {meeting.headerOnly && (
          <Banner tone="info" title={t.meeting.headerOnly}>
            <p>{t.meeting.headerOnlyHelp}</p>
          </Banner>
        )}
        {awaiting && !meeting.headerOnly && (
          <Banner tone="info">
            <p>{meeting.you.signs ? t.meeting.awaitingYou : fill(t.meeting.awaiting, { name: inLang(meeting.chair?.name) || t.someone })}</p>
          </Banner>
        )}
        {meeting.returned && meeting.status === "draft" && (
          <Banner tone="info" title={<Filled pattern={t.meeting.returnedBy} values={{ name: inLang(meeting.returned.by?.name) || t.someone, date: moment(meeting.returned.at) }} />}>
            {meeting.returned.comment && (
              <p dir="auto" className="break-words whitespace-pre-wrap">
                {meeting.returned.comment}
              </p>
            )}
          </Banner>
        )}
        {meeting.cancelled && (
          <Banner tone="info" title={fill(t.meeting.cancelledOn, { date: moment(meeting.cancelled.at) })}>
            {meeting.cancelled.reason && (
              <p dir="auto" className="break-words whitespace-pre-wrap">
                {meeting.cancelled.reason}
              </p>
            )}
          </Banner>
        )}
      </div>

      {!meeting.headerOnly && (
        <div className="mt-6 grid items-start gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
          <div className="flex min-w-0 flex-col gap-6">
            <Panel
              title={t.items.title}
              actions={
                prepares && (
                  <Button variant="secondary" size="sm" onClick={() => setOpen({ kind: "addItem" })}>
                    <Plus className="size-4" aria-hidden />
                    {t.items.add}
                  </Button>
                )
              }
            >
              {meeting.items.length === 0 ? (
                <EmptyState>{meeting.status === "planned" ? t.items.emptyPlanned : t.items.empty}</EmptyState>
              ) : (
                <ol>
                  {meeting.items.map((item, index) => {
                    const decision = inLang(item.decision);
                    const label = fill(t.items.number, { n: n.format(index + 1) });
                    return (
                      <li key={item.id} className="flex flex-col gap-3 border-b border-line px-4 py-4 last:border-b-0 lg:px-5">
                        <div className="flex items-start justify-between gap-2">
                          <h3 className="min-w-0 text-panel-title font-semibold break-words">
                            <span className="me-1 font-normal text-muted">{label}</span>{" "}
                            <bdi>{inLang(item.title)}</bdi>
                          </h3>
                          {prepares && (
                            <div className="flex shrink-0 items-center">
                              <button type="button" className={quiet} disabled={working || index === 0} onClick={() => void move(index, -1)} aria-label={fill(t.labelled, { label: t.items.moveUp, value: label })} title={t.items.moveUp}>
                                <ArrowUp className="size-4" aria-hidden />
                              </button>
                              <button
                                type="button"
                                className={quiet}
                                disabled={working || index === meeting.items.length - 1}
                                onClick={() => void move(index, 1)}
                                aria-label={fill(t.labelled, { label: t.items.moveDown, value: label })}
                                title={t.items.moveDown}
                              >
                                <ArrowDown className="size-4" aria-hidden />
                              </button>
                              <Menu
                                label={label}
                                items={[
                                  { key: "edit", label: t.items.edit, onSelect: () => setOpen({ kind: "editItem", item }) },
                                  { key: "remove", label: t.items.remove, danger: true, onSelect: () => setOpen({ kind: "removeItem", item }) },
                                ]}
                              />
                            </div>
                          )}
                        </div>
                        {inLang(item.discussion) && (
                          <div>
                            <h4 className={dt}>{t.items.discussion}</h4>
                            <p className="mt-0.5 text-sm break-words whitespace-pre-wrap">
                              <bdi>{inLang(item.discussion)}</bdi>
                            </p>
                          </div>
                        )}
                        <div>
                          <h4 className={dt}>{t.items.decision}</h4>
                          {decision ? (
                            <p className="mt-0.5 text-sm font-medium break-words whitespace-pre-wrap">
                              <bdi>{decision}</bdi>
                            </p>
                          ) : (
                            <p className="mt-0.5 text-sm text-muted">{t.items.noted}</p>
                          )}
                        </div>

                        {/* The incidents, investigations and risks it discussed, by reference (quality review 8). */}
                        {((item.records?.length ?? 0) > 0 || namesRecords) && (
                          <div>
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <h4 className={dt}>{t.records.title}</h4>
                              {namesRecords && (
                                <Button variant="quiet" size="sm" onClick={() => setOpen({ kind: "records", item })}>
                                  {(item.records?.length ?? 0) > 0 ? (
                                    t.records.edit
                                  ) : (
                                    <>
                                      <Plus className="size-4" aria-hidden />
                                      {t.records.add}
                                    </>
                                  )}
                                </Button>
                              )}
                            </div>
                            {(item.records?.length ?? 0) > 0 ? (
                              <ItemRecordsList lang={lang} t={t} records={item.records ?? []} />
                            ) : (
                              <p className="mt-0.5 text-sm text-muted">{t.records.none}</p>
                            )}
                          </div>
                        )}

                        {/* Until signed, what is proposed; from then on, the actions themselves. */}
                        {signed
                          ? (item.actions.length > 0 || meeting.you.addsActions) &&
                            !!decision && (
                              <div className="rounded-control border border-line">
                                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-sunken px-4 py-2 lg:px-5">
                                  <h4 className="text-sm font-medium">{t.proposed.arising}</h4>
                                  {meeting.you.addsActions && !reviewer && (
                                    <Button variant="quiet" size="sm" onClick={() => setOpen({ kind: "addAfter", item })}>
                                      <Plus className="size-4" aria-hidden />
                                      {t.proposed.addAfter}
                                    </Button>
                                  )}
                                </div>
                                <ArisingList lang={lang} t={t} a={a} actions={item.actions} empty={a.panel.empty} />
                              </div>
                            )
                          : !!decision &&
                            (item.proposedActions.length > 0 || prepares) && (
                              <div className="rounded-control border border-line">
                                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-sunken px-4 py-2">
                                  <h4 className="text-sm font-medium">{t.proposed.title}</h4>
                                  {prepares && (
                                    <Button variant="quiet" size="sm" onClick={() => setOpen({ kind: "propose", item, index: null })}>
                                      <Plus className="size-4" aria-hidden />
                                      {t.proposed.add}
                                    </Button>
                                  )}
                                </div>
                                {item.proposedActions.length === 0 ? (
                                  <p className="px-4 py-3 text-meta text-muted">{t.proposed.help}</p>
                                ) : (
                                  <ul>
                                    {item.proposedActions.map((p, at) => (
                                      <li key={p.id} className="flex items-start justify-between gap-2 border-b border-line px-4 py-2.5 last:border-b-0">
                                        <div className="min-w-0">
                                          <p className="text-sm break-words">
                                            <bdi>{inLang(p.title)}</bdi>
                                          </p>
                                          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-meta text-muted">
                                            {fill(t.proposed.ownerDue, { name: inLang(p.owner.name) || t.someone, date: day(p.dueOn) ?? "" })}
                                            <Tag>{a.strengthShort[p.strength]}</Tag>
                                          </p>
                                        </div>
                                        {prepares && (
                                          <Menu
                                            label={inLang(p.title)}
                                            items={[
                                              { key: "edit", label: t.proposed.edit, onSelect: () => setOpen({ kind: "propose", item, index: at }) },
                                              {
                                                key: "remove",
                                                label: t.proposed.remove,
                                                danger: true,
                                                onSelect: () =>
                                                  void quietly(() => proposedOf(item, item.proposedActions.filter((x) => x.id !== p.id).map(kept)), t.proposed.saved),
                                              },
                                            ]}
                                          />
                                        )}
                                      </li>
                                    ))}
                                  </ul>
                                )}
                              </div>
                            )}
                      </li>
                    );
                  })}
                </ol>
              )}
            </Panel>

            <Panel title={t.matters.title}>
              <p className="border-b border-line px-4 py-2 text-meta text-muted lg:px-5">{awaiting || signed ? t.matters.asSent : t.matters.live}</p>
              <ArisingList lang={lang} t={t} a={a} actions={meeting.mattersArising} from empty={t.matters.none} />
            </Panel>
          </div>

          <div className="flex min-w-0 flex-col gap-6">
            <Panel
              title={t.attendees.title}
              actions={
                prepares && (
                  <Button variant="secondary" size="sm" onClick={() => setOpen({ kind: "attendees" })}>
                    {t.attendees.edit}
                  </Button>
                )
              }
            >
              {meeting.attendees.length === 0 ? (
                <EmptyState>{t.attendees.none}</EmptyState>
              ) : (
                <ul>
                  {meeting.attendees.map((x) => (
                    <li key={x.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-2.5 text-sm last:border-b-0 lg:px-5">
                      <bdi>{inLang(x.name) || t.someone}</bdi>
                      <span className={x.status === "present" ? "" : "text-muted"}>{x.status === "absent" ? t.attendance.absentStatus : t.attendance[x.status]}</span>
                    </li>
                  ))}
                </ul>
              )}
              {meeting.quorum && meeting.quorum.required !== null && (
                <p className="flex flex-wrap items-center gap-2 border-t border-line px-4 py-2.5 text-sm lg:px-5">
                  {fill(t.attendees.quorum, { present: n.format(meeting.quorum.present), required: n.format(meeting.quorum.required) })}
                  <Pill tone={meeting.quorum.met ? "good" : "danger"}>{meeting.quorum.met ? t.attendees.quorumMet : t.attendees.quorumNotMet}</Pill>
                </p>
              )}
              {guests.length > 0 && (
                <div className="border-t border-line px-4 py-2.5 lg:px-5">
                  <h3 className="text-meta text-muted">{t.attendees.guests}</h3>
                  <ul className="mt-1 flex flex-col gap-1 text-sm">
                    {guests.map((g, i) => (
                      <li key={g.userId ?? `o${i}`}>
                        <bdi>{typeof g.name === "string" ? g.name : inLang(g.name) || t.someone}</bdi>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </Panel>

            {(meeting.contentHash || meeting.signedAt || meeting.preparedBy) && (
              <Panel title={t.meeting.about}>
                <div className="flex flex-col gap-3 p-4 text-sm lg:p-5">
                  {meeting.preparedBy && (
                    <div>
                      <p className="text-muted"><Filled pattern={t.meeting.preparedBy} values={{ name: inLang(meeting.preparedBy.name) || t.someone }} /></p>
                    </div>
                  )}
                  {meeting.signedAt && (
                    <div>
                      <p>{fill(t.meeting.signedBy, { name: inLang(meeting.signedBy?.name) || t.someone, date: moment(meeting.signedAt) })}</p>
                    </div>
                  )}
                  {meeting.sentAt && (
                    <div>
                      <p className="text-muted">{fill(t.meeting.sentTo, { name: inLang(meeting.chair?.name) || t.someone, date: moment(meeting.sentAt) })}</p>
                    </div>
                  )}
                  {meeting.contentHash && (
                    <dl>
                      <dt className={dt}>{t.meeting.fingerprint}</dt>
                      <dd className="mt-0.5">
                        <bdi dir="ltr" className="font-mono text-meta break-all">
                          {wholePrint ? meeting.contentHash : `${meeting.contentHash.slice(0, 8)}…${meeting.contentHash.slice(-8)}`}
                        </bdi>
                        <span className="mt-1 flex flex-wrap gap-2">
                          {!wholePrint && (
                            <Button variant="quiet" size="sm" onClick={() => setWholePrint(true)}>
                              {t.meeting.showAll}
                            </Button>
                          )}
                          <Button variant="quiet" size="sm" onClick={() => void copy(meeting.contentHash ?? "")}>
                            <span aria-live="polite">{copied ? t.meeting.copied : t.meeting.copy}</span>
                          </Button>
                        </span>
                        <span className="mt-1 block text-meta text-muted">{t.meeting.fingerprintHelp}</span>
                      </dd>
                    </dl>
                  )}
                </div>
              </Panel>
            )}
          </div>
        </div>
      )}

      {/* Plan and edit. */}
      <FormDialog
        open={open?.kind === "edit"}
        onClose={close}
        title={t.meeting.edit}
        intro={t.meeting.editHelp}
        confirm={t.save}
        busyLabel={t.saving}
        explain={explain}
        done={t.meeting.saved}
        onSubmit={(form) => change("", "PATCH", { meetingOn: form.meetingOn, startsAtTime: form.startsAtTime || null, place: localizedIn(form.place), packId: form.packId || null, ...rev })}
      >
        <Field label={t.meeting.day}>
          <input type="date" name="meetingOn" required defaultValue={meeting.meetingOn} dir="ltr" className={`${inputClass} sm:max-w-56`} />
        </Field>
        <Field label={t.meeting.time} optional help={fill(t.meeting.timeHelp, { zone: session.tenant.timeZone })}>
          <input type="time" name="startsAtTime" defaultValue={meeting.startsAtTime ?? ""} dir="ltr" className={`${inputClass} sm:max-w-56`} />
        </Field>
        <LocalizedField label={t.meeting.place} name="place" locales={locales} maxLength={200} value={meeting.place} />
        <Field label={t.meeting.pack} optional>
          <select name="packId" defaultValue={meeting.pack?.id ?? ""} className={inputClass}>
            <option value="">{t.meeting.noPack}</option>
            {(committee?.packs ?? []).map((p) => (
              <option key={p.id} value={p.id}>
                {p.number}
              </option>
            ))}
          </select>
        </Field>
      </FormDialog>

      {/* Attendance: members only, each present, with apologies, or not recorded. */}
      <FormDialog
        open={open?.kind === "attendees"}
        onClose={close}
        title={t.attendees.edit}
        intro={t.attendees.intro}
        confirm={t.save}
        busyLabel={t.saving}
        explain={explain}
        done={t.attendees.saved}
        wide
        onSubmit={(form, el) =>
          change("/attendees", "PUT", {
            attendees: Object.entries((form.who ?? {}) as Record<string, string>)
              .filter(([, status]) => status)
              .map(([userId, status]) => ({ userId, status })),
            // Who attended without being a member: staff by id, others by name, one a line.
            inAttendance: [
              ...new FormData(el).getAll("guestIds").map((userId) => ({ userId: String(userId) })),
              ...String(form.outsiders ?? "")
                .split("\n")
                .map((name) => name.trim())
                .filter(Boolean)
                .map((name) => ({ name })),
            ],
            ...rev,
          })
        }
      >
        <ul className="flex flex-col">
          {members.map((m) => {
            const name = inLang(m.name) || t.someone;
            return (
              <li key={m.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-line py-2 last:border-b-0">
                <bdi className="text-sm">{name}</bdi>
                <select name={`who.${m.id}`} defaultValue={attendance.get(m.id) ?? ""} aria-label={fill(t.attendees.statusOf, { name })} className={`${inputClass} w-auto min-w-36`}>
                  <option value="">{t.attendance.absent}</option>
                  <option value="present">{t.attendance.present}</option>
                  <option value="apologies">{t.attendance.apologies}</option>
                  <option value="absent">{t.attendance.absentStatus}</option>
                </select>
              </li>
            );
          })}
        </ul>
        <PeopleChecklist
          name="guestIds"
          legend={t.attendees.staffGuests}
          purpose="committee"
          chosen={guests.flatMap((g) => (g.userId && typeof g.name !== "string" ? [{ id: g.userId, name: g.name }] : []))}
          exclude={members.map((m) => m.id)}
        />
        <Field label={t.attendees.outsiders} optional>
          <textarea name="outsiders" rows={3} maxLength={4000} dir="auto" defaultValue={guests.flatMap((g) => (typeof g.name === "string" ? [g.name] : [])).join("\n")} className={areaClass} />
        </Field>
      </FormDialog>

      {/* Minute items. */}
      <FormDialog
        open={open?.kind === "addItem"}
        onClose={close}
        title={t.items.addTitle}
        confirm={t.items.add}
        busyLabel={t.saving}
        wide
        explain={explain}
        done={t.items.saved}
        onSubmit={(form) => change("/items", "POST", itemInput(form))}
      >
        {itemFields()}
      </FormDialog>
      <FormDialog
        open={open?.kind === "editItem"}
        onClose={close}
        title={t.items.editTitle}
        confirm={t.save}
        busyLabel={t.saving}
        wide
        explain={explain}
        done={t.items.saved}
        onSubmit={(form) => (open?.kind === "editItem" ? change(`/items/${open.item.id}`, "PATCH", itemInput(form)) : Promise.resolve())}
      >
        {itemFields(open?.kind === "editItem" ? open.item : undefined)}
      </FormDialog>
      <ConfirmDialog
        open={open?.kind === "removeItem"}
        onClose={close}
        title={t.items.remove}
        confirm={t.items.remove}
        busyLabel={t.items.removing}
        danger
        explain={explain}
        onConfirm={async () => {
          if (open?.kind !== "removeItem") return;
          await change(`/items/${open.item.id}?revision=${meeting.revision}`, "DELETE");
          toast(t.items.removed);
        }}
      >
        <p className="font-medium">
          <bdi>{open?.kind === "removeItem" ? inLang(open.item.title) : ""}</bdi>
        </p>
        <p className="mt-1">{t.items.removeBody}</p>
      </ConfirmDialog>

      {/* The records an item discussed: its whole list is sent each time. */}
      <ItemRecordsDialog
        key={naming?.id ?? "closed"}
        lang={lang}
        t={t}
        item={naming}
        onClose={close}
        explain={explain}
        onSave={(item, records) => change(`/items/${item.id}/records`, "PUT", { records, ...rev })}
      />

      {/* A decision's proposed actions: the item's whole list is sent each time. */}
      <FormDialog
        open={!!proposing}
        onClose={close}
        title={proposing?.index == null ? t.proposed.addTitle : t.proposed.editTitle}
        intro={t.proposed.help}
        confirm={t.save}
        busyLabel={t.saving}
        wide
        explain={explain}
        done={t.proposed.saved}
        onSubmit={(form) => {
          if (!proposing) return Promise.resolve();
          const next = proposing.item.proposedActions.map(kept) as Record<string, unknown>[];
          if (proposing.index == null) next.push(actionInput(form));
          else next[proposing.index] = actionInput(form);
          return change(`/items/${proposing.item.id}/actions`, "PUT", { actions: next, ...rev });
        }}
      >
        <ActionFields
          t={a}
          lang={lang}
          people={people}
          purpose="committee"
          units={units}
          unit="optional"
          hierarchy={false}
          defaultStrength="intermediate"
          value={
            proposing && proposing.index != null
              ? (({ owner, ...p }) => ({ ...p, ownerId: owner.id }))(proposing.item.proposedActions[proposing.index])
              : undefined
          }
        />
      </FormDialog>

      {/* After signing: an action added to a signed decision, through the engine. */}
      <FormDialog
        open={open?.kind === "addAfter"}
        onClose={close}
        title={t.proposed.addAfterTitle}
        intro={t.proposed.addAfterIntro}
        confirm={a.create}
        busyLabel={t.saving}
        wide
        explain={explain}
        done={t.proposed.added}
        onSubmit={(form) => (open?.kind === "addAfter" ? change(`/items/${open.item.id}/actions`, "POST", actionInput(form)) : Promise.resolve())}
      >
        <ActionFields t={a} lang={lang} people={people} purpose="committee" units={units} unit="optional" hierarchy={false} defaultStrength="intermediate" />
      </FormDialog>

      {/* Sending fixes the minutes; whoever sends them cannot sign them. */}
      <FormDialog
        open={open?.kind === "send"}
        onClose={close}
        title={t.send.title}
        intro={t.send.intro}
        confirm={t.send.confirm}
        busyLabel={t.send.sending}
        explain={explain}
        done={t.send.sent}
        onSubmit={(form) => change("/send", "POST", { chairId: form.chairId, ...rev })}
      >
        {/* Signing stays allowed without a quorum; the preparer is told before the minutes are fixed. */}
        {meeting.quorum && meeting.quorum.required !== null && !meeting.quorum.met && <Banner tone="warn">{t.send.noQuorum}</Banner>}
        {chairs.length === 0 && <Banner tone="warn">{t.send.noChair}</Banner>}
        <Field label={t.send.chair} help={t.send.chairHelp}>
          <select name="chairId" required defaultValue={chairs.length === 1 ? chairs[0].id : ""} disabled={chairs.length === 0} className={inputClass}>
            <option value="" disabled>
              {t.choose}
            </option>
            {chairs.map((c) => (
              <option key={c.id} value={c.id}>
                {inLang(c.name) || t.someone}
              </option>
            ))}
          </select>
        </Field>
      </FormDialog>

      <ConfirmDialog
        open={open?.kind === "return"}
        onClose={close}
        title={t.sendBack.button}
        confirm={t.sendBack.button}
        busyLabel={t.sendBack.busy}
        reason={{ label: t.sendBack.comment }}
        explain={explain}
        onConfirm={async (comment) => {
          await change("/return", "POST", { comment, ...rev });
          toast(t.sendBack.done);
        }}
      >
        {t.sendBack.body}
      </ConfirmDialog>

      <ConfirmDialog
        open={open?.kind === "cancel"}
        onClose={close}
        title={t.cancel.button}
        confirm={t.cancel.button}
        busyLabel={t.cancel.busy}
        danger
        reason={{ label: t.cancel.reason }}
        explain={explain}
        onConfirm={async (reason) => {
          await change("/cancel", "POST", { reason, ...rev });
          toast(t.cancel.done);
        }}
      >
        {t.cancel.body}
      </ConfirmDialog>

      {/* The chair's signature: who, what, its fingerprint, what it means, then the password. */}
      <SigningDialog
        open={open?.kind === "sign"}
        onClose={close}
        title={t.sign.title}
        signer={inLang(session.user.name)}
        subject={{ reference: meeting.reference, fingerprint: meeting.contentHash }}
        meaning={t.sign.meaning}
        confirm={t.sign.confirm}
        words={signature}
        explainError={explain}
        done={t.sign.done}
        submit={(password) => change("/sign", "POST", { password, contentHash: meeting.contentHash })}
      />
    </>
  );
}
