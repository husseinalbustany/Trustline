"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Filled } from "@/components/ui/filled";
import { Panel } from "@/components/ui/panel";
import { ErrorState } from "@/components/ui/states";
import { api, statusOf } from "@/lib/api";
import { meetingPath, type CommitteesText, type DiscussedAt as Discussed, type RecordType } from "@/lib/committees";
import { dayFormat, numberFormat } from "@/lib/format";
import { useInLang } from "./parts";

export type DiscussedWords = CommitteesText["discussed"];

/**
 * "Discussed at {committee} on {date}": the signed minutes of committees
 * the reader reads that named this record, newest first, one line per
 * item. Hidden while loading, when there is none, and when the reader
 * may not read the record (the API's 404).
 */
export function DiscussedAt({ lang, t, type, id }: { lang: string; t: DiscussedWords; type: RecordType; id: string }) {
  const inLang = useInLang(lang);
  const day = dayFormat(lang);
  const n = numberFormat(lang);
  const [items, setItems] = useState<Discussed[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [round, setRound] = useState(0);

  useEffect(() => {
    let current = true;
    api<{ items: Discussed[] }>(`/committees/discussed?type=${type}&id=${encodeURIComponent(id)}`)
      .then((answer) => {
        if (!current) return;
        setItems(answer.items);
        setFailed(false);
      })
      .catch((err) => {
        if (!current) return;
        // Not readable here: nothing to say. Anything else is said, with a retry.
        setItems([]);
        setFailed(statusOf(err) !== 404);
      });
    return () => {
      current = false;
    };
  }, [type, id, round]);

  if (failed) {
    return (
      <Panel title={t.title}>
        <ErrorState onRetry={() => setRound((r) => r + 1)}>{t.loadError}</ErrorState>
      </Panel>
    );
  }
  if (!items || items.length === 0) return null;

  return (
    <Panel title={t.title}>
      <ul>
        {items.map((x) => (
          <li key={x.item.id} className="border-b border-line px-4 py-2.5 text-sm last:border-b-0 lg:px-5">
            <Link href={meetingPath(lang, x.meeting.id)} className="text-accent-text hover:underline">
              <Filled pattern={t.line} values={{ committee: inLang(x.committee.name), date: day(x.meeting.meetingOn) ?? x.meeting.meetingOn }} />
            </Link>
            <p className="text-meta text-muted">
              <Filled
                pattern={t.item}
                values={{ meeting: <bdi dir="ltr">{x.meeting.reference}</bdi>, n: n.format(x.item.position) }}
              />
              {inLang(x.item.title) && (
                <>
                  {" · "}
                  <bdi>{inLang(x.item.title)}</bdi>
                </>
              )}
            </p>
          </li>
        ))}
      </ul>
    </Panel>
  );
}
