import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { and, asc, eq, inArray, isNotNull, isNull, lte, or, sql } from 'drizzle-orm';
import { AiService } from '../ai/ai.service.js';
import type { Database, Transaction } from '../database/client.js';
import { DATABASE } from '../database/database.constants.js';
import {
  incidentCategories,
  orgUnits,
  tenants,
  whatsappChannels,
  whatsappLinkCodes,
  whatsappMessages,
  whatsappOutbox,
  whatsappReports,
} from '../database/schema.js';
import { TenantDb } from '../database/tenant-db.service.js';
import { kindOf } from '../email/email-worker.service.js';
import { pickText } from '../i18n/locales.js';
import { EntitlementsService } from '../subscriptions/entitlements.service.js';
import { WHATSAPP_API, WhatsAppApiError, type WhatsAppApi } from './cloud-api.js';
import { extract } from './extraction.js';
import { openNumber } from './keys.js';
import { asksAnonymous, linkCodeIn } from './phone.js';
import { guessLanguage, replies } from './replies.js';
import { TRANSCRIPTION, type TranscriptionProvider } from './transcription.js';
import { WhatsAppService } from './whatsapp.service.js';

/** How often the worker runs: every 15 seconds. */
export const WHATSAPP_EVERY_MS = 15_000;
/** A report is read once its sender has been quiet this long. */
export const QUIET_MS = 60_000;
/** Tries at downloading a voice note, or sending an answer, before giving up. */
export const MAX_ATTEMPTS = 6;
/** Messages of a sender who neither linked nor reported anonymously are deleted after this. */
export const HELD_HOURS = 72;
/** Messages kept only so that Meta sending one twice is noticed: a week, as long as Meta retries. */
export const SEEN_DAYS = 7;

type Client = {
  tenantId: string;
  phoneNumberId: string;
  tokenEnv: string;
  anonymousAllowed: boolean;
  timeZone: string;
  defaultLocale: string;
};

type Message = typeof whatsappMessages.$inferSelect;

const backoff = (attempts: number) => Math.min(2 ** attempts, 60) * 60_000;

/**
 * The slow part of WhatsApp reporting (docs/specs/whatsapp-reporting.md),
 * one pass every WHATSAPP_EVERY_MS over every client with an active number:
 *
 * 1. Messages received: a voice note downloaded, stored encrypted and
 *    transcribed; then each message put in its sender's report, a link
 *    code honoured, or the message held until its sender links.
 * 2. Reports whose sender has been quiet a minute: read by the AI and put
 *    up for review.
 * 3. Answers queued: sent.
 * 4. What is no longer needed: deleted.
 *
 * Claimed with SKIP LOCKED, so that two API processes never handle one
 * message or answer twice. Nothing slow happens inside a transaction.
 */
@Injectable()
export class WhatsAppWorker implements OnModuleDestroy {
  private readonly logger = new Logger('WhatsAppWorker');
  private timer: NodeJS.Timeout | undefined;
  private current: Promise<unknown> | undefined;
  private stopped = true;

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly tenantDb: TenantDb,
    private readonly service: WhatsAppService,
    private readonly ai: AiService,
    private readonly entitlements: EntitlementsService,
    @Inject(WHATSAPP_API) public api: WhatsAppApi,
    @Inject(TRANSCRIPTION) public transcription: TranscriptionProvider,
  ) {}

  start(everyMs = WHATSAPP_EVERY_MS, only?: string[]) {
    if (!this.stopped) return;
    this.stopped = false;
    const next = (delay: number) => {
      this.timer = setTimeout(() => {
        this.current = this.run(new Date(), only)
          .catch((error: unknown) => this.logger.error(`WhatsApp worker failed: ${kindOf(error)}`))
          .finally(() => {
            this.current = undefined;
            if (!this.stopped) next(everyMs);
          });
      }, delay);
    };
    next(Math.min(everyMs, 1_000));
  }

  async stop() {
    this.stopped = true;
    clearTimeout(this.timer);
    this.timer = undefined;
    await this.current;
  }

  async onModuleDestroy() {
    await this.stop();
  }

  /** One pass, as of `now`. `only` narrows it to these clients: for tests. */
  async run(now = new Date(), only?: string[]) {
    const clients: Client[] = await this.db
      .select({
        tenantId: whatsappChannels.tenantId,
        phoneNumberId: whatsappChannels.phoneNumberId,
        tokenEnv: whatsappChannels.tokenEnv,
        anonymousAllowed: whatsappChannels.anonymousAllowed,
        timeZone: tenants.timeZone,
        defaultLocale: tenants.defaultLocale,
      })
      .from(whatsappChannels)
      .innerJoin(tenants, eq(tenants.id, whatsappChannels.tenantId))
      .where(and(eq(tenants.status, 'active'), only ? inArray(whatsappChannels.tenantId, only) : undefined))
      .orderBy(asc(whatsappChannels.tenantId));
    const result = { clients: 0, failed: 0 };
    for (const client of clients) {
      try {
        await this.runClient(client, now);
        result.clients += 1;
      } catch (error) {
        result.failed += 1;
        this.logger.error(`WhatsApp worker failed for client ${client.tenantId}: ${kindOf(error)}`);
      }
    }
    return result;
  }

  private async runClient(client: Client, now: Date) {
    const { tenantId } = client;
    const allowed = await this.tenantDb.withTenant(tenantId, async (tx) => {
      const [channel] = await tx.select({ active: whatsappChannels.active }).from(whatsappChannels);
      return !!channel?.active && (await this.entitlements.mayUse(tx, tenantId, 'incidents'));
    });
    if (allowed) {
      await this.intake(client, now);
      await this.readQuietReports(client, now);
      await this.sendAnswers(client, now);
    }
    // Whatever the subscription, nothing is kept longer than it may be.
    await this.purge(client, now);
  }

  // 1. Messages received ---------------------------------------------------

  private async intake(client: Client, now: Date) {
    const { tenantId } = client;
    const claimed = await this.tenantDb.withTenant(tenantId, async (tx) => {
      const rows = await tx
        .select()
        .from(whatsappMessages)
        .where(and(eq(whatsappMessages.state, 'queued'), or(isNull(whatsappMessages.nextAttemptAt), lte(whatsappMessages.nextAttemptAt, now))))
        .orderBy(asc(whatsappMessages.sentAt), asc(whatsappMessages.receivedAt))
        .limit(50)
        .for('update', { skipLocked: true });
      if (rows.length === 0) return rows;
      await tx
        .update(whatsappMessages)
        .set({ attempts: sql`${whatsappMessages.attempts} + 1`, nextAttemptAt: new Date(now.getTime() + 5 * 60_000) })
        .where(inArray(whatsappMessages.id, rows.map((r) => r.id)));
      return rows.map((r) => ({ ...r, attempts: r.attempts + 1 }));
    });
    for (const message of claimed) {
      try {
        if (message.kind === 'audio' && !message.storageKey && message.mediaId) {
          const ready = await this.fetchVoiceNote(client, message, now);
          if (!ready) continue;
          Object.assign(message, ready);
        }
        await this.tenantDb.withTenant(tenantId, (tx) => this.route(tx, client, message, now));
      } catch (error) {
        this.logger.error(`WhatsApp message could not be handled for client ${tenantId}: ${kindOf(error)}`);
      }
    }
  }

  /**
   * Downloads a voice note, stores it encrypted and transcribes it. Null
   * when it should be tried again later. A voice note that cannot be had at
   * all is kept as one, without its audio, so the report is not lost.
   */
  private async fetchVoiceNote(client: Client, message: Message, now: Date) {
    const { tenantId } = client;
    let stored: { storageKey: string | null; mediaType: string | null; transcript: string | null };
    try {
      const { bytes, mimeType } = await this.api.download(client, message.mediaId!);
      const storageKey = `${tenantId}/${randomUUID()}`;
      await this.service.store.put(storageKey, bytes);
      let transcript: string | null = null;
      try {
        transcript = (await this.transcription.transcribe(bytes, mimeType))?.text ?? null;
      } catch (error) {
        // Kept without one: the reviewer listens to it.
        this.logger.warn(`Voice note not transcribed for client ${tenantId}: ${kindOf(error)}`);
      }
      stored = { storageKey, mediaType: mimeType, transcript };
    } catch (error) {
      const permanent = error instanceof WhatsAppApiError && error.permanent;
      if (!permanent && message.attempts < MAX_ATTEMPTS) {
        await this.tenantDb.withTenant(tenantId, (tx) =>
          tx.update(whatsappMessages).set({ nextAttemptAt: new Date(now.getTime() + backoff(message.attempts)) }).where(eq(whatsappMessages.id, message.id)),
        );
        return null;
      }
      this.logger.warn(`Voice note could not be downloaded for client ${tenantId}: ${kindOf(error)}`);
      stored = { storageKey: null, mediaType: null, transcript: null };
    }
    await this.tenantDb.withTenant(tenantId, (tx) =>
      tx.update(whatsappMessages).set({ ...stored, mediaId: null }).where(eq(whatsappMessages.id, message.id)),
    );
    return { ...stored, mediaId: null };
  }

  /** Puts a message where it belongs, and queues the answer it calls for. */
  private async route(tx: Transaction, client: Client, message: Message, now: Date) {
    const { tenantId } = client;
    const [still] = await tx.select({ state: whatsappMessages.state }).from(whatsappMessages).where(eq(whatsappMessages.id, message.id)).for('update');
    if (still?.state !== 'queued') return;
    const replyTo = message.replyTo!;
    const say = replies(guessLanguage(message.body, client.defaultLocale));
    const done = (values: Partial<Message> = {}) =>
      tx.update(whatsappMessages).set({ state: 'done', ...values }).where(eq(whatsappMessages.id, message.id));
    const answer = (reportId: string | null, body: string) => this.service.queueReply(tx, tenantId, reportId, replyTo, body);

    // A link code: never kept, whatever comes of it.
    const code = message.kind === 'text' ? linkCodeIn(message.body ?? '') : null;
    if (code) {
      const linked = await this.service.linkByCode(tx, tenantId, message.senderHash, openNumber(tenantId, replyTo), code, now);
      await done({ body: null, replyTo: null });
      await answer(null, linked ? say.linked() : say.linkFailed());
      return;
    }

    const anonymousAsked = message.kind === 'text' && asksAnonymous(message.body ?? '');
    let report = await this.service.openReportOf(tx, message.senderHash, now);
    if (!report) {
      if (anonymousAsked) {
        await done({ body: null, replyTo: null });
        if (!client.anonymousAllowed) {
          await answer(null, say.anonymousOff());
          return;
        }
        report = await this.service.newReport(tx, tenantId, { senderHash: message.senderHash, reporterId: null, replyTo, at: now });
        await this.takeHeld(tx, report.id, message.senderHash, now);
        await answer(report.id, say.receivedAnonymous(report.code));
        return;
      }
      const reporterId = await this.service.linkedUser(tx, message.senderHash);
      if (!reporterId) {
        // Held, and the sender told how to go on: once a day, not per message.
        const told = await this.service.heldOf(tx, message.senderHash, new Date(now.getTime() - 24 * 3_600_000));
        await tx.update(whatsappMessages).set({ state: 'held' }).where(eq(whatsappMessages.id, message.id));
        if (told.length === 0) await answer(null, say.notLinked(client.anonymousAllowed));
        return;
      }
      report = await this.service.newReport(tx, tenantId, { senderHash: message.senderHash, reporterId, replyTo, at: now });
      await this.takeHeld(tx, report.id, message.senderHash, now);
      await answer(report.id, say.received(report.code));
    } else if (anonymousAsked) {
      // A report under way stays as it began.
      await done({ body: null, replyTo: null });
      return;
    }
    if (message.kind === 'other') {
      await done({ replyTo: null });
      await answer(report.id, say.unsupported());
      return;
    }
    await done({ reportId: report.id, replyTo: null });
    // A report already read goes back to collecting: it is read again, with
    // this message, once the sender is quiet.
    await tx
      .update(whatsappReports)
      .set({ status: 'collecting', lastMessageAt: sql`greatest(${whatsappReports.lastMessageAt}, ${now})` })
      .where(eq(whatsappReports.id, report.id));
  }

  /** The sender's held messages join their new report. */
  private async takeHeld(tx: Transaction, reportId: string, senderHash: string, now: Date) {
    const held = await this.service.heldOf(tx, senderHash, new Date(now.getTime() - HELD_HOURS * 3_600_000));
    if (held.length === 0) return;
    await tx
      .update(whatsappMessages)
      .set({ state: 'done', reportId, replyTo: null })
      .where(inArray(whatsappMessages.id, held.map((h) => h.id)));
  }

  // 2. Reports whose sender has been quiet --------------------------------

  private async readQuietReports(client: Client, now: Date) {
    const { tenantId } = client;
    const quiet = await this.tenantDb.withTenant(tenantId, (tx) =>
      tx
        .select({ id: whatsappReports.id, lastMessageAt: whatsappReports.lastMessageAt })
        .from(whatsappReports)
        .where(and(eq(whatsappReports.status, 'collecting'), lte(whatsappReports.lastMessageAt, new Date(now.getTime() - QUIET_MS))))
        .orderBy(asc(whatsappReports.lastMessageAt))
        .limit(20),
    );
    for (const { id, lastMessageAt } of quiet) {
      try {
        await this.readReport(client, id, lastMessageAt, now);
      } catch (error) {
        this.logger.error(`WhatsApp report could not be read for client ${tenantId}: ${kindOf(error)}`);
      }
    }
  }

  private async readReport(client: Client, id: string, lastMessageAt: Date, now: Date) {
    const { tenantId } = client;
    const { text, lists, empty } = await this.tenantDb.withTenant(tenantId, async (tx) => {
      const messages = await tx
        .select({ kind: whatsappMessages.kind, body: whatsappMessages.body, transcript: whatsappMessages.transcript })
        .from(whatsappMessages)
        .where(eq(whatsappMessages.reportId, id))
        .orderBy(asc(whatsappMessages.sentAt), asc(whatsappMessages.receivedAt));
      const categories = await tx
        .select({ code: incidentCategories.code, name: incidentCategories.name })
        .from(incidentCategories)
        .where(eq(incidentCategories.active, true))
        .orderBy(asc(incidentCategories.position));
      const units = await tx.select({ id: orgUnits.id, name: orgUnits.name }).from(orgUnits).where(eq(orgUnits.active, true));
      const name = (n: Record<string, string | undefined>) => pickText(n, 'en', client.defaultLocale);
      return {
        empty: messages.length === 0,
        text: messages
          .map((m, i) => (m.kind === 'audio' ? `Message ${i + 1} (voice note): ${m.transcript ?? '[not transcribed]'}` : `Message ${i + 1}: ${m.body ?? ''}`))
          .join('\n'),
        lists: {
          categories: categories.map((c) => ({ code: c.code, name: name(c.name) })),
          units: units.map((u) => ({ id: u.id, name: name(u.name) })),
          timeZone: client.timeZone,
        },
      };
    });
    if (empty) {
      // An anonymous report that was never written: gone after 30 minutes.
      if (lastMessageAt.getTime() <= now.getTime() - 30 * 60_000) {
        await this.tenantDb.withTenant(tenantId, async (tx) => {
          const [report] = await tx
            .select({ id: whatsappReports.id })
            .from(whatsappReports)
            .where(and(eq(whatsappReports.id, id), eq(whatsappReports.status, 'collecting'), eq(whatsappReports.lastMessageAt, lastMessageAt)))
            .for('update');
          if (!report) return;
          await tx.update(whatsappOutbox).set({ reportId: null }).where(eq(whatsappOutbox.reportId, id));
          await tx.delete(whatsappReports).where(eq(whatsappReports.id, id));
        });
      }
      return;
    }
    const read = await extract(this.ai, { tenant: { id: tenantId, timeZone: client.timeZone }, user: null }, text, lists, now);
    await this.tenantDb.withTenant(tenantId, (tx) =>
      tx
        .update(whatsappReports)
        .set({
          status: 'pending_review',
          extraction: read.ok ? (read.data as unknown as Record<string, unknown>) : null,
          extractionFailed: !read.ok,
        })
        // Not if a message came in meanwhile: it is read again next time.
        .where(and(eq(whatsappReports.id, id), eq(whatsappReports.status, 'collecting'), eq(whatsappReports.lastMessageAt, lastMessageAt))),
    );
  }

  // 3. Answers --------------------------------------------------------------

  private async sendAnswers(client: Client, now: Date) {
    const { tenantId } = client;
    const claimed = await this.tenantDb.withTenant(tenantId, async (tx) => {
      const rows = await tx
        .select()
        .from(whatsappOutbox)
        .where(and(eq(whatsappOutbox.state, 'queued'), or(isNull(whatsappOutbox.nextAttemptAt), lte(whatsappOutbox.nextAttemptAt, now))))
        .orderBy(asc(whatsappOutbox.createdAt))
        .limit(20)
        .for('update', { skipLocked: true });
      if (rows.length === 0) return rows;
      await tx
        .update(whatsappOutbox)
        .set({ attempts: sql`${whatsappOutbox.attempts} + 1`, nextAttemptAt: new Date(now.getTime() + 5 * 60_000) })
        .where(inArray(whatsappOutbox.id, rows.map((r) => r.id)));
      return rows.map((r) => ({ ...r, attempts: r.attempts + 1 }));
    });
    for (const row of claimed) {
      let values: Partial<typeof whatsappOutbox.$inferInsert>;
      try {
        if (!row.toSealed) throw new WhatsAppApiError('no_recipient', true);
        const { waMessageId } = await this.api.sendText(client, openNumber(tenantId, row.toSealed), row.body);
        values = { state: 'sent', sentAt: new Date(), waMessageId, toSealed: null, delivery: 'sent' };
      } catch (error) {
        const permanent = !(error instanceof WhatsAppApiError) || error.permanent;
        values =
          permanent || row.attempts >= MAX_ATTEMPTS
            ? { state: 'failed', toSealed: null, delivery: 'failed' }
            : { nextAttemptAt: new Date(now.getTime() + backoff(row.attempts)) };
        this.logger.warn(`WhatsApp answer not sent for client ${tenantId}: ${kindOf(error)}`);
      }
      await this.tenantDb.withTenant(tenantId, (tx) => tx.update(whatsappOutbox).set(values).where(eq(whatsappOutbox.id, row.id)));
    }
  }

  // 4. What is no longer needed -------------------------------------------

  private async purge(client: Client, now: Date) {
    const { tenantId } = client;
    const day = 86_400_000;
    const keys = await this.tenantDb.withTenant(tenantId, async (tx) => {
      const due = await tx
        .select({ id: whatsappReports.id })
        .from(whatsappReports)
        .where(and(isNull(whatsappReports.purgedAt), isNotNull(whatsappReports.purgeAfter), lte(whatsappReports.purgeAfter, now)))
        .limit(100);
      const ids = due.map((d) => d.id);
      const gone = await tx
        .delete(whatsappMessages)
        .where(
          or(
            ids.length > 0 ? inArray(whatsappMessages.reportId, ids) : sql`false`,
            and(eq(whatsappMessages.state, 'held'), lte(whatsappMessages.receivedAt, new Date(now.getTime() - HELD_HOURS * 3_600_000))),
            and(isNull(whatsappMessages.reportId), inArray(whatsappMessages.state, ['done', 'failed']), lte(whatsappMessages.receivedAt, new Date(now.getTime() - SEEN_DAYS * day))),
          ),
        )
        .returning({ storageKey: whatsappMessages.storageKey });
      if (ids.length > 0) {
        await tx.delete(whatsappOutbox).where(inArray(whatsappOutbox.reportId, ids));
        await tx
          .update(whatsappReports)
          .set({ extraction: null, rejectReason: null, replyTo: null, purgedAt: now })
          .where(inArray(whatsappReports.id, ids));
      }
      await tx.delete(whatsappOutbox).where(and(inArray(whatsappOutbox.state, ['sent', 'failed']), lte(whatsappOutbox.createdAt, new Date(now.getTime() - 30 * day))));
      await tx.delete(whatsappLinkCodes).where(lte(whatsappLinkCodes.expiresAt, now));
      return gone.map((g) => g.storageKey).filter((k): k is string => k !== null);
    });
    for (const key of keys) {
      await this.service.store.delete(key).catch((error: unknown) => this.logger.warn(`Voice note not deleted for client ${tenantId}: ${kindOf(error)}`));
    }
  }
}
