import { codeOf, retryAfterOf, statusOf } from "@/lib/api";
import { durationFormat, fill } from "@/lib/format";
import type { PlatformText } from "./types";

/**
 * The admin portal's mail connections and a client's mail settings
 * (docs/specs/email.md, "Per-client mail delivery"): the shapes the API
 * answers with, and every refusal and failure code in words.
 */

export const mailTls = ["starttls", "implicit", "none"] as const;
export type MailTls = (typeof mailTls)[number];
export const mailKinds = ["smtp", "sendgrid"] as const;
export type MailKind = (typeof mailKinds)[number];

/** What the API requires of a credential's variable name. */
export const CREDENTIAL_ENV_PATTERN = "MAIL_CREDENTIAL_[A-Z0-9_]{1,50}";

/** A mail service a client's email can be sent through. Never its credential. */
export type MailConnection = {
  id: string;
  name: string;
  kind: MailKind | (string & {});
  host: string;
  port: number;
  tls: MailTls | (string & {});
  username: string | null;
  credentialEnv: string | null;
  active: boolean;
  credentialsPresent: boolean;
  /**
   * Whether its credential belongs to its host (`MAIL_CREDENTIAL_<NAME>_HOST`,
   * smtp.sendgrid.net when unset). Null: no credential, or none set.
   */
  credentialHostMatches?: boolean | null;
  /** False: its host is not one on the internet, and it is never connected to. */
  hostAllowed?: boolean;
  clients: number;
  createdAt: string;
  updatedAt: string;
};

/** The deployment's own mail service, which every client without a connection uses. */
export type MailDefault = {
  delivery: "smtp" | "outbox" | (string & {});
  host: string | null;
  port: number | null;
  tls: MailTls | (string & {}) | null;
  from: { address: string; name: string };
  problems: string[];
  ownConnectionsSend: boolean;
  ownConnectionProblems: string[];
};

export type MailVerify = {
  works: boolean | null;
  code: string | null;
  credentialsPresent: boolean;
  delivery: "smtp" | "outbox" | (string & {});
};

/** A client's mail settings, and how its email goes out now. */
export type ClientMailSettings = {
  tenantId: string;
  connection: { id: string; name: string; kind: string; active: boolean; credentialsPresent: boolean } | null;
  fromAddress: string | null;
  fromName: string | null;
  replyTo: string | null;
  delivery: "smtp" | "outbox" | "held" | (string & {});
  held:
    | "credentials_missing"
    | "credential_host_mismatch"
    | "host_not_allowed"
    | "login_required"
    | "connection_inactive"
    | (string & {})
    | null;
  from: { address: string; name: string };
};

export type MailTest = {
  sent: boolean | null;
  code: string | null;
  delivery: "smtp" | "outbox" | (string & {});
  via: "connection" | "deployment" | (string & {});
};

/** A sender as a mail header writes it. */
export const senderOf = (from: { address: string; name: string }) =>
  from.name ? `${from.name} <${from.address}>` : from.address;

export const kindName = (t: PlatformText, kind: string) =>
  (t.mail.kinds as Record<string, string>)[kind] ?? kind;

export const tlsName = (t: PlatformText, tls: string | null) =>
  tls === null ? "" : ((t.mail.tls as Record<string, string>)[tls] ?? tls);

/** The API's own reasons a connection is not tried, said without a code. */
const OWN_REASONS = ["credentials_missing", "credential_host_mismatch", "host_not_allowed"] as const;

/**
 * Why a check or a test message failed, from the code the API gives (the
 * SMTP client's code, or the server's reply code; never its words), or the
 * API's own reason for not trying at all.
 */
export function mailFailure(t: PlatformText, code: string | null): string {
  const f = t.mail.failure;
  const reason = (() => {
    if (!code) return f.other;
    if ((OWN_REASONS as readonly string[]).includes(code)) return f[code as (typeof OWN_REASONS)[number]];
    if (["EAUTH", "ENOAUTH", "530", "534", "535", "538"].includes(code)) return f.login;
    if (["ECONNECTION", "ETIMEDOUT", "ESOCKET", "EDNS", "ECONNREFUSED", "ECONNRESET", "EPROTOCOL", "421"].includes(code)) {
      return f.connection;
    }
    if (code === "ETLS") return f.tls;
    if (code === "EENVELOPE" || code === "EMESSAGE" || /^5\d\d$/.test(code)) return f.refused;
    return f.other;
  })();
  return code && !(OWN_REASONS as readonly string[]).includes(code) ? `${reason} ${fill(f.code, { code })}` : reason;
}

/**
 * Every refusal of the mail routes, in words. `limit` names the rate limit
 * a 429 is about: checks of a connection, or test messages.
 */
export function mailRefusal(
  t: PlatformText,
  lang: string,
  err: unknown,
  limit: "checks" | "tests" | null = null,
): string {
  const e = t.mail.errors;
  const status = statusOf(err);
  if (status === 429) {
    const seconds = retryAfterOf(err);
    const wait = durationFormat(lang)(Math.max(1, Math.ceil((seconds ?? 600) / 60)), "minute");
    return fill(limit === "tests" ? e.tooManyTests : e.tooManyChecks, { wait });
  }
  const code = codeOf(err);
  const known = e as Record<string, string>;
  if (code && code !== "too_many_requests" && Object.hasOwn(known, code)) return known[code];
  if (status === 404) return t.notFound;
  if (status === 400) return e.invalid;
  return e.generic;
}
