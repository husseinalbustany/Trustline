import { Inject, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { and, count, eq, gt, min, sql } from 'drizzle-orm';
import type { Transaction } from '../database/client.js';
import { auditLog, emailQueue, userTokens, type tenants, type users } from '../database/schema.js';
import { TenantDb } from '../database/tenant-db.service.js';
import type { MailConfig } from '../email/config.js';
import { MailLog, routeOf } from '../email/mail-log.js';
import { MailRoutes, type MailHeld, type MailRoute } from '../email/mail-routes.js';
import { renderMail } from '../email/render.js';
import { classifySmtpError, MAIL_CONFIG, MAIL_SENDER, MailFailure, type MailSender } from '../email/sender.js';
import { localeFor } from '../email/wording/index.js';
import { pickText } from '../i18n/locales.js';
import { hashToken, INVITE_HOURS } from './provisioning.service.js';

/** Links an administrator may have emailed to one person in an hour (security review 45, S2). */
export const EMAILED_LINKS_PER_PERSON_PER_HOUR = 3;
/**
 * Links one administrator may have emailed in an hour, to everyone (security
 * review 47, S1): fewer than the client's, so that one of them cannot use
 * up what the others have.
 */
export const EMAILED_LINKS_PER_ADMINISTRATOR_PER_HOUR = 10;
/** Links a client's administrators may have emailed in an hour, to everyone (security review 45, S2). */
export const EMAILED_LINKS_PER_CLIENT_PER_HOUR = 30;
/**
 * What the audit entry of a link holds as `source` when a staff import
 * emailed it: such an entry is counted in none of the limits above
 * (security review 47, S1).
 */
export const EMAILED_BY_IMPORT = 'import';

/**
 * A link to set a new password, emailed to the person instead of handed to
 * the administrator who asked for it (security review 22, M3): for someone
 * who uses the chat assistant, whose conversations nobody else reads, a
 * link an administrator held would let them sign in as that person.
 *
 * As the sign-in codes of external reviewers (sign-in-codes.service.ts):
 * sent by the request itself, after the transaction that made the link has
 * committed, never by the queue's worker, which takes no row of this
 * category; the queue row records only that an email was sent. The token
 * goes in the email and nowhere else: only its hash is kept.
 *
 * **In production it is never kept readable in the outbox**, which is also
 * where mail goes when no mail service is set up: the reset is refused
 * there, 503 `link_not_sent`, before any link is made.
 */
@Injectable()
export class ResetLinks {
  private readonly logger = new Logger(ResetLinks.name);

  constructor(
    private readonly tenantDb: TenantDb,
    @Inject(MAIL_SENDER) private readonly sender: MailSender,
    @Inject(MAIL_CONFIG) private readonly config: MailConfig,
    private readonly routes: MailRoutes,
    private readonly log: MailLog,
  ) {}

  /**
   * Refuses at once where the email could only be kept in the outbox, in
   * production: the deployment's own mail service, for a request that
   * names no client yet ("forgot password", whose answer is the same for
   * every organization and address).
   */
  assertCanSend() {
    if (process.env.NODE_ENV === 'production' && this.sender.mode === 'outbox') {
      throw new ServiceUnavailableException({ code: 'link_not_sent' });
    }
  }

  /**
   * For one client, through its own mail service (docs/specs/email.md,
   * "Per-client mail delivery"): refuses at once, 503 `link_not_sent`,
   * where its email could only be kept in the outbox, in production, or
   * its own connection cannot send now, or its mail service, or its
   * sender, is paused after a refusal or a failure to reach it (security
   * review of the email worker, finding 11). In the caller's transaction,
   * if it has one.
   */
  async assertCanSendFor(tenantId: string, tx?: Transaction) {
    const route = tx
      ? await this.routes.routeFor(tx, tenantId)
      : await this.tenantDb.withTenant(tenantId, (own) => this.routes.routeFor(own, tenantId));
    if ('held' in route || this.routes.pauseOf(tenantId, route) || (process.env.NODE_ENV === 'production' && route.sender.mode === 'outbox')) {
      throw new ServiceUnavailableException({ code: 'link_not_sent' });
    }
  }

  /**
   * Whether the client's email is really sent now (security review 45,
   * S1): handed to a mail service, the deployment's or its own, which can
   * send and is not paused; not kept in the outbox. Where it is, a link an
   * administrator asks for goes to the person and is never shown; where it
   * is not, the administrator is given the link, so that a client without
   * mail is not locked out. In the caller's transaction.
   */
  async sendsFor(tenantId: string, tx: Transaction) {
    const route = await this.routes.routeFor(tx, tenantId);
    return !('held' in route) && !this.routes.pauseOf(tenantId, route) && route.sender.mode === 'smtp';
  }

  /**
   * How long, in seconds, before an administrator may have another link
   * emailed to this person, or 0 when one may be sent now (security
   * review 45, S2; review 47, S1): in an hour, at most
   * EMAILED_LINKS_PER_PERSON_PER_HOUR to one person,
   * EMAILED_LINKS_PER_ADMINISTRATOR_PER_HOUR by the administrator asking
   * (`actorId`), and EMAILED_LINKS_PER_CLIENT_PER_HOUR in the client,
   * checked in that order, so that nobody's mailbox is filled from here,
   * the client's sender is not worn out, and one administrator cannot use
   * up what the others have. Counted in the database, in the caller's
   * transaction, one request at a time per client, from what the audit
   * trail holds of links emailed (`sign_in_link_created` with `byEmail`):
   * a link's own row does not say whether an invitation was emailed or
   * handed over.
   *
   * **The invitations of a staff import are counted in none of the three**:
   * they have a limit of their own (`MAX_INVITATIONS` a file), and their
   * entries say where they came from (`source: 'import'`), so that an
   * import of many people does not stop every administrator's links for
   * an hour.
   */
  async emailedLinkWait(tx: Transaction, tenantId: string, userId: string, actorId: string) {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`emailed_sign_in_links:${tenantId}`}))`);
    const emailed = and(
      eq(auditLog.action, 'sign_in_link_created'),
      sql`${auditLog.changes}->>'byEmail' = 'true'`,
      sql`${auditLog.changes}->>'source' is distinct from ${EMAILED_BY_IMPORT}`,
      gt(auditLog.occurredAt, new Date(Date.now() - 3_600_000)),
    );
    const [person] = await tx
      .select({ sent: count(), oldest: min(auditLog.occurredAt) })
      .from(auditLog)
      .where(and(emailed, eq(auditLog.entityType, 'user'), eq(auditLog.entityId, userId)));
    const [actor] = await tx
      .select({ sent: count(), oldest: min(auditLog.occurredAt) })
      .from(auditLog)
      .where(and(emailed, eq(auditLog.actorId, actorId)));
    const [client] = await tx.select({ sent: count(), oldest: min(auditLog.occurredAt) }).from(auditLog).where(emailed);
    const over =
      person.sent >= EMAILED_LINKS_PER_PERSON_PER_HOUR
        ? person
        : actor.sent >= EMAILED_LINKS_PER_ADMINISTRATOR_PER_HOUR
          ? actor
          : client.sent >= EMAILED_LINKS_PER_CLIENT_PER_HOUR
            ? client
            : null;
    if (!over) return 0;
    // Until the oldest of them is an hour old: one may be sent again then.
    const free = (over.oldest ? new Date(over.oldest).getTime() : Date.now()) + 3_600_000;
    return Math.max(1, Math.ceil((free - Date.now()) / 1000));
  }

  /**
   * Records that an email is being sent, in the caller's transaction,
   * which has made the link (`ProvisioningService.createInvite`). The
   * category is the sign-in codes': an email sent by the request, which
   * the worker never takes.
   */
  async queue(tx: Transaction, tenantId: string, userId: string) {
    const [queued] = await tx
      .insert(emailQueue)
      .values({
        tenantId,
        userId,
        category: 'sign_in_code',
        status: 'sending',
        attempts: 1,
        claimedUntil: sql`now() + interval '5 minutes'`,
      })
      .returning({ id: emailQueue.id });
    return queued.id;
  }

  /**
   * Sends the link, once its transaction has committed. When it cannot be
   * handed over, the link is voided, so that no link nobody received stays
   * usable, and 503 `link_not_sent`.
   */
  async send(
    tenant: Pick<typeof tenants.$inferSelect, 'id' | 'slug' | 'name' | 'defaultLocale' | 'locales'>,
    user: Pick<typeof users.$inferSelect, 'id' | 'email' | 'preferredLocale'>,
    link: { token: string; queueId: string },
  ) {
    if (!(await this.deliver(tenant, user, link, 'password_reset'))) throw new ServiceUnavailableException({ code: 'link_not_sent' });
  }

  /**
   * Sends a first sign-in link to a person added by a staff import, once
   * its transaction has committed. Returns whether it was handed over;
   * when it was not, the link is voided, as for `send`, and the person can
   * be given a new one from their page. Never throws for one person, so
   * that one bad address does not stop the others.
   */
  sendInvitation(
    tenant: Pick<typeof tenants.$inferSelect, 'id' | 'slug' | 'name' | 'defaultLocale' | 'locales'>,
    user: Pick<typeof users.$inferSelect, 'id' | 'email' | 'preferredLocale'>,
    link: { token: string; queueId: string },
  ) {
    return this.deliver(tenant, user, link, 'invitation');
  }

  /**
   * Sends a link the person asked for themselves ("forgot password"), once
   * its transaction has committed. Called after the request has been
   * answered, so that whether an email goes out never shows in how long the
   * answer took; never throws. Returns whether it was handed over; when it
   * was not, the link is voided, as for `send`.
   */
  sendSelfReset(
    tenant: Pick<typeof tenants.$inferSelect, 'id' | 'slug' | 'name' | 'defaultLocale' | 'locales'>,
    user: Pick<typeof users.$inferSelect, 'id' | 'email' | 'preferredLocale'>,
    link: { token: string; queueId: string; minutes: number },
  ) {
    return this.deliver(tenant, user, link, 'password_reset_self').catch(() => {
      this.logger.error(`Password link not recorded as sent for client ${tenant.id}`);
      return false;
    });
  }

  private async deliver(
    tenant: Pick<typeof tenants.$inferSelect, 'id' | 'slug' | 'name' | 'defaultLocale' | 'locales'>,
    user: Pick<typeof users.$inferSelect, 'id' | 'email' | 'preferredLocale'>,
    link: { token: string; queueId: string; minutes?: number },
    category: 'password_reset' | 'invitation' | 'password_reset_self',
  ) {
    const locale = localeFor(user.preferredLocale, tenant);
    const fragment = new URLSearchParams({ org: tenant.slug, token: link.token }).toString();
    // In the fragment: never sent to a server, so never in a log.
    const href = `${this.config.webBaseUrl}/${locale}/invite#${fragment}`;
    const rendered = renderMail(
      category === 'password_reset_self' ? { category, href, minutes: link.minutes ?? 30 } : { category, href, hours: INVITE_HOURS },
      {
        locale,
        organization: pickText(tenant.name, locale, tenant.defaultLocale),
        unsubscribe: null,
        preferencesHref: null,
      },
    );
    let failed: string | null = null;
    let handed = false;
    // Read in the `try` (security review of the API, L3): should the
    // lookup fail, the link is still voided and its queue row finished.
    let route: MailRoute | MailHeld | null = null;
    try {
      // Through the client's own mail service, with its sender, if it has one.
      route = await this.tenantDb.withTenant(tenant.id, (tx) => this.routes.routeFor(tx, tenant.id));
      if ('held' in route) throw new MailFailure('retry', route.held);
      // Paused after the service refused the login or the sender, or could
      // not be reached (security review of the email worker, finding 11):
      // not tried, so that a refused credential is not sent again at every
      // request. Not sent, with the code of why it was paused.
      const pause = this.routes.pauseOf(tenant.id, route);
      if (pause) throw new MailFailure('retry', pause.code);
      const domain = (route.from ?? this.config.from).address.split('@')[1] ?? 'localhost';
      handed = true;
      await route.sender.send({
        tenantId: tenant.id,
        queueId: link.queueId,
        to: user.email,
        ...rendered,
        ...(route.from && { from: route.from }),
        ...(route.replyTo && { replyTo: route.replyTo }),
        messageId: `<${link.queueId}@${domain}>`,
        headers: {
          'Auto-Submitted': 'auto-generated',
          'X-Auto-Response-Suppress': 'All',
          'Content-Language': locale,
        },
      });
    } catch (error) {
      // Classified as the worker classifies it: a sender may throw what
      // the SMTP client threw.
      const failure = classifySmtpError(error);
      failed = failure.code;
      // Its service, or its sender, waits now for every request and the
      // worker alike.
      const usable = route && !('held' in route) ? route : null;
      const paused = handed && usable ? this.routes.pause(tenant.id, usable, failure) : null;
      this.logger.error(
        `${category === 'invitation' ? 'Invitation' : 'Password'} link not sent for client ${tenant.id} (${failed})${paused ? `; its mail service is paused until ${new Date(paused.until).toISOString()}` : !handed && usable ? '; not tried: its mail service is paused' : ''}`,
      );
    }
    await this.tenantDb.withTenant(tenant.id, async (tx) => {
      const now = new Date();
      const [queued] = await tx
        .update(emailQueue)
        .set({
          status: failed ? 'failed' : 'sent',
          reason: failed ? 'not_sent' : null,
          lastError: failed,
          sentAt: failed ? null : now,
          claimedUntil: null,
          updatedAt: now,
        })
        .where(eq(emailQueue.id, link.queueId))
        .returning({ createdAt: emailQueue.createdAt });
      // The sent-email log: the address and the subject, never the link.
      await this.log.record(tx, {
        tenantId: tenant.id,
        queueId: link.queueId,
        userId: user.id,
        category: 'request',
        kind: category,
        status: failed || !route ? 'failed' : 'held' in route || route.sender.mode !== 'outbox' ? 'sent' : 'kept',
        reason: failed ? 'not_sent' : null,
        lastError: failed,
        attempts: 1,
        queuedAt: queued?.createdAt ?? now,
        sentAt: failed ? null : now,
        to: user.email,
        subject: rendered.subject,
        locale,
        route: route ? routeOf(route) : null,
        at: now,
      });
      if (failed) {
        // Voided; one the person asked for also expires as it was made, so
        // that it is not counted as sent (security review 40, S1).
        await tx
          .update(userTokens)
          .set({ usedAt: new Date(), ...(category === 'password_reset_self' && { expiresAt: sql`${userTokens.createdAt}` }) })
          .where(eq(userTokens.tokenHash, hashToken(link.token)));
      }
    });
    return !failed;
  }
}
