import { BadRequestException } from '@nestjs/common';
import { z } from 'zod';
import { line } from '../i18n/text.js';
import { ADDRESS, DISPLAY_NAME, isLoopbackHost } from './config.js';
import { hostAllowedByName } from './mail-hosts.js';
import { isCredentialName, loginRequired, SENDGRID } from './mail-routes.js';

/**
 * What the admin portal may send about mail connections and a client's
 * mail settings (docs/specs/email.md, "Per-client mail delivery"). Never a
 * credential: a connection names the variable its credential is in.
 */

/** A host name or IPv4 address: letters, digits, dots and hyphens. */
const host = z.string().regex(/^[A-Za-z0-9]([A-Za-z0-9.-]{0,251}[A-Za-z0-9])?$/);
/**
 * The ports mail is submitted on, and no other (security review 45, C1):
 * a connection's check answers with a code, and must not tell what answers
 * on another port of a host on the internet.
 */
export const MAIL_PORTS = [25, 465, 587, 2525] as const;
const port = z
  .number()
  .int()
  .refine((v) => (MAIL_PORTS as readonly number[]).includes(v));
export const MAIL_TLS = ['starttls', 'implicit', 'none'] as const;
const tls = z.enum(MAIL_TLS);
const username = line(1, 200);
// Never `…_HOST`, which says which host a credential belongs to.
const credentialEnv = z.string().refine(isCredentialName);
const name = line(1, 100);

/** An address that goes into a header: the plain form, one line. */
export const mailAddress = z.string().max(254).regex(ADDRESS);
/** A sender's display name, as MAIL_FROM_NAME: one line, no < > or ". */
const displayName = z
  .string()
  .regex(DISPLAY_NAME)
  .refine((v) => v.trim() === v);

export const createMailConnectionSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('smtp'),
    name,
    host,
    // Default 587, or 465 with implicit TLS, as SMTP_PORT.
    port: port.optional(),
    tls: tls.default('starttls'),
    username: username.nullable().default(null),
    credentialEnv: credentialEnv.nullable().default(null),
    active: z.boolean().default(true),
  }),
  // Its server, port, TLS and user name are SendGrid's: only the variable
  // that holds its API key is said.
  z.strictObject({
    kind: z.literal('sendgrid'),
    name,
    credentialEnv,
    active: z.boolean().default(true),
  }),
]);

/** The kind is fixed once created: it decides what the rest may be. */
export const updateMailConnectionSchema = z
  .strictObject({
    name,
    host,
    port,
    tls,
    username: username.nullable(),
    credentialEnv: credentialEnv.nullable(),
    active: z.boolean(),
  })
  .partial();

export type MailConnectionFields = {
  kind: 'smtp' | 'sendgrid';
  name: string;
  host: string;
  port: number;
  tls: (typeof MAIL_TLS)[number];
  username: string | null;
  credentialEnv: string | null;
  active: boolean;
};

/** A new connection as stored: SendGrid's fixed values, and the default port. */
export function newMailConnection(input: z.infer<typeof createMailConnectionSchema>): MailConnectionFields {
  if (input.kind === 'sendgrid') {
    return { kind: 'sendgrid', name: input.name, ...SENDGRID, credentialEnv: input.credentialEnv, active: input.active };
  }
  return {
    kind: 'smtp',
    name: input.name,
    host: input.host,
    port: input.port ?? (input.tls === 'implicit' ? 465 : 587),
    tls: input.tls,
    username: input.username,
    credentialEnv: input.credentialEnv,
    active: input.active,
  };
}

/**
 * What a connection must be to be used, or 400 with a code:
 *
 * - `fixed_by_kind`: a SendGrid connection whose server, port, TLS or user
 *   name is not SendGrid's;
 * - `login_incomplete`: a user name without the variable of its credential,
 *   or the other way round;
 * - `login_required`: in production, a connection with no login. Only a
 *   credential pins a connection to the host it belongs to
 *   (`MAIL_CREDENTIAL_<NAME>_HOST`); without one, a member of staff could
 *   send a client's email, its password links with it, to any server on
 *   the internet (security review 45, M1). Outside production a server
 *   that asks for no login is still allowed, for development and the tests;
 * - `tls_required`: no TLS (`none`) to a server that is not on this machine;
 * - `host_not_allowed`: a name without a dot (`postgres`), or an address
 *   that is not on the public internet (mail-hosts.ts), unless
 *   MAIL_CONNECTIONS_ALLOW_PRIVATE_HOSTS allows it outside production.
 *
 * `switchingOff`: the change only deactivates the connection. Then a login
 * is not asked for, so that a connection with none that is already there
 * can be switched off in production (security review 47, M1); every other
 * rule still holds.
 */
export function assertMailConnection(
  c: Omit<MailConnectionFields, 'name' | 'active'>,
  env: NodeJS.ProcessEnv = process.env,
  { switchingOff = false }: { switchingOff?: boolean } = {},
) {
  const refuse = (code: string) => {
    throw new BadRequestException({ code });
  };
  if (
    c.kind === 'sendgrid' &&
    (c.host !== SENDGRID.host || c.port !== SENDGRID.port || c.tls !== SENDGRID.tls || c.username !== SENDGRID.username || !c.credentialEnv)
  ) {
    refuse('fixed_by_kind');
  }
  if (!hostAllowedByName(c.host, env)) refuse('host_not_allowed');
  if ((c.username === null) !== (c.credentialEnv === null)) refuse('login_incomplete');
  if (!switchingOff && loginRequired(c, env)) refuse('login_required');
  if (c.tls === 'none' && !isLoopbackHost(c.host)) refuse('tls_required');
}

/**
 * A client's mail settings: the deployment's (`connectionId: null`), or a
 * connection of its own with its own sender, and optionally where answers
 * go.
 */
export const clientMailSchema = z.union([
  z.strictObject({ connectionId: z.null() }),
  z.strictObject({
    connectionId: z.uuid(),
    fromAddress: mailAddress,
    fromName: displayName,
    replyTo: mailAddress.nullable().default(null),
  }),
]);

/** A test message, to an address the member of staff types. */
export const mailTestSchema = z.strictObject({ to: mailAddress });
