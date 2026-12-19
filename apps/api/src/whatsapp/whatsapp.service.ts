import { randomUUID } from 'node:crypto';
import { ConflictException, Inject, Injectable, Logger, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { and, asc, count, desc, eq, gt, inArray, isNull, or, sql } from 'drizzle-orm';
import { storeFromEnvironment, type AttachmentStore } from '../attachments/store.js';
import type { Database, Transaction } from '../database/client.js';
import { DATABASE } from '../database/database.constants.js';
import {
  incidents,
  tenants,
  users,
  whatsappChannels,
  whatsappLinkCodes,
  whatsappMessages,
  whatsappNumbers,
  whatsappOutbox,
  whatsappReports,
} from '../database/schema.js';
import { TenantDb } from '../database/tenant-db.service.js';
import type { AuthContext } from '../identity/auth.service.js';
import { ProvisioningService } from '../identity/provisioning.service.js';
import { IncidentsService, type PublicReportInput } from '../incidents/incidents.service.js';
import { codeHash, numberHash, sealNumber, whatsappConfigured } from './keys.js';
import { last4, newLinkCode, newReportCode, normalizeNumber } from './phone.js';
import type { DeliveryStatus, InboundMessage } from './webhook-input.js';
import { replies, type ReplyLanguage } from './replies.js';

/** How long a link code can be used: 10 minutes. */
export const LINK_CODE_MINUTES = 10;
/** Decided reports keep their messages, voice notes and number this long. */
export const RETENTION_DAYS = 90;

export type ReportStatus = (typeof whatsappReports.$inferSelect)['status'];

/**
 * WhatsApp reporting (docs/specs/whatsapp-reporting.md), what the webhook,
 * the review screens and a person's profile ask of it. The worker
 * (WhatsAppWorker) does what takes time: downloads, transcripts, the AI's
 * reading, sending answers.
 */
@Injectable()
export class WhatsAppService {
  private readonly logger = new Logger('WhatsApp');
  readonly store: AttachmentStore = storeFromEnvironment().store;

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly tenantDb: TenantDb,
    private readonly provisioning: ProvisioningService,
    private readonly incidents: IncidentsService,
  ) {}

  /**
   * Stores what one webhook call brought, once per message (Meta may send
   * one twice): each message under the client whose number it was sent to,
   * and what Meta says became of what Trustline sent. Nothing slow: the
   * worker takes it from there. A number no client has, or a client that is
   * not active, is ignored. Returns how many messages were new.
   */
  async receive(messages: InboundMessage[], statuses: DeliveryStatus[]) {
    const ids = [...new Set([...messages, ...statuses].map((m) => m.phoneNumberId))];
    if (ids.length === 0) return 0;
    // Which client a number belongs to is not known yet: the application
    // reads every client's number (policy whatsapp_channels_app_read).
    const channels = await this.db
      .select({ tenantId: whatsappChannels.tenantId, phoneNumberId: whatsappChannels.phoneNumberId })
      .from(whatsappChannels)
      .innerJoin(tenants, eq(tenants.id, whatsappChannels.tenantId))
      .where(and(inArray(whatsappChannels.phoneNumberId, ids), eq(whatsappChannels.active, true), eq(tenants.status, 'active')));
    let stored = 0;
    for (const channel of channels) {
      const mine = messages.filter((m) => m.phoneNumberId === channel.phoneNumberId);
      const delivered = statuses.filter((s) => s.phoneNumberId === channel.phoneNumberId);
      stored += await this.tenantDb.withTenant(channel.tenantId, async (tx) => {
        let added = 0;
        for (const m of mine) {
          const number = normalizeNumber(m.from);
          if (!number) continue;
          const rows = await tx
            .insert(whatsappMessages)
            .values({
              tenantId: channel.tenantId,
              waMessageId: m.waMessageId,
              senderHash: numberHash(channel.tenantId, number),
              replyTo: sealNumber(channel.tenantId, number),
              kind: m.kind,
              body: m.body,
              mediaId: m.mediaId,
              mediaType: m.mediaType,
              sentAt: m.sentAt,
            })
            .onConflictDoNothing()
            .returning({ id: whatsappMessages.id });
          added += rows.length;
        }
        for (const s of delivered) {
          await tx
            .update(whatsappOutbox)
            .set({ delivery: s.status })
            .where(and(eq(whatsappOutbox.waMessageId, s.waMessageId), sql`coalesce(${whatsappOutbox.delivery}, '') <> 'failed'`));
        }
        return added;
      });
    }
    return stored;
  }

  /** Queues an answer to a number, in the caller's transaction. */
  async queueReply(tx: Transaction, tenantId: string, reportId: string | null, toSealed: string, body: string) {
    await tx.insert(whatsappOutbox).values({ tenantId, reportId, toSealed, body });
  }

  // --- A person's own number -------------------------------------------

  /** Whether the client takes reports on WhatsApp, its number, and the caller's linked number. */
  async mine(auth: AuthContext) {
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const channel = await this.channelOf(tx);
      const [linked] = await tx
        .select({ last4: whatsappNumbers.last4, linkedAt: whatsappNumbers.linkedAt })
        .from(whatsappNumbers)
        .where(eq(whatsappNumbers.userId, auth.user.id));
      return {
        available: !!channel?.active && whatsappConfigured(),
        number: channel?.active ? channel.displayNumber : null,
        linked: linked ?? null,
      };
    });
  }

  /**
   * A new code for the caller to send from the number they want linked, as
   * `LINK <code>`; it replaces any earlier one. Shown once, kept as a hash.
   * 409 `whatsapp_not_available` when the client has no WhatsApp reporting.
   */
  async newLinkCode(auth: AuthContext) {
    const tenantId = auth.tenant.id;
    return this.tenantDb.withTenant(tenantId, async (tx) => {
      const channel = await this.channelOf(tx);
      if (!channel?.active || !whatsappConfigured()) throw new ConflictException({ code: 'whatsapp_not_available' });
      const code = newLinkCode();
      const expiresAt = new Date(Date.now() + LINK_CODE_MINUTES * 60_000);
      await tx.delete(whatsappLinkCodes).where(eq(whatsappLinkCodes.userId, auth.user.id));
      await tx.insert(whatsappLinkCodes).values({ tenantId, userId: auth.user.id, codeHash: codeHash(tenantId, code), expiresAt });
      return { code, expiresAt, number: channel.displayNumber };
    });
  }

  /** Unlinks the caller's number. Their reports already sent stay theirs. */
  async unlink(auth: AuthContext) {
    const tenantId = auth.tenant.id;
    return this.tenantDb.withTenant(tenantId, async (tx) => {
      const [removed] = await tx
        .delete(whatsappNumbers)
        .where(eq(whatsappNumbers.userId, auth.user.id))
        .returning({ last4: whatsappNumbers.last4 });
      if (!removed) return { unlinked: false };
      await this.provisioning.audit(tx, tenantId, auth.user.id, 'whatsapp_number_unlinked', 'user', auth.user.id, { last4: removed.last4 });
      return { unlinked: true };
    });
  }

  // --- Settings ----------------------------------------------------------

  async settings(auth: AuthContext) {
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => this.settingsIn(tx));
  }

  private async settingsIn(tx: Transaction) {
    const channel = await this.channelOf(tx);
    return {
      connected: !!channel,
      active: channel?.active ?? false,
      number: channel?.displayNumber ?? null,
      anonymousAllowed: channel?.anonymousAllowed ?? true,
      serverReady: whatsappConfigured(),
    };
  }

  /** Switches anonymous WhatsApp reports on or off. 409 `whatsapp_not_connected` without a number. */
  async updateSettings(auth: AuthContext, input: { anonymousAllowed: boolean }) {
    const tenantId = auth.tenant.id;
    return this.tenantDb.withTenant(tenantId, async (tx) => {
      const channel = await this.channelOf(tx, true);
      if (!channel) throw new ConflictException({ code: 'whatsapp_not_connected' });
      if (channel.anonymousAllowed !== input.anonymousAllowed) {
        await tx.update(whatsappChannels).set({ anonymousAllowed: input.anonymousAllowed, updatedAt: new Date() }).where(eq(whatsappChannels.tenantId, tenantId));
        await this.provisioning.audit(tx, tenantId, auth.user.id, 'whatsapp_settings_changed', 'tenant', tenantId, {
          anonymousAllowed: { from: channel.anonymousAllowed, to: input.anonymousAllowed },
        });
      }
      return this.settingsIn(tx);
    });
  }

  async channelOf(tx: Transaction, lock = false) {
    const query = tx.select().from(whatsappChannels);
    const [channel] = lock ? await query.for('update') : await query;
    return channel ?? null;
  }

  // --- Review ------------------------------------------------------------

  /** The reports of one status, newest first, a page at a time. */
  async list(auth: AuthContext, input: { status: ReportStatus; page: number; pageSize: number }) {
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const where = and(eq(whatsappReports.status, input.status), isNull(whatsappReports.purgedAt));
      const [{ total }] = await tx.select({ total: count() }).from(whatsappReports).where(where);
      const counts = await tx
        .select({ status: whatsappReports.status, n: count() })
        .from(whatsappReports)
        .where(isNull(whatsappReports.purgedAt))
        .groupBy(whatsappReports.status);
      const items = await tx
        .select({
          id: whatsappReports.id,
          code: whatsappReports.code,
          status: whatsappReports.status,
          anonymous: whatsappReports.anonymous,
          reporter: { id: users.id, name: users.name },
          createdAt: whatsappReports.createdAt,
          lastMessageAt: whatsappReports.lastMessageAt,
          summary: sql<string | null>`left(${whatsappReports.extraction} ->> 'summaryEnglish', 200)`,
          messages: sql<number>`(select count(*)::int from whatsapp_messages m where m.tenant_id = ${whatsappReports.tenantId} and m.report_id = ${whatsappReports.id})`,
          incidentReference: incidents.reference,
        })
        .from(whatsappReports)
        .leftJoin(users, and(eq(users.tenantId, whatsappReports.tenantId), eq(users.id, whatsappReports.reporterId)))
        .leftJoin(incidents, and(eq(incidents.tenantId, whatsappReports.tenantId), eq(incidents.id, whatsappReports.incidentId)))
        .where(where)
        .orderBy(desc(whatsappReports.lastMessageAt), desc(whatsappReports.id))
        .limit(input.pageSize)
        .offset((input.page - 1) * input.pageSize);
      return {
        items: items.map((i) => ({ ...i, reporter: i.reporter?.id ? i.reporter : null })),
        total,
        counts: Object.fromEntries(counts.map((c) => [c.status, c.n])),
      };
    });
  }

  /** One report with its messages and what the AI read in it. Never the sender's number. */
  async get(auth: AuthContext, id: string) {
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const report = await this.reportOf(tx, id);
      const messages = await tx
        .select({
          id: whatsappMessages.id,
          kind: whatsappMessages.kind,
          body: whatsappMessages.body,
          transcript: whatsappMessages.transcript,
          hasAudio: sql<boolean>`${whatsappMessages.storageKey} is not null`,
          sentAt: whatsappMessages.sentAt,
        })
        .from(whatsappMessages)
        .where(eq(whatsappMessages.reportId, report.id))
        .orderBy(asc(whatsappMessages.sentAt), asc(whatsappMessages.receivedAt));
      const [reporter] = report.reporterId
        ? await tx.select({ id: users.id, name: users.name }).from(users).where(eq(users.id, report.reporterId))
        : [];
      const [incident] = report.incidentId
        ? await tx.select({ id: incidents.id, reference: incidents.reference }).from(incidents).where(eq(incidents.id, report.incidentId))
        : [];
      return {
        id: report.id,
        code: report.code,
        status: report.status,
        anonymous: report.anonymous,
        reporter: reporter ?? null,
        createdAt: report.createdAt,
        lastMessageAt: report.lastMessageAt,
        extraction: report.extraction,
        extractionFailed: report.extractionFailed,
        decidedAt: report.decidedAt,
        rejectReason: report.rejectReason,
        incident: incident ?? null,
        purged: report.purgedAt !== null,
        messages,
      };
    });
  }

  /** A voice note's bytes, for the reviewer to listen to. Audited. */
  async audio(auth: AuthContext, id: string, messageId: string) {
    const tenantId = auth.tenant.id;
    const found = await this.tenantDb.withTenant(tenantId, async (tx) => {
      const report = await this.reportOf(tx, id);
      const [message] = await tx
        .select({ storageKey: whatsappMessages.storageKey, mediaType: whatsappMessages.mediaType })
        .from(whatsappMessages)
        .where(and(eq(whatsappMessages.id, messageId), eq(whatsappMessages.reportId, report.id)));
      if (!message?.storageKey) throw new NotFoundException();
      await this.provisioning.audit(tx, tenantId, auth.user.id, 'whatsapp_voice_played', 'whatsapp_report', report.id, { code: report.code, messageId });
      return message;
    });
    const bytes = await this.store.get(found.storageKey!);
    return { bytes, contentType: safeAudioType(found.mediaType) };
  }

  /**
   * Confirms a report as an incident, with the fields as the reviewer has
   * them: its reporter is the linked member of staff who sent it, or nobody
   * for an anonymous one. The sender is told the incident's number (and,
   * when anonymous, the follow-up code that is their only way back to it).
   * 409 `report_not_pending` unless it waits for review.
   */
  async confirm(auth: AuthContext, id: string, input: PublicReportInput) {
    const tenantId = auth.tenant.id;
    return this.tenantDb.withTenant(tenantId, async (tx) => {
      const report = await this.reportOf(tx, id, true);
      if (report.status !== 'pending_review') throw new ConflictException({ code: 'report_not_pending' });
      // A reporter who has left since is no longer named: the report is
      // stored as theirs only while they are an active member of staff.
      const reporterId = report.reporterId;
      if (reporterId) {
        const [reporter] = await tx.select({ status: users.status }).from(users).where(eq(users.id, reporterId));
        if (reporter?.status !== 'active') throw new ConflictException({ code: 'reporter_not_active' });
      }
      const incident = await this.incidents.reportFromWhatsApp(tx, auth.tenant, input, reporterId);
      const now = new Date();
      await tx
        .update(whatsappReports)
        .set({
          status: 'confirmed',
          incidentId: incident.id,
          decidedBy: auth.user.id,
          decidedAt: now,
          replyTo: null,
          purgeAfter: new Date(now.getTime() + RETENTION_DAYS * 86_400_000),
        })
        .where(eq(whatsappReports.id, report.id));
      await this.provisioning.audit(tx, tenantId, auth.user.id, 'whatsapp_report_confirmed', 'whatsapp_report', report.id, {
        code: report.code,
        incidentId: incident.id,
        reference: incident.reference,
        anonymous: report.anonymous,
        changed: changedFields(report.extraction, input),
      });
      if (report.replyTo) {
        const say = replies(languageOf(report.extraction));
        await this.queueReply(
          tx,
          tenantId,
          report.id,
          report.replyTo,
          incident.followUpCode ? say.confirmedAnonymous(report.code, incident.followUpCode) : say.confirmed(report.code, incident.reference),
        );
      }
      return { incidentId: incident.id, reference: incident.reference };
    });
  }

  /** Rejects a report, with a reason the sender is told. 409 `report_not_pending` unless it waits for review. */
  async reject(auth: AuthContext, id: string, reason: string) {
    const tenantId = auth.tenant.id;
    return this.tenantDb.withTenant(tenantId, async (tx) => {
      const report = await this.reportOf(tx, id, true);
      if (report.status !== 'pending_review' && report.status !== 'collecting') throw new ConflictException({ code: 'report_not_pending' });
      const now = new Date();
      await tx
        .update(whatsappReports)
        .set({
          status: 'rejected',
          decidedBy: auth.user.id,
          decidedAt: now,
          rejectReason: reason,
          replyTo: null,
          purgeAfter: new Date(now.getTime() + RETENTION_DAYS * 86_400_000),
        })
        .where(eq(whatsappReports.id, report.id));
      // Its messages still waiting are its own: none starts a new report.
      await tx.update(whatsappMessages).set({ state: 'done' }).where(and(eq(whatsappMessages.reportId, report.id), eq(whatsappMessages.state, 'queued')));
      await this.provisioning.audit(tx, tenantId, auth.user.id, 'whatsapp_report_rejected', 'whatsapp_report', report.id, { code: report.code, reason });
      if (report.replyTo) {
        await this.queueReply(tx, tenantId, report.id, report.replyTo, replies(languageOf(report.extraction)).rejected(report.code, reason));
      }
      return { status: 'rejected' as const };
    });
  }

  private async reportOf(tx: Transaction, id: string, lock = false) {
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw new NotFoundException();
    const query = tx.select().from(whatsappReports).where(eq(whatsappReports.id, id));
    const [report] = lock ? await query.for('update') : await query;
    if (!report || report.purgedAt) throw new NotFoundException();
    return report;
  }

  // --- For the worker ----------------------------------------------------

  /** Links the sender's number to whoever holds this code, if it is live. True when linked. */
  async linkByCode(tx: Transaction, tenantId: string, senderHash: string, number: string, code: string, now: Date) {
    const [found] = await tx
      .select({ userId: whatsappLinkCodes.userId })
      .from(whatsappLinkCodes)
      .innerJoin(users, and(eq(users.tenantId, whatsappLinkCodes.tenantId), eq(users.id, whatsappLinkCodes.userId)))
      .where(and(eq(whatsappLinkCodes.codeHash, codeHash(tenantId, code)), gt(whatsappLinkCodes.expiresAt, now), eq(users.status, 'active')))
      .for('update');
    if (!found) return false;
    await tx.delete(whatsappLinkCodes).where(eq(whatsappLinkCodes.userId, found.userId));
    // The code proves both: the session that asked for it, and the phone
    // that sent it. A number linked to someone else before is theirs no more.
    await tx.delete(whatsappNumbers).where(or(eq(whatsappNumbers.userId, found.userId), eq(whatsappNumbers.numberHash, senderHash)));
    await tx.insert(whatsappNumbers).values({ tenantId, userId: found.userId, numberHash: senderHash, last4: last4(number) });
    await this.provisioning.audit(tx, tenantId, found.userId, 'whatsapp_number_linked', 'user', found.userId, { last4: last4(number) });
    return true;
  }

  /** A new report for a sender, with a code no other report of the client has. */
  async newReport(tx: Transaction, tenantId: string, values: { senderHash: string; reporterId: string | null; replyTo: string | null; at: Date }) {
    for (let i = 0; i < 5; i++) {
      const code = newReportCode();
      const [taken] = await tx.select({ id: whatsappReports.id }).from(whatsappReports).where(eq(whatsappReports.code, code));
      if (taken) continue;
      const [report] = await tx
        .insert(whatsappReports)
        .values({
          id: randomUUID(),
          tenantId,
          code,
          senderHash: values.senderHash,
          reporterId: values.reporterId,
          anonymous: values.reporterId === null,
          replyTo: values.replyTo,
          lastMessageAt: values.at,
        })
        .returning();
      return report;
    }
    throw new ServiceUnavailableException();
  }

  /**
   * The report this sender's message belongs to: one still open (collecting,
   * or read and waiting for review but not yet decided) that they wrote to
   * in the last 30 minutes, as their first answer promised.
   */
  async openReportOf(tx: Transaction, senderHash: string, now: Date) {
    const [report] = await tx
      .select()
      .from(whatsappReports)
      .where(
        and(
          eq(whatsappReports.senderHash, senderHash),
          inArray(whatsappReports.status, ['collecting', 'pending_review']),
          gt(whatsappReports.lastMessageAt, new Date(now.getTime() - 30 * 60_000)),
        ),
      )
      .orderBy(desc(whatsappReports.lastMessageAt))
      .limit(1)
      .for('update');
    return report ?? null;
  }

  /** Who a number is linked to, if anyone active. */
  async linkedUser(tx: Transaction, senderHash: string) {
    const [linked] = await tx
      .select({ userId: whatsappNumbers.userId })
      .from(whatsappNumbers)
      .innerJoin(users, and(eq(users.tenantId, whatsappNumbers.tenantId), eq(users.id, whatsappNumbers.userId)))
      .where(and(eq(whatsappNumbers.numberHash, senderHash), eq(users.status, 'active')));
    return linked?.userId ?? null;
  }

  /** The sender's messages held since then, waiting for them to link or report anonymously. */
  async heldOf(tx: Transaction, senderHash: string, since: Date) {
    return tx
      .select({ id: whatsappMessages.id, sentAt: whatsappMessages.sentAt })
      .from(whatsappMessages)
      .where(
        and(
          eq(whatsappMessages.senderHash, senderHash),
          eq(whatsappMessages.state, 'held'),
          gt(whatsappMessages.receivedAt, since),
        ),
      );
  }
}

/** Only audio types are ever served back, whatever was stored. */
export function safeAudioType(type: string | null) {
  const t = (type ?? '').split(';')[0].trim().toLowerCase();
  return /^audio\/[a-z0-9.+-]{1,40}$/.test(t) ? t : 'application/octet-stream';
}

/** The language of the answers, from what the AI read; English unless Arabic or French. */
export function languageOf(extraction: Record<string, unknown> | null): ReplyLanguage {
  const language = typeof extraction?.language === 'string' ? extraction.language.toLowerCase() : '';
  return language.startsWith('ar') ? 'ar' : language.startsWith('fr') ? 'fr' : 'en';
}

/** Which of the AI's suggestions the reviewer changed, by field name: for the audit entry. */
export function changedFields(extraction: Record<string, unknown> | null, input: PublicReportInput): string[] {
  if (!extraction) return [];
  const value = (k: string) => (extraction[k] as { value?: unknown } | undefined)?.value ?? null;
  const changed: string[] = [];
  if (value('type') !== input.type) changed.push('type');
  if (value('orgUnitId') !== input.orgUnitId) changed.push('orgUnitId');
  if (value('harmLevelSuggestion') !== input.harmLevel) changed.push('harmLevel');
  if (value('description') !== input.description) changed.push('description');
  if ((value('immediateAction') ?? null) !== (input.immediateAction ?? null)) changed.push('immediateAction');
  const at = value('occurredAt');
  if (typeof at !== 'string' || Date.parse(at) !== input.occurredAt.getTime()) changed.push('occurredAt');
  return changed;
}

