import { ConflictException, ForbiddenException, Injectable } from '@nestjs/common';
import type { Transaction } from '../database/client.js';
import { actionSettings } from '../database/schema.js';
import { TenantDb } from '../database/tenant-db.service.js';
import type { AuthContext } from '../identity/auth.service.js';
import { ProvisioningService } from '../identity/provisioning.service.js';
import { covers } from '../identity/scope.js';

/** The settings as they stand for a client with no row: the engine's defaults. */
export const ACTION_DEFAULTS = { reminderDays: 7, escalateAfterDays: 14, checkRequiredWhenSerious: true, checkDueDays: 90 } as const;

export type ActionSettings = {
  reminderDays: number;
  escalateAfterDays: number;
  checkRequiredWhenSerious: boolean;
  /** Days after completion the effectiveness check is due (decision Q3). */
  checkDueDays: number;
  revision: number;
};

/** A client's action settings, in its transaction: its row, or the defaults (revision 0). */
export async function actionSettingsOf(tx: Transaction): Promise<ActionSettings> {
  const [row] = await tx
    .select({
      reminderDays: actionSettings.reminderDays,
      escalateAfterDays: actionSettings.escalateAfterDays,
      checkRequiredWhenSerious: actionSettings.checkRequiredWhenSerious,
      checkDueDays: actionSettings.checkDueDays,
      revision: actionSettings.revision,
    })
    .from(actionSettings);
  return row ?? { ...ACTION_DEFAULTS, revision: 0 };
}

/**
 * Action settings (docs/specs/actions.md, "Settings"), for every action of
 * every source: the days before the due day the owner is reminded; the days
 * overdue after which the unit's managers count it in their weekly count;
 * and whether the effectiveness check is required of a sentinel incident's
 * and a High or Extreme risk's actions. Read by anyone signed in (they say
 * how the client works); changed with `actions.manage` for the whole
 * organization, on the revision read (409 `stale_settings`), audited as
 * `action_settings_changed` with what changed.
 */
@Injectable()
export class ActionSettingsService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly provisioning: ProvisioningService,
  ) {}

  read(auth: AuthContext) {
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => ({
      ...(await actionSettingsOf(tx)),
      mayChange: covers(auth, 'actions.manage', null),
    }));
  }

  write(auth: AuthContext, input: Partial<Omit<ActionSettings, 'revision'>> & { revision: number }) {
    if (!covers(auth, 'actions.manage', null)) throw new ForbiddenException({ code: 'missing_permission', permission: 'actions.manage' });
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const [locked] = await tx.select({ revision: actionSettings.revision }).from(actionSettings).for('update');
      const before = await actionSettingsOf(tx);
      if ((locked?.revision ?? 0) !== input.revision) throw new ConflictException({ code: 'stale_settings' });
      const { revision: _revision, ...fields } = input;
      const changes = Object.fromEntries(
        (Object.entries(fields) as [keyof typeof fields, unknown][])
          .filter(([k, v]) => v !== undefined && v !== before[k])
          .map(([k, v]) => [k, { from: before[k], to: v }]),
      );
      if (Object.keys(changes).length === 0) return { ...before, mayChange: true };
      const next = { ...before, ...fields, revision: before.revision + 1 };
      const values = {
        reminderDays: next.reminderDays,
        escalateAfterDays: next.escalateAfterDays,
        checkRequiredWhenSerious: next.checkRequiredWhenSerious,
        checkDueDays: next.checkDueDays,
        revision: next.revision,
        updatedBy: auth.user.id,
      };
      await tx
        .insert(actionSettings)
        .values({ tenantId: auth.tenant.id, ...values })
        .onConflictDoUpdate({ target: actionSettings.tenantId, set: { ...values, updatedAt: new Date() } });
      await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'action_settings_changed', 'tenant', auth.tenant.id, { changes });
      return { ...(await actionSettingsOf(tx)), mayChange: true };
    });
  }
}

