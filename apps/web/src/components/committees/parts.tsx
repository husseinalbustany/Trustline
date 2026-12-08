"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { StatePill } from "@/components/actions/parts";
import { useSession } from "@/components/shell/session";
import { EmptyState } from "@/components/ui/panel";
import { Pill } from "@/components/ui/pill";
import { Tag } from "@/components/ui/tag";
import type { ActionsText } from "@/lib/actions";
import { meetingPath, meetingTone, type ActionArising, type CommitteesText, type MeetingStatus } from "@/lib/committees";
import { dayFormat, fill } from "@/lib/format";
import { pick, type Localized } from "@/lib/localized";

export type CommitteeWords = {
  lang: string;
  t: CommitteesText;
  /** The actions' words: their states, fields and strengths. */
  a: ActionsText;
};

/** Text a client wrote, in the reader's language. */
export function useInLang(lang: string) {
  const session = useSession();
  return (text: Localized | null | undefined) => pick(text, lang, session.tenant.defaultLocale);
}

/** A time of day (HH:mm, on the client's clock): one piece, left to right in every language. */
export function ClockTime({ time }: { time: string }) {
  return (
    <bdi dir="ltr" className="tabular-nums">
      {time}
    </bdi>
  );
}

/** A meeting's day, and its time of day when it was given one. */
export function MeetingWhen({ day, time }: { day: ReactNode; time?: string | null }) {
  return (
    <>
      {day}
      {time && (
        <>
          {" · "}
          <ClockTime time={time} />
        </>
      )}
    </>
  );
}

export function MeetingPill({ t, status }: { t: CommitteesText; status: MeetingStatus }) {
  return <Pill tone={meetingTone[status]}>{t.status[status]}</Pill>;
}

/**
 * Actions arising from signed minutes: each opens in the tracker, when the
 * client has it. `from` names the meeting each came from, for a list
 * across meetings (matters arising).
 */
export function ArisingList({ lang, t, a, actions, from = false, empty }: CommitteeWords & { actions: ActionArising[]; from?: boolean; empty: string }) {
  const inLang = useInLang(lang);
  const day = dayFormat(lang);
  if (actions.length === 0) return <EmptyState>{empty}</EmptyState>;
  return (
    <ul>
      {actions.map((action) => (
        <li key={action.id} className="flex flex-col gap-1 border-b border-line px-4 py-3 last:border-b-0 lg:px-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            {/* An action's page is core: it opens whatever the client's modules. */}
            <Link href={`/${lang}/actions/${action.id}`} className="font-medium text-accent-text hover:underline">
              <bdi dir="ltr">{action.reference}</bdi>
            </Link>
            <StatePill t={a} action={{ ...action, awaitingCheck: action.status === "completed" }} />
          </div>
          <p className="text-sm break-words">
            <bdi>{inLang(action.title)}</bdi>
          </p>
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-meta text-muted">
            <span>{fill(t.proposed.ownerDue, { name: inLang(action.owner.name) || t.someone, date: day(action.dueOn) ?? "" })}</span>
            {from && (
              <Link href={meetingPath(lang, action.meeting.id)} className="hover:text-foreground hover:underline">
                {fill(t.matters.from, { reference: action.meeting.reference })}
              </Link>
            )}
            {action.addedAfterSigning && <Tag>{t.proposed.addedAfterSigning}</Tag>}
          </p>
        </li>
      ))}
    </ul>
  );
}
