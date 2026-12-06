import type { PillTone } from "@/components/ui/pill";
import type { Localized } from "./localized";

/**
 * The sent-email log (docs/specs/email.md, section 8): every email
 * Trustline sent, or tried to send, to the organization's people in the
 * last 30 days, as `GET /settings/email/sent` gives it.
 */

/** Where an email stands, as the API names it. */
export const sentEmailStatuses = ["sent", "kept", "skipped", "expired", "failed", "retrying"] as const;
export type SentEmailStatus = (typeof sentEmailStatuses)[number];

export type SentEmailCategory = "immediate" | "daily_digest" | "weekly_digest" | "request";

/** One email's entry. */
export type SentEmailEntry = {
  id: string;
  queuedAt: string;
  sentAt: string | null;
  updatedAt: string;
  attempts: number;
  /** Only while it waits to be tried again. */
  nextAttemptAt: string | null;
  recipient: {
    /** Null only for a test message, sent to an address typed. */
    userId: string | null;
    /** As the app has it now; null for a test message, or someone no longer here. */
    name: Localized | null;
    address: string | null;
  };
  category: SentEmailCategory | (string & {});
  kind: string;
  /** As sent, in the recipient's language. */
  subject: string | null;
  locale: string | null;
  status: SentEmailStatus | (string & {});
  reason: string | null;
  /** The error's code, never its message. */
  error: string | null;
  route: "connection" | "deployment" | "outbox" | null;
  connectionKind: "smtp" | "sendgrid" | null;
};

export type SentEmailPage = { items: SentEmailEntry[]; next: string | null; retentionDays: number };

/** What the filters offer. */
export type SentEmailKinds = {
  kinds: { kind: string; category: SentEmailCategory }[];
  statuses: SentEmailStatus[];
  routes: string[];
  retentionDays: number;
};

/** What the log is filtered by, as the address holds it. */
export type SentEmailQuery = {
  userId: string;
  address: string;
  kind: string;
  status: string;
  from: string;
  to: string;
};

const keys: (keyof SentEmailQuery)[] = ["userId", "address", "kind", "status", "from", "to"];

export const readSentEmailQuery = (params: URLSearchParams): SentEmailQuery =>
  Object.fromEntries(keys.map((k) => [k, params.get(k)?.trim() ?? ""])) as SentEmailQuery;

/** The address's query, which is also the API's: empty values left out. */
export function sentEmailQueryString(q: Partial<SentEmailQuery>): string {
  const out = new URLSearchParams();
  for (const k of keys) {
    const v = q[k];
    if (v) out.set(k, v);
  }
  return out.toString();
}

/** The log's page, filtered: from a person's page, by `userId`. */
export function sentEmailPath(lang: string, q: Partial<SentEmailQuery> = {}) {
  const query = sentEmailQueryString(q);
  return `/${lang}/admin/settings/sent-email${query ? `?${query}` : ""}`;
}

/** The colour of each status's badge; the word says it. */
export const sentEmailTone: Record<SentEmailStatus, PillTone> = {
  sent: "good",
  kept: "info",
  skipped: "neutral",
  expired: "neutral",
  failed: "danger",
  retrying: "warn",
};

/** The categories, in the order the kind filter groups them. */
export const sentEmailCategories: SentEmailCategory[] = ["immediate", "daily_digest", "weekly_digest", "request"];
