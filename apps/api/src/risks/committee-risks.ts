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
