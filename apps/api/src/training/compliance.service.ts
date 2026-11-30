import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { eq, sql, type SQL } from 'drizzle-orm';
import type { Transaction } from '../database/client.js';
import { users } from '../database/schema.js';
import { TenantDb } from '../database/tenant-db.service.js';
import type { AuthContext } from '../identity/auth.service.js';
import { ProvisioningService } from '../identity/provisioning.service.js';
import { pickText, SUPPORTED_LOCALES, type Locale, type Localized } from '../i18n/locales.js';
import { dayOf } from '../i18n/time-zones.js';
import { csv, csvFileName } from '../policies/csv.js';
import { MEASURE_DEFINITIONS, metOf, tenthPercent } from '../reports/measures.js';
import { judgedPairs, trainingFigures, type TrainingState } from '../reports/training-measures.js';
import { COMPLIANCE_WORDS } from './compliance-wording.js';
import { readsAnyTraining, unitAndBeneath, unitWithin } from './visibility.js';

export type ComplianceBy = 'unit' | 'course' | 'job_role';
export type ComplianceFilters = { orgUnitId?: string; courseId?: string; jobRoleId?: string };
/** The people behind a figure: compliant ones, or one of the three that are not. */
export type ListedState = 'overdue' | 'expired' | 'expiring' | 'compliant';

const PEOPLE_MAX = 5_000;

type Row = { key: string | null; compliant: number; expiring: number; expired: number; overdue: number };

/**
 * Training compliance (docs/specs/training.md, "Compliance"; quality review
 * 5, T1), today, as `training.compliance` judges it
 * (`reports/training-measures.ts`): by unit (with the units beneath it), by
 * course or by job role; the people behind each figure; CSV of both.
 * Within the caller's reach: people whose training they read
 * (`training.view` or `training.manage` over their unit); a person with
 * no unit only with a grant for the whole organization.
 */
@Injectable()
export class TrainingComplianceService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly provisioning: ProvisioningService,
  ) {}

  private assertReader(auth: AuthContext) {
    if (!readsAnyTraining(auth)) throw new ForbiddenException({ code: 'missing_permission', permission: 'training.view' });
  }

  /** The people (`u`) and courses (`c`) asked about, within reach. */
  private where(auth: AuthContext, f: ComplianceFilters): SQL {
    return sql.join(
      [
        sql`(${unitWithin(auth, ['training.view', 'training.manage'], sql`u.org_unit_id`)})`,
        f.orgUnitId ? sql`u.org_unit_id in ${unitAndBeneath(f.orgUnitId)}` : undefined,
        f.courseId ? sql`c.id = ${f.courseId}::uuid` : undefined,
        f.jobRoleId
          ? sql`exists (select from user_job_roles j where j.user_id = u.id and j.job_role_id = ${f.jobRoleId}::uuid and j.until_at is null)`
          : undefined,
      ].filter((x): x is SQL => !!x),
      sql` and `,
    );
  }

  private today(auth: AuthContext) {
    return dayOf(new Date(), auth.tenant.timeZone);
  }

  /**
   * The figure, and its rows: for `unit`, each unit the caller reads (with
   * the units beneath it) and the whole organization when they read all
   * of it; for `course` and `job_role`, each course or job role held now
   * (people with none under `null`).
   */
  summary(auth: AuthContext, by: ComplianceBy, f: ComplianceFilters) {
    this.assertReader(auth);
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const on = this.today(auth);
      const at = new Date();
      const where = this.where(auth, f);
      const total = (await trainingFigures(tx, { units: null, on, at, where })).get('')!;
      let rows: Row[];
      if (by === 'unit') {
        const units = (await tx.execute<{ id: string }>(sql`select o.id from org_units o
          where o.active and ${unitWithin(auth, ['training.view', 'training.manage'], sql`o.id`)}
            ${f.orgUnitId ? sql`and o.id in ${unitAndBeneath(f.orgUnitId)}` : sql``}`)).rows.map((r) => r.id);
        const figures = await trainingFigures(tx, { units, on, at, where });
        rows = units.map((id) => ({ key: id, ...figures.get(id)! })).filter((r) => r.compliant + r.expired + r.overdue > 0);
      } else {
        const group = by === 'course' ? sql`s.course_id` : sql`j.job_role_id`;
        const join = by === 'job_role' ? sql`left join user_job_roles j on j.user_id = s.user_id and j.until_at is null` : sql``;
        rows = (
          await tx.execute<Row>(sql`with recursive ${judgedPairs({ on, at, where })}
            select ${group} as key,
              (count(*) filter (where s.state in ('compliant', 'expiring')))::int as compliant,
              (count(*) filter (where s.state = 'expiring'))::int as expiring,
              (count(*) filter (where s.state = 'expired'))::int as expired,
              (count(*) filter (where s.state = 'overdue'))::int as overdue
            from states s ${join}
            group by 1`)
        ).rows.filter((r) => r.compliant + r.expired + r.overdue > 0);
      }
      const def = MEASURE_DEFINITIONS['training.compliance'];
      const value = tenthPercent(total.compliant, total.counted);
      return {
        today: on,
        by,
        // The measure as it stands today, against its target.
        measure: { value, numerator: total.compliant, denominator: total.counted, target: def.target, met: metOf(def.direction, value, def.target) },
        total: { ...total, share: value },
        rows: rows
          .map((r) => {
            const counted = r.compliant + r.expired + r.overdue;
            return { key: r.key, counted, compliant: r.compliant, share: tenthPercent(r.compliant, counted), overdue: r.overdue, expired: r.expired, expiring: r.expiring };
          })
          .sort((x, y) => (x.share ?? 101) - (y.share ?? 101)),
        ...(await this.names(tx, by, rows.map((r) => r.key))),
      };
    });
  }

  /** The people behind a figure, with their course, unit and the day that matters. */
  people(auth: AuthContext, state: ListedState, f: ComplianceFilters) {
    this.assertReader(auth);
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const on = this.today(auth);
      const items = await this.peopleRows(tx, auth, on, state, f);
      return { today: on, state, items: items.slice(0, PEOPLE_MAX), total: items.length, truncated: items.length > PEOPLE_MAX };
    });
  }

  private async peopleRows(tx: Transaction, auth: AuthContext, on: string, state: ListedState, f: ComplianceFilters) {
    const states: TrainingState[] = state === 'compliant' ? ['compliant', 'expiring'] : [state];
    const { rows } = await tx.execute<{
      user_id: string;
      name: Localized;
      employee_number: string | null;
      unit: string | null;
      course_id: string;
      code: string;
      course_name: Localized;
      state: TrainingState;
      due_on: string | null;
      counts_until: string | null;
    }>(sql`with recursive ${judgedPairs({ on, at: new Date(), where: this.where(auth, f) })}
      select s.user_id, u.name, u.employee_number, s.unit, s.course_id, c.code, c.name as course_name, s.state,
        s.due_on::text as due_on, s.counts_until::text as counts_until
      from states s join users u on u.id = s.user_id join training_courses c on c.id = s.course_id
      where s.state in (${sql.join(states.map((x) => sql`${x}`), sql`, `)})
      order by s.due_on asc nulls last, c.code, u.email`);
    return rows.map((r) => ({
      person: { id: r.user_id, name: r.name, employeeNumber: r.employee_number, orgUnitId: r.unit },
      course: { id: r.course_id, code: r.code, name: r.course_name },
      state: r.state,
      dueOn: r.due_on,
      validUntil: r.counts_until,
    }));
  }

  private async names(tx: Transaction, by: ComplianceBy, keys: (string | null)[]) {
    const ids = keys.filter((k): k is string => !!k);
    if (ids.length === 0) return { names: {} as Record<string, Localized> };
    const list = sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `);
    const table = by === 'unit' ? sql`org_units` : by === 'course' ? sql`training_courses` : sql`job_roles`;
    const { rows } = await tx.execute<{ id: string; name: Localized; code: string | null }>(
      sql`select id, name, ${by === 'unit' ? sql`null` : sql`code`} as code from ${table} where id in (${list})`,
    );
    return { names: Object.fromEntries(rows.map((r) => [r.id, r.code ? { ...r.name, code: r.code } : r.name])) as Record<string, Localized> };
  }

  /** The file's language: the one asked for (one of the client's), the person's, or the client's. */
  private async locale(tx: Transaction, auth: AuthContext, asked?: string): Promise<Locale> {
    const ours = (l: string | null | undefined): l is Locale =>
      !!l && auth.tenant.locales.includes(l) && (SUPPORTED_LOCALES as readonly string[]).includes(l);
    if (asked) {
      if (!ours(asked)) throw new BadRequestException({ code: 'language_mismatch' });
      return asked;
    }
    const [me] = await tx.select({ locale: users.preferredLocale }).from(users).where(eq(users.id, auth.user.id));
    if (ours(me?.locale)) return me.locale;
    return ours(auth.tenant.defaultLocale) ? auth.tenant.defaultLocale : 'en';
  }

  /** A view as a CSV file, in a language of the client's. Audited, with what it was of, never who. */
  async exportCsv(
    auth: AuthContext,
    input: ComplianceFilters & { view: 'summary'; by: ComplianceBy; locale?: string } | ComplianceFilters & { view: 'people'; state: ListedState; locale?: string },
  ) {
    this.assertReader(auth);
    const summary = input.view === 'summary' ? await this.summary(auth, input.by, input) : null;
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const locale = await this.locale(tx, auth, input.locale);
      const w = COMPLIANCE_WORDS[locale];
      const pick = (t: Localized | null | undefined) => (t ? pickText(t, locale, auth.tenant.defaultLocale) : null);
      const on = this.today(auth);
      let body: string;
      let rows: number;
      if (summary) {
        const label = (key: string | null) => {
          if (key === null) return input.view === 'summary' && input.by === 'job_role' ? w.noJobRole : w.organization;
          const n = summary.names[key] as (Localized & { code?: string }) | undefined;
          return n?.code ? `${n.code} ${pick(n) ?? ''}`.trim() : pick(n);
        };
        body = csv(
          [w.by[summary.by], w.counted, w.compliant, w.share, w.overdue, w.expired, w.expiring],
          summary.rows.map((r) => [label(r.key), r.counted, r.compliant, r.share, r.overdue, r.expired, r.expiring]),
        );
        rows = summary.rows.length;
      } else {
        const items = await this.peopleRows(tx, auth, on, (input as { state: ListedState }).state, input);
        const units = await this.names(tx, 'unit', items.map((i) => i.person.orgUnitId));
        body = csv(
          [w.person, w.employeeNumber, w.unit, w.course, w.state, w.dueOn, w.countsUntil],
          items.map((i) => [
            pick(i.person.name),
            i.person.employeeNumber,
            i.person.orgUnitId ? pick(units.names[i.person.orgUnitId]) : null,
            `${i.course.code} ${pick(i.course.name) ?? ''}`.trim(),
            w.states[i.state === 'not_yet_due' ? 'overdue' : i.state],
            i.dueOn,
            i.validUntil,
          ]),
        );
        rows = items.length;
      }
      await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'training_compliance_exported', 'tenant', auth.tenant.id, {
        view: input.view,
        ...(input.view === 'summary' ? { groupedBy: input.by } : { state: input.state }),
        orgUnitId: input.orgUnitId ?? null,
        courseId: input.courseId ?? null,
        jobRoleId: input.jobRoleId ?? null,
        locale,
        rows,
      });
      return { body, fileName: csvFileName(input.view === 'summary' ? `training-compliance-by-${input.by.replace('_', '-')}` : `training-${input.state}`, on) };
    });
  }
}
