"use client";

import { Plus } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useSession } from "@/components/shell/session";
import { Button } from "@/components/ui/button";
import { DataList, ListEmpty, type Column } from "@/components/ui/data-list";
import { Filled } from "@/components/ui/filled";
import { PageHeader } from "@/components/ui/page-header";
import { Panel } from "@/components/ui/panel";
import { Pill } from "@/components/ui/pill";
import { Tag } from "@/components/ui/tag";
import { api } from "@/lib/api";
import { committeePath, type CommitteeRow, type CommitteesText } from "@/lib/committees";
import { dayFormat, fill, numberFormat } from "@/lib/format";
import { isReviewer } from "@/lib/identity";
import { CommitteeForm } from "./committee-form";
import { MeetingWhen, useInLang } from "./parts";

/**
 * The committees the reader may read: their own, as a member or chair, or
 * every one with `committees.view` or `committees.manage`. Whoever holds
 * `committees.manage` for the whole organization keeps them here.
 */
export function CommitteesList({ lang, t }: { lang: string; t: CommitteesText }) {
  const session = useSession();
  const inLang = useInLang(lang);
  const day = dayFormat(lang);
  const n = numberFormat(lang);
  const [rows, setRows] = useState<CommitteeRow[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [round, setRound] = useState(0);
  const [form, setForm] = useState<{ editing: string | null } | null>(null);
  const manages = session.scope?.["committees.manage"] === "all" && !isReviewer(session);

  useEffect(() => {
    let current = true;
    api<{ items: CommitteeRow[] }>("/committees")
      .then((list) => {
        if (!current) return;
        setRows(list.items);
        setFailed(false);
      })
      .catch(() => current && setFailed(true));
    return () => {
      current = false;
    };
  }, [round]);

  const next = (c: CommitteeRow) =>
    !c.active ? (
      <Pill tone="neutral">{t.list.inactive}</Pill>
    ) : (
      <span className="flex flex-wrap items-center gap-2">
        {c.nextMeeting ? <MeetingWhen day={day(c.nextMeeting.meetingOn)} time={c.nextMeeting.startsAtTime} /> : <span className="text-muted">{t.list.noMeeting}</span>}
        {/* Time run out: it has not met within its frequency. */}
        {c.notMet && <Pill tone="danger">{t.list.notMet}</Pill>}
      </span>
    );
  const overdue = (c: CommitteeRow) =>
    c.overdueActions > 0 ? <span className="font-medium text-danger">{n.format(c.overdueActions)}</span> : <span className="text-muted">{n.format(0)}</span>;

  const columns: Column<CommitteeRow>[] = [
    { key: "name", header: t.list.name, cell: (c) => <bdi>{inLang(c.name)}</bdi> },
    { key: "role", header: t.list.role, cell: (c) => <Tag>{t.roles[c.role]}</Tag> },
    { key: "open", header: t.list.openActions, cell: (c) => n.format(c.openActions), align: "end" },
    { key: "overdue", header: t.list.overdue, cell: overdue, align: "end" },
    { key: "next", header: t.list.nextMeeting, cell: next },
  ];

  const add = manages && (
    <Button onClick={() => setForm({ editing: null })}>
      <Plus className="size-4" aria-hidden />
      {t.form.new}
    </Button>
  );

  return (
    <>
      <PageHeader title={t.title} description={t.description} actions={add} />
      <Panel className="mt-6">
        <DataList
          caption={t.list.caption}
          rows={rows ?? []}
          rowKey={(c) => c.id}
          columns={columns}
          rowHref={(c) => committeePath(lang, c.id)}
          rowMenu={manages ? (c) => [{ key: "edit", label: t.list.edit, onSelect: () => setForm({ editing: c.id }) }] : undefined}
          card={(c) => (
            <div className="flex flex-col gap-1">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Link href={committeePath(lang, c.id)} className="font-medium text-accent-text hover:underline">
                  <bdi>{inLang(c.name)}</bdi>
                </Link>
                <Tag>{t.roles[c.role]}</Tag>
              </div>
              <p className="flex flex-wrap gap-x-3 text-meta text-muted">
                <span>{fill(t.labelled, { label: t.list.openActions, value: n.format(c.openActions) })}</span>
                <span className={c.overdueActions > 0 ? "font-medium text-danger" : ""}>
                  {fill(t.labelled, { label: t.list.overdue, value: n.format(c.overdueActions) })}
                </span>
              </p>
              <div className="text-meta text-muted">
                {c.active && (
                  <span className="me-2">
                    <Filled
                      pattern={t.labelled}
                      values={{
                        label: t.list.nextMeeting,
                        value: c.nextMeeting ? <MeetingWhen day={day(c.nextMeeting.meetingOn)} time={c.nextMeeting.startsAtTime} /> : t.list.noMeeting,
                      }}
                    />
                  </span>
                )}
                {(!c.active || c.notMet) && (c.active ? <Pill tone="danger">{t.list.notMet}</Pill> : next(c))}
              </div>
            </div>
          )}
          state={failed ? "error" : rows ? "ready" : "loading"}
          loadingLabel={t.loading}
          error={t.loadError}
          onRetry={() => setRound((r) => r + 1)}
          empty={
            <ListEmpty filtered={false} action={add}>
              {manages ? t.list.emptyManager : t.list.empty}
            </ListEmpty>
          }
        />
      </Panel>
      {manages && (
        <CommitteeForm
          lang={lang}
          t={t}
          open={!!form}
          editing={form?.editing}
          onClose={() => setForm(null)}
          onSaved={() => setRound((r) => r + 1)}
        />
      )}
    </>
  );
}
