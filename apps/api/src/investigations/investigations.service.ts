import { ActionsService } from '../actions/actions.service.js';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, asc, count, desc, eq, inArray, isNull, or, sql, type SQL } from 'drizzle-orm';
import type { Transaction } from '../database/client.js';
import {
  investigationDueChanges,
  investigationIncidents,
  investigationMembers,
  investigations,
  investigationSettings,
  orgUnits,
  users,
} from '../database/schema.js';
import { unitAndBeneath } from '../training/visibility.js';
import { TenantDb } from '../database/tenant-db.service.js';
import type { AuthContext } from '../identity/auth.service.js';
import { ProvisioningService } from '../identity/provisioning.service.js';
import { covers, reachOf } from '../identity/scope.js';
import { profileOfTenant, profileValues } from '../identity/industry-profiles.js';
import { LinkedIncidents } from '../incidents/linked-incidents.js';
import { nextReference } from '../incidents/reference.js';
import { fitsLanguages, sameText, type Localized } from '../i18n/locales.js';
import { dayOf, shiftDay } from '../i18n/time-zones.js';
import { addStartingCategories } from './categories.js';
import type { OpenInput, UpdateInput } from './input.js';
import { InvestigationNotifier } from './notifier.js';
import { managesUnit, readsUnit, unitWithin } from './visibility.js';

/** The starting values of a client with no `investigation_settings` row (decision 7). */
export const DEFAULT_INVESTIGATION_SETTINGS = { sentinelDays: 45, otherDays: 60, untrackedAlertDays: 7, revision: 1 };

export async function investigationSettingsOf(tx: Transaction, lock = false) {
  const query = tx
    .select({
      sentinelDays: investigationSettings.sentinelDays,
      otherDays: investigationSettings.otherDays,
      untrackedAlertDays: investigationSettings.untrackedAlertDays,
      revision: investigationSettings.revision,
    })
    .from(investigationSettings);
  const [row] = lock ? await query.for('update') : await query;
  if (row) return row;
  // Without settings of its own, the client's profile's sentinel days
  // (industry profiles, decision 3): 45 for a hospital, 30 for information security.
  const { investigationDays } = profileValues(await profileOfTenant(tx));
  return { ...DEFAULT_INVESTIGATION_SETTINGS, sentinelDays: investigationDays.default };
}

const fields = {
  id: investigations.id,
  reference: investigations.reference,
  title: investigations.title,
  orgUnitId: investigations.orgUnitId,
  leadId: investigations.leadId,
  status: investigations.status,
  sentinel: investigations.sentinel,
  dueOn: investigations.dueOn,
  originalDueOn: investigations.originalDueOn,
  sentinelDueOn: investigations.sentinelDueOn,
  sentinelDays: investigations.sentinelDays,
  openedBy: investigations.openedBy,
  openedAt: investigations.openedAt,
  cancelledAt: investigations.cancelledAt,
  cancelReason: investigations.cancelReason,
  revision: investigations.revision,
};
type Row = Pick<
  typeof investigations.$inferSelect,
  'id' | 'reference' | 'title' | 'orgUnitId' | 'status' | 'sentinel' | 'dueOn' | 'sentinelDueOn' | 'leadId' | 'openedAt' | 'revision'
>;

/**
 * The day an investigation is judged late against: its due day, or a
 * sentinel event's deadline if earlier, which moving the due day does not
 * move (quality review 6, I1).
 */
export const deadlineOf = (r: { dueOn: string; sentinelDueOn: string | null }) =>
  r.sentinelDueOn && r.sentinelDueOn < r.dueOn ? r.sentinelDueOn : r.dueOn;

/** Incidents still covered by an open or in-review investigation. */
const ACTIVE = ['open', 'in_review'] as const;

/**
 * Investigations and root cause analysis (docs/specs/investigations.md,
 * step 1): opened from one or more incidents the opener sees in full, of
 * the first incident's unit, with a lead and a team, a due day from the
 * settings (a sentinel event's from its flag), more incidents linked or
 * taken off, cancelled with a reason (never the only investigation of a
 * sentinel event). Never a copy of an incident's text, never its reporter.
 */
@Injectable()
export class InvestigationsService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly provisioning: ProvisioningService,
    private readonly linked: LinkedIncidents,
    private readonly notifier: InvestigationNotifier,
    private readonly engine: ActionsService,
  ) {}

  // Settings.

  settings(auth: AuthContext) {
    return this.tenantDb.withTenant(auth.tenant.id, (tx) => investigationSettingsOf(tx));
  }

  updateSettings(auth: AuthContext, input: { sentinelDays?: number; otherDays?: number; untrackedAlertDays?: number; revision: number }) {
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const before = await investigationSettingsOf(tx, true);
      if (before.revision !== input.revision) throw new ConflictException({ code: 'stale_settings' });
      // At most the profile's cap: 45 for a hospital (Joint Commission), 90 for information security.
      const { cap } = profileValues(auth.tenant.industryProfile).investigationDays;
      if (input.sentinelDays !== undefined && input.sentinelDays > cap) throw new BadRequestException({ code: 'sentinel_days_above_cap', cap });
      const next = {
        sentinelDays: input.sentinelDays ?? before.sentinelDays,
        otherDays: input.otherDays ?? before.otherDays,
        untrackedAlertDays: input.untrackedAlertDays ?? before.untrackedAlertDays,
        revision: before.revision + 1,
      };
      await tx
        .insert(investigationSettings)
        .values({ tenantId: auth.tenant.id, ...next, updatedBy: auth.user.id })
        .onConflictDoUpdate({ target: investigationSettings.tenantId, set: { ...next, updatedBy: auth.user.id, updatedAt: new Date() } });
      const changes: Record<string, { from: number; to: number }> = {};
      if (next.sentinelDays !== before.sentinelDays) changes.sentinelDays = { from: before.sentinelDays, to: next.sentinelDays };
      if (next.otherDays !== before.otherDays) changes.otherDays = { from: before.otherDays, to: next.otherDays };
      if (next.untrackedAlertDays !== before.untrackedAlertDays) changes.untrackedAlertDays = { from: before.untrackedAlertDays, to: next.untrackedAlertDays };
      await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'investigation_settings_changed', 'tenant', auth.tenant.id, changes);
      return next;
    });
  }

  // Opening.

  open(auth: AuthContext, input: OpenInput) {
    if (!fitsLanguages(input.title, auth.tenant)) throw new BadRequestException({ code: 'unsupported_language' });
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const incidentIds = [...new Set(input.incidentIds)];
      const seen = await this.seeInFull(tx, auth, incidentIds);
      const unitId = seen[0].orgUnitId;
      if (!managesUnit(auth, unitId)) throw new ForbiddenException({ code: 'missing_permission', permission: 'investigations.manage' });
      await this.assertNotDuplicate(tx, incidentIds);
      await this.assertFree(tx, incidentIds, null);
      const memberIds = [...new Set(input.memberIds)].filter((m) => m !== input.leadId);
      await this.assertStaff(tx, [input.leadId, ...memberIds]);
      const settings = await investigationSettingsOf(tx);
      const today = dayOf(new Date(), auth.tenant.timeZone);
      const basics = await this.linked.forInvestigation(tx, auth, incidentIds);
      const due = this.dueFrom(auth, settings, today, basics);
      const reference = await nextReference(tx, auth.tenant.id, 'INV', Number(today.slice(0, 4)));
      const [made] = await tx
        .insert(investigations)
        .values({
          tenantId: auth.tenant.id,
          reference,
          title: input.title,
          orgUnitId: unitId,
          leadId: input.leadId,
          sentinel: due.sentinel,
          dueOn: due.dueOn,
          originalDueOn: due.dueOn,
          sentinelDueOn: due.sentinel ? due.dueOn : null,
          // Kept: a later change of the setting moves no open
          // investigation's deadline (security review 29, M2).
          sentinelDays: due.sentinel ? settings.sentinelDays : null,
          openedBy: auth.user.id,
        })
        .returning({ id: investigations.id });
      await tx.insert(investigationMembers).values([
        { tenantId: auth.tenant.id, investigationId: made.id, userId: input.leadId, role: 'lead' as const, addedBy: auth.user.id },
        ...memberIds.map((userId) => ({ tenantId: auth.tenant.id, investigationId: made.id, userId, role: 'member' as const, addedBy: auth.user.id })),
      ]);
      await tx
        .insert(investigationIncidents)
        .values(incidentIds.map((incidentId) => ({ tenantId: auth.tenant.id, investigationId: made.id, incidentId, linkedBy: auth.user.id })));
      await addStartingCategories(tx, auth.tenant.id, made.id, auth.user.id);
      await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'investigation_opened', 'investigation', made.id, {
        reference,
        incidentIds,
        leadId: input.leadId,
        memberIds,
        orgUnitId: unitId,
        dueOn: due.dueOn,
        sentinel: due.sentinel,
      });
      // The incidents a sentinel event's investigation covers: their open
      // actions now need their effectiveness checked (quality review 7).
      if (due.sentinel) {
        for (const incidentId of incidentIds) {
          await this.engine.requireCheck(tx, auth.tenant.id, auth.user.id, { type: 'incident', id: incidentId }, 'linked_to_sentinel_investigation');
        }
      }
      await this.notifier.teamAdded(tx, auth, { id: made.id, reference, sentinel: due.sentinel }, [input.leadId, ...memberIds]);
      return this.view(tx, auth, made.id);
    });
  }

  /** The due day: a sentinel event's from its flag, the earliest; any other's from today (decision 7). */
  private dueFrom(
    auth: AuthContext,
    settings: { sentinelDays: number; otherDays: number },
    today: string,
    basics: { isSentinel: boolean; flaggedAt: Date | null }[],
  ) {
    const sentinel = basics.some((b) => b.isSentinel);
    if (!sentinel) return { sentinel, dueOn: shiftDay(today, settings.otherDays) };
    const flags = basics
      .filter((b) => b.isSentinel)
      .map((b) => shiftDay(b.flaggedAt ? dayOf(b.flaggedAt, auth.tenant.timeZone) : today, settings.sentinelDays))
      .sort();
    return { sentinel, dueOn: flags[0] };
  }

  // Changes.

  update(auth: AuthContext, id: string, input: UpdateInput) {
    if (input.title && !fitsLanguages(input.title, auth.tenant)) throw new BadRequestException({ code: 'unsupported_language' });
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const row = await this.managed(tx, auth, id, input.revision);
      const changed: string[] = [];
      const set: Partial<typeof investigations.$inferInsert> = {};
      if (input.title && !sameText(input.title, row.title)) {
        set.title = input.title;
        changed.push('title');
      }
      let noteId: string | null = null;
      if (input.dueOn && input.dueOn !== row.dueOn) {
        if (input.dueOn < dayOf(new Date(), auth.tenant.timeZone)) throw new BadRequestException({ code: 'due_in_past' });
        set.dueOn = input.dueOn;
        changed.push('dueOn');
        // The reason is kept, with the change (security review 27, L1).
        const [note] = await tx
          .insert(investigationDueChanges)
          .values({ tenantId: auth.tenant.id, investigationId: id, fromOn: row.dueOn, toOn: input.dueOn, reason: input.dueReason!, changedBy: auth.user.id })
          .returning({ id: investigationDueChanges.id });
        noteId = note.id;
      }
      if (input.leadId && input.leadId !== row.leadId) {
        await this.assertStaff(tx, [input.leadId]);
        const now = new Date();
        // The old lead leaves the lead's place and stays on the team; the
        // new one, a member or not, becomes it.
        await tx
          .update(investigationMembers)
          .set({ removedAt: now, removedBy: auth.user.id })
          .where(and(eq(investigationMembers.investigationId, id), isNull(investigationMembers.removedAt), inArray(investigationMembers.userId, [row.leadId, input.leadId])));
        await tx.insert(investigationMembers).values([
          { tenantId: auth.tenant.id, investigationId: id, userId: input.leadId, role: 'lead' as const, addedBy: auth.user.id },
          { tenantId: auth.tenant.id, investigationId: id, userId: row.leadId, role: 'member' as const, addedBy: auth.user.id },
        ]);
        set.leadId = input.leadId;
        changed.push('leadId');
      }
      if (changed.length === 0) return this.view(tx, auth, id);
      await tx.update(investigations).set({ ...set, revision: row.revision + 1, updatedAt: new Date() }).where(eq(investigations.id, id));
      await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'investigation_updated', 'investigation', id, {
        changed,
        ...(set.leadId && { leadId: { from: row.leadId, to: set.leadId } }),
        ...(set.dueOn && { dueOn: { from: row.dueOn, to: set.dueOn }, reasonGiven: true, noteId }),
      });
      if (set.leadId) await this.notifier.teamAdded(tx, auth, { id, reference: row.reference, sentinel: row.sentinel }, [set.leadId]);
      return this.view(tx, auth, id);
    });
  }

  /** The team's members (the lead apart), as a whole. Those taken off are kept. */
  members(auth: AuthContext, id: string, input: { memberIds: string[]; revision: number }) {
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const row = await this.managed(tx, auth, id, input.revision);
      const wanted = [...new Set(input.memberIds)].filter((m) => m !== row.leadId);
      await this.assertStaff(tx, wanted);
      const current = await tx
        .select({ id: investigationMembers.id, userId: investigationMembers.userId })
        .from(investigationMembers)
        .where(and(eq(investigationMembers.investigationId, id), isNull(investigationMembers.removedAt), eq(investigationMembers.role, 'member')));
      const before = current.map((c) => c.userId).sort();
      const removing = current.filter((c) => !wanted.includes(c.userId));
      const adding = wanted.filter((u) => !before.includes(u));
      if (removing.length + adding.length === 0) return this.view(tx, auth, id);
      if (removing.length > 0) {
        await tx
          .update(investigationMembers)
          .set({ removedAt: new Date(), removedBy: auth.user.id })
          .where(inArray(investigationMembers.id, removing.map((r) => r.id)));
      }
      if (adding.length > 0) {
        await tx
          .insert(investigationMembers)
          .values(adding.map((userId) => ({ tenantId: auth.tenant.id, investigationId: id, userId, role: 'member' as const, addedBy: auth.user.id })));
      }
      await tx.update(investigations).set({ revision: row.revision + 1, updatedAt: new Date() }).where(eq(investigations.id, id));
      await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'investigation_members_changed', 'investigation', id, {
        before,
        memberIds: [...wanted].sort(),
      });
      await this.notifier.teamAdded(tx, auth, { id, reference: row.reference, sentinel: row.sentinel }, adding);
      return this.view(tx, auth, id);
    });
  }

  /** Covers one more incident the caller sees in full, not in another open investigation. */
  link(auth: AuthContext, id: string, input: { incidentId: string; revision: number }) {
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const row = await this.managed(tx, auth, id, input.revision);
      await this.seeInFull(tx, auth, [input.incidentId]);
      await this.assertNotDuplicate(tx, [input.incidentId]);
      await this.assertFree(tx, [input.incidentId], id);
      await tx
        .insert(investigationIncidents)
        .values({ tenantId: auth.tenant.id, investigationId: id, incidentId: input.incidentId, linkedBy: auth.user.id });
      const [basic] = await this.linked.forInvestigation(tx, auth, [input.incidentId]);
      const set: Partial<typeof investigations.$inferInsert> = {};
      // A sentinel event brings its own, earlier, due day, with the
      // investigation's own sentinel days if it has them (security review
      // 29, M2).
      if (basic.isSentinel && basic.flaggedAt) {
        const days = row.sentinelDays ?? (await investigationSettingsOf(tx)).sentinelDays;
        const due = shiftDay(dayOf(basic.flaggedAt, auth.tenant.timeZone), days);
        set.sentinel = true;
        if (row.sentinelDays === null) set.sentinelDays = days;
        if (due < row.dueOn) set.dueOn = due;
        if (!row.sentinelDueOn || due < row.sentinelDueOn) set.sentinelDueOn = due;
      }
      await tx.update(investigations).set({ ...set, revision: row.revision + 1, updatedAt: new Date() }).where(eq(investigations.id, id));
      // Quality review 7: a sentinel event's investigation needs the
      // effectiveness of its actions checked, and so do those of an
      // incident it comes to cover.
      if (set.sentinel && !row.sentinel) await this.engine.requireCheck(tx, auth.tenant.id, auth.user.id, { type: 'investigation', id }, 'investigation_sentinel');
      if (row.sentinel || set.sentinel) {
        await this.engine.requireCheck(tx, auth.tenant.id, auth.user.id, { type: 'incident', id: input.incidentId }, 'linked_to_sentinel_investigation');
      }
      await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'investigation_incident_linked', 'investigation', id, {
        incidentId: input.incidentId,
        sentinel: basic.isSentinel,
        ...(set.dueOn && { dueOn: { from: row.dueOn, to: set.dueOn } }),
        ...(set.sentinelDueOn && { sentinelDueOn: { from: row.sentinelDueOn, to: set.sentinelDueOn } }),
      });
      return this.view(tx, auth, id);
    });
  }

  /**
   * The open investigations this incident could join from its page ("Link
   * to an investigation"), with the rules of `link`: the caller sees the
   * incident in full (404 otherwise, another client's alike), and manages
   * each investigation listed (`investigations.manage` over its unit, the
   * whole organization's for one with none); only open ones. An incident
   * already in an open or in-review investigation joins no other:
   * `alreadyInvestigated` and no items. Sentinel events' first, then the
   * earliest deadline, then the reference. Searched by reference or title
   * (`q`), filtered by unit and the units beneath it (`unitId`), 20 a page.
   */
  linkCandidates(auth: AuthContext, incidentId: string, query: { q?: string; unitId?: string; page: number }) {
    const PAGE = 20;
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const incident = await this.linked.forLinking(tx, auth, incidentId);
      if (!incident) throw new NotFoundException();
      // Not a duplicate: its event's work goes to the incident kept (quality review 9, finding 3).
      if (await this.linked.anyDuplicate(tx, [incidentId])) throw new ConflictException({ code: 'incident_is_duplicate' });
      const [taken] = await tx
        .select({ id: investigationIncidents.id })
        .from(investigationIncidents)
        .innerJoin(investigations, eq(investigations.id, investigationIncidents.investigationId))
        .where(and(eq(investigationIncidents.incidentId, incidentId), isNull(investigationIncidents.unlinkedAt), inArray(investigations.status, [...ACTIVE])))
        .limit(1);
      const head = { incident: { id: incident.id, reference: incident.reference }, page: query.page, pageSize: PAGE };
      if (taken) return { ...head, alreadyInvestigated: true, items: [], total: 0 };
      const like = query.q ? `%${query.q.replace(/[\\%_]/g, (c) => `\\${c}`)}%` : null;
      const where = and(
        eq(investigations.status, 'open'),
        unitWithin(auth, ['investigations.manage'], investigations.orgUnitId),
        like ? sql`(${investigations.reference} ilike ${like} or exists (select from jsonb_each_text(${investigations.title}) t where t.value ilike ${like}))` : undefined,
        query.unitId ? sql`${investigations.orgUnitId} in ${unitAndBeneath(query.unitId)}` : undefined,
      );
      const [{ total }] = await tx.select({ total: count() }).from(investigations).where(where);
      const deadline = sql`least(${investigations.dueOn}, coalesce(${investigations.sentinelDueOn}, ${investigations.dueOn}))`;
      const rows = await tx
        .select({
          id: investigations.id,
          reference: investigations.reference,
          title: investigations.title,
          sentinel: investigations.sentinel,
          dueOn: investigations.dueOn,
          sentinelDueOn: investigations.sentinelDueOn,
          revision: investigations.revision,
          unitId: investigations.orgUnitId,
          unitName: orgUnits.name,
          leadId: users.id,
          leadName: users.name,
          incidentCount: sql<number>`(select count(*)::int from investigation_incidents l where l.investigation_id = "investigations"."id" and l.unlinked_at is null)`,
        })
        .from(investigations)
        .leftJoin(orgUnits, eq(orgUnits.id, investigations.orgUnitId))
        .innerJoin(users, eq(users.id, investigations.leadId))
        .where(where)
        .orderBy(desc(investigations.sentinel), asc(deadline), asc(investigations.reference))
        .limit(PAGE)
        .offset((query.page - 1) * PAGE);
      const today = dayOf(new Date(), auth.tenant.timeZone);
      return {
        ...head,
        alreadyInvestigated: false,
        items: rows.map((r) => ({
          id: r.id,
          reference: r.reference,
          title: r.title,
          unit: r.unitId ? { id: r.unitId, name: r.unitName } : null,
          lead: { id: r.leadId, name: r.leadName },
          sentinel: r.sentinel,
          dueOn: r.dueOn,
          sentinelDueOn: r.sentinelDueOn,
          overdue: deadlineOf(r) < today,
          incidentCount: r.incidentCount,
          // To send with `POST /investigations/:id/incidents`.
          revision: r.revision,
        })),
        total,
      };
    });
  }

  /** Takes an incident off; never the last one (409 `last_incident`). */
  unlink(auth: AuthContext, id: string, incidentId: string, revision: number) {
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const row = await this.managed(tx, auth, id, revision);
      const current = await this.incidentIdsOf(tx, id);
      if (!current.includes(incidentId)) throw new NotFoundException();
      if (current.length === 1) throw new ConflictException({ code: 'last_incident' });
      // A sentinel event keeps an investigation (security review 27, M6):
      // taken off only while another open or in-review one covers it.
      const [leaving] = await this.linked.forInvestigation(tx, auth, [incidentId]);
      if (leaving?.isSentinel && !(await this.coveredElsewhere(tx, incidentId, id))) {
        throw new ConflictException({ code: 'sentinel_needs_investigation' });
      }
      await tx
        .update(investigationIncidents)
        .set({ unlinkedAt: new Date(), unlinkedBy: auth.user.id })
        .where(and(eq(investigationIncidents.investigationId, id), eq(investigationIncidents.incidentId, incidentId), isNull(investigationIncidents.unlinkedAt)));
      const rest = await this.linked.forInvestigation(tx, auth, current.filter((c) => c !== incidentId));
      // The sentinel deadline never moves later (security review 29, M2):
      // cleared when no sentinel event is left; otherwise the earlier of the
      // one it had and the one of those left, with the investigation's own
      // sentinel days, never the setting as it stands now.
      const sentinel = rest.some((r) => r.isSentinel);
      const days = row.sentinelDays ?? (await investigationSettingsOf(tx)).sentinelDays;
      const recomputed = sentinel ? this.sentinelDeadline(auth, rest, days) : null;
      const sentinelDueOn = !sentinel ? null : row.sentinelDueOn && (!recomputed || row.sentinelDueOn < recomputed) ? row.sentinelDueOn : recomputed;
      await tx
        .update(investigations)
        .set({
          sentinel,
          sentinelDueOn,
          ...(sentinel && row.sentinelDays === null && { sentinelDays: days }),
          revision: row.revision + 1,
          updatedAt: new Date(),
        })
        .where(eq(investigations.id, id));
      await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'investigation_incident_unlinked', 'investigation', id, {
        incidentId,
        ...(sentinel !== row.sentinel && { sentinel: { from: row.sentinel, to: sentinel } }),
        ...(sentinelDueOn !== row.sentinelDueOn && { sentinelDueOn: { from: row.sentinelDueOn, to: sentinelDueOn } }),
      });
      return this.view(tx, auth, id);
    });
  }

  /**
   * Cancels with a reason; never the investigation of a sentinel event
   * (decision 15), judged from its incidents as they are now, not from when
   * they were linked (security review 27, M6): one flagged since counts.
   */
  cancel(auth: AuthContext, id: string, input: { reason: string; revision: number }) {
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const row = await this.managed(tx, auth, id, input.revision);
      if (await this.coversSentinel(tx, auth, id)) throw new ConflictException({ code: 'sentinel_needs_investigation' });
      await tx
        .update(investigations)
        .set({ status: 'cancelled', cancelledAt: new Date(), cancelledBy: auth.user.id, cancelReason: input.reason, revision: row.revision + 1, updatedAt: new Date() })
        .where(eq(investigations.id, id));
      await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'investigation_cancelled', 'investigation', id, { reasonGiven: true });
      return this.view(tx, auth, id);
    });
  }

  // Reading.

  /**
   * The investigations the caller is on the team of (lead or member) that
   * are still open or in review, as counts, in their transaction (the
   * sidebar, `GET /me/waiting`); and of those, past their due day, as the
   * list's `overdue` says.
   */
  async waitingIn(tx: Transaction, auth: AuthContext) {
    const today = dayOf(new Date(), auth.tenant.timeZone);
    const [row] = await tx
      .select({
        assigned: sql<number>`count(*)::int`,
        overdue: sql<number>`(count(*) filter (where least(${investigations.dueOn}, coalesce(${investigations.sentinelDueOn}, ${investigations.dueOn})) < ${today}::date))::int`,
      })
      .from(investigations)
      .where(
        and(
          inArray(investigations.status, ['open', 'in_review']),
          sql`exists (select from investigation_members m where m.investigation_id = "investigations"."id" and m.user_id = ${auth.user.id}::uuid and m.removed_at is null)`,
        ),
      );
    return { assigned: Number(row?.assigned ?? 0), overdue: Number(row?.overdue ?? 0) };
  }

  /**
   * The investigations the caller reads (or is on the team of), newest
   * first, filtered; each with its lead's and unit's names, so that a
   * reader without the people picker sees who. `reference` looks one up:
   * one item or none, never 404.
   */
  list(
    auth: AuthContext,
    query: {
      status?: string;
      unitId?: string;
      incidentId?: string;
      mine?: boolean;
      overdue?: boolean;
      sentinel?: boolean;
      leadId?: string;
      reference?: string;
      page: number;
      pageSize: number;
    },
  ) {
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const today = dayOf(new Date(), auth.tenant.timeZone);
      const onTeam = sql`exists (select from investigation_members m where m.investigation_id = "investigations"."id" and m.user_id = ${auth.user.id}::uuid and m.removed_at is null)`;
      const where = and(
        query.mine ? onTeam : or(onTeam, this.reachCondition(auth)),
        query.status ? eq(investigations.status, query.status as Row['status']) : undefined,
        query.unitId ? eq(investigations.orgUnitId, query.unitId) : undefined,
        query.incidentId
          ? sql`exists (select from investigation_incidents i where i.investigation_id = "investigations"."id" and i.incident_id = ${query.incidentId}::uuid and i.unlinked_at is null)`
          : undefined,
        query.overdue
          ? sql`(${investigations.status} in ('open', 'in_review') and least(${investigations.dueOn}, coalesce(${investigations.sentinelDueOn}, ${investigations.dueOn})) < ${today}::date)`
          : undefined,
        query.sentinel !== undefined ? eq(investigations.sentinel, query.sentinel) : undefined,
        query.leadId ? eq(investigations.leadId, query.leadId) : undefined,
        query.reference ? eq(investigations.reference, query.reference) : undefined,
      );
      const [{ total }] = await tx.select({ total: count() }).from(investigations).where(where);
      const rows = await tx
        .select({
          ...fields,
          incidentCount: sql<number>`(select count(*)::int from investigation_incidents i where i.investigation_id = "investigations"."id" and i.unlinked_at is null)`,
          leadName: sql<Localized | null>`(select u.name from users u where u.id = "investigations"."lead_id")`,
          unitName: sql<Localized | null>`(select o.name from org_units o where o.id = "investigations"."org_unit_id")`,
        })
        .from(investigations)
        .where(where)
        .orderBy(desc(investigations.openedAt), desc(investigations.id))
        .limit(query.pageSize)
        .offset((query.page - 1) * query.pageSize);
      return {
        today,
        items: rows.map(({ leadName, unitName, ...r }) => ({
          ...this.summary(r, today),
          lead: { id: r.leadId, name: leadName },
          unit: r.orgUnitId ? { id: r.orgUnitId, name: unitName } : null,
        })),
        total,
      };
    });
  }

  /**
   * The sentinel events without an approved investigation, in the caller's
   * reach of investigations (quality review 6, I1): each with the day it
   * was reported, its deadline (that day plus the sentinel days), whether
   * that has passed, and the investigation under way if any. The earliest
   * deadline first. Incidents' references only; `canOpen` as the incident's
   * page would answer.
   */
  sentinelEvents(auth: AuthContext) {
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const reach = reachOf(auth, ['investigations.view', 'investigations.manage']);
      if (reach !== 'all' && reach.length === 0) return { items: [], total: 0 };
      const { sentinelDays } = await investigationSettingsOf(tx);
      const zone = auth.tenant.timeZone;
      const today = dayOf(new Date(), zone);
      const inReach = reach === 'all' ? sql`true` : sql`n.org_unit_id = any(array[${sql.join(reach.map((id) => sql`${id}`), sql`, `)}]::uuid[])`;
      const { rows } = await tx.execute<{ id: string; reported_on: string; deadline: string; investigation_id: string | null; investigation_reference: string | null; investigation_status: string | null; readable: boolean | null }>(sql`
        select n.id, (n.reported_at at time zone ${zone})::date::text as reported_on,
          ((n.reported_at at time zone ${zone})::date + ${sentinelDays}::int)::text as deadline,
          v.id as investigation_id, v.reference as investigation_reference, v.status::text as investigation_status, v.readable
        from incidents n
        left join lateral (
          select investigations.id, investigations.reference, investigations.status, (${this.readerCondition(auth)}) as readable
          from investigation_incidents l join investigations on investigations.id = l.investigation_id
          where l.incident_id = n.id and l.unlinked_at is null and investigations.status <> 'cancelled'
          order by investigations.opened_at desc limit 1) v on true
        where n.sentinel_flagged and n.status::text not in ('rejected', 'duplicate') and ${inReach}
          and (v.status is null or v.status <> 'approved')
        order by 3, n.reported_at
        limit 500`);
      const incidents = await this.linked.forInvestigation(tx, auth, rows.map((r) => r.id));
      const byId = new Map(incidents.map((i) => [i.id, i]));
      const items = rows.map((r) => ({
        incident: { id: r.id, reference: byId.get(r.id)?.reference ?? null, canOpen: byId.get(r.id)?.canOpen ?? false },
        reportedOn: r.reported_on,
        deadline: r.deadline,
        pastDeadline: r.deadline < today,
        // One under way the caller does not read is said to exist, and no
        // more (security review 29, L1).
        investigation: !r.investigation_id
          ? null
          : r.readable
            ? { underWay: true, id: r.investigation_id, reference: r.investigation_reference, status: r.investigation_status }
            : { underWay: true, id: null, reference: null, status: null },
      }));
      return { today, items, total: items.length };
    });
  }

  get(auth: AuthContext, id: string) {
    return this.tenantDb.withTenant(auth.tenant.id, (tx) => this.view(tx, auth, id));
  }

  /** For the other steps: the investigation if the caller reads it, else 404; and their places. */
  async readable(tx: Transaction, auth: AuthContext, id: string, lock = false) {
    const query = tx.select(fields).from(investigations).where(eq(investigations.id, id));
    const [row] = lock ? await query.for('update') : await query;
    if (!row) throw new NotFoundException();
    const onTeam = await this.onTeam(tx, id, auth.user.id);
    if (!onTeam && !readsUnit(auth, row.orgUnitId)) throw new NotFoundException();
    return { row, onTeam, manages: managesUnit(auth, row.orgUnitId) };
  }

  async view(tx: Transaction, auth: AuthContext, id: string) {
    const { row, onTeam, manages } = await this.readable(tx, auth, id);
    const today = dayOf(new Date(), auth.tenant.timeZone);
    const team = await tx
      .select({ id: users.id, name: users.name, role: investigationMembers.role })
      .from(investigationMembers)
      .innerJoin(users, eq(users.id, investigationMembers.userId))
      .where(and(eq(investigationMembers.investigationId, id), isNull(investigationMembers.removedAt)))
      .orderBy(asc(users.email));
    const incidentIds = await this.incidentIdsOf(tx, id);
    const basics = await this.linked.forInvestigation(tx, auth, incidentIds);
    const incidents = basics.map((i) => ({ id: i.id, reference: i.reference, canOpen: i.canOpen }));
    // Whether any incident it covers is a sentinel event now (security review 27, M6).
    const sentinelNow = basics.some((b) => b.isSentinel);
    const live = row.status === 'open';
    const moves: string[] = [];
    if (manages && live) moves.push('edit', 'members', 'link');
    if (manages && live && !sentinelNow) moves.push('cancel');
    if ((manages || onTeam) && live) moves.push('analyse', 'submit');
    return {
      ...this.summary({ ...row, sentinel: row.sentinel || sentinelNow, incidentCount: incidents.length }, today),
      lead: team.find((t) => t.role === 'lead') ?? null,
      members: team.filter((t) => t.role === 'member').map(({ id: userId, name }) => ({ id: userId, name })),
      incidents: incidents.sort((a, b) => (a.reference < b.reference ? -1 : 1)),
      openedBy: row.openedBy,
      originalDueOn: row.originalDueOn,
      // The sentinel days its deadline was set with (security review 29, M2).
      sentinelDays: row.sentinelDays,
      cancelledAt: row.cancelledAt,
      // Why its due day moved, oldest first (quality review 7, finding 3):
      // to its team and managers, as the reason it was cancelled.
      ...(manages || onTeam ? { cancelReason: row.cancelReason, dueChanges: await this.dueChangesOf(tx, id) } : {}),
      manages,
      onTeam,
      moves,
    };
  }

  private summary(r: Row & { incidentCount: number }, today: string) {
    return {
      id: r.id,
      reference: r.reference,
      title: r.title,
      orgUnitId: r.orgUnitId,
      status: r.status,
      sentinel: r.sentinel,
      dueOn: r.dueOn,
      // Against the sentinel deadline too, whatever the due day was moved to (quality review 6, I1).
      sentinelDueOn: r.sentinelDueOn,
      overdue: (ACTIVE as readonly string[]).includes(r.status) && deadlineOf(r) < today,
      leadId: r.leadId,
      incidentCount: r.incidentCount,
      openedAt: r.openedAt,
      revision: r.revision,
    };
  }

  /** The due day's moves of an investigation, with their reasons, oldest first. */
  private dueChangesOf(tx: Transaction, id: string) {
    return tx
      .select({
        fromOn: investigationDueChanges.fromOn,
        toOn: investigationDueChanges.toOn,
        reason: investigationDueChanges.reason,
        changedBy: { id: users.id, name: users.name },
        changedAt: investigationDueChanges.changedAt,
      })
      .from(investigationDueChanges)
      .innerJoin(users, eq(users.id, investigationDueChanges.changedBy))
      .where(eq(investigationDueChanges.investigationId, id))
      .orderBy(asc(investigationDueChanges.changedAt), asc(investigationDueChanges.id));
  }

  /**
   * The investigations the caller reads, as a condition on `investigations`:
   * their team's, and those of the units their rights cover. For other
   * modules (the actions tracker reads an investigation's actions so).
   */
  readerCondition(auth: AuthContext): SQL {
    const onTeam = sql`exists (select from investigation_members m where m.investigation_id = "investigations"."id" and m.user_id = ${auth.user.id}::uuid and m.removed_at is null)`;
    return or(onTeam, this.reachCondition(auth))!;
  }

  private reachCondition(auth: AuthContext): SQL {
    const everywhere = covers(auth, 'investigations.view', null) || covers(auth, 'investigations.manage', null);
    if (everywhere) return sql`true`;
    return unitWithin(auth, ['investigations.view', 'investigations.manage'], investigations.orgUnitId);
  }

  /**
   * Whether the caller reads this investigation: on its team, or holding
   * `investigations.view` or `.manage` over its unit. For other modules
   * (the actions tracker shows an investigation's actions to its readers).
   */
  async readsInvestigation(tx: Transaction, auth: AuthContext, id: string) {
    return this.readable(tx, auth, id).then(
      () => true,
      (e: unknown) => {
        if (e instanceof NotFoundException) return false;
        throw e;
      },
    );
  }

  /** The day the earliest sentinel event it covers was reported (the clock's start, decision Q2), or null. */
  async sentinelSince(tx: Transaction, auth: AuthContext, id: string) {
    const basics = await this.linked.forInvestigation(tx, auth, await this.incidentIdsOf(tx, id));
    const days = basics.filter((b) => b.isSentinel && b.flaggedAt).map((b) => dayOf(b.flaggedAt!, auth.tenant.timeZone)).sort();
    return days[0] ?? null;
  }

  /** The earliest sentinel deadline of these incidents (reported day plus the investigation's sentinel days), or null. */
  private sentinelDeadline(auth: AuthContext, basics: { isSentinel: boolean; flaggedAt: Date | null }[], sentinelDays: number) {
    const days = basics
      .filter((b) => b.isSentinel && b.flaggedAt)
      .map((b) => shiftDay(dayOf(b.flaggedAt!, auth.tenant.timeZone), sentinelDays))
      .sort();
    return days[0] ?? null;
  }

  /**
   * An incident flagged sentinel after its investigation was opened (from
   * triage, through the incidents module's hook): each open or in-review
   * investigation covering it becomes a sentinel event's, its deadline set
   * and its due day brought forward to it if later (quality review 6, I1).
   * Audited as a change of the investigation, by whoever flagged it.
   */
  async incidentFlagged(tx: Transaction, auth: AuthContext, incidentId: string) {
    const covering = await tx
      .select({
        id: investigations.id,
        dueOn: investigations.dueOn,
        sentinelDueOn: investigations.sentinelDueOn,
        sentinelDays: investigations.sentinelDays,
        revision: investigations.revision,
      })
      .from(investigationIncidents)
      .innerJoin(investigations, eq(investigations.id, investigationIncidents.investigationId))
      .where(and(eq(investigationIncidents.incidentId, incidentId), isNull(investigationIncidents.unlinkedAt), inArray(investigations.status, [...ACTIVE])));
    if (covering.length === 0) return;
    const flagged = await this.linked.forInvestigation(tx, auth, [incidentId]);
    const setting = (await investigationSettingsOf(tx)).sentinelDays;
    for (const inv of covering) {
      // With the investigation's own sentinel days if it has them (security review 29, M2).
      const days = inv.sentinelDays ?? setting;
      const deadline = this.sentinelDeadline(auth, flagged, days);
      if (!deadline) continue;
      const sentinelDueOn = inv.sentinelDueOn && inv.sentinelDueOn < deadline ? inv.sentinelDueOn : deadline;
      const dueOn = inv.dueOn < sentinelDueOn ? inv.dueOn : sentinelDueOn;
      await tx
        .update(investigations)
        .set({ sentinel: true, sentinelDueOn, sentinelDays: days, dueOn, revision: inv.revision + 1, updatedAt: new Date() })
        .where(eq(investigations.id, inv.id));
      // Its actions now need their effectiveness checked (quality review 7).
      await this.engine.requireCheck(tx, auth.tenant.id, auth.user.id, { type: 'investigation', id: inv.id }, 'investigation_sentinel');
      await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'investigation_updated', 'investigation', inv.id, {
        changed: ['sentinel', ...(sentinelDueOn !== inv.sentinelDueOn ? ['sentinelDueOn'] : []), ...(dueOn !== inv.dueOn ? ['dueOn'] : [])],
        incidentId,
        ...(sentinelDueOn !== inv.sentinelDueOn && { sentinelDueOn: { from: inv.sentinelDueOn, to: sentinelDueOn } }),
        ...(dueOn !== inv.dueOn && { dueOn: { from: inv.dueOn, to: dueOn } }),
      });
    }
  }

  /** Whether any incident the investigation covers is flagged sentinel, as it stands now. */
  private async coversSentinel(tx: Transaction, auth: AuthContext, id: string) {
    const basics = await this.linked.forInvestigation(tx, auth, await this.incidentIdsOf(tx, id));
    return basics.some((b) => b.isSentinel);
  }

  /** Whether another open or in-review investigation covers this incident. */
  private async coveredElsewhere(tx: Transaction, incidentId: string, except: string) {
    const [other] = await tx
      .select({ id: investigationIncidents.id })
      .from(investigationIncidents)
      .innerJoin(investigations, eq(investigations.id, investigationIncidents.investigationId))
      .where(
        and(
          eq(investigationIncidents.incidentId, incidentId),
          isNull(investigationIncidents.unlinkedAt),
          inArray(investigations.status, [...ACTIVE]),
          sql`${investigations.id} <> ${except}::uuid`,
        ),
      )
      .limit(1);
    return !!other;
  }

  private async onTeam(tx: Transaction, id: string, userId: string) {
    const [m] = await tx
      .select({ id: investigationMembers.id })
      .from(investigationMembers)
      .where(and(eq(investigationMembers.investigationId, id), eq(investigationMembers.userId, userId), isNull(investigationMembers.removedAt)));
    return !!m;
  }

  /** Locked, read by the caller, managed by them (403 if only read), open (409 `not_open`), at this revision. */
  private async managed(tx: Transaction, auth: AuthContext, id: string, revision: number) {
    const { row, manages } = await this.readable(tx, auth, id, true);
    if (!manages) throw new ForbiddenException({ code: 'missing_permission', permission: 'investigations.manage' });
    if (row.status !== 'open') throw new ConflictException({ code: 'not_open' });
    if (row.revision !== revision) throw new ConflictException({ code: 'stale_investigation' });
    return row;
  }

  private async incidentIdsOf(tx: Transaction, id: string) {
    return (
      await tx
        .select({ incidentId: investigationIncidents.incidentId })
        .from(investigationIncidents)
        .where(and(eq(investigationIncidents.investigationId, id), isNull(investigationIncidents.unlinkedAt)))
    ).map((r) => r.incidentId);
  }

  /** Incidents the caller sees in full, in the order given; any other is unknown (400 `unknown_incident`). */
  private async seeInFull(tx: Transaction, auth: AuthContext, ids: string[]) {
    const out: { id: string; orgUnitId: string | null }[] = [];
    for (const incidentId of ids) {
      const found = await this.linked.forLinking(tx, auth, incidentId);
      if (!found) throw new BadRequestException({ code: 'unknown_incident' });
      out.push({ id: found.id, orgUnitId: found.orgUnitId });
    }
    return out;
  }

  /**
   * No investigation is opened from, or linked to, a report marked as a
   * duplicate: the event's investigation goes to the incident kept
   * (quality review 9, finding 3, decision 6). 409 `incident_is_duplicate`.
   * The rows are held (`for share`) until the change is made, so a marking
   * made at the same moment waits, and then finds the investigation.
   */
  private async assertNotDuplicate(tx: Transaction, incidentIds: string[]) {
    if (await this.linked.anyDuplicate(tx, incidentIds, true)) throw new ConflictException({ code: 'incident_is_duplicate' });
  }

  /** Whether this incident is marked as a duplicate: no investigation is opened from it (finding 3). */
  incidentIsDuplicate(tx: Transaction, incidentId: string) {
    return this.linked.anyDuplicate(tx, [incidentId]);
  }

  /**
   * An incident is in at most one open or in-review investigation (decision
   * 5): checked under a lock of its own, so two at once cannot both take it.
   */
  private async assertFree(tx: Transaction, incidentIds: string[], except: string | null) {
    for (const incidentId of [...incidentIds].sort()) {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext('investigation_incident'), hashtext(${incidentId}))`);
    }
    const [taken] = await tx
      .select({ id: investigationIncidents.id })
      .from(investigationIncidents)
      .innerJoin(investigations, eq(investigations.id, investigationIncidents.investigationId))
      .where(
        and(
          inArray(investigationIncidents.incidentId, incidentIds),
          isNull(investigationIncidents.unlinkedAt),
          inArray(investigations.status, [...ACTIVE]),
          except ? sql`${investigations.id} <> ${except}::uuid` : undefined,
        ),
      );
    if (taken) throw new ConflictException({ code: 'already_investigated' });
  }

  private async assertStaff(tx: Transaction, ids: string[]) {
    const wanted = [...new Set(ids)];
    if (wanted.length === 0) return;
    const found = await tx
      .select({ id: users.id })
      .from(users)
      .where(and(inArray(users.id, wanted), eq(users.status, 'active'), eq(users.kind, 'staff')));
    if (found.length !== wanted.length) throw new BadRequestException({ code: 'unknown_person' });
  }
}
