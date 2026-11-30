import { and, asc, eq, gte, inArray, isNotNull, lt, or, sql, type SQL } from 'drizzle-orm';
import type { Transaction } from '../database/client.js';
import { actions, riskAcceptances, riskCategories, riskEvents, risks } from '../database/schema.js';
import { shiftDay, startOfDay } from '../i18n/time-zones.js';
import { nextMonth } from '../reports/snapshots.service.js';
import { namesOf, reviewLeadOf, standingOf } from './common.js';
import type { BandCode } from './defaults.js';
import { unitAndBelow } from './register.service.js';
import { within } from './visibility.js';

/**
 * The "Risks" section of a committee pack (docs/specs/risk-management.md,
 * "Measures and reports"; reports-and-measures.md, "Committee packs"),
 * built for the pack mechanism to freeze when it comes (reports step 8):
 *
 * - the high and extreme risks on the register: reference, title, unit,
 *   category, current and target bands, direction since last month,
 *   standing against tolerance and review state;
 * - the risks newly escalated and taken off a committee's list in the month;
 * - the risks closed in the month that were once High or Extreme or before
 *   a committee, with the basis of their closure;
 * - acceptances made and lapsed in the month;
 * - the overdue actions on the high and extreme risks.
 *
 * **No free text from records** but the risk's title (decision 19): never
 * its cause, event or consequence, a rationale, a comment, a reason or a
 * note, nor any person's name. **Within the preparer's reach**
 * (`reach`, their `risks.view` or `risks.manage`): a pack never holds a
 * figure its preparer could not see. The scope is the organization
 * (`unitId` null: every risk in reach, the organization's own included only
 * with a reach over the whole of it) or a unit and what lies beneath it.
 * Figures as the records stand when it is drafted; the month's events by
 * their moment on the client's calendar.
 */
export async function riskPackSection(
  tx: Transaction,
  input: { month: string; zone: string; unitId: string | null; reach: 'all' | string[] },
) {
  const from = startOfDay(input.month, input.zone);
  const untilDay = nextMonth(input.month);
  const until = startOfDay(untilDay, input.zone);
  const scope: SQL = and(
    within(input.reach, risks.orgUnitId),
    input.unitId ? unitAndBelow(input.unitId) : undefined,
  )!;
  const serious = await tx
    .select({
      id: risks.id,
      reference: risks.reference,
      title: risks.title,
      orgUnitId: risks.orgUnitId,
      categoryId: risks.categoryId,
      currentBand: risks.currentBand,
      currentScore: risks.currentScore,
      targetBand: risks.targetBand,
      treatment: risks.treatment,
      acceptanceId: risks.acceptanceId,
      nextReviewOn: risks.nextReviewOn,
      reviewLead: reviewLeadOf,
      toleranceBand: riskCategories.toleranceBand,
      // The current score at the start of the month: the direction since.
      before: sql<number | null>`(select rr.score from risk_ratings rr where rr.risk_id = ${risks.id} and rr.kind = 'current'
        and rr.rated_at < ${from} order by rr.rated_at desc, rr.id desc limit 1)`,
      openActions: sql<number>`(select count(*) from ${actions} a where a.risk_id = ${risks.id} and a.status in ('open', 'in_progress'))`.mapWith(Number),
    })
    .from(risks)
    .innerJoin(riskCategories, eq(riskCategories.id, risks.categoryId))
    .where(and(eq(risks.status, 'open'), inArray(risks.currentBand, ['high', 'extreme']), scope))
    .orderBy(sql`${risks.currentScore} desc`, asc(risks.reference));
  const inScope = tx.select({ id: risks.id }).from(risks).where(scope);
  const changes = await tx
    .select({
      riskId: riskEvents.riskId,
      reference: risks.reference,
      kind: riskEvents.kind,
      occurredAt: riskEvents.occurredAt,
      details: riskEvents.details,
    })
    .from(riskEvents)
    .innerJoin(risks, eq(risks.id, riskEvents.riskId))
    .where(
      and(
        inArray(riskEvents.kind, ['escalated', 'de_escalated']),
        gte(riskEvents.occurredAt, from),
        lt(riskEvents.occurredAt, until),
        inArray(riskEvents.riskId, inScope),
      ),
    )
    .orderBy(asc(riskEvents.occurredAt), asc(riskEvents.id));
  const acceptances = await tx
    .select({
      riskId: riskAcceptances.riskId,
      reference: risks.reference,
      status: riskAcceptances.status,
      untilOn: riskAcceptances.untilOn,
      band: riskAcceptances.bandCode,
      decidedAt: riskAcceptances.decidedAt,
      lapsedAt: riskAcceptances.lapsedAt,
      lapsedReason: riskAcceptances.lapsedReason,
    })
    .from(riskAcceptances)
    .innerJoin(risks, eq(risks.id, riskAcceptances.riskId))
    .where(
      and(
        inArray(riskAcceptances.riskId, inScope),
        or(
          and(inArray(riskAcceptances.status, ['accepted', 'lapsed']), gte(riskAcceptances.decidedAt, from), lt(riskAcceptances.decidedAt, until)),
          and(isNotNull(riskAcceptances.lapsedAt), gte(riskAcceptances.lapsedAt, from), lt(riskAcceptances.lapsedAt, until)),
        ),
      ),
    )
    .orderBy(asc(risks.reference));
  // Closed in the month, once High or Extreme or before a committee
  // (quality review 4, R1, decision Q3): with the basis, never the reason.
  const closed = await tx
    .select({
      reference: risks.reference,
      title: risks.title,
      highestBand: risks.highestBand,
      currentBand: risks.currentBand,
      basis: risks.closeBasis,
      committeeId: risks.escalatedToCommitteeId,
      signedOff: sql<boolean>`${risks.closureRequestedAt} is not null`,
    })
    .from(risks)
    .where(
      and(
        eq(risks.status, 'closed'),
        gte(risks.closedAt, from),
        lt(risks.closedAt, until),
        or(inArray(risks.highestBand, ['high', 'extreme']), isNotNull(risks.escalatedToCommitteeId)),
        scope,
      ),
    )
    .orderBy(asc(risks.closedAt), asc(risks.reference));
  const seriousIds = serious.map((r) => r.id);
  const overdue = seriousIds.length
    ? await tx
        .select({
          reference: actions.reference,
          riskId: actions.riskId,
          dueOn: actions.dueOn,
          status: actions.status,
          strength: actions.strength,
        })
        .from(actions)
        .where(and(inArray(actions.riskId, seriousIds), inArray(actions.status, ['open', 'in_progress']), lt(actions.dueOn, untilDay)))
        .orderBy(asc(actions.dueOn), asc(actions.reference))
    : [];
  const referenceOf = new Map(serious.map((r) => [r.id, r.reference]));
  const committee = (d: Record<string, unknown> | null) => (typeof d?.committeeId === 'string' ? d.committeeId : null);
  const names = await namesOf(tx, {
    units: serious.map((r) => r.orgUnitId),
    categories: serious.map((r) => r.categoryId),
    committees: [...changes.map((c) => committee(c.details)), ...closed.map((c) => c.committeeId)],
  });
  return {
    month: input.month.slice(0, 7),
    unitId: input.unitId,
    seriousRisks: serious.map((r) => ({
      reference: r.reference,
      title: r.title,
      orgUnitId: r.orgUnitId,
      categoryId: r.categoryId,
      currentBand: r.currentBand,
      targetBand: r.targetBand,
      direction:
        r.before === null || r.currentScore === null
          ? ('new' as const)
          : r.currentScore > r.before
            ? ('up' as const)
            : r.currentScore < r.before
              ? ('down' as const)
              : ('same' as const),
      standing: standingOf(
        { currentBand: r.currentBand, targetBand: r.targetBand, treatment: r.treatment, acceptanceId: r.acceptanceId },
        r.toleranceBand as BandCode,
        r.openActions,
      ),
      review:
        !r.nextReviewOn ? null : r.nextReviewOn < untilDay ? ('overdue' as const) : r.nextReviewOn <= shiftDay(untilDay, r.reviewLead) ? ('due' as const) : null,
    })),
    escalated: changes
      .filter((c) => c.kind === 'escalated')
      .map((c) => ({ reference: c.reference, committeeId: committee(c.details), automatic: c.details?.automatic === true, band: c.details?.band ?? null })),
    deEscalated: changes
      .filter((c) => c.kind === 'de_escalated')
      .map((c) => ({ reference: c.reference, committeeId: committee(c.details), band: c.details?.band ?? null })),
    closed: closed.map((c) => ({
      reference: c.reference,
      title: c.title,
      highestBand: c.highestBand,
      currentBand: c.currentBand,
      basis: c.basis,
      committeeId: c.committeeId,
      signedOff: c.signedOff,
    })),
    acceptancesMade: acceptances
      .filter((a) => a.decidedAt && a.decidedAt >= from && a.decidedAt < until && a.status !== 'returned')
      .map((a) => ({ reference: a.reference, band: a.band, untilOn: a.untilOn })),
    acceptancesLapsed: acceptances
      .filter((a) => a.lapsedAt && a.lapsedAt >= from && a.lapsedAt < until)
      .map((a) => ({ reference: a.reference, band: a.band, reason: a.lapsedReason })),
    overdueActions: overdue.map((a) => ({
      reference: a.reference,
      riskReference: referenceOf.get(a.riskId!) ?? null,
      dueOn: a.dueOn,
      status: a.status,
      strength: a.strength,
    })),
    units: names.units,
    categories: names.categories,
    committees: names.committees,
  };
}
