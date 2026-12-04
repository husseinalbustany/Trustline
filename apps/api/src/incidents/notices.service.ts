import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { and, asc, eq, sql } from 'drizzle-orm';
import type { Transaction } from '../database/client.js';
import { incidentNoticeClocks, incidentNoticeDefaults, incidentNotices, incidents, users } from '../database/schema.js';
import { TenantDb } from '../database/tenant-db.service.js';
import type { AuthContext } from '../identity/auth.service.js';
import { ProvisioningService } from '../identity/provisioning.service.js';
import { covers } from '../identity/scope.js';
import { seenInFull } from './visibility.js';

export const RECIPIENT_TYPES = ['card_brand', 'acquirer', 'customer_bank', 'regulator', 'data_protection_authority', 'other'] as const;
export const METHODS = ['email', 'portal', 'phone', 'letter', 'other'] as const;
export type RecipientType = (typeof RECIPIENT_TYPES)[number];
export type NoticeDefault = { recipientType: RecipientType; name: string; hours: number };

/**
 * The defaults a client has until it sets its own (spec, decision 4; from
 * the research file's notification duties): the acquirer at once, so 4
 * hours (quality review 10, gap 4: "immediately" in the acquirer's terms;
 * a longer default would become the internal target), Visa 3 days, Mastercard 24 hours, American Express 72 hours, a data
 * protection authority 72 hours (GDPR, Article 33). Customer banks are per
 * contract, so added per incident.
 */
export const STARTING_DEFAULTS: NoticeDefault[] = [
  { recipientType: 'acquirer', name: 'Acquirer', hours: 4 },
  { recipientType: 'card_brand', name: 'Visa', hours: 72 },
  { recipientType: 'card_brand', name: 'Mastercard', hours: 24 },
  { recipientType: 'card_brand', name: 'American Express', hours: 72 },
  { recipientType: 'data_protection_authority', name: 'Data protection authority', hours: 72 },
];

const HOUR = 3_600_000;
const plusHours = (at: Date, hours: number) => new Date(at.getTime() + hours * HOUR);

type Incident = { id: string; reference: string; orgUnitId: string; ownerUnitId: string | null; reportedAt: Date; harmLevel: string; isSentinel: boolean };

/**
 * The external notifications an incident requires
 * (docs/specs/incident-notifications.md, PCI DSS 12.10.1): its clock, the
 * entries (suggested from the client's defaults when an infosec client's
 * incident first becomes Critical or a Major incident, or added by hand),
 * and each client's defaults. Read by those who see the incident in full,
 * kept by those who may triage it; another client's incident is 404.
 * Every change is audited in its transaction, without a note's text.
 */
@Injectable()
export class IncidentNotices {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly provisioning: ProvisioningService,
  ) {}

  /** The incident, for one who sees it in full; 404 for anyone else, its reporter and another client's alike. */
  private async incidentFor(tx: Transaction, auth: AuthContext, id: string, lock = false) {
    const fields = { id: incidents.id, reference: incidents.reference, orgUnitId: incidents.orgUnitId, ownerUnitId: incidents.ownerUnitId, reportedAt: incidents.reportedAt, harmLevel: incidents.harmLevel, isSentinel: incidents.isSentinel, inFull: sql<boolean>`coalesce(${seenInFull(auth)}, false)` };
    const query = tx.select(fields).from(incidents).where(eq(incidents.id, id));
    const [row] = lock ? await query.for('update') : await query;
    if (!row) throw new NotFoundException();
    if (!row.inFull) throw new NotFoundException();
    return row;
  }

  private triages(auth: AuthContext, incident: Pick<Incident, 'orgUnitId' | 'ownerUnitId'>) {
    return covers(auth, 'incidents.triage', incident.orgUnitId) || (!!incident.ownerUnitId && covers(auth, 'incidents.triage', incident.ownerUnitId));
  }

  /** An incident whose log the caller may keep: 403 `missing_permission` to one who only reads it. */
  private async kept(tx: Transaction, auth: AuthContext, id: string) {
    const incident = await this.incidentFor(tx, auth, id, true);
    if (!this.triages(auth, incident)) throw new ForbiddenException({ code: 'missing_permission', permission: 'incidents.triage' });
    return incident;
  }

  private async clockOf(tx: Transaction, incident: Pick<Incident, 'id' | 'reportedAt'>) {
    const [clock] = await tx.select({ suspectedAt: incidentNoticeClocks.suspectedAt }).from(incidentNoticeClocks).where(eq(incidentNoticeClocks.incidentId, incident.id));
    return clock?.suspectedAt ?? incident.reportedAt;
  }

  async defaultsOf(tx: Transaction): Promise<NoticeDefault[]> {
    const [row] = await tx.select({ defaults: incidentNoticeDefaults.defaults }).from(incidentNoticeDefaults);
    return (row?.defaults as NoticeDefault[] | undefined) ?? STARTING_DEFAULTS;
  }

  private async view(tx: Transaction, auth: AuthContext, incident: Incident) {
    const suspectedAt = await this.clockOf(tx, incident);
    const rows = await tx
      .select({
        id: incidentNotices.id,
        recipientType: incidentNotices.recipientType,
        name: incidentNotices.name,
        dueHours: incidentNotices.dueHours,
        dueAt: incidentNotices.dueAt,
        status: incidentNotices.status,
        sentAt: incidentNotices.sentAt,
        sentBy: incidentNotices.sentBy,
        sentByName: users.name,
        method: incidentNotices.method,
        theirReference: incidentNotices.theirReference,
        notRequiredReason: incidentNotices.notRequiredReason,
        note: incidentNotices.note,
        suggested: incidentNotices.suggested,
        revision: incidentNotices.revision,
      })
      .from(incidentNotices)
      .leftJoin(users, eq(users.id, incidentNotices.sentBy))
      .where(eq(incidentNotices.incidentId, incident.id))
      .orderBy(asc(incidentNotices.dueAt), asc(incidentNotices.createdAt));
    const now = Date.now();
    return {
      incident: { id: incident.id, reference: incident.reference },
      suspectedAt: suspectedAt.toISOString(),
      mayKeep: this.triages(auth, incident),
      items: rows.map(({ sentBy, sentByName, dueAt, sentAt, ...r }) => ({
        ...r,
        dueAt: dueAt.toISOString(),
        sentAt: sentAt?.toISOString() ?? null,
        sentBy: sentBy ? { id: sentBy, name: sentByName } : null,
        overdue: r.status === 'pending' && dueAt.getTime() < now,
      })),
    };
  }

  get(auth: AuthContext, id: string) {
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => this.view(tx, auth, await this.incidentFor(tx, auth, id)));
  }

  /**
   * Starts the log from the client's defaults when an infosec client's
   * incident becomes Critical or a Major incident (decision 3), once: not
   * if it was already either, nor if it has entries. In the triage's
   * transaction.
   */
  async suggest(tx: Transaction, auth: AuthContext, before: Pick<Incident, 'harmLevel' | 'isSentinel'>, after: Incident) {
    if (auth.tenant.industryProfile !== 'infosec') return 0;
    const grave = (i: Pick<Incident, 'harmLevel' | 'isSentinel'>) => i.harmLevel === 'death' || i.isSentinel;
    if (!grave(after) || grave(before)) return 0;
    const [{ n }] = await tx.select({ n: sql<number>`count(*)::int` }).from(incidentNotices).where(eq(incidentNotices.incidentId, after.id));
    if (n > 0) return 0;
    const suspectedAt = await this.clockOf(tx, after);
    const defaults = await this.defaultsOf(tx);
    if (defaults.length === 0) return 0;
    await tx.insert(incidentNotices).values(
      defaults.map((d) => ({ tenantId: auth.tenant.id, incidentId: after.id, recipientType: d.recipientType, name: d.name, dueHours: d.hours, dueAt: plusHours(suspectedAt, d.hours), suggested: true, createdBy: auth.user.id })),
    );
    await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'incident_notices_suggested', 'incident', after.id, {
      suspectedAt: suspectedAt.toISOString(),
      notices: defaults.map((d) => `${d.recipientType}: ${d.hours} h`),
    });
    return defaults.length;
  }

  /** The time of suspicion; every entry not yet sent that counts from it moves with it. */
  setClock(auth: AuthContext, id: string, suspectedAt: Date) {
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const incident = await this.kept(tx, auth, id);
      if (suspectedAt.getTime() > Date.now()) throw new BadRequestException({ code: 'suspected_in_future', field: 'suspectedAt' });
      const from = await this.clockOf(tx, incident);
      await tx
        .insert(incidentNoticeClocks)
        .values({ tenantId: auth.tenant.id, incidentId: id, suspectedAt, setBy: auth.user.id })
        .onConflictDoUpdate({ target: [incidentNoticeClocks.tenantId, incidentNoticeClocks.incidentId], set: { suspectedAt, setBy: auth.user.id, setAt: new Date() } });
      const moved = await tx
        .update(incidentNotices)
        .set({
          dueAt: sql`${suspectedAt.toISOString()}::timestamptz + make_interval(hours => ${incidentNotices.dueHours})`,
          revision: sql`${incidentNotices.revision} + 1`,
          updatedAt: new Date(),
        })
        .where(and(eq(incidentNotices.incidentId, id), eq(incidentNotices.status, 'pending'), sql`${incidentNotices.dueHours} is not null`))
        .returning({ id: incidentNotices.id });
      await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'incident_notice_clock_set', 'incident', id, {
        from: from.toISOString(),
        to: suspectedAt.toISOString(),
        moved: moved.length,
      });
      return this.view(tx, auth, incident);
    });
  }

  add(auth: AuthContext, id: string, input: { recipientType: RecipientType; name: string; dueHours?: number; dueAt?: string; note?: string | null }) {
    if ((input.dueHours === undefined) === (input.dueAt === undefined)) throw new BadRequestException({ code: 'due_required', field: 'dueHours' });
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const incident = await this.kept(tx, auth, id);
      const dueAt = input.dueAt ? new Date(input.dueAt) : plusHours(await this.clockOf(tx, incident), input.dueHours!);
      const [made] = await tx
        .insert(incidentNotices)
        .values({ tenantId: auth.tenant.id, incidentId: id, recipientType: input.recipientType, name: input.name, dueHours: input.dueHours ?? null, dueAt, note: input.note ?? null, createdBy: auth.user.id })
        .returning({ id: incidentNotices.id });
      await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'incident_notice_added', 'incident', id, {
        noticeId: made.id,
        recipientType: input.recipientType,
        dueAt: dueAt.toISOString(),
      });
      return this.view(tx, auth, incident);
    });
  }

  /**
   * An entry changed: its name, due time or note; recorded as sent (when,
   * how, their reference); or marked not required, with a reason. A sent or
   * not-required entry is changed no more (409 `notice_closed`).
   */
  update(
    auth: AuthContext,
    id: string,
    noticeId: string,
    input: {
      revision: number;
      name?: string;
      dueAt?: string;
      note?: string | null;
      sent?: { at: string; method: (typeof METHODS)[number]; theirReference?: string | null };
      notRequired?: { reason: string };
    },
  ) {
    if (input.sent && input.notRequired) throw new BadRequestException({ code: 'sent_or_not_required' });
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const incident = await this.kept(tx, auth, id);
      const [row] = await tx.select().from(incidentNotices).where(and(eq(incidentNotices.id, noticeId), eq(incidentNotices.incidentId, id))).for('update');
      if (!row) throw new NotFoundException();
      if (row.revision !== input.revision) throw new ConflictException({ code: 'stale_notice' });
      if (row.status !== 'pending') throw new ConflictException({ code: 'notice_closed' });
      if (input.sent && new Date(input.sent.at).getTime() > Date.now()) throw new BadRequestException({ code: 'sent_in_future', field: 'sent.at' });
      const set: Partial<typeof incidentNotices.$inferInsert> = {};
      if (input.name !== undefined && input.name !== row.name) set.name = input.name;
      // A due time set as such no longer counts from the clock.
      if (input.dueAt !== undefined) {
        set.dueAt = new Date(input.dueAt);
        set.dueHours = null;
      }
      if (input.note !== undefined && input.note !== row.note) set.note = input.note;
      if (input.sent) Object.assign(set, { status: 'sent', sentAt: new Date(input.sent.at), sentBy: auth.user.id, method: input.sent.method, theirReference: input.sent.theirReference ?? null });
      if (input.notRequired) Object.assign(set, { status: 'not_required', notRequiredReason: input.notRequired.reason });
      const changed = Object.keys(set).filter((k) => k !== 'dueHours' && k !== 'sentBy');
      if (changed.length > 0) {
        await tx.update(incidentNotices).set({ ...set, revision: row.revision + 1, updatedAt: new Date() }).where(eq(incidentNotices.id, noticeId));
        await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'incident_notice_updated', 'incident', id, {
          noticeId,
          changed: changed.sort(),
          ...(set.status && { status: set.status }),
          ...(set.dueAt && { dueAt: set.dueAt.toISOString() }),
          ...(set.sentAt && { sentAt: set.sentAt.toISOString(), method: set.method }),
        });
      }
      return this.view(tx, auth, incident);
    });
  }

  // The client's defaults (Settings).

  getDefaults(auth: AuthContext) {
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const [row] = await tx.select().from(incidentNoticeDefaults);
      return { defaults: (row?.defaults as NoticeDefault[] | undefined) ?? STARTING_DEFAULTS, starting: !row };
    });
  }

  setDefaults(auth: AuthContext, defaults: NoticeDefault[]) {
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      await tx
        .insert(incidentNoticeDefaults)
        .values({ tenantId: auth.tenant.id, defaults, updatedBy: auth.user.id })
        .onConflictDoUpdate({ target: incidentNoticeDefaults.tenantId, set: { defaults, updatedBy: auth.user.id, updatedAt: new Date() } });
      await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'incident_notice_defaults_set', 'tenant', auth.tenant.id, {
        defaults: defaults.map((d) => `${d.recipientType}: ${d.hours} h`),
      });
      return { defaults, starting: false };
    });
  }

  /** For the incident PDF: the entries, by type, name and dates only. */
  async forRecord(tx: Transaction, incidentId: string) {
    return tx
      .select({ recipientType: incidentNotices.recipientType, name: incidentNotices.name, dueAt: incidentNotices.dueAt, status: incidentNotices.status, sentAt: incidentNotices.sentAt, method: incidentNotices.method, theirReference: incidentNotices.theirReference })
      .from(incidentNotices)
      .where(eq(incidentNotices.incidentId, incidentId))
      .orderBy(asc(incidentNotices.dueAt));
  }
}

