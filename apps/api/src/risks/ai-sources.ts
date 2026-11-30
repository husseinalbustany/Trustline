import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { Transaction } from '../database/client.js';
import type { AuthContext } from '../identity/auth.service.js';
import { reachOf } from '../identity/scope.js';
import type { Localized } from '../i18n/locales.js';
import { within } from './visibility.js';

/** The most risks of the two highest bands the assistant is given. */
const MAX_LISTED = 15;

/**
 * The risk register as the chat assistant may quote it (quality review 4,
 * A4): counted by the database within the person's own reach (`risks.view`
 * or `risks.manage` over the risk's unit), never worked out by the model.
 * References, bands, units and dates only: no title, cause, consequence or
 * comment, which are free text and may name someone.
 */
@Injectable()
export class RiskAiSources {
  async summaryFor(tx: Transaction, auth: AuthContext, today: string) {
    const reach = reachOf(auth, ['risks.view', 'risks.manage']);
    if (!(auth.tenant.modules as string[]).includes('risks') || (reach !== 'all' && reach.length === 0)) return null;
    const mine = within(reach, sql`r.org_unit_id`);
    const { rows: counts } = await tx.execute<{
      by_band: Record<string, number> | null;
      above_tolerance_not_addressed: number;
      reviews_overdue: number;
      before_committees: number;
      open: number;
    }>(sql`
      select
        (select jsonb_object_agg(b, n) from (
          select r.current_band::text as b, count(*)::int as n from risks r
          where r.status = 'open' and r.current_band is not null and ${mine} group by 1) x) as by_band,
        (select count(*)::int from risks r join risk_categories c on c.id = r.category_id
          where r.status = 'open' and r.current_band > c.tolerance_band and r.treatment is distinct from 'accept'
            and r.acceptance_id is null and not exists (
              select from actions a where a.risk_id = r.id and a.status in ('open', 'in_progress'))
            and ${mine}) as above_tolerance_not_addressed,
        (select count(*)::int from risks r where r.status = 'open' and r.next_review_on < ${today}::date and ${mine}) as reviews_overdue,
        (select count(*)::int from risks r where r.status = 'open' and r.escalated_to_committee_id is not null and ${mine}) as before_committees,
        (select count(*)::int from risks r where r.status = 'open' and ${mine}) as open`);
    const { rows: top } = await tx.execute<{ reference: string; band: string; score: number | null; unit_code: string | null; unit_name: Localized | null; next_review_on: string | null }>(sql`
      select r.reference, r.current_band::text as band, r.current_score as score, u.code as unit_code, u.name as unit_name,
        r.next_review_on::text as next_review_on
      from risks r left join org_units u on u.id = r.org_unit_id
      where r.status = 'open' and r.current_band in ('high', 'extreme') and ${mine}
      order by r.current_score desc nulls last, r.reference
      limit ${MAX_LISTED}`);
    const c = counts[0];
    return {
      open: c.open,
      byBand: c.by_band ?? {},
      aboveToleranceNotAddressed: c.above_tolerance_not_addressed,
      reviewsOverdue: c.reviews_overdue,
      beforeCommittees: c.before_committees,
      highest: top.map((t) => ({ reference: t.reference, band: t.band, score: t.score, unitCode: t.unit_code, unitName: t.unit_name, nextReviewOn: t.next_review_on })),
    };
  }
}

export type RiskSummary = NonNullable<Awaited<ReturnType<RiskAiSources['summaryFor']>>>;
