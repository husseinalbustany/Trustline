"use client";

import { Mail, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { isReviewer } from "@/lib/identity";
import { useSearchParams } from "next/navigation";
import { useEffect, useLayoutEffect, useState } from "react";
import { can, useSession, useUnread } from "@/components/shell/session";
import { hasModule } from "@/components/shell/subscription";
import { features } from "@/config/modules";
import { Button } from "@/components/ui/button";
import { ButtonLink } from "@/components/ui/button-link";
import { Pill } from "@/components/ui/pill";
import { PageHeader } from "@/components/ui/page-header";
import { Panel } from "@/components/ui/panel";
import { Pagination } from "@/components/ui/pagination";
import { EmptyState, ErrorState, Skeleton } from "@/components/ui/states";
import type { Locale } from "@/i18n/config";
import type { Dictionary } from "@/i18n/dictionaries";
import { api } from "@/lib/api";
import {
  dateTimeFormat,
  dayFormat,
  fill,
  momentFrom,
  numberFormat,
  timeAgoFormat,
} from "@/lib/format";
import { pick, type Localized } from "@/lib/localized";
import type { DocumentType } from "@/lib/policies";
import {
  aboutReview,
  auditChainBroken,
  emailTurnedOff,
  overdueDigest,
  riskDigest,
  sentenceFor,
  weeklySummaryPath,
  type Notification,
  type NotificationList,
} from "@/lib/notifications";

const PAGE_SIZE = 20;

/** The answer to one question, and when it came, to say how long ago. */
type Answer = { query: string; list: NotificationList; at: Date };

/** What the address asks for: unread only or all, and which page. */
function readQuery(params: { get(name: string): string | null }) {
  const page = Number(params.get("page"));
  return {
    unread: params.get("unread") === "true",
    page: Number.isInteger(page) && page >= 1 && page <= 100_000 ? page : 1,
  };
}

const queryOf = ({ unread, page }: { unread: boolean; page: number }) => {
  const query = new URLSearchParams();
  if (unread) query.set("unread", "true");
  if (page > 1) query.set("page", String(page));
  return query.toString();
};

/** About no record, yet not about the organization's settings either. */
const ownPlace = new Set([
  overdueDigest,
  riskDigest,
  emailTurnedOff,
  "signing_pin_changed",
  "signing_pin_locked",
  "review_approval_turned_off",
  auditChainBroken,
  "audit_chain_head",
  "audit_entry_redacted",
  "policies_import_granted",
  "external_access_changed",
  "ai_provider_changed",
  "ai_allowance_warning",
  "ai_allowance_reached",
  "data_export_changed",
  "contract_ending",
  "data_export_granted",
]);

/** The AI notices: about the organization's AI settings. */
const aboutAi = new Set(["ai_provider_changed", "ai_allowance_warning", "ai_allowance_reached"]);

/**
 * The reader's own notifications, newest first: a sentence each, how long
 * ago, and a way into the incident. Opening one marks it read.
 */
export function NotificationsView({
  lang,
  t,
}: {
  lang: Locale;
  t: Dictionary["notifications"];
}) {
  const session = useSession();
  const reviewer = isReviewer(session);
  // The count on the bell, and the way to have it counted again.
  const { unread: unreadCount, refresh: refreshUnread } = useUnread();
  // What is asked for is in the address, and nowhere else.
  const asked = readQuery(useSearchParams());
  const query = queryOf(asked);
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  // Raised to read the list again after "mark all as read".
  const [round, setRound] = useState(0);
  const [busy, setBusy] = useState(false);
  const [actionFailed, setActionFailed] = useState(false);
  const numbers = numberFormat(lang);
  const ago = timeAgoFormat(lang);
  // "How long ago" is told against the clock as it runs, not against the
  // moment the list was fetched: a page left open would otherwise keep
  // saying "5 minutes ago" of what is now 25 minutes old, beside its time.
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const tick = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(tick);
  }, []);
  // On the hospital's clock, like every date its staff see.
  const dates = dateTimeFormat(lang, session.tenant.timeZone);
  const path = `/${lang}/notifications`;
  // Notifications are core, but so far only incidents send any: without
  // them the page does not speak of incidents.
  // With documents too, the page speaks of what concerns the reader in
  // general.
  const aboutIncidents =
    hasModule(session, "incidents") && !hasModule(session, "policies");
  const day = dayFormat(lang);
  const seriousNote = hasModule(session, features.seriousNotifications);
  // Where the form for reporting without sign-in is switched, for whoever
  // may switch it: a notification that it is paused leads there.
  const settingsPath =
    session.scope?.["settings.manage"] === "all"
      ? `/${lang}/admin/settings`
      : null;

  useEffect(() => {
    let current = true;
    api<NotificationList>(
      `/notifications?${new URLSearchParams({
        unread: String(asked.unread),
        page: String(asked.page),
        pageSize: String(PAGE_SIZE),
      })}`,
    )
      .then((list) => {
        if (!current) return;
        setAnswer({ query, list, at: new Date() });
        setFailed(null);
      })
      .catch(() => current && setFailed(query));
    return () => {
      current = false;
    };
  }, [query, asked.unread, asked.page, round]);

  // Visited pages stay mounted: a refusal of the last attempt must not be
  // waiting here when the page is shown again.
  useLayoutEffect(() => () => setActionFailed(false), []);

  const data = answer?.query === query ? answer.list : null;

  // A notice about a document type names it: the types' names, asked for
  // once, when the list holds such a notice. Until then, or if they cannot
  // be read, the type's code stands for its name.
  const [typeNames, setTypeNames] = useState<Record<string, Localized> | null>(null);
  const aboutTypes = !!data?.items.some((n) => n.kind === "review_approval_turned_off");
  useEffect(() => {
    if (!aboutTypes || typeNames) return;
    let current = true;
    api<DocumentType[]>("/policies/types").then(
      (types) => {
        if (current) setTypeNames(Object.fromEntries(types.map((x) => [x.id, x.name])));
      },
      () => {
        if (current) setTypeNames({});
      },
    );
    return () => {
      current = false;
    };
  }, [aboutTypes, typeNames]);
  const problem = !data && failed === query;
  const pages = data ? Math.max(1, Math.ceil(data.total / PAGE_SIZE)) : 1;
  const pastTheEnd = !!data && data.total > 0 && asked.page > pages;

  const pathFor = (next: { unread: boolean; page: number }) => {
    const q = queryOf(next);
    return `${path}${q ? `?${q}` : ""}`;
  };
  // A page that no longer exists (the unread list got shorter as it was
  // read): go to the last one there is.
  const lastPage = pastTheEnd ? pathFor({ ...asked, page: pages }) : null;
  useEffect(() => {
    if (lastPage) window.history.replaceState(null, "", lastPage);
  }, [lastPage]);

  // A filter replaces the address and starts at page 1; turning a page adds
  // one, so the browser's back button returns to the page before.
  const show = (unread: boolean) =>
    window.history.replaceState(null, "", pathFor({ unread, page: 1 }));
  const turnTo = (page: number) =>
    window.history.pushState(null, "", pathFor({ ...asked, page }));

  /** Shown as read at once; the bell follows when the API has it. */
  const markRead = (id: string) => {
    // An external reviewer's session changes nothing, not even this.
    if (reviewer) return Promise.resolve();
    const readAt = new Date().toISOString();
    setAnswer(
      (was) =>
        was && {
          ...was,
          list: {
            ...was.list,
            items: was.list.items.map((n) =>
              n.id === id ? { ...n, readAt: n.readAt ?? readAt } : n,
            ),
          },
        },
    );
    setActionFailed(false);
    return api(`/notifications/${id}/read`, { method: "POST" })
      .catch(() => setActionFailed(true))
      .finally(refreshUnread);
  };

  async function markAll() {
    setBusy(true);
    setActionFailed(false);
    try {
      await api("/notifications/read-all", { method: "POST" });
      setRound((n) => n + 1);
    } catch {
      setActionFailed(true);
    }
    await refreshUnread();
    setBusy(false);
  }

  const chip =
    "inline-flex h-9 items-center rounded-full border px-3 text-sm whitespace-nowrap";
  const chipTone = (on: boolean) =>
    on
      ? "border-accent bg-accent-soft font-medium text-accent-text"
      : "border-line text-muted hover:bg-hover hover:text-foreground";
  // Something is unread, here or on another page of the list.
  const anyUnread =
    (unreadCount ?? 0) > 0 || !!data?.items.some((n) => !n.readAt);

  const aiFeatureNames = t.aiFeatures as Record<string, string>;
  const row = (n: Notification, at: Date) => {
    const doc = n.document;
    const reference =
      n.data?.reference ??
      n.action?.reference ??
      n.risk?.reference ??
      n.incident?.reference ??
      n.data?.number ??
      doc?.number ??
      "";
    // About the organization rather than an incident or a document:
    // nothing to open, except the settings, for whoever may change them.
    const about = n.incident ?? doc ?? n.action ?? n.risk ?? null;
    // About a version in review: straight to it.
    const opens = n.kind.startsWith("report_pack_") && n.data?.packId
      ? // A committee pack: its page.
        `/${lang}/reports/packs/${n.data.packId}`
      : n.kind.startsWith("control_check_") && n.data?.checkId
      ? // A control check's occurrence: the check's page.
        `/${lang}/compliance/checks/${n.data.checkId}`
      : n.kind.startsWith("inventory_crypto_") && n.data?.cryptoId
      ? // A key or certificate near or past its end date: its page.
        `/${lang}/inventory/crypto/${n.data.cryptoId}`
      : n.kind.startsWith("provider_") && n.data?.providerId
      ? // A third-party provider's AOC or review: its page (its owner may read it).
        `/${lang}/providers/${n.data.providerId}`
      : n.incident?.canOpen
      ? `/${lang}/incidents/${n.incident.id}`
      : n.action?.canOpen
        ? // An action's page is core: its owner opens it whatever the modules.
          `/${lang}/actions/${n.action.id}`
        : n.kind === "actions_overdue_digest" && hasModule(session, "actions")
          ? `/${lang}/actions?state=overdue`
        : // A committee's meeting: planned, tomorrow, minutes to sign or signed.
          n.kind.startsWith("committee_") && n.data?.meetingId
          ? `/${lang}/committees/meetings/${n.data.meetingId}`
        : // A committee that has not met in its frequency: its page.
          n.kind === "committee_not_met" && n.data?.committeeId
          ? `/${lang}/committees/${n.data.committeeId}`
        : // An investigation: its page; the weekly count, the overdue ones.
          n.investigation
          ? `/${lang}/investigations/${n.investigation.id}`
        : n.kind === "investigations_overdue_digest"
          ? `/${lang}/investigations?overdue=true`
        : n.risk?.canOpen
          ? `/${lang}/risks/${n.risk.id}`
          : n.kind === riskDigest
            ? can(session, "risks.manage")
              ? `/${lang}/risks/reviews`
              : `/${lang}/risks/mine`
      : doc?.canOpen && n.data?.versionId && aboutReview.has(n.kind)
        ? `/${lang}/policies/${doc.id}/versions/${n.data.versionId}`
        : doc?.canOpen
          ? `/${lang}/policies/${doc.id}`
          : n.kind === overdueDigest
            ? weeklySummaryPath(lang, n.data)
            : n.kind === emailTurnedOff
              ? `/${lang}/notifications/preferences`
              : n.kind === "signing_pin_changed"
                ? `/${lang}/notifications/preferences#signing-pin`
                : // A type's setting changed: its settings, for whoever
                  // may change them back.
                  n.kind === "review_approval_turned_off" &&
                    session.scope?.["policies.manage"] === "all"
                  ? `/${lang}/policies/settings`
                  : // Given the import permission: their account, for
                    // whoever manages accounts.
                    n.kind === "policies_import_granted" &&
                      n.person &&
                      can(session, "users.manage")
                    ? `/${lang}/admin/users/${n.person.id}`
                    : // About the audit trail: to it, for whoever may read it.
                      (n.kind === auditChainBroken || n.kind === "audit_chain_head" || n.kind === "audit_entry_redacted") &&
                        session.scope?.["audit.view"] === "all"
                      ? `/${lang}/admin/audit`
                      : n.kind === "external_access_changed" &&
                          session.scope?.["users.manage"] === "all"
                        ? `/${lang}/admin/users/external`
                        : aboutAi.has(n.kind)
                          ? `/${lang}/admin/settings/ai`
                          : (n.kind === "data_export_changed" || n.kind === "contract_ending") &&
                              session.scope?.["data.export"] === "all"
                            ? `/${lang}/admin/data-export`
                            : n.kind === "data_export_granted" &&
                                n.person &&
                                can(session, "users.manage")
                              ? `/${lang}/admin/users/${n.person.id}`
                              : n.kind === "training_overdue_digest"
                                ? `/${lang}/training/compliance`
                                : n.trainingSession
                                ? `/${lang}/training/sessions/${n.trainingSession.id}`
                                : n.kind.startsWith("training_")
                                  ? `/${lang}/training`
                                  : null;
    const title = doc?.canOpen && doc.title
      ? pick(doc.title, lang, session.tenant.defaultLocale)
      : n.risk?.canOpen && n.risk.title
        ? pick(n.risk.title, lang, session.tenant.defaultLocale)
        : null;
    const serious = n.data?.serious === true;
    // The reference is one piece, left to right and never broken at its
    // hyphens: put in with the words, it would wrap as "INC-2026-" and
    // "00042", and in Arabic its parts would be reordered across the lines.
    const sentence = fill(sentenceFor(t.kinds, n, t.auditBreaks), {
      limit: numbers.format(n.data?.limit ?? 0),
      version: numbers.format(n.data?.version ?? 0),
      date: day(n.data?.dueOn ?? n.data?.effectiveOn ?? n.data?.meetingOn) ?? "",
      count: numbers.format(n.data?.mattersArising ?? n.data?.count ?? 0),
      days: numbers.format(n.data?.days ?? 0),
      lastMetOn: day(n.data?.lastMetOn) ?? "",
      dueBy: day(n.data?.dueBy) ?? "",
      position: numbers.format(n.data?.position ?? 0),
      overdue: numbers.format(Number(n.data?.overdue ?? 0)),
      untracked: numbers.format(Number(n.data?.untracked ?? 0)),
      confirmBy: day(n.data?.confirmationDueOn) ?? "",
      // The type by its name now; else its name then; else its code.
      type:
        pick(typeNames?.[n.data?.typeId ?? ""], lang, session.tenant.defaultLocale) ||
        pick(n.data?.typeName, lang, session.tenant.defaultLocale) ||
        (n.data?.typeCode ?? ""),
      seq: numbers.format(n.data?.firstBadSeq ?? n.data?.seq ?? 0),
      hash: n.data?.hash ?? "",
      feature: aiFeatureNames[n.data?.feature ?? ""] ?? n.data?.feature ?? "",
      features: (n.data?.features ?? "")
        .split(",")
        .filter(Boolean)
        .map((f) => aiFeatureNames[f] ?? f)
        .join(", "),
      code: n.data?.code ?? "",
      used: numbers.format(n.data?.used ?? 0),
      allowance: numbers.format(n.data?.allowance ?? 0),
      resetsOn: day(n.data?.resetsOn) ?? "",
      day: day(n.data?.endsOn) ?? "",
      kind: (t.auditBreaks as Record<string, string>)[n.data?.kind ?? ""] ?? "",
      // A committee's notice names the committee (its code only where an older notice kept no name); the others, a person.
      name:
        n.kind === "committee_not_met"
          ? pick(n.data?.name, lang, session.tenant.defaultLocale) || (n.data?.code ?? "")
          : pick(n.person?.name, lang, session.tenant.defaultLocale) || t.unknownPerson,
      people: numbers.format(n.data?.people ?? 0),
      stepsOverdue: numbers.format(n.data?.stepsOverdue ?? 0),
      reviewsOverdue: numbers.format(n.data?.reviewsOverdue ?? 0),
      actionsOverdue: numbers.format(n.data?.actionsOverdue ?? 0),
      source: n.data?.sourceReference ?? "",
      keptReference: n.data?.keptReference ?? "",
      until: day(n.data?.until) ?? "",
      // A pack's month, "2026-11", as the reader says it.
      month: n.data?.month && /^\d{4}-\d{2}$/.test(n.data.month)
        ? dateTimeFormat(lang, "UTC", { month: "long", year: "numeric" }).format(new Date(`${n.data.month}-01T00:00:00Z`))
        : "",
    })
      .split("{reference}")
      .flatMap((words, i) =>
        i === 0
          ? [words]
          : [
              <bdi key={i} dir="ltr" className="whitespace-nowrap">
                {reference}
              </bdi>,
              words,
            ],
      );
    const created = momentFrom(n.createdAt);
    const unread = !n.readAt;
    return (
      <li
        key={n.id}
        // On a phone the button goes under the text, which keeps the width.
        className={`flex gap-3 border-b border-line py-3 pe-4 last:border-b-0 max-sm:flex-col ${
          // A bar down the leading edge marks what has not been read.
          unread ? "border-s-4 border-s-accent ps-3" : "ps-4"
        }`}
      >
        <div className="min-w-0 flex-1">
          <p className={`text-sm ${unread ? "font-medium" : ""}`}>
            {unread && <span className="sr-only">{t.unreadMark} </span>}
            {/* Severe harm, a death or a sentinel event: marked in words
                and solid, at the start of the line, so it is seen when
                scanning the list. */}
            {serious && (
              <span className="me-1 inline-block align-middle">
                <Pill
                  tone="critical"
                  icon={
                    <TriangleAlert className="size-3 shrink-0" aria-hidden />
                  }
                >
                  {t.serious}
                </Pill>
              </span>
            )}
            {serious && " "}
            {opens ? (
              <Link
                href={opens}
                onClick={() => {
                  if (unread) void markRead(n.id);
                }}
                className="text-accent-text hover:underline"
              >
                {sentence}
              </Link>
            ) : (
              sentence
            )}
          </p>
          {title && (
            <p dir="auto" className="mt-0.5 text-sm break-words text-muted">
              {title}
            </p>
          )}
          {about && !about.canOpen && (
            <p className="mt-0.5 text-sm text-muted">
              {doc ? t.documentUnavailable : n.risk || n.action ? t.riskUnavailable : t.unavailable}
            </p>
          )}
          {!about && settingsPath && !ownPlace.has(n.kind) && !n.kind.startsWith("committee_") && !n.kind.startsWith("investigation") && (
            <p className="mt-1 text-sm">
              <Link
                href={settingsPath}
                onClick={() => {
                  if (unread) void markRead(n.id);
                }}
                className="text-accent-text hover:underline"
              >
                {t.openSettings}
              </Link>
            </p>
          )}
          {created && (
            <p className="mt-1 text-meta text-muted">
              {ago(created, at) ?? t.justNow}{" "}
              <span className="inline-block">
                {"· "}
                <time dateTime={n.createdAt}>{dates.format(created)}</time>
              </span>
            </p>
          )}
        </div>
        {/* One that leads nowhere can still be put away. */}
        {unread && !opens && !reviewer && (
          <Button
            variant="secondary"
            className="shrink-0 max-sm:self-start"
            onClick={() => void markRead(n.id)}
          >
            {t.markRead}
          </Button>
        )}
      </li>
    );
  };

  return (
    <>
      <PageHeader
        title={t.title}
        description={aboutIncidents ? t.description : t.descriptionGeneral}
        actions={
          <div className="flex flex-wrap gap-2">
            <ButtonLink
              variant="secondary"
              href={`/${lang}/notifications/preferences`}
            >
              <Mail className="size-4" aria-hidden />
              {t.preferencesLink}
            </ButtonLink>
            {!reviewer && (
              <Button
                variant="secondary"
                disabled={busy || !anyUnread}
                onClick={markAll}
              >
                {t.markAll}
              </Button>
            )}
          </div>
        }
      />

      <div className="mt-6 flex flex-wrap items-center gap-x-6 gap-y-2">
        <div
          role="group"
          aria-label={t.filterLabel}
          className="flex flex-wrap gap-2"
        >
          {[false, true].map((unread) => (
            <button
              key={String(unread)}
              type="button"
              aria-pressed={asked.unread === unread}
              onClick={() => show(unread)}
              className={`${chip} ${chipTone(asked.unread === unread)}`}
            >
              {unread ? t.unread : t.all}
            </button>
          ))}
        </div>
        {seriousNote && <p className="text-meta text-muted">{t.seriousNote}</p>}
      </div>

      {actionFailed && (
        <p role="alert" className="mt-4 text-sm text-danger">
          {t.actionError}
        </p>
      )}

      <div className="mt-4">
        <Panel>
          {problem ? (
            <ErrorState>{t.loadError}</ErrorState>
          ) : !data || !answer || pastTheEnd ? (
            <Skeleton label={t.loading} rows={5} />
          ) : data.items.length === 0 ? (
            <EmptyState kind={asked.unread ? "clear" : "first"}>
              {asked.unread
                ? t.emptyUnread
                : aboutIncidents
                  ? t.empty
                  : t.emptyGeneral}
            </EmptyState>
          ) : (
            <ul className="overflow-hidden rounded-panel">
              {data.items.map((n) => row(n, now > answer.at ? now : answer.at))}
            </ul>
          )}
          {data && data.total > 0 && !pastTheEnd && (
            <Pagination lang={lang} page={asked.page} pageSize={PAGE_SIZE} total={data.total} onPage={turnTo} />
          )}
        </Panel>
      </div>

    </>
  );
}
