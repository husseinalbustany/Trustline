import { and, desc, eq } from 'drizzle-orm';
import type { Transaction } from '../../database/client.js';
import { reportPacks } from '../../database/schema.js';

/**
 * What the committees area reads of committee packs (docs/specs/committees.md):
 * the packs presented to a committee, and one issued pack a meeting names.
 * In the caller's transaction; who may read them is the caller's to check
 * (a committee's readers read its issued packs' headers).
 */
export function packsOfCommittee(tx: Transaction, committeeId: string) {
  return tx
    .select({ id: reportPacks.id, number: reportPacks.number, month: reportPacks.month, status: reportPacks.status, meetingOn: reportPacks.meetingOn })
    .from(reportPacks)
    .where(and(eq(reportPacks.committeeId, committeeId), eq(reportPacks.status, 'issued')))
    .orderBy(desc(reportPacks.month), desc(reportPacks.number));
}

export async function issuedPackOf(tx: Transaction, id: string, committeeId: string) {
  const [pack] = await tx
    .select({ id: reportPacks.id, number: reportPacks.number, month: reportPacks.month, contentHash: reportPacks.contentHash })
    .from(reportPacks)
    .where(and(eq(reportPacks.id, id), eq(reportPacks.committeeId, committeeId), eq(reportPacks.status, 'issued')));
  return pack ?? null;
}
