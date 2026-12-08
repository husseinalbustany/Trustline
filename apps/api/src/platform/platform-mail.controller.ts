import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  HttpCode,
  Inject,
  Logger,
  NotFoundException,
  Param,
  Patch,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { and, asc, eq, ne, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Database, Transaction } from '../database/client.js';
import { PLATFORM_DATABASE } from '../database/database.constants.js';
import { pgErrorCode } from '../database/errors.js';
import { mailClientSettings, mailConnections } from '../database/schema.js';
import type { MailConfig } from '../email/config.js';
import {
  assertMailConnection,
  createMailConnectionSchema,
  newMailConnection,
  updateMailConnectionSchema,
  type MailConnectionFields,
} from '../email/mail-input.js';
import { hostAllowedByName } from '../email/mail-hosts.js';
import { mailConnectionColumns, MailRoutes, type MailConnectionRow } from '../email/mail-routes.js';
import { classifySmtpError, MAIL_CONFIG } from '../email/sender.js';
import { tooManyRequests } from '../incidents/public-limits.js';
import { RateLimiter } from '../security/rate-limiter.js';
import { ForModule } from '../subscriptions/module.decorator.js';
import { PlatformAuthGuard, type PlatformRequest } from './platform-auth.guard.js';
import { PlatformAuthService } from './platform-auth.service.js';

/** The fields of a connection whose change the platform log records. */
const CONNECTION_FIELDS = ['name', 'host', 'port', 'tls', 'username', 'credentialEnv', 'active'] as const;

/** Checks of a connection's login one member of staff may make in 10 minutes. */
export const MAIL_VERIFY_LIMIT = 10;
/** Test messages one member of staff may send in 10 minutes. */
export const MAIL_TEST_LIMIT = 5;
const TEN_MINUTES = 10 * 60_000;

/**
 * Trustline's mail connections, for its staff (docs/specs/email.md,
 * "Per-client mail delivery"): mail services a client's email can be sent
 * through instead of the deployment's own. A connection holds its server
 * and names the environment variable its credential is in: the credential
 * itself is never stored, typed in or shown, only whether it is present.
 * Every change is written to the platform audit log in the same
 * transaction. A connection is deactivated, never deleted, and not while a
 * client uses it.
 */
@Controller('platform/mail')
@UseGuards(PlatformAuthGuard)
@ForModule('core')
export class PlatformMailController {
  private readonly logger = new Logger('PlatformMail');
  /** One limit per member of staff, for checks that reach a mail service. */
  verifyLimit = new RateLimiter(MAIL_VERIFY_LIMIT, TEN_MINUTES, 1_000);

  constructor(
    @Inject(PLATFORM_DATABASE) private readonly db: Database,
    private readonly auth: PlatformAuthService,
    private readonly routes: MailRoutes,
    @Inject(MAIL_CONFIG) private readonly config: MailConfig,
  ) {}

  /**
   * The deployment's own mail service, which every client without a
   * connection of its own uses: how it sends, from whom, and what is wrong
   * with its configuration (by variable name, never a value); and whether
   * clients' own connections can send here.
   */
  @Get('default')
  deployment() {
    const own = !this.routes.forceOutbox && this.routes.ownConnectionProblems.length === 0;
    return {
      delivery: this.config.mode,
      host: this.config.smtp?.host ?? null,
      port: this.config.smtp?.port ?? null,
      tls: this.config.smtp?.tls ?? null,
      from: this.config.from,
      problems: this.config.problems,
      ownConnectionsSend: own,
      ownConnectionProblems: this.routes.forceOutbox ? ['MAIL_TRANSPORT is "outbox"'] : this.routes.ownConnectionProblems,
    };
  }

  /** Every connection, inactive ones too, with how many clients use each. */
  @Get('connections')
  async list() {
    const rows = await this.db
      .select({ ...mailConnectionColumns, createdAt: mailConnections.createdAt, updatedAt: mailConnections.updatedAt })
      .from(mailConnections)
      .orderBy(asc(mailConnections.name));
    const uses = await this.db
      .select({ connectionId: mailClientSettings.connectionId, clients: sql<number>`count(*)::int` })
      .from(mailClientSettings)
      .groupBy(mailClientSettings.connectionId);
    return rows.map((row) => this.shown(row, uses.find((u) => u.connectionId === row.id)?.clients ?? 0));
  }

  @Get('connections/:id')
  get(@Param('id') id: string) {
    return this.one(this.db, parseId(id));
  }

  /**
   * 409 `name_taken`, `credential_in_use`; 400 with a code for a connection
   * that could not be used.
   */
  @Post('connections')
  async create(@Body() body: unknown, @Req() req: PlatformRequest) {
    const parsed = createMailConnectionSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException();
    const values = newMailConnection(parsed.data);
    assertMailConnection(values);
    try {
      return await this.db.transaction(async (tx) => {
        await this.assertCredentialFree(tx, values.credentialEnv, null);
        const [created] = await tx.insert(mailConnections).values(values).returning({ id: mailConnections.id });
        await this.auth.audit(req.platformAdmin.id, 'mail_connection_created', null, { connectionId: created.id, ...values }, tx);
        return this.one(tx, created.id);
      });
    } catch (e) {
      if (pgErrorCode(e) === '23505') throw new ConflictException({ code: 'name_taken' });
      throw e;
    }
  }

  /**
   * Edits a connection, or deactivates it (`active: false`) or activates it
   * again. Not deactivated while a client uses it (409 `connection_in_use`,
   * with the `tenantIds`): the client's email would stop. Its server and
   * login can be mended while clients use it. A change that is only
   * `active: false` is not refused for a missing login (400
   * `login_required` in production), so that a connection with none can
   * always be switched off (security review 47, M1).
   */
  @Patch('connections/:id')
  async update(@Param('id') id: string, @Body() body: unknown, @Req() req: PlatformRequest) {
    const connectionId = parseId(id);
    const parsed = updateMailConnectionSchema.safeParse(body);
    if (!parsed.success || Object.keys(parsed.data).length === 0) throw new BadRequestException();
    try {
      return await this.db.transaction(async (tx) => {
        const [current] = await tx
          .select(mailConnectionColumns)
          .from(mailConnections)
          .where(eq(mailConnections.id, connectionId))
          .for('update');
        if (!current) throw new NotFoundException();
        const next = { ...current, ...parsed.data } as MailConnectionFields;
        const switchingOff = Object.keys(parsed.data).length === 1 && parsed.data.active === false;
        assertMailConnection(next, process.env, { switchingOff });
        if (next.credentialEnv !== current.credentialEnv) await this.assertCredentialFree(tx, next.credentialEnv, connectionId);
        if (!next.active && current.active) {
          const using = await tx
            .select({ tenantId: mailClientSettings.tenantId })
            .from(mailClientSettings)
            .where(eq(mailClientSettings.connectionId, connectionId));
          if (using.length > 0) {
            throw new ConflictException({ code: 'connection_in_use', tenantIds: using.map((u) => u.tenantId).sort() });
          }
        }
        const changes = Object.fromEntries(
          CONNECTION_FIELDS.filter((key) => current[key] !== next[key]).map((key) => [key, { from: current[key], to: next[key] }]),
        );
        if (Object.keys(changes).length > 0) {
          await tx
            .update(mailConnections)
            .set({ ...parsed.data, updatedAt: new Date() })
            .where(eq(mailConnections.id, connectionId));
          await this.auth.audit(req.platformAdmin.id, 'mail_connection_updated', null, { connectionId, changes }, tx);
        }
        return this.one(tx, connectionId);
      });
    } catch (e) {
      if (pgErrorCode(e) === '23505') throw new ConflictException({ code: 'name_taken' });
      throw e;
    }
  }

  /**
   * Connects to the connection's server and logs in, sending nothing: it
   * says whether that works, whether the credential is present, and when it
   * does not work, the code of the failure (`EAUTH`, `ECONNECTION`, `535`),
   * never the server's message. Nothing is tried, and `works` is false,
   * for a connection that may not be used: `host_not_allowed` (a host of a
   * private network, or a single-label name), `credentials_missing`, or
   * `credential_host_mismatch` (its credential is pinned to another host).
   * While nothing is sent from here (`MAIL_TRANSPORT=outbox`), no connection
   * is made and `works` is null.
   * Audited; at most MAIL_VERIFY_LIMIT in 10 minutes per member of staff
   * (429 `too_many_requests`).
   */
  @Post('connections/:id/verify')
  @HttpCode(200)
  async verify(@Param('id') id: string, @Req() req: PlatformRequest, @Res({ passthrough: true }) res: Response) {
    const connectionId = parseId(id);
    const [connection] = await this.db.select(mailConnectionColumns).from(mailConnections).where(eq(mailConnections.id, connectionId));
    if (!connection) throw new NotFoundException();
    const wait = this.verifyLimit.hit(req.platformAdmin.id);
    if (wait > 0) throw tooManyRequests(res, wait);
    const credentialsPresent = this.routes.credentialPresent(connection.credentialEnv);
    // Its credential only to the host it belongs to, and nothing to a host
    // of the deployment's own network (security review, findings 2 and 10).
    const refused = !hostAllowedByName(connection.host) ? 'host_not_allowed' : this.routes.credentialProblem(connection);
    let outcome: { works: boolean | null; code: string | null };
    if (refused) outcome = { works: false, code: refused };
    else if (this.routes.forceOutbox) outcome = { works: null, code: null };
    else {
      const sender = this.routes.build(this.routes.smtpOf(connection));
      try {
        await sender.verify?.();
        outcome = { works: true, code: null };
      } catch (error) {
        outcome = { works: false, code: classifySmtpError(error).code };
        this.logger.warn(`Check of mail connection ${connectionId} failed (${outcome.code})`);
      } finally {
        await sender.close();
      }
    }
    await this.auth.audit(req.platformAdmin.id, 'mail_connection_verified', null, { connectionId, ...outcome });
    return { ...outcome, credentialsPresent, delivery: this.routes.forceOutbox ? ('outbox' as const) : ('smtp' as const) };
  }

  /**
   * 409 `credential_in_use` when another connection names the variable:
   * one credential, one connection, so that no connection can send as
   * another client's account (security review of mail connections,
   * finding 2). Checked under a lock, so two at once cannot both pass.
   */
  private async assertCredentialFree(tx: Transaction, credentialEnv: string | null, self: string | null) {
    if (credentialEnv === null) return;
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('mail_connections_credential_env'))`);
    const [other] = await tx
      .select({ id: mailConnections.id })
      .from(mailConnections)
      .where(and(eq(mailConnections.credentialEnv, credentialEnv), self ? ne(mailConnections.id, self) : undefined));
    if (other) throw new ConflictException({ code: 'credential_in_use' });
  }

  private async one(db: Database | Transaction, id: string) {
    const [row] = await db
      .select({ ...mailConnectionColumns, createdAt: mailConnections.createdAt, updatedAt: mailConnections.updatedAt })
      .from(mailConnections)
      .where(eq(mailConnections.id, id));
    if (!row) throw new NotFoundException();
    const [{ clients }] = await db
      .select({ clients: sql<number>`count(*)::int` })
      .from(mailClientSettings)
      .where(eq(mailClientSettings.connectionId, id));
    return this.shown(row, clients);
  }

  /**
   * A connection as the portal shows it: whether its credential is present,
   * and whether it belongs to the connection's host (null: no credential),
   * never its value.
   */
  private shown(row: MailConnectionRow & { createdAt: Date; updatedAt: Date }, clients: number) {
    const problem = this.routes.credentialProblem(row);
    return {
      ...row,
      credentialsPresent: this.routes.credentialPresent(row.credentialEnv),
      credentialHostMatches: row.credentialEnv === null || problem === 'credentials_missing' ? null : problem === null,
      hostAllowed: hostAllowedByName(row.host),
      clients,
    };
  }
}

export function parseId(id: string) {
  const parsed = z.uuid().safeParse(id);
  if (!parsed.success) throw new NotFoundException();
  return parsed.data;
}
