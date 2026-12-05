import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, type OnModuleInit } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { ActionAccess, reachesOf, type Readable } from '../actions/access.service.js';
import { ActionsService, type ActionCaller } from '../actions/actions.service.js';
import type { CreateActionInput } from '../actions/input.js';
import type { SourceRecord } from '../actions/sources.js';
import type { Transaction } from '../database/client.js';
import { controlCheckOccurrences, controlChecks } from '../database/schema.js';
import { TenantDb } from '../database/tenant-db.service.js';
import { AccessService } from '../identity/access.service.js';
import type { AuthContext } from '../identity/auth.service.js';
import { ProvisioningService } from '../identity/provisioning.service.js';
import { covers } from '../identity/scope.js';
import { fitsLanguages, type Localized } from '../i18n/locales.js';

/**
 * Remediation of a control check occurrence (quality review 10, gap 3; PCI
 * DSS 12.4.2.1): its note and its actions, the compliance module's source
 * `control_check` for the shared actions engine. Managers of its actions:
 * compliance managers for the whole organization and the check's performer
 * (its "owner"). Readers: whoever reads the check. Both are open until the
 * occurrence is signed; a result not done or done with issues is signed only
 * with both (ComplianceService.sign, 409 `remediation_required`).
 */
@Injectable()
export class CheckActionsService implements OnModuleInit {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly engine: ActionsService,
    private readonly access: ActionAccess,
    private readonly holders: AccessService,
    private readonly provisioning: ProvisioningService,
  ) {}

  onModuleInit() {
    this.engine.register('control_check', {
      module: 'compliance',
      record: async (tx, id) => {
        const found = await this.find(tx, id);
        return found ? this.recordOf(found) : null;
      },
      managersOf: async (tx, record) => {
        const found = await this.find(tx, record.id);
        if (!found) return [];
        const holders = await this.holders.holders(tx, ['compliance.manage'], []);
        return [...new Set([...holders.everywhere('compliance.manage', { staffOnly: true }), found.performerId])];
      },
      anyUnit: true,
    });
  }

  private async find(tx: Transaction, occurrenceId: string) {
    const [row] = await tx
      .select({
        id: controlCheckOccurrences.id,
        status: controlCheckOccurrences.status,
        checkId: controlChecks.id,
        reference: controlChecks.reference,
        performerId: controlChecks.performerId,
        reviewerId: controlChecks.reviewerId,
      })
      .from(controlCheckOccurrences)
      .innerJoin(controlChecks, eq(controlChecks.id, controlCheckOccurrences.checkId))
      .where(eq(controlCheckOccurrences.id, occurrenceId));
    return row ?? null;
  }

  private recordOf(o: { id: string; checkId: string; reference: string; performerId: string }): SourceRecord {
    // Its actions open the check's page (A5).
    return { id: o.id, reference: o.reference, orgUnitId: null, ownerId: o.performerId, serious: false, path: `/compliance/checks/${o.checkId}` };
  }

  private reads(auth: AuthContext, o: { performerId: string; reviewerId: string }) {
    return covers(auth, 'compliance.view', null) || covers(auth, 'compliance.manage', null) || o.performerId === auth.user.id || o.reviewerId === auth.user.id;
  }

  /** The occurrence, read by the caller, or 404. */
  private async occurrence(tx: Transaction, auth: AuthContext, id: string) {
    const found = await this.find(tx, id);
    if (!found || !this.reads(auth, found)) throw new NotFoundException();
    return found;
  }

  private callerFor(auth: AuthContext, o: { performerId: string }): ActionCaller {
    return {
      tenant: auth.tenant,
      userId: auth.user.id,
      manages: covers(auth, 'compliance.manage', null),
      ownsSource: o.performerId === auth.user.id,
      suspended: auth.tenant.subscription.status === 'suspended',
      reaches: reachesOf(auth),
    };
  }

  /** Who reads an occurrence's action: whoever reads its check, or the action's owner while it is in hand. */
  readable(auth: AuthContext): Readable {
    return async (tx, action) => {
      if (action.sourceType !== 'control_check') return false;
      if (action.ownerId === auth.user.id && ['open', 'in_progress', 'completed'].includes(action.status)) return true;
      const found = await this.find(tx, (action as { controlCheckOccurrenceId?: string | null }).controlCheckOccurrenceId ?? '');
      return !!found && this.reads(auth, found);
    };
  }

  /** `GET /compliance/occurrences/:id/actions`: its actions, and whether the caller may add one. */
  list(auth: AuthContext, id: string) {
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const o = await this.occurrence(tx, auth, id);
      const caller = this.callerFor(auth, o);
      return {
        ...(await this.access.ofRecord(tx, auth, 'control_check', o.id)),
        mayAdd: o.status !== 'signed' && (caller.manages || caller.ownsSource) && !caller.suspended,
      };
    });
  }

  /** `POST /compliance/occurrences/:id/actions`: an action raised from the occurrence, before it is signed. */
  create(auth: AuthContext, id: string, input: CreateActionInput) {
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const o = await this.occurrence(tx, auth, id);
      const [locked] = await tx.select({ status: controlCheckOccurrences.status }).from(controlCheckOccurrences).where(eq(controlCheckOccurrences.id, o.id)).for('update');
      const caller = this.callerFor(auth, o);
      if (!caller.manages && !caller.ownsSource) throw new ForbiddenException({ code: 'missing_permission', permission: 'compliance.manage' });
      if (locked.status === 'signed') throw new ConflictException({ code: 'occurrence_signed' });
      // The occurrence has no revision of its own: the signed state, locked, is what guards it.
      const { revision: _revision, ...fields } = input;
      return this.access.createIn(tx, auth, { type: 'control_check', record: this.recordOf(o) }, caller, fields);
    });
  }

  /** `PUT /compliance/occurrences/:id/remediation`: what is done about the result, by its performer or a compliance manager, before signing. */
  setRemediation(auth: AuthContext, id: string, input: { note: Localized }) {
    if (!fitsLanguages(input.note, auth.tenant)) throw new BadRequestException({ code: 'language_mismatch' });
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const o = await this.occurrence(tx, auth, id);
      if (!covers(auth, 'compliance.manage', null) && o.performerId !== auth.user.id) throw new ForbiddenException({ code: 'not_performer' });
      const [locked] = await tx.select({ status: controlCheckOccurrences.status }).from(controlCheckOccurrences).where(eq(controlCheckOccurrences.id, o.id)).for('update');
      if (locked.status === 'signed') throw new ConflictException({ code: 'occurrence_signed' });
      await tx.update(controlCheckOccurrences).set({ remediationNote: input.note }).where(eq(controlCheckOccurrences.id, o.id));
      await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'control_check_remediation_set', 'control_check', o.checkId, { occurrenceId: o.id });
      return { id: o.id, remediationNote: input.note };
    });
  }
}
