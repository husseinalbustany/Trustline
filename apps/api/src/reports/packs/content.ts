import { sql } from 'drizzle-orm';
import type { Transaction } from '../../database/client.js';
import type { Localized } from '../../i18n/locales.js';
import { shiftDay, startOfDay } from '../../i18n/time-zones.js';
import type { AuthContext } from '../../identity/auth.service.js';
import { reachOf } from '../../identity/scope.js';
import { riskPackSection } from '../../risks/pack-section.js';
import { investigationsPackSection } from '../../investigations/pack-section.js';
import { investigationSettingsOf } from '../../investigations/investigations.service.js';
import { within } from '../../risks/visibility.js';
import { incidentBreakdown } from '../breakdowns.js';
import { firstDay } from '../reports.service.js';
import { judgedPairs } from '../training-measures.js';
import { actionsPackSection } from './actions-section.js';
import { monthsBetween, nextMonth } from '../snapshots.service.js';

/** The sections a pack may hold, in order; each with its own commentary. */
export const PACK_SECTIONS = ['measures', 'incidents', 'documents', 'risks', 'training', 'actions', 'investigations'] as const;
export type PackSection = (typeof PACK_SECTIONS)[number];

type Reach = 'all' | string[];
const reaches = (r: Reach, unitId: string | null) => r === 'all' || (unitId !== null && r.includes(unitId));

/** A month (`YYYY-MM-01`) this many months before. */
const monthsBefore = (month: string, n: number) => {
  const [y, m] = month.split('-').map(Number);
  const total = y * 12 + (m - 1) - n;
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, '0')}-01`;
};

/** The sections this preparer may put in a pack of this scope: never a figure they could not see. */
export function sectionsFor(auth: AuthContext, unitId: string | null): PackSection[] {
  const has = (m: string) => (auth.tenant.modules as string[]).includes(m);
  const out: PackSection[] = ['measures'];
  if (has('incidents') && reaches(reachOf(auth, ['incidents.view', 'incidents.triage']), unitId)) out.push('incidents');
  if (has('policies') && reaches(reachOf(auth, ['policies.manage', 'policies.view_all']), unitId)) out.push('documents');
  if (has('risks') && reaches(reachOf(auth, ['risks.view', 'risks.manage']), unitId)) out.push('risks');
  // Quality review 4, S1: who is trained, within the training module's reach.
  if (has('training') && reaches(reachOf(auth, ['training.view', 'training.manage']), unitId)) out.push('training');
  // Every source's actions, counts and references only: for whoever
  // manages actions over the scope, or reads its risk register.
  if (reaches(reachOf(auth, ['actions.manage']), unitId) || (has('risks') && reaches(reachOf(auth, ['risks.view', 'risks.manage']), unitId))) out.push('actions');
  // Investigations (docs/specs/investigations.md): reading them over the scope.
  if (has('investigations') && reaches(reachOf(auth, ['investigations.view', 'investigations.manage']), unitId)) out.push('investigations');
  return out;
}

/** A unit and everything beneath it, as a subquery of ids. */
const subtree = (unitId: string) => sql`(
  with recursive below (id) as (
    select o.id from org_units o where o.id = ${unitId}::uuid
    union
    select c.id from org_units c join below b on c.parent_id = b.id
  ) select id from below)`;

/**
 * A pack's figures for one month and scope, as the records and snapshots
 * stand now (docs/specs/reports-and-measures.md, "Committee packs"):
 *
 * - **measures:** each taken measure the preparer may see, the 12 months to
 *   the pack's, value against target, from the snapshots; no details (how
 *   reports arrived is in no pack, in any section);
 * - **incidents:** the month's reports by type and harm level; its serious
 *   and sentinel events by reference, category, unit, harm level, status,
 *   whether triaged on time, and closing deadline; those overdue at the
 *   month's end; the top categories over 12 months;
 * - **documents:** published, retired and due for review next month, by
 *   number, the title only of a document open to all staff; approval steps
 *   overdue at the month's end;
 * - **risks:** Hadi's section (`risks/pack-section.ts`), within the
 *   preparer's risk reach.
 *
 * No free text from records: references, categories, units, levels and
 * counts, and a document's or risk's title.
 */
export async function packContent(
  tx: Transaction,
  auth: AuthContext,
  input: { month: string; unitId: string | null; sections: PackSection[] },
  measures: (from: string, to: string) => Promise<MeasureSeries[]>,
) {
  const zone = auth.tenant.timeZone;
  const month = input.month;
  const untilDay = nextMonth(month);
  const from = startOfDay(month, zone);
  const until = startOfDay(untilDay, zone);
  const unit = input.unitId;
  const content: Record<string, unknown> = { month: month.slice(0, 7), unitId: unit, sections: input.sections };

  if (input.sections.includes('measures')) {
    const series = await measures(monthsBefore(month, 11).slice(0, 7), month.slice(0, 7));
    content.measures = series.map((m) => ({
      code: m.code,
      module: m.module,
      direction: m.direction,
      valueUnit: m.valueUnit,
      target: m.target,
      months: m.months.map((r) => ({ month: r.month, value: r.value, target: r.target, met: r.met, status: r.status, method: r.method })),
    }));
  }

  if (input.sections.includes('incidents')) {
    const breakdown = (by: 'type' | 'harm' | 'category', since: string) =>
      incidentBreakdown(tx, {
        by,
        from: since.slice(0, 7),
        to: month.slice(0, 7),
        unit,
        zone,
        from_: startOfDay(since, zone),
        until,
        currentMonth: untilDay.slice(0, 7),
      });
    const byType = await breakdown('type', month);
    const byHarm = await breakdown('harm', month);
    const top = await breakdown('category', monthsBefore(month, 11));
    const inUnit = unit ? sql`and i.org_unit_id in ${subtree(unit)}` : sql``;
    const { rows: serious } = await tx.execute<{
      reference: string;
      category_id: string;
      org_unit_id: string;
      harm_level: string;
      is_sentinel: boolean;
      status: string;
      triaged_on_time: boolean | null;
      close_due_at: Date | null;
    }>(sql`
      select i.reference, i.category_id, i.org_unit_id, i.harm_level::text as harm_level, i.is_sentinel, i.status::text as status,
        case when i.first_triaged_at is null then null
             else i.first_triaged_at <= coalesce(i.first_triage_due_at, i.triage_due_at, i.first_triaged_at) end as triaged_on_time,
        i.close_due_at
      from incidents i
      where i.reported_at >= ${from} and i.reported_at < ${until} ${inUnit}
        and (i.harm_level in ('severe', 'death') or i.is_sentinel)
        and i.status::text <> 'duplicate'
      order by i.reported_at, i.reference`);
    const { rows: overdue } = await tx.execute<{ reference: string; kind: 'triage' | 'closure'; due_at: Date }>(sql`
      select i.reference,
        case when i.status = 'new' then 'triage' else 'closure' end as kind,
        case when i.status = 'new' then i.triage_due_at else i.close_due_at end as due_at
      from incidents i
      where i.reported_at < ${until} ${inUnit}
        and ((i.status = 'new' and i.triage_due_at < ${until})
          or (i.status::text not in ('new', 'closed', 'rejected', 'duplicate') and i.close_due_at < ${until}))
      order by due_at, i.reference`);
    const categoryIds = [...new Set([...serious.map((s) => s.category_id), ...top.rows.map((r) => r.key)])];
    const unitIds = [...new Set(serious.map((s) => s.org_unit_id))];
    const names = async (table: 'incident_categories' | 'org_units', ids: string[]) => {
      if (ids.length === 0) return {};
      const { rows } = await tx.execute<{ id: string; name: Localized }>(
        sql`select id, name from ${sql.raw(table)} where id = any(${`{${ids.join(',')}}`}::uuid[])`,
      );
      return Object.fromEntries(rows.map((r) => [r.id, r.name]));
    };
    content.incidents = {
      reported: byType.total,
      // Beside the reports: those marked as duplicates of another, not counted in it.
      duplicates: byType.duplicates,
      byType: byType.rows.map((r) => ({ type: r.key, count: r.count })),
      byHarm: byHarm.rows.map((r) => ({ level: r.key, count: r.count })),
      serious: serious.map((s) => ({
        reference: s.reference,
        categoryId: s.category_id,
        orgUnitId: s.org_unit_id,
        harmLevel: s.harm_level,
        sentinel: s.is_sentinel,
        status: s.status,
        triagedOnTime: s.triaged_on_time,
        closeDueAt: s.close_due_at ? new Date(s.close_due_at).toISOString() : null,
      })),
      overdue: overdue.map((o) => ({ reference: o.reference, kind: o.kind, dueAt: new Date(o.due_at).toISOString() })),
      topCategories: top.rows.slice(0, 10).map((r) => ({ categoryId: r.key, count: r.count, share: r.share })),
      topCategoriesFrom: monthsBefore(month, 11).slice(0, 7),
      categories: await names('incident_categories', categoryIds),
      units: await names('org_units', unitIds),
    };
  }

  if (input.sections.includes('documents')) {
    const inUnit = unit ? sql`and d.owner_unit_id in ${subtree(unit)}` : sql``;
    // The title of a document open to all staff; a restricted one by number only.
    const title = sql`case when d.confidentiality = 'all_staff' then d.title else null end`;
    const { rows: published } = await tx.execute<{ number: string; version: number; title: Localized | null }>(sql`
      select d.number, v.version, ${title} as title from document_versions v join documents d on d.id = v.document_id
      where v.published_at >= ${from} and v.published_at < ${until} ${inUnit} order by d.number, v.version`);
    const { rows: retired } = await tx.execute<{ number: string; title: Localized | null }>(sql`
      select d.number, ${title} as title from documents d
      where d.retired_at >= ${from} and d.retired_at < ${until} ${inUnit} order by d.number`);
    const { rows: due } = await tx.execute<{ number: string; title: Localized | null; next_review_on: string }>(sql`
      select d.number, ${title} as title, d.next_review_on::text as next_review_on from documents d
      where d.status = 'active' and d.next_review_on >= ${untilDay}::date and d.next_review_on < ${nextMonth(untilDay)}::date ${inUnit}
      order by d.next_review_on, d.number`);
    const { rows: steps } = await tx.execute<{ n: number }>(sql`
      select count(*)::int as n from approval_run_steps s
      join approval_runs r on r.id = s.run_id and r.subject_type = 'document_version'
      join document_versions v on v.id = r.subject_id
      join documents d on d.id = v.document_id
      where s.status = 'pending' and s.due_at < ${until} ${inUnit}`);
    content.documents = {
      published: published.map((d) => ({ number: d.number, version: d.version, title: d.title })),
      retired: retired.map((d) => ({ number: d.number, title: d.title })),
      dueForReviewNextMonth: due.map((d) => ({ number: d.number, title: d.title, nextReviewOn: d.next_review_on })),
      approvalStepsOverdue: steps[0].n,
    };
  }

  if (input.sections.includes('risks')) {
    const reach = reachOf(auth, ['risks.view', 'risks.manage']);
    content.risks = await riskPackSection(tx, { month, zone, unitId: unit, reach });
    // Beside the risks section (quality review 4, S1): each risk before a
    // committee, and when that committee last reviewed it.
    content.beforeCommittees = await beforeCommittees(tx, { unitId: unit, reach, until });
  }

  if (input.sections.includes('actions')) {
    content.actions = await actionsPackSection(tx, { from, until, untilDay, unitId: unit, subtree });
  }

  if (input.sections.includes('training')) {
    content.training = await trainingSection(tx, { unitId: unit, untilDay, until });
  }

  if (input.sections.includes('investigations')) {
    const { sentinelDays } = await investigationSettingsOf(tx);
    content.investigations = await investigationsPackSection(tx, {
      month,
      zone,
      unitId: unit,
      reach: reachOf(auth, ['investigations.view', 'investigations.manage']),
      incidentReach: reachOf(auth, ['incidents.view', 'incidents.triage']),
      sentinelDays,
    });
  }
  return content;
}

/** The months of a measure, as the Reports API gives them. */
export type MeasureSeries = {
  code: string;
  module: string;
  direction: string;
  valueUnit: string;
  target: number | null;
  months: { month: string; value: number | null; target: number | null; met: boolean | null; status: string; method: string }[];
};

/** Under this, a cell is "fewer than 5" for a reader without incident rights. */
export const SMALL_CELL = 5;

type Cell = { count: number | null; share?: number | null; fewerThanFive?: true };

/**
 * A split's cells with the small ones hidden, and complementary hiding
 * (security review 24, H2): whenever one cell is hidden, so is at least one
 * other (the smallest still shown), so that no hidden cell follows from the
 * total minus the cells shown. Zeros are shown: a zero tells nothing of anyone.
 */
export function hideSmall<T extends Cell>(cells: T[], also: (c: T) => boolean = () => false, smallToo = true): T[] {
  const small = (c: T) => c.count !== null && c.count > 0 && ((smallToo && c.count < SMALL_CELL) || also(c));
  const hidden = new Set(cells.map((c, i) => (small(c) ? i : -1)).filter((i) => i >= 0));
  if (hidden.size === 1) {
    const next = cells
      .map((c, i) => ({ c, i }))
      .filter(({ c, i }) => !hidden.has(i) && c.count !== null && c.count > 0)
      .sort((x, y) => x.c.count! - y.c.count!)[0];
    if (next) hidden.add(next.i);
  }
  return cells.map((c, i) => (hidden.has(i) ? { ...c, count: null, ...('share' in c ? { share: null } : {}), fewerThanFive: true as const } : c));
}

/**
 * What a reader is told of a unit's pack's incident figures (security
 * reviews 16 and 24, decided): for a reader without `incidents.view` over
 * the unit, the small-cell rule wins over the list of serious events.
 *
 * - The serious and sentinel events become their count (`seriousCount`),
 *   itself "fewer than 5" under 5; the list goes.
 * - By harm level, by type and the top categories: cells under 5 are
 *   hidden, with complementary hiding (`hideSmall`).
 * - The reports of the month (`reported`): hidden under 5.
 *
 * Readers with `incidents.view` over the unit, and every reader of the
 * organization's pack, see the figures as taken.
 */
/**
 * The cells a reader is not told in packs of units beneath this one, the
 * same month (security review 24, M1): hidden here too, or the parent's
 * figure minus its other units' would give them back. Keys are
 * `byHarm:<level>`, `byType:<type>`, `topCategories:<id>`, `reported`,
 * `serious`.
 */
export function hiddenKeys(content: Record<string, unknown>): Set<string> {
  const i = content.incidents as Record<string, unknown> | undefined;
  const keys = new Set<string>();
  if (!i) return keys;
  for (const [split, key] of [['byHarm', 'level'], ['byType', 'type'], ['topCategories', 'categoryId']] as const) {
    for (const c of (i[split] as Record<string, unknown>[] | undefined) ?? []) if (c.fewerThanFive) keys.add(`${split}:${String(c[key])}`);
  }
  if (i.reportedFewerThanFive) keys.add('reported');
  if (i.seriousFewerThanFive) keys.add('serious');
  return keys;
}

export function incidentsAsRead(content: Record<string, unknown>, auth: AuthContext, unitId: string | null, below: Set<string> = new Set()) {
  const incidents = content.incidents as
    | {
        reported: number;
        duplicates?: number;
        byType: { type: string; count: number | null }[];
        byHarm: { level: string; count: number | null }[];
        serious: unknown[];
        topCategories: { categoryId: string; count: number | null; share: number | null }[];
      }
    | undefined;
  if (!incidents || reaches(reachOf(auth, ['incidents.view']), unitId)) return content;
  // The organization's pack is shown as taken, but for what packs beneath it hide.
  if (unitId === null && below.size === 0) return content;
  if (unitId === null) {
    // The organization's pack: its own figures stand; only what packs
    // beneath it hide is hidden here too, the list of serious events with
    // it when theirs is.
    const smallBelow = (n: number, key: string) => n > 0 && below.has(key);
    const { serious: list, ...others } = incidents;
    return {
      ...content,
      incidents: {
        ...(below.has('serious') ? others : { ...others, serious: list }),
        ...(below.has('serious') ? { seriousCount: null, seriousFewerThanFive: true } : {}),
        reported: smallBelow(incidents.reported, 'reported') ? null : incidents.reported,
        ...(smallBelow(incidents.reported, 'reported') ? { reportedFewerThanFive: true } : {}),
        byType: hideSmall(incidents.byType, (c) => below.has(`byType:${c.type}`), false),
        byHarm: hideSmall(incidents.byHarm, (c) => below.has(`byHarm:${c.level}`), false),
        topCategories: hideSmall(incidents.topCategories, (c) => below.has(`topCategories:${c.categoryId}`), false),
      },
    };
  }
  const { serious, ...rest } = incidents;
  const count = serious.length;
  const small = (n: number) => n > 0 && n < SMALL_CELL;
  const smallOr = (n: number, key: string) => small(n) || (n > 0 && below.has(key));
  return {
    ...content,
    incidents: {
      ...rest,
      reported: smallOr(incidents.reported, 'reported') ? null : incidents.reported,
      ...(smallOr(incidents.reported, 'reported') ? { reportedFewerThanFive: true } : {}),
      // Few enough to point at someone in a unit: hidden as the others are.
      ...(incidents.duplicates !== undefined && {
        duplicates: small(incidents.duplicates) ? null : incidents.duplicates,
        ...(small(incidents.duplicates) ? { duplicatesFewerThanFive: true } : {}),
      }),
      seriousCount: smallOr(count, 'serious') ? null : count,
      ...(smallOr(count, 'serious') ? { seriousFewerThanFive: true } : {}),
      byType: hideSmall(incidents.byType, (c) => below.has(`byType:${c.type}`), unitId !== null),
      byHarm: hideSmall(incidents.byHarm, (c) => below.has(`byHarm:${c.level}`), unitId !== null),
      topCategories: hideSmall(incidents.topCategories, (c) => below.has(`topCategories:${c.categoryId}`), unitId !== null),
    },
  };
}

/** `YYYY-MM` as the month's first day, and the months of the last year to it. */
export const packMonths = (month: string) => monthsBetween(monthsBefore(firstDay(month), 11), firstDay(month));

/**
 * The risks before a committee as the month ends, in the preparer's risk
 * reach (quality review 4, S1): reference, the committee, since when, and
 * the day that committee last reviewed the risk (none: never).
 */
async function beforeCommittees(tx: Transaction, input: { unitId: string | null; reach: Reach; until: Date }) {
  const inUnit = input.unitId ? sql`and r.org_unit_id in ${subtree(input.unitId)}` : sql``;
  const { rows } = await tx.execute<{ reference: string; committee_id: string; escalated_at: Date | null; last_reviewed_on: string | null; name: Localized }>(sql`
    select r.reference, r.escalated_to_committee_id as committee_id, r.escalated_at, c.name,
      (select max(v.reviewed_on)::text from risk_reviews v
        where v.risk_id = r.id and v.committee_id = r.escalated_to_committee_id) as last_reviewed_on
    from risks r join committees c on c.id = r.escalated_to_committee_id
    where r.status = 'open' and r.escalated_to_committee_id is not null
      and (r.escalated_at is null or r.escalated_at < ${input.until})
      and ${within(input.reach, sql`r.org_unit_id`)} ${inUnit}
    order by r.reference`);
  return {
    risks: rows.map((r) => ({
      reference: r.reference,
      committeeId: r.committee_id,
      escalatedAt: r.escalated_at ? new Date(r.escalated_at).toISOString() : null,
      lastReviewedOn: r.last_reviewed_on,
    })),
    committees: Object.fromEntries(rows.map((r) => [r.committee_id, r.name])),
  };
}

/**
 * Who is trained, as the month ends (quality review 4, S1), for the people
 * of the scope (their own unit), as `training.compliance` defines it
 * (`training-measures.ts`; quality review 5, T4): mandatory requirements
 * only, compliant when holding a record that counted on the month's last
 * day, from the history as it stood when the month ended (or now, for a
 * month not over):
 *
 * - per unit: the mandatory courses due or done (`due`), how many compliant
 *   (`completed`), the share, how many overdue or expired (`overdue`, with
 *   `expired` of them), and how many compliant expire within 60 days;
 * - the records that count and expire next month, by course.
 *
 * Counts only: no person is named.
 */
async function trainingSection(tx: Transaction, input: { unitId: string | null; untilDay: string; until: Date }) {
  const inUnit = input.unitId ? sql`and u.org_unit_id in ${subtree(input.unitId)}` : sql``;
  const now = new Date();
  const judged = judgedPairs({
    on: shiftDay(input.untilDay, -1),
    at: input.until < now ? input.until : now,
    where: input.unitId ? sql`u.org_unit_id in ${subtree(input.unitId)}` : undefined,
  });
  const { rows } = await tx.execute<{ unit_id: string | null; due: number; completed: number; overdue: number; expired: number; expiring: number }>(sql`
    with recursive ${judged}
    select s.unit as unit_id,
      (count(*) filter (where s.state <> 'not_yet_due'))::int as due,
      (count(*) filter (where s.state in ('compliant', 'expiring')))::int as completed,
      (count(*) filter (where s.state in ('overdue', 'expired')))::int as overdue,
      (count(*) filter (where s.state = 'expired'))::int as expired,
      (count(*) filter (where s.state = 'expiring'))::int as expiring
    from states s
    group by 1 order by 1`);
  const { rows: expiring } = await tx.execute<{ code: string; n: number }>(sql`
    select c.code, count(*)::int as n
    from training_records t join users u on u.id = t.user_id join training_courses c on c.id = t.course_id
    where t.expires_on >= ${input.untilDay}::date and t.expires_on < ${nextMonth(input.untilDay)}::date
      and u.status = 'active'
      and not exists (select from training_record_voids v where v.record_id = t.id) ${inUnit}
    group by c.code order by c.code`);
  const share = (n: number, of: number) => (of === 0 ? null : Math.round((n / of) * 1000) / 10);
  const total = rows.reduce(
    (a, r) => ({ due: a.due + r.due, completed: a.completed + r.completed, overdue: a.overdue + r.overdue, expired: a.expired + r.expired, expiring: a.expiring + r.expiring }),
    { due: 0, completed: 0, overdue: 0, expired: 0, expiring: 0 },
  );
  const unitIds = rows.map((r) => r.unit_id).filter((x): x is string => !!x);
  const { rows: names } = unitIds.length
    ? await tx.execute<{ id: string; name: Localized }>(sql`select id, name from org_units where id = any(${`{${unitIds.join(',')}}`}::uuid[])`)
    : { rows: [] as { id: string; name: Localized }[] };
  return {
    // The definition the figures follow, for whoever reads the frozen pack.
    definition: 'training.compliance',
    byUnit: rows
      .filter((r) => r.due > 0)
      .map((r) => ({ unitId: r.unit_id, due: r.due, completed: r.completed, share: share(r.completed, r.due), overdue: r.overdue, expired: r.expired, expiring: r.expiring })),
    total: { ...total, share: share(total.completed, total.due) },
    expiringNextMonth: expiring.map((e) => ({ code: e.code, count: e.n })),
    units: Object.fromEntries(names.map((n) => [n.id, n.name])),
  };
}

/**
 * What a reader is told of a pack's training section (security review 26,
 * item 5): a unit's row of fewer than 5 assignments due is hidden ("fewer
 * than 5") from a reader without `training.view` or `training.manage` over
 * that unit, with complementary hiding: whenever one row is hidden, so is
 * the smallest other one. The courses expiring next month, likewise for a
 * reader without training reach over the pack's scope.
 */
/**
 * The investigations section as a reader of an issued pack may see it: its
 * counts always; the references only with `investigations.view` or
 * `.manage` over the pack's scope, and the sentinel events' with
 * `incidents.view` too.
 */
export function investigationsAsRead(content: Record<string, unknown>, auth: AuthContext, unitId: string | null) {
  type Part = { count: number; list: unknown[] };
  const inv = content.investigations as { opened: Part; approved: Part & { onTime: number }; overdue: Part; sentinelWithoutApproved: Part } | undefined;
  if (!inv) return content;
  const reads = reaches(reachOf(auth, ['investigations.view', 'investigations.manage']), unitId);
  const seesIncidents = reads && reaches(reachOf(auth, ['incidents.view', 'incidents.triage']), unitId);
  if (reads && seesIncidents) return content;
  const bare = (p: Part) => ({ ...p, list: [], listHidden: true });
  return {
    ...content,
    investigations: {
      opened: reads ? inv.opened : bare(inv.opened),
      approved: reads ? inv.approved : bare(inv.approved),
      overdue: reads ? inv.overdue : bare(inv.overdue),
      sentinelWithoutApproved: bare(inv.sentinelWithoutApproved),
    },
  };
}

export function trainingAsRead(content: Record<string, unknown>, auth: AuthContext, unitId: string | null) {
  type Row = { unitId: string | null; due: number | null; completed: number | null; share: number | null; overdue: number | null; fewerThanFive?: true };
  const training = content.training as { byUnit: Row[]; expiringNextMonth: { code: string; count: number | null }[] } | undefined;
  if (!training) return content;
  const reach = reachOf(auth, ['training.view', 'training.manage']);
  const small = (r: Row) => r.due !== null && r.due > 0 && r.due < SMALL_CELL && !reaches(reach, r.unitId);
  const hidden = new Set(training.byUnit.map((r, i) => (small(r) ? i : -1)).filter((i) => i >= 0));
  if (hidden.size === 1) {
    const next = training.byUnit
      .map((r, i) => ({ r, i }))
      .filter(({ r, i }) => !hidden.has(i) && (r.due ?? 0) > 0 && !reaches(reach, r.unitId))
      .sort((x, y) => (x.r.due ?? 0) - (y.r.due ?? 0))[0];
    if (next) hidden.add(next.i);
  }
  const byUnit = training.byUnit.map((r, i) =>
    hidden.has(i) ? { unitId: r.unitId, due: null, completed: null, share: null, overdue: null, expired: null, expiring: null, fewerThanFive: true as const } : r,
  );
  const expiringNextMonth = reaches(reach, unitId) ? training.expiringNextMonth : hideSmall(training.expiringNextMonth);
  // The total too, when it is small, or when it would give back the one
  // row hidden with no other to hide beside it.
  const total = (content.training as { total: { due: number } }).total;
  const hideTotal = !reaches(reach, unitId) && ((total.due > 0 && total.due < SMALL_CELL) || hidden.size === 1);
  return {
    ...content,
    training: {
      ...training,
      byUnit,
      expiringNextMonth,
      total: hideTotal ? { due: null, completed: null, share: null, overdue: null, expired: null, expiring: null, fewerThanFive: true } : total,
    },
  };
}
