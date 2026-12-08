import { randomUUID } from 'node:crypto';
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
  Post,
  Put,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { eq, sql } from 'drizzle-orm';
import type { Database, Transaction } from '../database/client.js';
import { PLATFORM_DATABASE } from '../database/database.constants.js';
import { mailClientSettings, mailConnections, tenants } from '../database/schema.js';
import { TenantDb } from '../database/tenant-db.service.js';
import type { MailConfig } from '../email/config.js';
import { clientMailSchema, mailTestSchema } from '../email/mail-input.js';
import { MailLog, routeOf } from '../email/mail-log.js';
import { loginRequired, MailRoutes, type ClientMail } from '../email/mail-routes.js';
import { renderMail } from '../email/render.js';
import { classifySmtpError, MAIL_CONFIG } from '../email/sender.js';
import { localeFor } from '../email/wording/index.js';
import { ProvisioningService } from '../identity/provisioning.service.js';
import { pickText } from '../i18n/locales.js';
import { profileOf } from '../i18n/profiles.js';
import { tooManyRequests } from '../incidents/public-limits.js';
import { RateLimiter } from '../security/rate-limiter.js';
import { ForModule } from '../subscriptions/module.decorator.js';
import { PlatformAuthGuard, type PlatformRequest } from './platform-auth.guard.js';
import { PlatformAuthService } from './platform-auth.service.js';
import { MAIL_TEST_LIMIT, parseId } from './platform-mail.controller.js';

/** What is stored of a client's mail settings, for the platform log. */
const stored = (mail: ClientMail | null) => ({
  connectionId: mail?.connection.id ?? null,
  fromAddress: mail?.fromAddress ?? null,
  fromName: mail?.fromName ?? null,
  replyTo: mail?.replyTo ?? null,
});

/**
 * How a client's email is sent, for Trustline's staff (docs/specs/email.md,
 * "Per-client mail delivery"): through the deployment's mail service and
 * sender, or through a mail connection of its own with its own sender
 * address and name, and optionally a reply-to address. With a test message
 * to an address the member of staff types.
 *
 * Every change is written to the platform audit log, and what the client
 * can see change (its own mail service or Trustline's, its sender) to the
 * client's own as `mail_settings_changed`. The client's entry commits just
 * before the change and the platform's entry (see `update`), so a change is
 * never made without both. The connection itself is Trustline's, and is not
 * named to the client.
 */
@Controller('platform/tenants/:id/mail')
@UseGuards(PlatformAuthGuard)
@ForModule('core')
export class PlatformTenantMailController {
  private readonly logger = new Logger('PlatformTenantMail');
  /** One limit per member of staff, for test messages. */
  testLimit = new RateLimiter(MAIL_TEST_LIMIT, 10 * 60_000, 1_000);

  constructor(
    @Inject(PLATFORM_DATABASE) private readonly db: Database,
    private readonly auth: PlatformAuthService,
    private readonly tenantDb: TenantDb,
    private readonly provisioning: ProvisioningService,
    private readonly routes: MailRoutes,
    @Inject(MAIL_CONFIG) private readonly config: MailConfig,
    private readonly log: MailLog,
  ) {}

  @Get()
  async get(@Param('id') id: string) {
    const tenant = await this.tenantOf(id);
    return this.view(this.db, tenant.id);
  }

  /**
   * Sets the client's mail settings: `{ connectionId: null }` for the
   * deployment's, or a connection with the sender. 400 `unknown_connection`,
   * `connection_inactive` or, in production, `login_required` (a connection
   * with no login, security review 47, M1) for a connection that cannot
   * serve; 409 `client_deleted` for a client that is deleted.
   */
  @Put()
  async update(@Param('id') id: string, @Body() body: unknown, @Req() req: PlatformRequest) {
    const parsed = clientMailSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException();
    const input = parsed.data;
    const tenant = await this.tenantOf(id, true);
    const admin = req.platformAdmin;
    // The change and the platform's log are one transaction. The client's
    // own log is written as the application, which alone may write it, in a
    // transaction of its own that commits inside the platform's, before it:
    // if the platform's commit then fails, the client's log tells of a
    // change that was not made; never is a change made without its entry.
    return this.db.transaction(async (tx) => {
      // One change at a time per client.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`mail_client_settings:${tenant.id}`}))`);
      const before = await this.routes.clientMail(tx, tenant.id);
      if ('fromAddress' in input) {
        const [connection] = await tx
          .select({ active: mailConnections.active, credentialEnv: mailConnections.credentialEnv })
          .from(mailConnections)
          .where(eq(mailConnections.id, input.connectionId));
        if (!connection) throw new BadRequestException({ code: 'unknown_connection' });
        // A connection already in use stays usable by its client, even
        // deactivated; none is newly given one that is.
        if (!connection.active && before?.connection.id !== input.connectionId) {
          throw new BadRequestException({ code: 'connection_inactive' });
        }
        // In production no client is given, or saved again on, a connection
        // with no login: nothing would be sent through it (MailRoutes.resolve).
        if (loginRequired(connection)) throw new BadRequestException({ code: 'login_required' });
        const values = {
          connectionId: input.connectionId,
          fromAddress: input.fromAddress,
          fromName: input.fromName,
          replyTo: input.replyTo,
          updatedAt: new Date(),
        };
        await tx
          .insert(mailClientSettings)
          .values({ tenantId: tenant.id, ...values })
          .onConflictDoUpdate({ target: mailClientSettings.tenantId, set: values });
      } else {
        await tx.delete(mailClientSettings).where(eq(mailClientSettings.tenantId, tenant.id));
      }
      const after = await this.routes.clientMail(tx, tenant.id);

      const from = stored(before);
      const to = stored(after);
      const changes = Object.fromEntries(
        (Object.keys(from) as (keyof typeof from)[])
          .filter((k) => from[k] !== to[k])
          .map((k) => [k, { from: from[k], to: to[k] }]),
      );
      if (Object.keys(changes).length === 0) return this.view(tx, tenant.id);
      await this.auth.audit(admin.id, 'mail_client_settings_updated', tenant.id, { changes }, tx);

      // The client's log: its own service or Trustline's, and its sender.
      const seen: Record<string, unknown> = {};
      if (!!before !== !!after) seen.ownMailService = { from: !!before, to: !!after };
      for (const k of ['fromAddress', 'fromName', 'replyTo'] as const) {
        if (from[k] !== to[k]) seen[k] = { from: from[k], to: to[k] };
      }
      if (Object.keys(seen).length > 0) {
        await this.tenantDb.withTenant(tenant.id, (appTx) =>
          this.provisioning.audit(appTx, tenant.id, null, 'mail_settings_changed', 'tenant', tenant.id, {
            ...seen,
            platformAdminId: admin.id,
            platformAdminName: admin.name,
          }),
        );
      }
      return this.view(tx, tenant.id);
    });
  }

  /**
   * Sends one test message through the client's mail service, to the
   * address typed (`{ to }`), in the client's default language: it says
   * only that it is a test, from whom. Answers whether it was handed over
   * and, when not, the code of the failure (never the server's message).
   * Where the client's email is kept in the outbox, nothing is sent and
   * `sent` is null. 409 while its own connection cannot send, with the
   * reason as the code: `credentials_missing`, `credential_host_mismatch`,
   * `host_not_allowed`, `login_required` or `connection_inactive`. Audited; and, when one is sent or
   * tried, in the client's sent-email log. At most MAIL_TEST_LIMIT
   * in 10 minutes per member of staff (429 `too_many_requests`). 409
   * `client_deleted` for a client that is deleted: nothing is sent as it.
   */
  @Post('test')
  @HttpCode(200)
  async test(
    @Param('id') id: string,
    @Body() body: unknown,
    @Req() req: PlatformRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    const parsed = mailTestSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException();
    const tenant = await this.tenantOf(id, true);
    const route = this.routes.resolve(await this.routes.clientMail(this.db, tenant.id));
    if ('held' in route) throw new ConflictException({ code: route.held });
    const wait = this.testLimit.hit(req.platformAdmin.id);
    if (wait > 0) throw tooManyRequests(res, wait);
    const details = { to: parsed.data.to, connectionId: route.connectionId };
    if (route.sender.mode === 'outbox') {
      await this.auth.audit(req.platformAdmin.id, 'mail_test_sent', tenant.id, { ...details, sent: null, code: null });
      return { sent: null, code: null, delivery: 'outbox' as const, via: route.connectionId ? ('connection' as const) : ('deployment' as const) };
    }
    const locale = localeFor(null, tenant);
    const rendered = renderMail(
      { category: 'connection_test' },
      {
        locale,
        profile: profileOf(tenant),
        organization: pickText(tenant.name, locale, tenant.defaultLocale),
        unsubscribe: null,
        preferencesHref: null,
      },
    );
    const domain = (route.from ?? this.config.from).address.split('@')[1] ?? 'localhost';
    const messageId = randomUUID();
    const queuedAt = new Date();
    let code: string | null = null;
    try {
      await route.sender.send({
        tenantId: tenant.id,
        queueId: messageId,
        to: parsed.data.to,
        ...rendered,
        ...(route.from && { from: route.from }),
        ...(route.replyTo && { replyTo: route.replyTo }),
        messageId: `<${messageId}@${domain}>`,
        headers: {
          'Auto-Submitted': 'auto-generated',
          'X-Auto-Response-Suppress': 'All',
          'Content-Language': locale,
        },
      });
    } catch (error) {
      code = classifySmtpError(error).code;
      this.logger.warn(`Test message for client ${tenant.id} not sent (${code})`);
    }
    // Audited first (security review of the API, L4): nothing about the
    // client's sent-email log can leave a message sent and not audited.
    await this.auth.audit(req.platformAdmin.id, 'mail_test_sent', tenant.id, { ...details, sent: code === null, code });
    // In the client's sent-email log too: it went out with the client's
    // sender. Its kind only, never which connection; never its text. A
    // failure to record it is logged; the answer stands.
    await this.log
      .recordFor({
        tenantId: tenant.id,
        queueId: null,
        userId: null,
        category: 'request',
        kind: 'connection_test',
        status: code === null ? 'sent' : 'failed',
        reason: code === null ? null : 'not_sent',
        lastError: code,
        attempts: 1,
        queuedAt,
        sentAt: code === null ? new Date() : null,
        to: parsed.data.to,
        subject: rendered.subject,
        locale,
        route: routeOf(route),
        at: new Date(),
      })
      .catch((error: unknown) => {
        this.logger.error(`Sent-email log not recorded for the test message of client ${tenant.id}: ${error instanceof Error ? error.name : 'unknown error'}`);
      });
    return { sent: code === null, code, delivery: 'smtp' as const, via: route.connectionId ? ('connection' as const) : ('deployment' as const) };
  }

  /** The client's settings, and how its email goes out now. */
  private async view(db: Database | Transaction, tenantId: string) {
    const mail = await this.routes.clientMail(db, tenantId);
    const route = this.routes.resolve(mail);
    return {
      tenantId,
      connection: mail
        ? {
            id: mail.connection.id,
            name: mail.connection.name,
            kind: mail.connection.kind,
            active: mail.connection.active,
            credentialsPresent: this.routes.credentialPresent(mail.connection.credentialEnv),
          }
        : null,
      fromAddress: mail?.fromAddress ?? null,
      fromName: mail?.fromName ?? null,
      replyTo: mail?.replyTo ?? null,
      // `smtp`: handed to a mail service; `outbox`: kept, not sent;
      // `held`: its own connection cannot send now (`held` says why).
      delivery: 'held' in route ? ('held' as const) : route.sender.mode,
      held: 'held' in route ? route.held : null,
      // The sender its email shows now.
      from: mail ? { address: mail.fromAddress, name: mail.fromName } : this.config.from,
    };
  }

  /**
   * The client, or 404. `forChange`: to change its settings or send as it,
   * which a deleted client is refused (409 `client_deleted`, security
   * review 45, C4); what it had can still be read.
   */
  private async tenantOf(id: string, forChange = false) {
    const [tenant] = await this.db
      .select({
        id: tenants.id,
        name: tenants.name,
        locales: tenants.locales,
        defaultLocale: tenants.defaultLocale,
        industryProfile: tenants.industryProfile,
        status: tenants.status,
      })
      .from(tenants)
      .where(eq(tenants.id, parseId(id)));
    if (!tenant) throw new NotFoundException();
    if (forChange && tenant.status === 'deleted') throw new ConflictException({ code: 'client_deleted' });
    return tenant;
  }
}
