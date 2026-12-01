import { sql } from 'drizzle-orm';
import type { Transaction } from '../database/client.js';
import type { Localized } from '../i18n/locales.js';

/**
 * The open risks escalated to a committee, for its page (docs/specs/
 * committees.md): reference, title, band, and the day the committee last
 * reviewed each (none: not yet). Read by the committee's members, who read
 * the risks escalated to it, and by readers of every risk.
 */
export async function risksBeforeCommittee(tx: Transaction, committeeId: string) {
  const { rows } = await tx.execute<{ id: string; reference: string; title: Localized; band: string | null; escalated_at: Date | null; last_reviewed_on: string | null }>(sql`
    select r.id, r.reference, r.title, r.current_band::text as band, r.escalated_at,
      (select max(v.reviewed_on)::text from risk_reviews v where v.risk_id = r.id and v.committee_id = r.escalated_to_committee_id) as last_reviewed_on
    from risks r
    where r.status = 'open' and r.escalated_to_committee_id = ${committeeId}::uuid
    order by r.reference`);
  return rows.map((r) => ({
    id: r.id,
    reference: r.reference,
    title: r.title,
    band: r.band,
    escalatedAt: r.escalated_at ? new Date(r.escalated_at).toISOString() : null,
    lastReviewedOn: r.last_reviewed_on,
  }));
}

/**
 * Whether the risk module still relies on a committee (security review 17,
 * L3): a band of the matrix in use or of the draft escalates to it, or open
 * risks are before it. Such a committee is not switched off.
 */
export async function committeeUsedByRisks(tx: Transaction, committeeId: string) {
  const { rows } = await tx.execute(sql`
    select from risk_bands b join risk_matrices m on m.id = b.matrix_id
      where b.escalate_to_committee_id = ${committeeId}::uuid and m.status in ('in_use', 'draft')
    union all
    select from risks r where r.escalated_to_committee_id = ${committeeId}::uuid and r.status = 'open'
    limit 1`);
  return rows.length > 0;
}
