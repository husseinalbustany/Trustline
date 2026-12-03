import { ConflictException, ForbiddenException, Injectable, NotFoundException, type OnModuleInit } from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';
import { ActionAccess, reachesOf, type Readable } from '../actions/access.service.js';
import { ActionsService, type ActionCaller } from '../actions/actions.service.js';
import type { CompleteActionInput, CreateActionInput, UpdateActionInput, VerifyActionInput } from '../actions/input.js';
import type { SourceRecord } from '../actions/sources.js';
import type { Transaction } from '../database/client.js';
import { incidents } from '../database/schema.js';
import { TenantDb } from '../database/tenant-db.service.js';
import { AccessService } from '../identity/access.service.js';
import type { AuthContext } from '../identity/auth.service.js';
import { covers } from '../identity/scope.js';
import { seenInFull } from './visibility.js';

/**
 * Actions on incidents (docs/specs/actions.md, "Incidents"): the incidents
 * module's source `incident` for the shared engine, and its routes. They
 * work without the actions module: an action belongs to its source's
 * module.
 *
 * - **Managers** of an incident's actions: whoever may triage it (over the
 *   unit where it happened or the department handling it) and whoever it is
 *   assigned to, its "owner", told when an action is overdue or completed.
 * - **Readers:** whoever sees the incident in full, and an action's owner
 *   while it is not verified or cancelled.
 * - **Who reported it** is never on an action or its notifications.
 */
@Injectable()
export class IncidentActionsService implements OnModuleInit {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly engine: ActionsService,
    private readonly access: ActionAccess,
    private readonly holders: AccessService,
  ) {}

  onModuleInit() {
    this.engine.register('incident', {
      module: 'incidents',
      record: async (tx, id) => {
        const [i] = await tx
          .select({
            id: incidents.id,
            reference: incidents.reference,
            orgUnitId: incidents.orgUnitId,
            ownerUnitId: incidents.ownerUnitId,
            assignedTo: incidents.assignedTo,
            harmLevel: incidents.harmLevel,
            isSentinel: incidents.isSentinel,
          })
          .from(incidents)
          .where(eq(incidents.id, id));
        return i ? this.recordOf(i) : null;
      },
      managersOf: async (tx, record) => {
        const [i] = await tx
          .select({ orgUnitId: incidents.orgUnitId, ownerUnitId: incidents.ownerUnitId, assignedTo: incidents.assignedTo })
          .from(incidents)
          .where(eq(incidents.id, record.id));
        if (!i) return [];
        const holders = await this.holders.holders(tx, ['incidents.triage'], [i.orgUnitId, i.ownerUnitId]);
        return [...new Set([...holders.of('incidents.triage', [i.orgUnitId, i.ownerUnitId]), ...(i.assignedTo ? [i.assignedTo] : [])])];
      },
      // A sentinel event's actions need their effectiveness checked when the
      // client's settings ask it (actions.md, "Settings").
      // And so do those of an incident a sentinel event's investigation
      // covers (quality review 7).
      checkRequired: async (tx, record) => {
        const [i] = await tx.select({ sentinel: incidents.isSentinel }).from(incidents).where(eq(incidents.id, record.id));
        if (i?.sentinel) return true;
        const { rows } = await tx.execute(sql`
          select from investigation_incidents l join investigations v on v.id = l.investigation_id
          where l.incident_id = ${record.id}::uuid and l.unlinked_at is null and v.sentinel and v.status in ('open', 'in_review')`);
        return rows.length > 0;
      },
    });
  }

  /** An incident as the engine needs it: its unit the department handling it, else where it happened. */
  private recordOf(i: { id: string; reference: string; orgUnitId: string; ownerUnitId: string | null; assignedTo: string | null; harmLevel: string; isSentinel: boolean }): SourceRecord {
    return {
      id: i.id,
      reference: i.reference,
      orgUnitId: i.ownerUnitId ?? i.orgUnitId,
      ownerId: i.assignedTo,
      serious: i.isSentinel || i.harmLevel === 'severe' || i.harmLevel === 'death',
    };
  }

  /** Who reads an incident's action: whoever sees the incident in full, or the action's owner while it is in hand. */
  readable(auth: AuthContext): Readable {
    return async (tx, action) => {
      if (action.sourceType !== 'incident' || !action.incidentId) return false;
      if (action.ownerId === auth.user.id && ['open', 'in_progress', 'completed'].includes(action.status)) return true;
      const [seen] = await tx
        .select({ id: incidents.id })
        .from(incidents)
        .where(and(eq(incidents.id, action.incidentId), seenInFull(auth)));
      return !!seen;
    };
  }

  /** The incident, seen in full by the caller, or 404. */
  private async incident(tx: Transaction, auth: AuthContext, id: string) {
    const [i] = await tx
      .select({
        id: incidents.id,
        reference: incidents.reference,
        status: incidents.status,
        revision: incidents.revision,
        orgUnitId: incidents.orgUnitId,
        ownerUnitId: incidents.ownerUnitId,
        assignedTo: incidents.assignedTo,
        harmLevel: incidents.harmLevel,
        isSentinel: incidents.isSentinel,
      })
      .from(incidents)
      .where(and(eq(incidents.id, id), seenInFull(auth)));
    if (!i) throw new NotFoundException();
    return i;
  }

  /** Whether the caller manages the incident's actions: may triage it, or it is theirs. */
  private callerFor(auth: AuthContext, i: { orgUnitId: string; ownerUnitId: string | null; assignedTo: string | null }): ActionCaller {
    return {
      tenant: auth.tenant,
      userId: auth.user.id,
      manages: covers(auth, 'incidents.triage', i.orgUnitId) || (i.ownerUnitId !== null && covers(auth, 'incidents.triage', i.ownerUnitId)),
      ownsSource: i.assignedTo === auth.user.id,
      suspended: auth.tenant.subscription.status === 'suspended',
      reaches: reachesOf(auth),
    };
  }

  /** `GET /incidents/:id/actions`: its actions, the strength check, and whether the caller may add one. */
  list(auth: AuthContext, id: string) {
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const i = await this.incident(tx, auth, id);
      const caller = this.callerFor(auth, i);
      const open = i.status !== 'closed' && i.status !== 'rejected' && i.status !== 'duplicate';
      return {
        ...(await this.access.ofRecord(tx, auth, 'incident', i.id)),
        mayAdd: open && (caller.manages || caller.ownsSource) && !caller.suspended,
      };
    });
  }

  /** `POST /incidents/:id/actions`: an action of the incident, for whoever may triage it or holds it. */
  create(auth: AuthContext, id: string, input: CreateActionInput) {
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const i = await this.incident(tx, auth, id);
      const [locked] = await tx.select({ revision: incidents.revision }).from(incidents).where(eq(incidents.id, i.id)).for('update');
      const caller = this.callerFor(auth, i);
      if (!caller.manages && !caller.ownsSource) throw new ForbiddenException({ code: 'missing_permission', permission: 'incidents.triage' });
      if (locked.revision !== input.revision) throw new ConflictException({ code: 'stale_incident' });
      if (i.status === 'closed' || i.status === 'rejected' || i.status === 'duplicate') throw new ConflictException({ code: 'incident_closed' });
      const { revision: _revision, ...fields } = input;
      const made = await this.access.createIn(tx, auth, { type: 'incident', record: this.recordOf(i) }, caller, fields);
      return { ...made, incidentRevision: locked.revision };
    });
  }

  detail(auth: AuthContext, actionId: string) {
    return this.access.detail(auth, actionId, this.readable(auth));
  }

  update(auth: AuthContext, actionId: string, input: UpdateActionInput) {
    return this.access.update(auth, actionId, this.readable(auth), input);
  }

  complete(auth: AuthContext, actionId: string, input: CompleteActionInput) {
    return this.access.complete(auth, actionId, this.readable(auth), input);
  }

  verify(auth: AuthContext, actionId: string, input: VerifyActionInput) {
    return this.access.verify(auth, actionId, this.readable(auth), input);
  }

  cancel(auth: AuthContext, actionId: string, input: { revision: number; reason: string }) {
    return this.access.cancel(auth, actionId, this.readable(auth), input);
  }

  reopen(auth: AuthContext, actionId: string, input: { revision: number; reason: string }) {
    return this.access.reopen(auth, actionId, this.readable(auth), input);
  }
}
