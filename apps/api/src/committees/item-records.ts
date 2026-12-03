import { inArray, sql, type SQL } from 'drizzle-orm';
import type { Transaction } from '../database/client.js';
import { incidents, investigations, risks } from '../database/schema.js';
import type { AuthContext } from '../identity/auth.service.js';
import { visibleTo } from '../incidents/visibility.js';
import { unitWithin } from '../investigations/visibility.js';
import { riskViewerOf, visible as riskVisible } from '../risks/visibility.js';

/**
 * The records a minute item may name as discussed (quality review 8,
 * should-fix 2): incidents, investigations and risks, each read by the
 * rules of its own module, written once here for the minutes, their PDF
 * and the "discussed at" list on each record.
 */
export const RECORD_TYPES = ['incident', 'investigation', 'risk'] as const;
export type RecordType = (typeof RECORD_TYPES)[number];
export type RecordRef = { type: RecordType; id: string };

/** At most this many records per item. */
export const MAX_ITEM_RECORDS = 10;

export const keyOf = (r: RecordRef) => `${r.type}:${r.id}`;

/** Whether the caller reads this investigation: on its team, or `investigations.view`/`.manage` over its unit. */
function readsInvestigation(auth: AuthContext): SQL {
  const onTeam = sql`exists (select from investigation_members m where m.investigation_id = ${investigations.id} and m.user_id = ${auth.user.id}::uuid and m.removed_at is null)`;
  return sql`(${onTeam} or ${unitWithin(auth, ['investigations.view', 'investigations.manage'], investigations.orgUnitId)})`;
}

/**
 * These records of the client, those that exist, each with its reference,
 * whether the caller opens it (its module on, and the caller among its
 * readers), and whether its module is off for the client. Keyed by `keyOf`.
 */
export async function recordsSeen(
  tx: Transaction,
  auth: AuthContext,
  refs: RecordRef[],
): Promise<Map<string, { reference: string; canOpen: boolean; moduleOff: boolean }>> {
  const found = new Map<string, { reference: string; canOpen: boolean; moduleOff: boolean }>();
  const idsOf = (type: RecordType) => [...new Set(refs.filter((r) => r.type === type).map((r) => r.id))];
  const on = (module: 'incidents' | 'investigations' | 'risks') => auth.tenant.modules.includes(module);

  const incidentIds = idsOf('incident');
  if (incidentIds.length > 0) {
    const opens = on('incidents') ? sql<boolean>`coalesce(${visibleTo(auth)}, false)` : sql<boolean>`false`;
    const rows = await tx.select({ id: incidents.id, reference: incidents.reference, canOpen: opens }).from(incidents).where(inArray(incidents.id, incidentIds));
    for (const r of rows) found.set(keyOf({ type: 'incident', id: r.id }), { reference: r.reference, canOpen: r.canOpen, moduleOff: !on('incidents') });
  }
  const investigationIds = idsOf('investigation');
  if (investigationIds.length > 0) {
    const opens = on('investigations') ? sql<boolean>`coalesce(${readsInvestigation(auth)}, false)` : sql<boolean>`false`;
    const rows = await tx
      .select({ id: investigations.id, reference: investigations.reference, canOpen: opens })
      .from(investigations)
      .where(inArray(investigations.id, investigationIds));
    for (const r of rows) found.set(keyOf({ type: 'investigation', id: r.id }), { reference: r.reference, canOpen: r.canOpen, moduleOff: !on('investigations') });
  }
  const riskIds = idsOf('risk');
  if (riskIds.length > 0) {
    const opens = on('risks') ? sql<boolean>`${riskVisible(await riskViewerOf(tx, auth))}` : sql<boolean>`false`;
    const rows = await tx.select({ id: risks.id, reference: risks.reference, canOpen: opens }).from(risks).where(inArray(risks.id, riskIds));
    for (const r of rows) found.set(keyOf({ type: 'risk', id: r.id }), { reference: r.reference, canOpen: r.canOpen, moduleOff: !on('risks') });
  }
  return found;
}

/** Whether the caller opens this one record (as `recordsSeen`). */
export async function opensRecord(tx: Transaction, auth: AuthContext, ref: RecordRef): Promise<boolean> {
  return (await recordsSeen(tx, auth, [ref])).get(keyOf(ref))?.canOpen ?? false;
}
