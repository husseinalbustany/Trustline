import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { and, desc, eq, inArray, ne, sql } from 'drizzle-orm';
import { contentHash, SignatureService } from '../../approvals/signatures.js';
import type { Transaction } from '../../database/client.js';
import { committees, measureSnapshots, notifications, orgUnits, reportPacks, roleAssignments, roles, tenants, users } from '../../database/schema.js';
import { MailQueue } from '../../email/mail-queue.service.js';
import { EntitlementsService } from '../../subscriptions/entitlements.service.js';
import { PERMISSIONS } from '../../identity/permissions.js';
import { TenantDb } from '../../database/tenant-db.service.js';
import { nextReference } from '../../incidents/reference.js';
import { fitsLanguages, SUPPORTED_LOCALES, type Locale, type Localized } from '../../i18n/locales.js';
import { profileOf } from '../../i18n/profiles.js';
import { dayOf, isoWeekOf } from '../../i18n/time-zones.js';
import { AuthService, type AuthContext } from '../../identity/auth.service.js';
import { ProvisioningService } from '../../identity/provisioning.service.js';
import { reachOf } from '../../identity/scope.js';
import { PdfRenderer } from '../../policies/pdf/renderer.js';
import { firstDay, ReportsService } from '../reports.service.js';
import { monthOf, nextMonth } from '../snapshots.service.js';
import { hiddenKeys, incidentsAsRead, investigationsAsRead, trainingAsRead, packContent, PACK_SECTIONS, sectionsFor, type PackSection } from './content.js';
import { packPdfHtml } from './pdf.js';
import { ActionsService } from '../../actions/actions.service.js';
import { committeeActionsSection } from '../../committees/pack-section.js';

type Reach = 'all' | string[];
/** Days a monthly pack may stay a draft before its preparers are reminded (quality review 8): no setting for it yet. */
export const UNSENT_DAYS = 7;

const reaches = (r: Reach, unitId: string | null) => r === 'all' || (unitId !== null && r.includes(unitId));

type Pack = typeof reportPacks.$inferSelect;

/**
 * Whether a pack has no figure for its month at all: no measure valued
 * that month, no incident reported, no document or risk listed. A chair is
 * asked before signing one (quality review 4, S1).
 */
export function noFiguresIn(content: Record<string, unknown>) {
  const month = content.month as string;
  const measures = (content.measures ?? []) as { months: { month: string; value: number | null }[] }[];
  if (measures.some((m) => m.months.some((r) => r.month === month && r.value !== null))) return false;
  const incidents = content.incidents as { reported?: number | null } | undefined;
  if (incidents && (incidents.reported ?? 0) > 0) return false;
  const documents = content.documents as { published: unknown[]; retired: unknown[]; dueForReviewNextMonth: unknown[] } | undefined;
  if (documents && documents.published.length + documents.retired.length + documents.dueForReviewNextMonth.length > 0) return false;
  const risks = content.risks as { seriousRisks?: unknown[] } | undefined;
  if (risks && (risks.seriousRisks?.length ?? 0) > 0) return false;
  return true;
}
export type Commentary = Partial<Record<PackSection, Localized | null>>;

/**
 * What the chair signs, and its hash: the pack as it went to them, with its
 * secret salt (security review 24, H1), which only the server holds.
 */
const signed = (
  p: Pick<Pack, 'number' | 'kind' | 'month' | 'orgUnitId' | 'content' | 'commentary' | 'asAt' | 'committeeId' | 'meetingOn'>,
  salt: string,
) => ({
  salt,
  // What the chair attests: presented to and reviewed by this committee at
  // its meeting of this day (quality review 4, P1).
  committeeId: p.committeeId,
  meetingOn: p.meetingOn,
  number: p.number,
  kind: p.kind,
  month: p.month,
  unitId: p.orgUnitId,
  content: p.content,
  commentary: p.commentary,
  asAt: new Date(p.asAt).toISOString(),
});

/**
 * Committee packs (docs/specs/reports-and-measures.md, "Committee packs",
 * step 8): a monthly quality report for one month and one scope, drafted by
 * a holder of `reports.manage` over the scope, refreshed on demand, with
 * commentary per section in the client's languages; sent to the committee's
 * chair with its content fixed and hashed; issued by the chair's signature
 * (business decision 8), and readable from then on to everyone holding
 * `reports.view` over its scope.
 *
 * - **Preparers:** `reports.manage` over the scope (the organization: for
 *   the whole of it). A pack holds only the sections whose figures its
 *   preparer could see (`sectionsFor`).
 * - **Readers:** a draft or a pack awaiting signature, its preparers and
 *   its chair; an issued pack, `reports.view` over its scope. Anyone else:
 *   404, as if it were not there.
 * - **The chair:** an active member of staff holding `reports.view` over the
 *   scope, not the one who sends it; signs with their password.
 */
@Injectable()
export class PacksService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly provisioning: ProvisioningService,
    private readonly reports: ReportsService,
    private readonly authService: AuthService,
    private readonly signatures: SignatureService,
    private readonly renderer: PdfRenderer,
    private readonly mail: MailQueue,
    private readonly entitlements: EntitlementsService,
    private readonly engine: ActionsService,
  ) {}

  private prepares(auth: AuthContext, unitId: string | null) {
    return reaches(reachOf(auth, ['reports.manage']), unitId);
  }

  private reads(auth: AuthContext, pack: Pick<Pack, 'status' | 'orgUnitId' | 'chairId'>) {
    if (pack.status === 'issued') return reaches(reachOf(auth, ['reports.view']), pack.orgUnitId);
    return this.prepares(auth, pack.orgUnitId) || this.isChair(auth, pack);
  }

  /** The pack's chair, while they still hold `reports.view` over its scope (security review 24, M2). */
  private isChair(auth: AuthContext, pack: Pick<Pack, 'orgUnitId' | 'chairId'>) {
    return pack.chairId === auth.user.id && reaches(reachOf(auth, ['reports.view']), pack.orgUnitId);
  }

  /** The pack, if this caller may read it; 404 otherwise. */
  private async readable(tx: Transaction, auth: AuthContext, id: string, lock = false) {
    const query = tx.select().from(reportPacks).where(eq(reportPacks.id, id));
    const [pack] = lock ? await query.for('update') : await query;
    if (!pack || !this.reads(auth, pack)) throw new NotFoundException();
    return pack;
  }

  /** The pack, for one who prepares it: 404 to anyone who may not read it, 403 to a reader who may not prepare it. */
  private async prepared(tx: Transaction, auth: AuthContext, id: string, revision: number) {
    const pack = await this.readable(tx, auth, id, true);
    if (!this.prepares(auth, pack.orgUnitId)) throw new ForbiddenException({ code: 'missing_permission', permission: 'reports.manage' });
    if (pack.revision !== revision) throw new ConflictException({ code: 'stale_pack' });
    return pack;
  }

  private async figures(tx: Transaction, auth: AuthContext, month: string, unitId: string | null) {
    const sections = sectionsFor(auth, unitId);
    const asAt = new Date();
    const content = await packContent(tx, auth, { month, unitId, sections }, async (from, to) =>
      (await this.reports.measures(auth, { from, to, ...(unitId ? { unitId } : {}) })).measures,
    );
    return { content, asAt };
  }

  /** A new draft, from the figures as they stand. */
  create(auth: AuthContext, input: { kind: 'monthly_quality'; month: string; unitId?: string }) {
    const unitId = input.unitId ?? null;
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      if (unitId) {
        const [unit] = await tx.select({ id: orgUnits.id }).from(orgUnits).where(eq(orgUnits.id, unitId));
        if (!unit || !reaches(reachOf(auth, ['reports.view']), unitId)) throw new NotFoundException();
      }
      if (!this.prepares(auth, unitId)) throw new ForbiddenException({ code: 'missing_permission', permission: 'reports.manage' });
      const month = firstDay(input.month);
      // A month that has ended, on the client's calendar.
      if (month >= monthOf(dayOf(new Date(), auth.tenant.timeZone))) throw new ConflictException({ code: 'month_not_ended' });
      // One pack in preparation per month and scope.
      const [open] = await tx
        .select({ id: reportPacks.id })
        .from(reportPacks)
        .where(
          and(
            eq(reportPacks.month, month),
            unitId ? eq(reportPacks.orgUnitId, unitId) : sql`${reportPacks.orgUnitId} is null`,
            ne(reportPacks.status, 'issued'),
          ),
        );
      if (open) throw new ConflictException({ code: 'pack_in_preparation', packId: open.id });
      const { content, asAt } = await this.figures(tx, auth, month, unitId);
      const number = await nextReference(tx, auth.tenant.id, 'RPT', Number(month.slice(0, 4)));
      const [pack] = await tx
        .insert(reportPacks)
        .values({ tenantId: auth.tenant.id, number, kind: input.kind, month, orgUnitId: unitId, content, asAt, preparedBy: auth.user.id })
        .returning();
      await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'report_pack_created', 'report_pack', pack.id, {
        number,
        month: input.month,
        unitId,
        sections: content.sections,
      });
      return this.view(tx, auth, pack);
    });
  }

  /**
   * How many committee packs wait for the caller's signature, in their
   * transaction (the sidebar, `GET /me/waiting`): as `awaitingMe` says.
   */
  async toSignIn(tx: Transaction, auth: AuthContext) {
    // Only those the chair may still open: `isChair`, `reports.view` over
    // the pack's scope (security review 30, L5).
    const rows = await tx
      .select({ orgUnitId: reportPacks.orgUnitId, chairId: reportPacks.chairId })
      .from(reportPacks)
      .where(and(eq(reportPacks.status, 'awaiting_signature'), eq(reportPacks.chairId, auth.user.id)));
    return rows.filter((p) => this.isChair(auth, p)).length;
  }

  /** The packs this caller may read, newest month first. */
  list(auth: AuthContext, input: { page: number; pageSize: number }) {
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const rows = await tx
        .select({
          id: reportPacks.id,
          number: reportPacks.number,
          kind: reportPacks.kind,
          month: reportPacks.month,
          orgUnitId: reportPacks.orgUnitId,
          status: reportPacks.status,
          chairId: reportPacks.chairId,
          issuedAt: reportPacks.issuedAt,
          contentHash: reportPacks.contentHash,
          revision: reportPacks.revision,
        })
        .from(reportPacks)
        .orderBy(desc(reportPacks.month), desc(reportPacks.createdAt));
      const mine = rows.filter((r) => this.reads(auth, r));
      const items = mine.slice((input.page - 1) * input.pageSize, input.page * input.pageSize);
      return {
        total: mine.length,
        page: input.page,
        pageSize: input.pageSize,
        items: items.map(({ chairId, ...r }) => ({ ...r, month: r.month.slice(0, 7), chair: chairId, awaitingMe: r.status === 'awaiting_signature' && chairId === auth.user.id })),
      };
    });
  }

  get(auth: AuthContext, id: string) {
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => this.view(tx, auth, await this.readable(tx, auth, id)));
  }

  /** The commentary of a draft's sections: each in the client's languages, or cleared. */
  comment(auth: AuthContext, id: string, input: { commentary: Commentary; revision: number }) {
    for (const [section, text] of Object.entries(input.commentary)) {
      if (text && !fitsLanguages(text, auth.tenant)) {
        throw new BadRequestException({ code: 'language_mismatch', field: `commentary.${section}` });
      }
    }
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const pack = await this.prepared(tx, auth, id, input.revision);
      if (pack.status !== 'draft') throw new ConflictException({ code: 'not_draft' });
      const commentary: Record<string, Localized> = { ...pack.commentary };
      const changed: string[] = [];
      for (const [section, text] of Object.entries(input.commentary)) {
        if (!(pack.content.sections as string[]).includes(section)) throw new BadRequestException({ code: 'section_not_in_pack', field: `commentary.${section}` });
        // Only on a section the writer may see (security review 24, L3).
        if (!sectionsFor(auth, pack.orgUnitId).includes(section as PackSection)) {
          throw new ForbiddenException({ code: 'section_out_of_reach', sections: [section] });
        }
        if (JSON.stringify(commentary[section] ?? null) === JSON.stringify(text ?? null)) continue;
        if (text) commentary[section] = text;
        else delete commentary[section];
        changed.push(section);
      }
      if (changed.length === 0) return this.view(tx, auth, pack);
      const [saved] = await tx
        .update(reportPacks)
        .set({ commentary, revision: pack.revision + 1, updatedAt: new Date() })
        .where(eq(reportPacks.id, id))
        .returning();
      await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'report_pack_commentary_changed', 'report_pack', id, {
        number: pack.number,
        sections: changed,
      });
      return this.view(tx, auth, saved);
    });
  }

  /** A draft's figures taken again, as they stand now. */
  refresh(auth: AuthContext, id: string, input: { revision: number }) {
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const pack = await this.prepared(tx, auth, id, input.revision);
      if (pack.status !== 'draft') throw new ConflictException({ code: 'not_draft' });
      const { content, asAt } = await this.figures(tx, auth, pack.month, pack.orgUnitId);
      // Commentary of a section this preparer may no longer include goes with it.
      const commentary = Object.fromEntries(
        Object.entries(pack.commentary).filter(([s]) => (content.sections as string[]).includes(s)),
      );
      const [saved] = await tx
        .update(reportPacks)
        .set({ content, asAt, commentary, revision: pack.revision + 1, updatedAt: new Date() })
        .where(eq(reportPacks.id, id))
        .returning();
      await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'report_pack_refreshed', 'report_pack', id, {
        number: pack.number,
        sections: content.sections,
      });
      return this.view(tx, auth, saved);
    });
  }

  /**
   * Sends a draft to the committee's chair: its content and commentary as
   * they stand are fixed and hashed. The chair holds `reports.view` over
   * the scope, is active staff, and is not the one sending it.
   */
  submit(auth: AuthContext, id: string, input: { committeeId: string; meetingOn: string; chairId?: string; revision: number }) {
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const pack = await this.prepared(tx, auth, id, input.revision);
      if (pack.status !== 'draft') throw new ConflictException({ code: 'not_draft' });
      // The committee it is presented to, at a meeting after the month
      // (quality review 4, P1); its chair holds the committee's chair role.
      const committee = await this.committee(tx, input.committeeId);
      if (input.meetingOn < nextMonth(pack.month)) throw new BadRequestException({ code: 'meeting_before_month_end', field: 'meetingOn' });
      let chairId = input.chairId;
      if (!chairId) {
        const { rows } = await tx.execute<{ id: string }>(sql`${this.eligible(pack.orgUnitId, committee.chairRoleId!)} order by u.id`);
        const candidates = rows.filter((r) => r.id !== auth.user.id && r.id !== pack.preparedBy);
        if (candidates.length !== 1) throw new BadRequestException({ code: 'chair_required', field: 'chairId', candidates: candidates.length });
        chairId = candidates[0].id;
      }
      if (chairId === auth.user.id) throw new ConflictException({ code: 'chair_is_sender' });
      // Nor the one who prepared it (security review 24, L1).
      if (pack.preparedBy && chairId === pack.preparedBy) throw new ConflictException({ code: 'chair_is_preparer' });
      if (!(await this.mayChair(tx, chairId, pack.orgUnitId, committee.chairRoleId))) throw new BadRequestException({ code: 'chair_not_eligible', field: 'chairId' });
      // Who sends it must have been able to see every figure in it: a
      // draft Trustline made holds every section the client's modules have.
      const mine = sectionsFor(auth, pack.orgUnitId);
      const beyond = (pack.content.sections as PackSection[]).filter((sec) => !mine.includes(sec));
      if (beyond.length > 0) throw new ConflictException({ code: 'section_out_of_reach', sections: beyond });
      // The committee's actions as they stand now (docs/specs/committees.md,
      // decision 8): part of what the chair signs.
      // Only in the organization's pack (security review 27, M4): a unit's
      // pack is read over that unit, and the committee's actions are the
      // whole organization's.
      const content = pack.orgUnitId
        ? pack.content
        : {
            ...pack.content,
            committeeActions: await committeeActionsSection(tx, this.engine, {
              committeeId: committee.id,
              month: pack.month,
              today: dayOf(new Date(), auth.tenant.timeZone),
              asAt: new Date(),
            }),
          };
      const salt = randomBytes(32).toString('hex');
      const hash = contentHash(signed({ ...pack, content, committeeId: committee.id, meetingOn: input.meetingOn }, salt));
      const [saved] = await tx
        .update(reportPacks)
        .set({
          status: 'awaiting_signature',
          content,
          contentHash: hash,
          contentSalt: salt,
          committeeId: committee.id,
          meetingOn: input.meetingOn,
          chairId,
          submittedBy: auth.user.id,
          submittedAt: new Date(),
          revision: pack.revision + 1,
          updatedAt: new Date(),
        })
        .where(eq(reportPacks.id, id))
        .returning();
      await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'report_pack_sent_for_signature', 'report_pack', id, {
        number: pack.number,
        contentHash: hash,
        chairId,
        committeeId: committee.id,
        meetingOn: input.meetingOn,
      });
      await this.tell(tx, auth.tenant.id, [chairId], 'report_pack_to_sign', { packId: id, number: pack.number, month: pack.month.slice(0, 7) });
      return this.view(tx, auth, saved);
    });
  }

  /** Who may chair a pack of this scope: active staff holding `reports.view` over it. */
  private eligible(unitId: string | null, chairRoleId?: string) {
    // Holders of the committee's chair role (quality review 4, P1), who
    // also read reports over the scope.
    const chairs = chairRoleId
      ? // For the whole organization, as committee membership is
        // (security review 26, item 4).
        sql`and exists (select from ${roleAssignments} cr where cr.user_id = u.id and cr.role_id = ${chairRoleId}::uuid and cr.org_unit_id is null)`
      : sql``;
    return sql`
      select distinct u.id, u.name from ${users} u
      join ${roleAssignments} ra on ra.user_id = u.id
      join ${roles} r on r.id = ra.role_id
      where u.status = 'active' and u.kind = 'staff' and 'reports.view' = any (r.permissions) ${chairs}
        and (ra.org_unit_id is null ${
          unitId
            ? sql`or ra.org_unit_id in (
          with recursive up (id, parent_id) as (
            select o.id, o.parent_id from org_units o where o.id = ${unitId}::uuid
            union
            select p.id, p.parent_id from org_units p join up on p.id = up.parent_id
          ) select id from up)`
            : sql``
        })`;
  }

  /**
   * The people who may chair this pack, for one who prepares it: by id and
   * name, the caller left out. With `committeeId`, only those holding that
   * committee's chair role.
   */
  chairs(auth: AuthContext, id: string, committeeId?: string) {
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const pack = await this.readable(tx, auth, id);
      if (!this.prepares(auth, pack.orgUnitId)) throw new ForbiddenException({ code: 'missing_permission', permission: 'reports.manage' });
      const committee = committeeId ? await this.committee(tx, committeeId) : null;
      const { rows } = await tx.execute<{ id: string; name: Localized }>(
        sql`${this.eligible(pack.orgUnitId, committee?.chairRoleId ?? undefined)} order by u.id`,
      );
      return { chairs: rows.filter((r) => r.id !== auth.user.id && r.id !== pack.preparedBy).map((r) => ({ id: r.id, name: r.name })) };
    });
  }

  /** The committees a pack may be presented to: active, with a chair role. For one who prepares it. */
  committees(auth: AuthContext, id: string) {
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const pack = await this.readable(tx, auth, id);
      if (!this.prepares(auth, pack.orgUnitId)) throw new ForbiddenException({ code: 'missing_permission', permission: 'reports.manage' });
      const rows = await tx
        .select({ id: committees.id, code: committees.code, name: committees.name })
        .from(committees)
        .where(and(eq(committees.active, true), sql`${committees.chairRoleId} is not null`))
        .orderBy(committees.position, committees.code);
      return { committees: rows };
    });
  }

  /** An active committee with a chair role: 400 `unknown_committee`, 409 `committee_has_no_chair`. */
  private async committee(tx: Transaction, id: string) {
    const [found] = await tx
      .select({ id: committees.id, code: committees.code, name: committees.name, chairRoleId: committees.chairRoleId, active: committees.active })
      .from(committees)
      .where(eq(committees.id, id));
    if (!found || !found.active) throw new BadRequestException({ code: 'unknown_committee', field: 'committeeId' });
    if (!found.chairRoleId) throw new ConflictException({ code: 'committee_has_no_chair' });
    return found;
  }

  /** Whether this person may chair a pack of this scope: active staff with `reports.view` over it, and the committee's chair role. */
  private async mayChair(tx: Transaction, userId: string, unitId: string | null, chairRoleId?: string | null) {
    const { rows: found } = await tx.execute<{ id: string }>(
      sql`select e.id from (${this.eligible(unitId, chairRoleId ?? undefined)}) e where e.id = ${userId}::uuid`,
    );
    return found.length > 0;
  }

  /** Back to draft, by its preparer or its chair, with why. The hash and the chair are cleared. */
  sendBack(auth: AuthContext, id: string, input: { reason: string; revision: number }) {
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const pack = await this.readable(tx, auth, id, true);
      if (!this.prepares(auth, pack.orgUnitId) && !this.isChair(auth, pack)) {
        throw new ForbiddenException({ code: 'missing_permission', permission: 'reports.manage' });
      }
      if (pack.revision !== input.revision) throw new ConflictException({ code: 'stale_pack' });
      if (pack.status !== 'awaiting_signature') throw new ConflictException({ code: 'not_awaiting_signature' });
      const [saved] = await tx
        .update(reportPacks)
        .set({ status: 'draft', content: Object.fromEntries(Object.entries(pack.content).filter(([k]) => k !== 'committeeActions')), contentHash: null, contentSalt: null, chairId: null, committeeId: null, meetingOn: null, submittedBy: null, submittedAt: null, revision: pack.revision + 1, updatedAt: new Date() })
        .where(eq(reportPacks.id, id))
        .returning();
      await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'report_pack_sent_back', 'report_pack', id, {
        number: pack.number,
        reason: input.reason,
      });
      return this.view(tx, auth, saved);
    });
  }

  /**
   * The chair's signature, which issues the pack: with their password
   * (checked first, outside the transaction), of the content hash they
   * were shown, which must still be the pack's.
   */
  async sign(auth: AuthContext, id: string, input: { password: string; contentHash: string; noFiguresConfirmed?: boolean }, ip: string | null) {
    // Who may sign, before the password is tried: anyone else is told nothing.
    await this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const pack = await this.readable(tx, auth, id);
      if (pack.chairId !== auth.user.id) throw new ForbiddenException({ code: 'not_the_chair' });
      // A month with no figures at all is signed only when the chair says so
      // (quality review 4, S1).
      if (noFiguresIn(pack.content) && !input.noFiguresConfirmed) throw new ConflictException({ code: 'no_figures' });
    });
    await this.authService.confirmPassword(auth, input.password, 'report_pack', ip);
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const pack = await this.readable(tx, auth, id, true);
      if (pack.chairId !== auth.user.id) throw new ForbiddenException({ code: 'not_the_chair' });
      if (pack.status !== 'awaiting_signature') throw new ConflictException({ code: 'not_awaiting_signature' });
      // Still one who may chair it (security review 24, M2), of a committee
      // that still exists, is active and has a chair role (security review
      // 26, item 4): a chair role cleared since is not "no condition".
      const [held] = pack.committeeId
        ? await tx
            .select({ chairRoleId: committees.chairRoleId, active: committees.active })
            .from(committees)
            .where(eq(committees.id, pack.committeeId))
        : [];
      if (!held || !held.active || !held.chairRoleId || !(await this.mayChair(tx, auth.user.id, pack.orgUnitId, held.chairRoleId))) {
        throw new ForbiddenException({ code: 'chair_not_eligible' });
      }
      // What was hashed, recomputed: the content is as it was sent.
      const hash = contentHash(signed(pack, pack.contentSalt ?? ''));
      if (!pack.contentSalt || hash !== pack.contentHash || input.contentHash !== pack.contentHash) throw new ConflictException({ code: 'stale_pack' });
      const signature = await this.signatures.sign(tx, auth.tenant.id, {
        userId: auth.user.id,
        // "Presented to and reviewed by <committee> on <meeting day>".
        meaning: 'pack_reviewed_by_committee',
        subjectType: 'report_pack',
        subjectId: id,
        content: signed(pack, pack.contentSalt!),
      });
      const [saved] = await tx
        .update(reportPacks)
        .set({ status: 'issued', issuedAt: signature.signedAt, signatureId: signature.id, revision: pack.revision + 1, updatedAt: new Date() })
        .where(eq(reportPacks.id, id))
        .returning();
      await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'report_pack_issued', 'report_pack', id, {
        number: pack.number,
        contentHash: hash,
        signatureId: signature.id,
      });
      return this.view(tx, auth, saved);
    });
  }

  /** An issued pack as a PDF, in one of the client's languages. Audited. */
  pdf(auth: AuthContext, id: string, locale: Locale) {
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const pack = await this.readable(tx, auth, id);
      if (pack.status !== 'issued') throw new ConflictException({ code: 'not_issued' });
      const view = await this.view(tx, auth, pack);
      const html = packPdfHtml({
        locale,
        profile: profileOf(auth.tenant),
        defaultLocale: auth.tenant.defaultLocale,
        organization: auth.tenant.name as Localized,
        zone: auth.tenant.timeZone,
        view,
        fontFaces: this.renderer.fontFaces,
      });
      const pdf = await this.renderer.render(html, auth.tenant);
      const sha256 = createHash('sha256').update(pdf).digest('hex');
      const pages = (pdf.toString('latin1').match(/\/Type\s*\/Page[^s]/g) ?? []).length;
      await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'report_pack_pdf_made', 'report_pack', id, {
        number: pack.number,
        locale,
        pages,
        sha256,
      });
      return { pdf, sha256, fileName: `${pack.number}-${locale}.pdf` };
    });
  }

  /**
   * What this reader is not told in the issued packs of units beneath this
   * pack's scope, the same month (security review 24, M1): hidden here too.
   * Nothing for a reader who sees incidents over the scope.
   */
  private async hiddenBelow(tx: Transaction, auth: AuthContext, pack: Pack): Promise<Set<string>> {
    const keys = new Set<string>();
    if (!pack.content.incidents || reaches(reachOf(auth, ['incidents.view']), pack.orgUnitId)) return keys;
    const below = await tx
      .select({ content: reportPacks.content, orgUnitId: reportPacks.orgUnitId })
      .from(reportPacks)
      .where(
        and(
          eq(reportPacks.month, pack.month),
          eq(reportPacks.status, 'issued'),
          pack.orgUnitId
            ? sql`${reportPacks.orgUnitId} in (
                with recursive below (id) as (
                  select o.id from org_units o where o.parent_id = ${pack.orgUnitId}::uuid
                  union
                  select c.id from org_units c join below b on c.parent_id = b.id
                ) select id from below)`
            : sql`${reportPacks.orgUnitId} is not null`,
        ),
      );
    for (const child of below) {
      if (!reaches(reachOf(auth, ['reports.view']), child.orgUnitId)) continue;
      for (const k of hiddenKeys(incidentsAsRead(child.content, auth, child.orgUnitId))) keys.add(k);
    }
    return keys;
  }

  /**
   * A draft as one who prepares it may read it: only the sections whose
   * figures they could see themselves (a draft Trustline made holds every
   * section). The chair, and every reader of an issued pack, read it whole.
   */
  private withinReach(pack: Pack, auth: AuthContext) {
    if (pack.status === 'issued' || this.isChair(auth, pack)) return pack.content;
    const mine = sectionsFor(auth, pack.orgUnitId);
    if ((pack.content.sections as PackSection[]).every((sec) => mine.includes(sec))) return pack.content;
    // `beforeCommittees` goes with the risks section.
    const sectionOf = (k: string) => (k === 'beforeCommittees' ? 'risks' : k);
    const kept = Object.fromEntries(
      Object.entries(pack.content).filter(([k]) => !(PACK_SECTIONS as readonly string[]).includes(sectionOf(k)) || mine.includes(sectionOf(k) as PackSection)),
    );
    return { ...kept, sections: (pack.content.sections as PackSection[]).filter((sec) => mine.includes(sec)), outOfReach: (pack.content.sections as PackSection[]).filter((sec) => !mine.includes(sec)) };
  }

  /** In-app notices, and their emails where the kind is emailed (`email/kinds.ts`). */
  private async tell(tx: Transaction, tenantId: string, to: string[], kind: 'report_pack_to_sign' | 'report_pack_drafted' | 'report_pack_unsent', data: Record<string, string | number>) {
    const rows = [...new Set(to)].map((userId) => ({ id: randomUUID(), tenantId, userId, kind, data: { ...data, serious: false } }));
    if (rows.length === 0) return;
    await tx.insert(notifications).values(rows);
    await this.mail.enqueue(tx, tenantId, rows);
  }

  /**
   * The draft Trustline makes of the organization's pack for the month just
   * ended, once that month's figures are taken (spec, "Committee packs"):
   * with every section the client's modules have, prepared by no one; and
   * those who prepare packs for the whole organization are told. Once per
   * month: nothing if a pack of that month and scope exists. Returns the
   * pack's id, or null.
   */
  async draftAfterSnapshot(tenantId: string, now: Date) {
    return this.tenantDb.withTenant(tenantId, async (tx) => {
      const [tenant] = await tx.select().from(tenants).where(eq(tenants.id, tenantId));
      const ent = await this.entitlements.of(tx, tenantId);
      if (!tenant || !ent || tenant.status !== 'active') return null;
      const month = monthOf(dayOf(new Date(now.getTime()), tenant.timeZone));
      const [y, m] = month.split('-').map(Number);
      const last = m === 1 ? `${y - 1}-12-01` : `${y}-${String(m - 1).padStart(2, '0')}-01`;
      const [taken] = await tx.select({ id: measureSnapshots.id }).from(measureSnapshots).where(eq(measureSnapshots.month, last)).limit(1);
      if (!taken) return null;
      const [exists] = await tx
        .select({ id: reportPacks.id })
        .from(reportPacks)
        .where(and(eq(reportPacks.month, last), sql`${reportPacks.orgUnitId} is null`));
      if (exists) return null;
      // Trustline's own reach, for this draft alone: everything, so that it
      // holds every section the client's modules have. Who sends it on is
      // held to their own reach (submit, `section_out_of_reach`).
      const system = {
        tenant: { id: tenant.id, slug: tenant.slug, name: tenant.name, locales: tenant.locales, defaultLocale: tenant.defaultLocale, timeZone: tenant.timeZone, modules: ent.modules },
        user: { id: '00000000-0000-0000-0000-000000000000' },
        scope: Object.fromEntries(PERMISSIONS.map((p) => [p, 'all'])),
      } as unknown as AuthContext;
      const { content, asAt } = await this.figures(tx, system, last, null);
      const number = await nextReference(tx, tenantId, 'RPT', Number(last.slice(0, 4)));
      const [pack] = await tx
        .insert(reportPacks)
        .values({ tenantId, number, kind: 'monthly_quality', month: last, orgUnitId: null, content, asAt, preparedBy: null })
        .returning({ id: reportPacks.id });
      await this.provisioning.audit(tx, tenantId, null, 'report_pack_created', 'report_pack', pack.id, {
        number,
        month: last.slice(0, 7),
        unitId: null,
        sections: content.sections,
      });
      const { rows: preparers } = await tx.execute<{ id: string }>(sql`
        select distinct u.id from ${users} u
        join ${roleAssignments} ra on ra.user_id = u.id and ra.org_unit_id is null
        join ${roles} r on r.id = ra.role_id and 'reports.manage' = any (r.permissions)
        where u.status = 'active' and u.kind = 'staff'`);
      await this.tell(tx, tenantId, preparers.map((p) => p.id), 'report_pack_drafted', { packId: pack.id, number, month: last.slice(0, 7) });
      return pack.id;
    });
  }

  /**
   * Monthly packs still drafts `UNSENT_DAYS` days after they were drafted
   * (quality review 8): their preparers are told, the first time then once
   * an ISO week while it stays a draft (`report_pack_unsent`, with the
   * weekly emails). The preparers: whoever holds `reports.manage` for the
   * whole organization, or, for a unit's pack, over the unit or one above
   * it; and whoever prepared it. Each pack and week once, with any number
   * of API processes (a transaction lock, then what was sent). Returns how
   * many were told.
   */
  async remindUnsent(tenantId: string, now: Date) {
    return this.tenantDb.withTenant(tenantId, async (tx) => {
      const [tenant] = await tx.select({ timeZone: tenants.timeZone, status: tenants.status }).from(tenants).where(eq(tenants.id, tenantId));
      if (!tenant || tenant.status !== 'active') return 0;
      const today = dayOf(now, tenant.timeZone);
      const week = isoWeekOf(today);
      const due = await tx
        .select({ id: reportPacks.id, number: reportPacks.number, month: reportPacks.month, orgUnitId: reportPacks.orgUnitId, preparedBy: reportPacks.preparedBy, createdAt: reportPacks.createdAt })
        .from(reportPacks)
        .where(and(eq(reportPacks.status, 'draft'), sql`${reportPacks.createdAt} <= ${new Date(now.getTime() - UNSENT_DAYS * 86_400_000)}`));
      let told = 0;
      for (const pack of due) {
        const { rows: lock } = await tx.execute<{ locked: boolean }>(
          sql`select pg_try_advisory_xact_lock(hashtextextended(${`trustline.pack_unsent.${pack.id}.${week}`}, 0)) as locked`,
        );
        if (!lock[0].locked) continue;
        const [sent] = await tx
          .select({ id: notifications.id })
          .from(notifications)
          .where(and(sql`${notifications.kind}::text = 'report_pack_unsent'`, sql`${notifications.data} ->> 'packId' = ${pack.id}`, sql`${notifications.data} ->> 'week' = ${week}`))
          .limit(1);
        if (sent) continue;
        const { rows: preparers } = await tx.execute<{ id: string }>(sql`
          with recursive up (id, parent_id) as (
            select o.id, o.parent_id from org_units o where o.id = ${pack.orgUnitId}
            union
            select o.id, o.parent_id from org_units o join up on o.id = up.parent_id
          )
          select distinct u.id from ${users} u
          join ${roleAssignments} ra on ra.user_id = u.id
          join ${roles} r on r.id = ra.role_id and 'reports.manage' = any (r.permissions)
          where u.status = 'active' and u.kind = 'staff'
            and (ra.org_unit_id is null or ra.org_unit_id in (select id from up))`);
        const to = [...preparers.map((p) => p.id), ...(pack.preparedBy ? [pack.preparedBy] : [])];
        const days = Math.floor((now.getTime() - pack.createdAt.getTime()) / 86_400_000);
        await this.tell(tx, tenantId, to, 'report_pack_unsent', { packId: pack.id, number: pack.number, month: pack.month.slice(0, 7), days, week });
        told += new Set(to).size;
      }
      return told;
    });
  }

  /** A pack as this caller may read it: names of the people, and the incident cells a reader is not told. */
  private async view(tx: Transaction, auth: AuthContext, pack: Pack) {
    const people = [pack.preparedBy, pack.submittedBy, pack.chairId].filter((x): x is string => !!x);
    const named = people.length
      ? await tx.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, [...new Set(people)]))
      : [];
    const person = (userId: string | null) => (userId ? { id: userId, name: named.find((n) => n.id === userId)?.name ?? null } : null);
    const [unit] = pack.orgUnitId ? await tx.select({ name: orgUnits.name }).from(orgUnits).where(eq(orgUnits.id, pack.orgUnitId)) : [];
    const signature = pack.signatureId ? (await this.signatures.of(tx, 'report_pack', [pack.id]))[0] ?? null : null;
    const [committee] = pack.committeeId
      ? await tx.select({ id: committees.id, code: committees.code, name: committees.name }).from(committees).where(eq(committees.id, pack.committeeId))
      : [];
    return {
      id: pack.id,
      number: pack.number,
      kind: pack.kind,
      month: pack.month.slice(0, 7),
      unitId: pack.orgUnitId,
      unitName: unit?.name ?? null,
      status: pack.status,
      asAt: pack.asAt,
      content: investigationsAsRead(
        trainingAsRead(
          incidentsAsRead(this.withinReach(pack, auth), auth, pack.orgUnitId, await this.hiddenBelow(tx, auth, pack)),
          auth,
          pack.orgUnitId,
        ),
        auth,
        pack.orgUnitId,
      ),
      // The commentary of the sections shown only (security review 24, L3).
      commentary: Object.fromEntries(
        Object.entries(pack.commentary).filter(([sec]) => (this.withinReach(pack, auth).sections as string[]).includes(sec)),
      ),
      contentHash: pack.contentHash,
      preparedBy: person(pack.preparedBy),
      submittedBy: person(pack.submittedBy),
      submittedAt: pack.submittedAt,
      chair: person(pack.chairId),
      // Presented to and reviewed by this committee at its meeting of this day.
      committee: committee ?? null,
      meetingOn: pack.meetingOn,
      // No figure was taken for the month (quality review 4, S1): signing asks to confirm.
      noFigures: noFiguresIn(pack.content),
      issuedAt: pack.issuedAt,
      signature: signature ? { id: signature.id, signedAt: signature.signedAt, contentHash: signature.contentHash, meaning: signature.meaning } : null,
      revision: pack.revision,
      may: {
        prepare: pack.status === 'draft' && this.prepares(auth, pack.orgUnitId),
        sendBack: pack.status === 'awaiting_signature' && (this.prepares(auth, pack.orgUnitId) || this.isChair(auth, pack)),
        sign: pack.status === 'awaiting_signature' && this.isChair(auth, pack),
      },
    };
  }
}

export type PackView = Awaited<ReturnType<PacksService['get']>>;
export const PACK_LOCALES = SUPPORTED_LOCALES;
export { PACK_SECTIONS };
