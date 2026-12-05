import { Inject, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { eq, sql } from 'drizzle-orm';
import type { Transaction } from '../database/client.js';
import { emailQueue, userTokens, type tenants, type users } from '../database/schema.js';
import { TenantDb } from '../database/tenant-db.service.js';
import type { MailConfig } from '../email/config.js';
import { renderMail } from '../email/render.js';
import { MAIL_CONFIG, MAIL_SENDER, MailFailure, type MailSender } from '../email/sender.js';
import { localeFor } from '../email/wording/index.js';
import { pickText } from '../i18n/locales.js';
import { hashToken, INVITE_HOURS } from './provisioning.service.js';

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
  ) {}

  /** Refuses at once where the email could only be kept in the outbox, in production. */
  assertCanSend() {
    if (process.env.NODE_ENV === 'production' && this.sender.mode === 'outbox') {
      throw new ServiceUnavailableException({ code: 'link_not_sent' });
    }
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
    const domain = this.config.from.address.split('@')[1] ?? 'localhost';
    let failed: string | null = null;
    try {
      await this.sender.send({
        tenantId: tenant.id,
        queueId: link.queueId,
        to: user.email,
        ...rendered,
        messageId: `<${link.queueId}@${domain}>`,
        headers: {
          'Auto-Submitted': 'auto-generated',
          'X-Auto-Response-Suppress': 'All',
          'Content-Language': locale,
        },
      });
    } catch (error) {
      failed = error instanceof MailFailure ? error.code : 'unknown';
      this.logger.error(`${category === 'invitation' ? 'Invitation' : 'Password'} link not sent for client ${tenant.id} (${failed})`);
    }
    await this.tenantDb.withTenant(tenant.id, async (tx) => {
      await tx
        .update(emailQueue)
        .set({
          status: failed ? 'failed' : 'sent',
          reason: failed ? 'not_sent' : null,
          lastError: failed,
          sentAt: failed ? null : new Date(),
          claimedUntil: null,
          updatedAt: new Date(),
        })
        .where(eq(emailQueue.id, link.queueId));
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
