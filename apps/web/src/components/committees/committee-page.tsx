"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { FormDialog, localizedIn, useExplain } from "@/components/actions/parts";
import { useSession } from "@/components/shell/session";
import { hasModule } from "@/components/shell/subscription";
import { Banner } from "@/components/ui/banner";
import { Button } from "@/components/ui/button";
import { Field, inputClass } from "@/components/ui/field";
import { LocalizedField } from "@/components/ui/localized-field";
import { EmptyState, Panel } from "@/components/ui/panel";
import { Pill } from "@/components/ui/pill";
import { RecordHeader } from "@/components/ui/record-header";
import { ErrorState, Skeleton } from "@/components/ui/states";
import { api, statusOf } from "@/lib/api";
import { meetingPath, type CommitteePage as Loaded, type Meeting, type Named } from "@/lib/committees";
import { dateTimeFormat, dayFormat, fill, numberFormat } from "@/lib/format";
import { isReviewer } from "@/lib/identity";
import { bandTone, type Band } from "@/lib/risks";
import { CommitteeForm } from "./committee-form";
import { ArisingList, MeetingPill, MeetingWhen, useInLang, type CommitteeWords } from "./parts";

/** A month sent as "2026-11" or a day of it, in the reader's words. */
function monthIn(lang: string, month: string) {
  const date = new Date(`${month.slice(0, 7)}-01T00:00:00Z`);
  return Number.isNaN(date.getTime()) ? month : dateTimeFormat(lang, "UTC", { month: "long", year: "numeric" }).format(date);
}

/**
 * A committee (docs/specs/committees.md): who sits on it, the packs it was
 * presented, the risks before it, its meetings, and the open actions from
 * its signed minutes, which are its matters arising.
 */
export function CommitteePage({ lang, t, a, bands }: CommitteeWords & { bands: Record<Band, string> }) {
  const session = useSession();
  const router = useRouter();
  const { id } = useParams<{ id: string }>();
  const inLang = useInLang(lang);
  const day = dayFormat(lang);
  const n = numberFormat(lang);
  const explain = useExplain(t.errors);
  const [data, setData] = useState<Loaded | null>(null);
  const [problem, setProblem] = useState<"missing" | "failed" | null>(null);
  const [round, setRound] = useState(0);
  const [planning, setPlanning] = useState(false);
  const [editing, setEditing] = useState(false);

  useEffect(() => {
    let current = true;
    api<Loaded>(`/committees/${id}`)
      .then((next) => {
        if (!current) return;
        setData(next);
        setProblem(null);
      })
      .catch((err) => current && setProblem(statusOf(err) === 404 ? "missing" : "failed"));
    return () => {
      current = false;
    };
  }, [id, round]);

  if (problem || !data || data.committee.id !== id) {
    return problem ? (
      <ErrorState onRetry={problem === "failed" ? () => setRound((r) => r + 1) : undefined}>
        {problem === "missing" ? t.notFound : t.loadErrorOne}
      </ErrorState>
    ) : (
      <Skeleton label={t.loading} rows={6} />
    );
  }

  const { committee, members, you } = data;
  const reviewer = isReviewer(session);
  const mayPlan = you.prepares && committee.active && !reviewer;
  const manages = session.scope?.["committees.manage"] === "all" && !reviewer;
  const upcoming = [...data.meetings].reverse().find((m) => m.status === "planned" || m.status === "draft");
  const overdue = data.mattersArising.filter((x) => x.overdue).length;
  const names = (people: Named[]) =>
    people.length === 0 ? (
      <p className="text-sm text-muted">{t.page.nobody}</p>
    ) : (
      <ul className="flex flex-col gap-1 text-sm">
        {people.map((p) => (
          <li key={p.id}>
            <bdi>{inLang(p.name) || t.someone}</bdi>
          </li>
        ))}
      </ul>
    );

  return (
    <>
      <RecordHeader
        title={inLang(committee.name)}
        trail={[{ text: inLang(committee.name) }]}
        status={!committee.active && <Pill tone="neutral">{t.list.inactive}</Pill>}
        facts={[
          {
            label: t.page.chairs,
            value: members.chairs.length ? (
              <span className="flex flex-col">
                {members.chairs.map((c) => (
                  <bdi key={c.id}>{inLang(c.name) || t.someone}</bdi>
                ))}
              </span>
            ) : (
              t.page.nobody
            ),
          },
          { label: t.list.nextMeeting, value: upcoming ? <MeetingWhen day={day(upcoming.meetingOn)} time={upcoming.startsAtTime} /> : t.list.noMeeting },
          { label: t.page.cadence, value: t.frequencies[data.cadence?.frequency ?? "none"] },
          {
            label: t.list.openActions,
            value: (
              <>
                {n.format(data.mattersArising.length)}
                {overdue > 0 && (
                  <span className="ms-2 text-danger">{fill(t.labelled, { label: t.list.overdue, value: n.format(overdue) })}</span>
                )}
              </>
            ),
          },
        ]}
        primary={mayPlan && <Button onClick={() => setPlanning(true)}>{t.page.plan}</Button>}
        more={manages ? [{ key: "edit", label: t.list.edit, onSelect: () => setEditing(true) }] : []}
      />
      {!committee.active && (
        <Banner tone="info" className="mt-4">
          <p>{t.page.inactive}</p>
        </Banner>
      )}
      {data.cadence?.notMet && data.cadence.dueBy && (
        <Banner tone="danger" className="mt-4">
          <p>
            {data.cadence.lastMetOn
              ? fill(t.page.notMet, { date: day(data.cadence.lastMetOn) ?? "", dueBy: day(data.cadence.dueBy) ?? "" })
              : fill(t.page.neverMet, { dueBy: day(data.cadence.dueBy) ?? "" })}
          </p>
        </Banner>
      )}

      <div className="mt-6 grid items-start gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <div className="flex min-w-0 flex-col gap-6">
          <Panel title={t.page.mattersArising}>
            <p className="border-b border-line px-4 py-2 text-meta text-muted lg:px-5">{t.page.mattersHelp}</p>
            <ArisingList lang={lang} t={t} a={a} actions={data.mattersArising} from empty={t.page.noMatters} />
          </Panel>

          <Panel title={t.page.meetings}>
            {data.meetings.length === 0 ? (
              <EmptyState>{t.page.noMeetings}</EmptyState>
            ) : (
              <ul>
                {data.meetings.map((m) => (
                  <li key={m.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3 last:border-b-0 lg:px-5">
                    <Link href={meetingPath(lang, m.id)} className="flex flex-wrap items-baseline gap-x-3 hover:underline">
                      <bdi dir="ltr" className="font-medium text-accent-text">
                        {m.reference}
                      </bdi>
                      <span className="text-sm">
                        <MeetingWhen day={day(m.meetingOn)} time={m.startsAtTime} />
                      </span>
                    </Link>
                    <MeetingPill t={t} status={m.status} />
                  </li>
                ))}
              </ul>
            )}
          </Panel>

          {data.allActions && (
            <Panel
              title={t.page.allActions}
              actions={
                // The tracker, filtered to this committee: with the actions module only.
                hasModule(session, "actions") &&
                data.allActions.length > 0 && (
                  <Link href={`/${lang}/actions?committeeId=${committee.id}`} className="text-sm text-accent-text hover:underline">
                    {t.page.inTracker}
                  </Link>
                )
              }
            >
              <p className="border-b border-line px-4 py-2 text-meta text-muted lg:px-5">{t.page.allActionsHelp}</p>
              <ArisingList lang={lang} t={t} a={a} actions={data.allActions} from empty={t.page.noActions} />
            </Panel>
          )}
        </div>

        <div className="flex min-w-0 flex-col gap-6">
          <Panel title={t.page.members}>
            <div className="flex flex-col gap-4 p-4 lg:p-5">
              <div>
                <h3 className="mb-1 text-meta text-muted">{t.page.chairs}</h3>
                {names(members.chairs)}
              </div>
              <div>
                <h3 className="mb-1 text-meta text-muted">{t.page.membersList}</h3>
                {names(members.members)}
              </div>
            </div>
          </Panel>

          <Panel title={t.page.packs}>
            {data.packs.length === 0 ? (
              <EmptyState>{t.page.noPacks}</EmptyState>
            ) : (
              <ul>
                {data.packs.map((p) => (
                  <li key={p.id} className="flex flex-wrap items-baseline justify-between gap-2 border-b border-line px-4 py-3 text-sm last:border-b-0 lg:px-5">
                    <Link href={`/${lang}/reports/packs/${p.id}`} className="font-medium text-accent-text hover:underline">
                      <bdi dir="ltr">{p.number}</bdi>
                    </Link>
                    <span className="text-muted">{monthIn(lang, p.month)}</span>
                  </li>
                ))}
              </ul>
            )}
          </Panel>

          {data.escalatedRisks && (
            <Panel title={t.page.escalatedRisks}>
              {data.escalatedRisks.length === 0 ? (
                <EmptyState>{t.page.noRisks}</EmptyState>
              ) : (
                <ul>
                  {data.escalatedRisks.map((r) => {
                    const band = typeof r.band === "string" && Object.hasOwn(bandTone, r.band) ? (r.band as Band) : null;
                    return (
                      <li key={r.id} className="flex flex-col gap-1 border-b border-line px-4 py-3 last:border-b-0 lg:px-5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <Link href={`/${lang}/risks/${r.id}`} className="font-medium text-accent-text hover:underline">
                            <bdi dir="ltr">{r.reference}</bdi>
                          </Link>
                          {band && <Pill tone={bandTone[band]}>{bands[band]}</Pill>}
                        </div>
                        <p className="text-sm break-words">
                          <bdi>{inLang(r.title)}</bdi>
                        </p>
                        <p className="text-meta text-muted">
                          {r.lastReviewedOn ? fill(t.page.lastReviewed, { date: day(r.lastReviewedOn) ?? "" }) : t.page.notReviewed}
                        </p>
                      </li>
                    );
                  })}
                </ul>
              )}
            </Panel>
          )}
        </div>
      </div>

      <FormDialog
        open={planning}
        onClose={() => setPlanning(false)}
        title={t.meeting.planTitle}
        intro={t.meeting.planIntro}
        confirm={t.meeting.planConfirm}
        busyLabel={t.saving}
        explain={explain}
        done={t.meeting.planned}
        onSubmit={async (form) => {
          const place = localizedIn(form.place);
          const made = await api<Meeting>(`/committees/${committee.id}/meetings`, {
            method: "POST",
            body: { meetingOn: form.meetingOn, ...(form.startsAtTime ? { startsAtTime: form.startsAtTime } : {}), ...(place ? { place } : {}), ...(form.packId ? { packId: form.packId } : {}) },
          });
          router.push(meetingPath(lang, made.id));
        }}
      >
        <Field label={t.meeting.day}>
          <input type="date" name="meetingOn" required dir="ltr" className={`${inputClass} sm:max-w-56`} />
        </Field>
        <Field label={t.meeting.time} optional help={fill(t.meeting.timeHelp, { zone: session.tenant.timeZone })}>
          <input type="time" name="startsAtTime" dir="ltr" className={`${inputClass} sm:max-w-56`} />
        </Field>
        <LocalizedField label={t.meeting.place} name="place" locales={session.tenant.locales} maxLength={200} />
        <Field label={t.meeting.pack} optional>
          <select name="packId" defaultValue="" className={inputClass}>
            <option value="">{t.meeting.noPack}</option>
            {data.packs.map((p) => (
              <option key={p.id} value={p.id}>
                {fill(t.page.packOf, { number: p.number, month: monthIn(lang, p.month) })}
              </option>
            ))}
          </select>
        </Field>
      </FormDialog>

      {manages && (
        <CommitteeForm lang={lang} t={t} open={editing} editing={committee.id} onClose={() => setEditing(false)} onSaved={() => setRound((r) => r + 1)} />
      )}
    </>
  );
}
