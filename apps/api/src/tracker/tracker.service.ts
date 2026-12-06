import { createHash } from 'node:crypto';
import { actionPdfHtml, type PrintedAction } from '../actions/action-pdf.js';
import { PdfRenderer } from '../policies/pdf/renderer.js';
import { ComplianceService } from '../compliance/compliance.service.js';
import { BadRequestException, ForbiddenException, Injectable, NotFoundException, type OnModuleInit } from '@nestjs/common';
import { and, asc, count, eq, ilike, inArray, ne, or, sql, type SQL } from 'drizzle-orm';
import { ActionAccess, reachesOf, type Readable } from '../actions/access.service.js';
import { actionColumns, ActionsService, isCheckOverdue, sourceIdOf, type ActionCaller, type ActionRow } from '../actions/actions.service.js';
import type { CompleteActionInput, CorrectActionInput, CreateActionInput, UpdateActionInput, VerifyActionInput } from '../actions/input.js';
import { standaloneRecord, type ActionSourceType } from '../actions/sources.js';
import type { Transaction } from '../database/client.js';
import { actions, committeeMeetings, committees, incidents, investigations, risks, users } from '../database/schema.js';
import { committeeFields, rolesHeld, standingOf } from '../committees/access.js';
import { InvestigationsService } from '../investigations/investigations.service.js';
import { TenantDb } from '../database/tenant-db.service.js';
import { AccessService } from '../identity/access.service.js';
import type { AuthContext } from '../identity/auth.service.js';
import { ProvisioningService } from '../identity/provisioning.service.js';
import { covers, reachOf } from '../identity/scope.js';
import { pickText, SUPPORTED_LOCALES, type Locale, type Localized } from '../i18n/locales.js';
import { dayOf, shiftDay } from '../i18n/time-zones.js';
import { seenInFull } from '../incidents/visibility.js';
import { csv, csvFileName } from '../policies/csv.js';
import { riskViewerOf, visible as riskVisible } from '../risks/visibility.js';
import { TRACKER_WORDS } from './wording.js';

export const DUE_SOON_DAYS = 7;
export const EXPORT_MAX_ROWS = 50_000;

export type TrackerFilters = {
  view?: 'mine' | 'unit' | 'all';
  source?: ActionSourceType;
  status?: 'open' | 'in_progress' | 'completed' | 'verified' | 'cancelled';
  state?: 'overdue' | 'due_soon' | 'awaiting_check' | 'check_required' | 'check_overdue';
  effectiveness?: 'effective' | 'not_effective';
  ownerId?: string;
  orgUnitId?: string;
  strength?: 'stronger' | 'intermediate' | 'weaker';
  dueMoved?: boolean;
  q?: string;
  /** One action by its reference, `ACT-2026-00031`, in any case (the command palette). */
  reference?: string;
  /** A committee's actions, of every meeting of it (quality review 6, C4). */
  committeeId?: string;
};

const OPEN = ['open', 'in_progress'] as const;

const below = (unitId: string) => sql`(
  with recursive below (id) as (
    select o.id from org_units o where o.id = ${unitId}::uuid
    union
    select c.id from org_units c join below b on c.parent_id = b.id
  ) select id from below)`;

/**
 * The actions module's tracker (docs/specs/actions.md, "The actions
 * module"): every action of every source the client has the module of, in
 * one list, with its filters, counts, CSV, an action's page and its
 * changes; and standalone actions, improvement ideas tied to no record.
 *
 * - **Who reads an action here:** its owner while it is in hand (open, in
 *   progress or completed); whoever holds `actions.manage` over its unit
 *   (an action of the whole organization: a grant for the whole
 *   organization); and whoever reads its source in its own module (a risk's
 *   readers, those who see an incident in full).
 * - **Who manages it:** its source's managers and owner, as the source's
 *   module says (the engine's registered rules); a standalone action's,
 *   `actions.manage` over its unit.
 */
@Injectable()
export class ActionTrackerService implements OnModuleInit {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly engine: ActionsService,
    private readonly access: ActionAccess,
    private readonly holders: AccessService,
    private readonly provisioning: ProvisioningService,
    private readonly investigations: InvestigationsService,
    private readonly renderer: PdfRenderer,
    private readonly compliance: ComplianceService,
  ) {}

  /** The actions module's own source: a standalone action, managed over its unit. */
  onModuleInit() {
    this.engine.register('standalone', {
      module: 'actions',
      // Read by the action's own id (`sourceIdOf`): its unit is the action's.
      record: async (tx, actionId) => {
        const [a] = await tx.select({ orgUnitId: actions.orgUnitId }).from(actions).where(eq(actions.id, actionId));
        return a ? standaloneRecord(a.orgUnitId) : null;
      },
      managersOf: async (tx, record) => [...(await this.holders.holders(tx, ['actions.manage'], [record.orgUnitId])).of('actions.manage', [record.orgUnitId])],
    });
  }

  /** The sources whose module the client has: the others' actions are left alone. */
  private sourcesOn(auth: AuthContext): ActionSourceType[] {
    return this.engine
      .registered()
      .filter(([, rules]) => rules.module === 'core' || (auth.tenant.modules as string[]).includes(rules.module))
      .map(([type]) => type);
  }

  /** What the caller reads, as a condition on `actions`: also the calendar's rule (calendar contract). */
  reachOf(tx: Transaction, auth: AuthContext) {
    return this.reach(tx, auth);
  }

  private async reach(tx: Transaction, auth: AuthContext): Promise<SQL> {
    const sources = this.sourcesOn(auth);
    if (sources.length === 0) return sql`false`;
    // `actions.manage` reaches the tracker's actions only with the actions module.
    const manage = (auth.tenant.modules as string[]).includes('actions') ? reachOf(auth, ['actions.manage']) : [];
    const parts: SQL[] = [
      and(eq(actions.ownerId, auth.user.id), inArray(actions.status, ['open', 'in_progress', 'completed']))!,
    ];
    if (manage === 'all') parts.push(sql`true`);
    else if (manage.length > 0) parts.push(inArray(actions.orgUnitId, manage));
    if (sources.includes('risk')) {
      const viewer = await riskViewerOf(tx, auth);
      parts.push(sql`(${actions.sourceType} = 'risk' and exists (select from ${risks} where ${risks.id} = ${actions.riskId} and ${riskVisible(viewer)}))`);
    }
    if (sources.includes('incident')) {
      parts.push(sql`(${actions.sourceType} = 'incident' and exists (select from ${incidents} where ${incidents.id} = ${actions.incidentId} and ${seenInFull(auth)}))`);
    }
    // A control check occurrence's remediation: for whoever reads the check,
    // as the compliance module says (A5: its rule, never its tables).
    if (sources.includes('control_check')) {
      parts.push(sql`(${actions.sourceType} = 'control_check' and ${this.compliance.readsOccurrence(auth, actions.controlCheckOccurrenceId)})`);
    }
    // A committee's actions: for those who read the committee, its members
    // and chairs included, as the committees module's own rule says.
    if (sources.includes('committee')) {
      const held = await rolesHeld(tx, auth.user.id);
      const readable = (await tx.select(committeeFields).from(committees))
        .filter((c) => standingOf(auth, c, held).reads)
        .map((c) => c.id);
      if (readable.length > 0) {
        parts.push(sql`(${actions.sourceType} = 'committee' and exists (select from ${committeeMeetings}
          where ${committeeMeetings.id} = ${actions.committeeMeetingId}
            and ${inArray(committeeMeetings.committeeId, readable)}))`);
      }
    }
    // An investigation's: for its team and its readers, as the
    // investigations module says.
    if (sources.includes('investigation')) {
      parts.push(sql`(${actions.sourceType} = 'investigation' and exists (select from ${investigations}
        where ${investigations.id} = ${actions.investigationId} and ${this.investigations.readerCondition(auth)}))`);
    }
    return and(inArray(actions.sourceType, sources), or(...parts))!;
  }

  private filters(auth: AuthContext, f: TrackerFilters, today: string, view: boolean): SQL | undefined {
    const myUnit = auth.user.orgUnitId;
    return and(
      view && f.view === 'mine' ? eq(actions.ownerId, auth.user.id) : undefined,
      view && f.view === 'unit' ? (myUnit ? sql`${actions.orgUnitId} in ${below(myUnit)}` : sql`false`) : undefined,
      f.source ? eq(actions.sourceType, f.source) : undefined,
      f.status ? eq(actions.status, f.status) : undefined,
      f.state === 'overdue' ? and(inArray(actions.status, [...OPEN]), sql`${actions.dueOn} < ${today}::date`) : undefined,
      f.state === 'due_soon'
        ? and(inArray(actions.status, [...OPEN]), sql`${actions.dueOn} between ${today}::date and ${shiftDay(today, DUE_SOON_DAYS)}::date`)
        : undefined,
      f.state === 'awaiting_check' ? eq(actions.status, 'completed') : undefined,
      // Completed, and its effectiveness check is required (actions.md, "Settings").
      f.state === 'check_required' ? and(eq(actions.status, 'completed'), eq(actions.checkRequired, true)) : undefined,
      // Completed, its check past its due day (quality review 6, A1).
      f.state === 'check_overdue' ? and(eq(actions.status, 'completed'), sql`${actions.checkDueOn} < ${today}::date`) : undefined,
      f.effectiveness ? eq(actions.effectiveness, f.effectiveness) : undefined,
      f.ownerId ? eq(actions.ownerId, f.ownerId) : undefined,
      f.orgUnitId ? sql`${actions.orgUnitId} in ${below(f.orgUnitId)}` : undefined,
      f.strength ? eq(actions.strength, f.strength) : undefined,
      f.dueMoved ? ne(actions.dueOn, actions.originalDueOn) : undefined,
      f.reference ? eq(actions.reference, f.reference.toUpperCase()) : undefined,
      f.committeeId
        ? and(eq(actions.sourceType, 'committee'), sql`exists (select from committee_meetings m where m.id = ${actions.committeeMeetingId} and m.committee_id = ${f.committeeId}::uuid)`)
        : undefined,
      f.q
        ? or(
            ilike(actions.reference, `%${f.q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`),
            sql`exists (select from jsonb_each_text(${actions.title}) t where t.value ilike ${`%${f.q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`})`,
          )
        : undefined,
    );
  }

  private today(auth: AuthContext) {
    return dayOf(new Date(), auth.tenant.timeZone);
  }

  /** Each action's source, by type and id: its reference, as the list shows it. */
  private async sourcesOf(tx: Transaction, rows: ActionRow[]) {
    const out = new Map<string, { type: ActionSourceType; id: string; reference: string; path: string | null } | null>();
    const byType = new Map<ActionSourceType, ActionRow[]>();
    for (const r of rows) byType.set(r.sourceType, [...(byType.get(r.sourceType) ?? []), r]);
    for (const [type, list] of byType) {
      if (type === 'standalone') {
        for (const r of list) out.set(r.id, null);
        continue;
      }
      const rules = this.engine.rulesOf(type);
      const seen = new Map<string, { reference: string; path: string | null }>();
      for (const r of list) {
        const id = sourceIdOf(r);
        if (!seen.has(id)) {
          const record = await rules.record(tx, id);
          seen.set(id, { reference: record?.reference ?? '', path: record?.path ?? null });
        }
        out.set(r.id, { type, id, ...seen.get(id)! });
      }
    }
    return out;
  }

  private item(a: ActionRow, source: { type: ActionSourceType; id: string; reference: string; path: string | null } | null | undefined, today: string) {
    return {
      id: a.id,
      reference: a.reference,
      sourceType: a.sourceType,
      source: source ?? null,
      title: a.title,
      ownerId: a.ownerId,
      orgUnitId: a.orgUnitId,
      dueOn: a.dueOn,
      originalDueOn: a.originalDueOn,
      dueMoved: a.dueOn !== a.originalDueOn,
      strength: a.strength,
      hierarchy: a.hierarchy,
      status: a.status,
      effectiveness: a.effectiveness,
      overdue: (OPEN as readonly string[]).includes(a.status) && a.dueOn < today,
      awaitingCheck: a.status === 'completed',
      checkRequired: a.checkRequired,
      checkDueOn: a.checkDueOn,
      checkOverdue: isCheckOverdue(a, today),
      revision: a.revision,
    };
  }

  /** `GET /actions`: the actions the caller reads, under the filters, overdue first. */
  list(auth: AuthContext, f: TrackerFilters & { page: number; pageSize: number }) {
    // Without the actions module, only one's own actions: the full tracker is the module's.
    if (!(auth.tenant.modules as string[]).includes('actions') && f.view !== 'mine') throw new NotFoundException();
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const today = this.today(auth);
      const where = and(await this.reach(tx, auth), this.filters(auth, f, today, true));
      const [{ total }] = await tx.select({ total: count() }).from(actions).where(where);
      const rows = await tx
        .select(actionColumns)
        .from(actions)
        .where(where)
        .orderBy(
          sql`case when ${actions.status} in ('open', 'in_progress') and ${actions.dueOn} < ${today}::date then 0 else 1 end`,
          asc(actions.dueOn),
          asc(actions.reference),
        )
        .limit(f.pageSize)
        .offset((f.page - 1) * f.pageSize);
      const sources = await this.sourcesOf(tx, rows);
      return {
        items: rows.map((r) => this.item(r, sources.get(r.id), today)),
        total,
        page: f.page,
        pageSize: f.pageSize,
        ...(await this.access.names(tx, rows.map((r) => r.ownerId), rows.map((r) => r.orgUnitId))),
      };
    });
  }

  /**
   * `GET /actions/mine/counts`: the caller's own open actions (open or in
   * progress), of every source whose module the client has, whatever the
   * actions module: how many, overdue, due within 7 days.
   */
  mineCounts(auth: AuthContext) {
    return this.tenantDb.withTenant(auth.tenant.id, (tx) => this.mineCountsIn(tx, auth));
  }

  /** The same, in the caller's transaction (the sidebar's counts, `GET /me/waiting`). */
  async mineCountsIn(tx: Transaction, auth: AuthContext) {
    const today = this.today(auth);
    const sources = this.sourcesOn(auth);
    if (sources.length === 0) return { open: 0, overdue: 0, dueSoon: 0 };
    const [row] = await tx
      .select({
        open: sql<number>`count(*)::int`,
        overdue: sql<number>`(count(*) filter (where ${actions.dueOn} < ${today}::date))::int`,
        dueSoon: sql<number>`(count(*) filter (where ${actions.dueOn} between ${today}::date and ${shiftDay(today, DUE_SOON_DAYS)}::date))::int`,
      })
      .from(actions)
      .where(and(eq(actions.ownerId, auth.user.id), inArray(actions.status, [...OPEN]), inArray(actions.sourceType, sources)));
    return { open: Number(row.open), overdue: Number(row.overdue), dueSoon: Number(row.dueSoon) };
  }

  /**
   * For the morning digest's "Actions due" (quality review 8, B2): the
   * caller's own open actions (open or in progress) of every source whose
   * module the client has, due within 7 days or past, soonest first; with
   * or without the actions or risks module.
   */
  actionsDigestFor(auth: AuthContext) {
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const today = this.today(auth);
      const sources = this.sourcesOn(auth);
      if (sources.length === 0) return [];
      const rows = await tx
        .select({ id: actions.id, reference: actions.reference, dueOn: actions.dueOn })
        .from(actions)
        .where(
          and(
            eq(actions.ownerId, auth.user.id),
            inArray(actions.status, [...OPEN]),
            inArray(actions.sourceType, sources),
            sql`${actions.dueOn} <= ${shiftDay(today, DUE_SOON_DAYS)}::date`,
          ),
        )
        .orderBy(asc(actions.dueOn), asc(actions.reference))
        .limit(200);
      return rows.map((r) => ({ id: r.id, reference: r.reference, overdue: r.dueOn < today }));
    });
  }

  /**
   * For the morning digest: the effectiveness checks waiting on the
   * caller (`action_check_*` reminders, as `checksIn`), by reference, check
   * day first.
   */
  checksDigestFor(auth: AuthContext) {
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const today = this.today(auth);
      const rows = await this.engine.checksAwaiting(tx, auth.user.id, this.sourcesOn(auth), await this.reach(tx, auth));
      return rows.map((r) => ({ id: r.id, reference: r.reference, overdue: r.checkDueOn !== null && r.checkDueOn < today }));
    });
  }

  /**
   * The effectiveness checks waiting on the caller, of the sources whose
   * module the client has: how many, and how many past their check day.
   */
  async checksIn(tx: Transaction, auth: AuthContext) {
    const today = this.today(auth);
    const rows = await this.engine.checksAwaiting(tx, auth.user.id, this.sourcesOn(auth), await this.reach(tx, auth));
    return { due: rows.length, overdue: rows.filter((r) => r.checkDueOn !== null && r.checkDueOn < today).length };
  }

  /** `GET /actions/counts`: how many open per tab (`views`), how many in all (`totals`, as the list shows), and per state over everything the caller reads. */
  counts(auth: AuthContext, f: TrackerFilters) {
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const today = this.today(auth);
      const reach = await this.reach(tx, auth);
      const base = and(reach, this.filters(auth, { ...f, view: undefined }, today, false));
      const myUnit = auth.user.orgUnitId;
      const open = sql`${actions.status} in ('open', 'in_progress')`;
      const [row] = await tx
        .select({
          mine: sql<number>`(count(*) filter (where ${open} and ${actions.ownerId} = ${auth.user.id}))::int`,
          unit: myUnit ? sql<number>`(count(*) filter (where ${open} and ${actions.orgUnitId} in ${below(myUnit)}))::int` : sql<number>`0`,
          all: sql<number>`(count(*) filter (where ${open}))::int`,
          overdue: sql<number>`(count(*) filter (where ${open} and ${actions.dueOn} < ${today}::date))::int`,
          dueSoon: sql<number>`(count(*) filter (where ${open} and ${actions.dueOn} between ${today}::date and ${shiftDay(today, DUE_SOON_DAYS)}::date))::int`,
          awaitingCheck: sql<number>`(count(*) filter (where ${actions.status} = 'completed'))::int`,
          mineTotal: sql<number>`(count(*) filter (where ${actions.ownerId} = ${auth.user.id}))::int`,
          unitTotal: myUnit ? sql<number>`(count(*) filter (where ${actions.orgUnitId} in ${below(myUnit)}))::int` : sql<number>`0`,
          allTotal: sql<number>`count(*)::int`,
          checkRequired: sql<number>`(count(*) filter (where ${actions.status} = 'completed' and ${actions.checkRequired}))::int`,
          checkOverdue: sql<number>`(count(*) filter (where ${actions.status} = 'completed' and ${actions.checkDueOn} < ${today}::date))::int`,
          notEffective: sql<number>`(count(*) filter (where ${actions.effectiveness} = 'not_effective'))::int`,
        })
        .from(actions)
        .where(base);
      return {
        views: { mine: Number(row.mine), unit: Number(row.unit), all: Number(row.all) },
        // Every status, as the list shows them; `views` counts open ones only.
        totals: { mine: Number(row.mineTotal), unit: Number(row.unitTotal), all: Number(row.allTotal) },
        states: { overdue: Number(row.overdue), due_soon: Number(row.dueSoon), awaiting_check: Number(row.awaitingCheck), check_required: Number(row.checkRequired), check_overdue: Number(row.checkOverdue) },
        // Found not to work (the `effectiveness=not_effective` filter).
        effectiveness: { not_effective: Number(row.notEffective) },
      };
    });
  }

  /** `GET /actions/export`: the list as a CSV file, in a language of the client's; audited, never the search text. */
  exportCsv(auth: AuthContext, f: TrackerFilters & { locale?: string }) {
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const today = this.today(auth);
      const locale = await this.locale(tx, auth, f.locale);
      const w = TRACKER_WORDS[locale];
      const where = and(await this.reach(tx, auth), this.filters(auth, f, today, true));
      const rows = await tx
        .select(actionColumns)
        .from(actions)
        .where(where)
        .orderBy(asc(actions.dueOn), asc(actions.reference))
        .limit(EXPORT_MAX_ROWS);
      const sources = await this.sourcesOf(tx, rows);
      const names = await this.access.names(tx, rows.flatMap((r) => [r.ownerId, r.verifiedBy]), rows.map((r) => r.orgUnitId));
      const pick = (t: Localized | null | undefined) => (t ? pickText(t, locale, auth.tenant.defaultLocale) : null);
      const zoned = (at: Date | null) => (at ? dayOf(at, auth.tenant.timeZone) : null);
      const body = csv(
        [
          w.reference,
          w.title,
          w.source,
          w.sourceReference,
          w.owner,
          w.unit,
          w.dueOn,
          w.originalDueOn,
          w.strength,
          w.status,
          w.overdue,
          w.completedAt,
          w.completionNote,
          w.evidenceReference,
          w.checkRequired,
          w.checkDueOn,
          w.effectiveness,
          w.checkedBy,
          w.checkedOn,
        ],
        rows.map((r) => {
          const s = sources.get(r.id);
          return [
            r.reference,
            pick(r.title),
            w.sources[r.sourceType],
            s?.reference ?? null,
            pick(names.people[r.ownerId]),
            r.orgUnitId ? pick(names.units[r.orgUnitId]) : w.wholeOrganization,
            r.dueOn,
            r.originalDueOn,
            w.strengths[r.strength],
            w.statuses[r.status],
            (OPEN as readonly string[]).includes(r.status) && r.dueOn < today ? w.yes : w.no,
            zoned(r.completedAt),
            r.completionNote,
            r.evidenceReference,
            r.checkRequired ? w.yes : w.no,
            r.checkDueOn,
            r.effectiveness ? w.effectivenesses[r.effectiveness] : null,
            r.verifiedBy ? pick(names.people[r.verifiedBy]) : null,
            zoned(r.verifiedAt),
          ];
        }),
      );
      const { q, locale: _l, ...rest } = f;
      await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'actions_exported', 'tenant', auth.tenant.id, {
        filters: { ...rest, ...(q ? { search: { used: true, length: q.length } } : {}) },
        locale,
        rows: rows.length,
      });
      return { body, fileName: csvFileName('actions', today) };
    });
  }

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

  /** Whether the caller reads this action in the tracker. */
  readable(auth: AuthContext): Readable {
    return async (tx, action) => {
      const [found] = await tx
        .select({ id: actions.id })
        .from(actions)
        .where(and(eq(actions.id, action.id), await this.reach(tx, auth)));
      return !!found;
    };
  }

  /** `POST /actions`: a standalone action, for `actions.manage` over its unit. */
  create(auth: AuthContext, input: Omit<CreateActionInput, 'revision' | 'orgUnitId'> & { orgUnitId: string | null }) {
    if (!covers(auth, 'actions.manage', input.orgUnitId)) throw new ForbiddenException({ code: 'missing_permission', permission: 'actions.manage' });
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const caller: ActionCaller = {
        tenant: auth.tenant,
        userId: auth.user.id,
        manages: true,
        ownsSource: false,
        suspended: auth.tenant.subscription.status === 'suspended',
        reaches: reachesOf(auth),
      };
      return this.access.createIn(tx, auth, { type: 'standalone', record: standaloneRecord(input.orgUnitId) }, caller, input);
    });
  }

  detail(auth: AuthContext, id: string) {
    return this.access.detail(auth, id, this.readable(auth));
  }

  /**
   * One action printed (quality review 6, A6): for whoever reads it, as
   * `GET /actions/:id`, in one of the client's languages (400
   * `language_mismatch` otherwise), with the hospital's name and who printed
   * it. Corrected text only, never the text a correction replaced. Audited
   * (`action_printed`).
   */
  async pdf(auth: AuthContext, id: string, input: { locale?: string }, ip: string | null) {
    const locale = (input.locale ?? auth.tenant.defaultLocale) as Locale;
    if (!auth.tenant.locales.includes(locale)) throw new BadRequestException({ code: 'language_mismatch', field: 'locale' });
    const action = (await this.detail(auth, id)) as unknown as PrintedAction;
    const today = dayOf(new Date(), auth.tenant.timeZone);
    const body = await this.renderer.render(
      actionPdfHtml(action, {
        locale,
        defaultLocale: auth.tenant.defaultLocale,
        organization: auth.tenant.name as Localized,
        zone: auth.tenant.timeZone,
        today,
        printedBy: auth.user.name,
        fontFaces: this.renderer.fontFaces,
      }),
      auth.tenant,
    );
    const sha256 = createHash('sha256').update(body).digest('hex');
    const pages = (body.toString('latin1').match(/\/Type\s*\/Page[^s]/g) ?? []).length;
    await this.tenantDb.withTenant(auth.tenant.id, (tx) =>
      this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'action_printed', 'action', id, { reference: action.reference, locale, pages, sha256 }, ip),
    );
    return { body, sha256, fileName: `${action.reference}-${locale}.pdf` };
  }

  update(auth: AuthContext, id: string, input: UpdateActionInput) {
    return this.access.update(auth, id, this.readable(auth), input);
  }

  complete(auth: AuthContext, id: string, input: CompleteActionInput) {
    return this.access.complete(auth, id, this.readable(auth), input);
  }

  verify(auth: AuthContext, id: string, input: VerifyActionInput) {
    return this.access.verify(auth, id, this.readable(auth), input);
  }

  cancel(auth: AuthContext, id: string, input: { revision: number; reason: string }) {
    return this.access.cancel(auth, id, this.readable(auth), input);
  }

  reopen(auth: AuthContext, id: string, input: { revision: number; reason: string }) {
    return this.access.reopen(auth, id, this.readable(auth), input);
  }

  /** Corrects text written on an action, its earlier cycles' included (security review 29, M1). */
  correct(auth: AuthContext, id: string, input: CorrectActionInput) {
    return this.access.correct(auth, id, this.readable(auth), input);
  }
}

