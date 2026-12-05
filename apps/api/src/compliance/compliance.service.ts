import { ActionsService } from '../actions/actions.service.js';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { and, asc, count, desc, eq, inArray, or, sql, type AnyColumn, type SQL } from 'drizzle-orm';
import type { Transaction } from '../database/client.js';
import { controlCheckOccurrences, controlChecks, users } from '../database/schema.js';
import { TenantDb } from '../database/tenant-db.service.js';
import { SignatureService } from '../approvals/signatures.js';
import { AttachmentsService } from '../attachments/attachments.service.js';
import { AccessService } from '../identity/access.service.js';
import { AuthService, type AuthContext } from '../identity/auth.service.js';
import { profileValues } from '../identity/industry-profiles.js';
import { ProvisioningService } from '../identity/provisioning.service.js';
import { covers } from '../identity/scope.js';
import { fitsLanguages, type Localized } from '../i18n/locales.js';
import { dayOf, shiftDay } from '../i18n/time-zones.js';
import { nextReference } from '../incidents/reference.js';
import type { CreateInput, UpdateInput } from './input.js';
import { INFOSEC_STARTER_CHECKS } from './starters.js';

type Check = typeof controlChecks.$inferSelect;
type Occurrence = typeof controlCheckOccurrences.$inferSelect;

const PAGE = 20;
/** How far ahead a due day counts as coming up, on the list and for the reminder. */
export const DUE_WITHIN_DAYS = 14;

/** The same day `months` months later; the 31st gives the month's last day. */
export function monthsAfter(day: string, months: number) {
  const [y, m, d] = day.split('-').map(Number);
  const next = new Date(Date.UTC(y, m - 1 + months, 1));
  const last = new Date(Date.UTC(next.getUTCFullYear(), next.getUTCMonth() + 1, 0)).getUTCDate();
  next.setUTCDate(Math.min(d, last));
  return next.toISOString().slice(0, 10);
}

/**
 * The compliance calendar (docs/specs/compliance-calendar.md): recurring
 * control checks, each with a performer and an independent reviewer, and
 * their occurrences, performed then reviewed and signed (final once
 * signed). Read with `compliance.view`, kept with `compliance.manage`, both
 * for the whole organization; a check's performer and reviewer read it and
 * act on it without them. Another client's check is 404. Every change is
 * audited in its transaction.
 */
@Injectable()
export class ComplianceService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly provisioning: ProvisioningService,
    private readonly signatures: SignatureService,
    private readonly auth: AuthService,
    private readonly access: AccessService,
    private readonly attachments: AttachmentsService,
    private readonly actions: ActionsService,
  ) {}

  private reads = (auth: AuthContext) => covers(auth, 'compliance.view', null) || covers(auth, 'compliance.manage', null);
  private manages = (auth: AuthContext) => covers(auth, 'compliance.manage', null);

  /**
   * For another module's query (the actions tracker, A5): whether the caller
   * reads the check of the occurrence `occurrenceId` names, as this module's
   * own routes say: compliance readers and managers for the whole
   * organization, the check's performer and its reviewer. A condition, so
   * that the tables stay this module's.
   */
  readsOccurrence(auth: AuthContext, occurrenceId: AnyColumn | SQL): SQL {
    if (this.reads(auth)) return sql`true`;
    return sql`exists (select from ${controlCheckOccurrences} join ${controlChecks} on ${controlChecks.id} = ${controlCheckOccurrences.checkId}
      where ${controlCheckOccurrences.id} = ${occurrenceId} and (${controlChecks.performerId} = ${auth.user.id}::uuid or ${controlChecks.reviewerId} = ${auth.user.id}::uuid))`;
  }

  private assertText(auth: AuthContext, required: (Localized | undefined)[], optional: (Localized | null | undefined)[]) {
    if (required.some((t) => t !== undefined && !fitsLanguages(t, auth.tenant)) || optional.some((t) => t && !fitsLanguages(t, auth.tenant, { required: false }))) {
      throw new BadRequestException({ code: 'language_mismatch' });
    }
  }

  /**
   * The performer and the reviewer: active staff, and never the same person
   * (decision 2). The reviewer is the one responsible for PCI DSS
   * compliance (12.4.2.1): they hold `compliance.manage` for the whole
   * organization (quality review 10, decision), 400
   * `reviewer_not_compliance_manager` otherwise. Asked when the reviewer is
   * named or changed; a reviewer who loses the permission later keeps the
   * checks already theirs until someone names another.
   */
  private async assertPeople(tx: Transaction, performerId: string, reviewerId: string, reviewerChanged = true) {
    if (performerId === reviewerId) throw new BadRequestException({ code: 'reviewer_is_performer' });
    const found = await tx
      .select({ id: users.id })
      .from(users)
      .where(and(inArray(users.id, [performerId, reviewerId]), eq(users.status, 'active'), eq(users.kind, 'staff')));
    if (found.length !== 2) throw new BadRequestException({ code: 'unknown_person' });
    if (reviewerChanged && !(await this.access.holders(tx, ['compliance.manage'], [])).everywhere('compliance.manage', { staffOnly: true }).has(reviewerId)) {
      throw new BadRequestException({ code: 'reviewer_not_compliance_manager' });
    }
  }

  private async found(tx: Transaction, id: string, lock = false) {
    const query = tx.select().from(controlChecks).where(eq(controlChecks.id, id));
    const [row] = lock ? await query.for('update') : await query;
    if (!row) throw new NotFoundException();
    return row;
  }

  /** A check the caller may read: with `compliance.view` or `.manage`, or as its performer or reviewer; 404 otherwise. */
  private async readable(tx: Transaction, auth: AuthContext, id: string) {
    const row = await this.found(tx, id);
    if (!this.reads(auth) && row.performerId !== auth.user.id && row.reviewerId !== auth.user.id) throw new NotFoundException();
    return row;
  }

  /** A check to change: at its revision (409 `stale_check`), not ended (409 `check_ended`). */
  private async changeable(tx: Transaction, id: string, revision: number) {
    const row = await this.found(tx, id, true);
    if (row.revision !== revision) throw new ConflictException({ code: 'stale_check' });
    if (!row.active) throw new ConflictException({ code: 'check_ended' });
    return row;
  }

  private async openOccurrence(tx: Transaction, checkId: string) {
    const [row] = await tx
      .select()
      .from(controlCheckOccurrences)
      .where(and(eq(controlCheckOccurrences.checkId, checkId), sql`${controlCheckOccurrences.status} <> 'signed'`))
      .orderBy(desc(controlCheckOccurrences.dueOn))
      .limit(1);
    return row ?? null;
  }

  // Reading.

  /** The starter checks this client may bring in (decision 9): an information-security client's; none for a hospital. */
  starters(auth: AuthContext) {
    return { items: profileValues(auth.tenant.industryProfile).cardNumberGuard ? INFOSEC_STARTER_CHECKS : [] };
  }

  list(auth: AuthContext, query: { status?: string; state?: string; mine?: boolean; q?: string; page: number }) {
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const today = dayOf(new Date(), auth.tenant.timeZone);
      const like = query.q ? `%${query.q.replace(/[\\%_]/g, (c) => `\\${c}`)}%` : null;
      const own = or(eq(controlChecks.performerId, auth.user.id), eq(controlChecks.reviewerId, auth.user.id));
      const open = (status: string) =>
        sql`exists (select from control_check_occurrences o where o.check_id = ${controlChecks.id} and o.status = ${status})`;
      const where = and(
        // Without the permission, one's own checks only.
        query.mine || !this.reads(auth) ? own : undefined,
        query.status ? eq(controlChecks.active, query.status === 'active') : undefined,
        query.state === 'overdue' ? and(eq(controlChecks.active, true), sql`${controlChecks.nextDueOn} < ${today}::date`, open('open')) : undefined,
        query.state === 'due'
          ? and(eq(controlChecks.active, true), sql`${controlChecks.nextDueOn} between ${today}::date and ${shiftDay(today, DUE_WITHIN_DAYS)}::date`, open('open'))
          : undefined,
        query.state === 'awaiting_review' ? open('performed') : undefined,
        like ? sql`(${controlChecks.reference} ilike ${like} or exists (select from jsonb_each_text(${controlChecks.title}) t where t.value ilike ${like}))` : undefined,
      ) as SQL | undefined;
      const [{ total }] = await tx.select({ total: count() }).from(controlChecks).where(where);
      const rows = await tx
        .select()
        .from(controlChecks)
        .where(where)
        .orderBy(sql`${controlChecks.nextDueOn} asc nulls last`, asc(controlChecks.reference))
        .limit(PAGE)
        .offset((query.page - 1) * PAGE);
      const names = await this.names(tx, rows.flatMap((r) => [r.performerId, r.reviewerId]));
      const current = rows.length
        ? await tx
            .select({ checkId: controlCheckOccurrences.checkId, status: controlCheckOccurrences.status, dueOn: controlCheckOccurrences.dueOn })
            .from(controlCheckOccurrences)
            .where(and(inArray(controlCheckOccurrences.checkId, rows.map((r) => r.id)), sql`${controlCheckOccurrences.status} <> 'signed'`))
        : [];
      return {
        items: rows.map((r) => ({ ...this.summary(r, names, today), current: current.find((c) => c.checkId === r.id) ?? null })),
        total,
        page: query.page,
        pageSize: PAGE,
      };
    });
  }

  get(auth: AuthContext, id: string) {
    return this.tenantDb.withTenant(auth.tenant.id, (tx) => this.view(tx, auth, id));
  }

  private async view(tx: Transaction, auth: AuthContext, id: string) {
    const row = await this.readable(tx, auth, id);
    const today = dayOf(new Date(), auth.tenant.timeZone);
    const occurrences = await tx
      .select()
      .from(controlCheckOccurrences)
      .where(eq(controlCheckOccurrences.checkId, id))
      .orderBy(desc(controlCheckOccurrences.dueOn));
    const names = await this.names(tx, [row.performerId, row.reviewerId, ...occurrences.flatMap((o) => [o.performedBy, o.reviewedBy])]);
    const signed = await this.signatures.of(
      tx,
      'control_check_occurrence',
      occurrences.filter((o) => o.signatureId).map((o) => o.id),
    );
    const manages = this.manages(auth);
    return {
      ...this.summary(row, names, today),
      description: row.description,
      createdAt: row.createdAt,
      endedAt: row.endedAt,
      endedReason: row.endedReason,
      occurrences: occurrences.map((o) => {
        const signature = signed.find((s) => s.subjectId === o.id) ?? null;
        return {
          id: o.id,
          dueOn: o.dueOn,
          status: o.status,
          overdue: o.status === 'open' && o.dueOn < today,
          result: o.result,
          note: o.note,
          evidenceReference: o.evidenceReference,
          remediationNote: o.remediationNote,
          // Before signing, a result not done or done with issues needs a remediation note and an action.
          needsRemediation: o.result === 'not_done' || o.result === 'done_with_issues',
          performedBy: o.performedBy ? (names.get(o.performedBy) ?? null) : null,
          performedAt: o.performedAt,
          reviewedBy: o.reviewedBy ? (names.get(o.reviewedBy) ?? null) : null,
          reviewedAt: o.reviewedAt,
          reviewNote: o.reviewNote,
          signature: signature ? { id: signature.id, signedAt: signature.signedAt, contentHash: signature.contentHash } : null,
          // What the caller may do with it now.
          mayPerform: o.status !== 'signed' && row.performerId === auth.user.id,
          maySign: o.status === 'performed' && row.reviewerId === auth.user.id && o.performedBy !== auth.user.id,
        };
      }),
      you: { manages, performs: row.performerId === auth.user.id, reviews: row.reviewerId === auth.user.id },
    };
  }

  private summary(r: Check, names: Map<string, { id: string; name: Localized }>, today: string) {
    return {
      id: r.id,
      reference: r.reference,
      title: r.title,
      requirements: r.requirements,
      starterCode: r.starterCode,
      frequencyMonths: r.frequencyMonths,
      performer: names.get(r.performerId) ?? { id: r.performerId, name: null },
      reviewer: names.get(r.reviewerId) ?? { id: r.reviewerId, name: null },
      nextDueOn: r.nextDueOn,
      overdue: r.active && !!r.nextDueOn && r.nextDueOn < today,
      active: r.active,
      revision: r.revision,
    };
  }

  private async names(tx: Transaction, ids: (string | null)[]) {
    const wanted = [...new Set(ids.filter((i): i is string => !!i))];
    if (wanted.length === 0) return new Map<string, { id: string; name: Localized }>();
    const rows = await tx.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, wanted));
    return new Map(rows.map((r) => [r.id, r]));
  }

  // Keeping the calendar (`compliance.manage`, checked by the controller).

  create(auth: AuthContext, input: CreateInput) {
    this.assertText(auth, [input.title], [input.description]);
    if (input.starterCode && !this.starters(auth).items.some((s) => s.code === input.starterCode)) {
      throw new BadRequestException({ code: 'unknown_starter' });
    }
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      await this.assertPeople(tx, input.performerId, input.reviewerId);
      const today = dayOf(new Date(), auth.tenant.timeZone);
      const reference = await nextReference(tx, auth.tenant.id, 'CHK', Number(today.slice(0, 4)));
      const [made] = await tx
        .insert(controlChecks)
        .values({
          tenantId: auth.tenant.id,
          reference,
          title: input.title,
          description: input.description,
          requirements: input.requirements,
          starterCode: input.starterCode ?? null,
          frequencyMonths: input.frequencyMonths,
          performerId: input.performerId,
          reviewerId: input.reviewerId,
          nextDueOn: input.firstDueOn,
          createdBy: auth.user.id,
        })
        .returning({ id: controlChecks.id });
      await tx.insert(controlCheckOccurrences).values({ tenantId: auth.tenant.id, checkId: made.id, dueOn: input.firstDueOn });
      await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'control_check_created', 'control_check', made.id, {
        reference,
        frequencyMonths: input.frequencyMonths,
        performerId: input.performerId,
        reviewerId: input.reviewerId,
        nextDueOn: input.firstDueOn,
        requirements: input.requirements,
        ...(input.starterCode && { starterCode: input.starterCode }),
      });
      return this.view(tx, auth, made.id);
    });
  }

  update(auth: AuthContext, id: string, input: UpdateInput) {
    this.assertText(auth, [input.title], [input.description]);
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const row = await this.changeable(tx, id, input.revision);
      const performerId = input.performerId ?? row.performerId;
      const reviewerId = input.reviewerId ?? row.reviewerId;
      if (input.performerId !== undefined || input.reviewerId !== undefined) {
        await this.assertPeople(tx, performerId, reviewerId, reviewerId !== row.reviewerId);
      }
      const set: Partial<typeof controlChecks.$inferInsert> = {};
      const changed: string[] = [];
      for (const key of ['title', 'description', 'requirements', 'frequencyMonths', 'performerId', 'reviewerId'] as const) {
        if (input[key] !== undefined && JSON.stringify(input[key]) !== JSON.stringify(row[key])) {
          (set as Record<string, unknown>)[key] = input[key];
          changed.push(key);
        }
      }
      if (input.nextDueOn !== undefined && input.nextDueOn !== row.nextDueOn) {
        // Only the occurrence not yet performed moves.
        const open = await this.openOccurrence(tx, id);
        if (!open || open.status !== 'open') throw new ConflictException({ code: 'occurrence_performed' });
        await tx.update(controlCheckOccurrences).set({ dueOn: input.nextDueOn }).where(eq(controlCheckOccurrences.id, open.id));
        set.nextDueOn = input.nextDueOn;
        changed.push('nextDueOn');
      }
      if (changed.length === 0) return this.view(tx, auth, id);
      await tx.update(controlChecks).set({ ...set, revision: row.revision + 1, updatedAt: new Date() }).where(eq(controlChecks.id, id));
      await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'control_check_updated', 'control_check', id, {
        changed,
        ...(set.frequencyMonths !== undefined && { frequencyMonths: { from: row.frequencyMonths, to: set.frequencyMonths } }),
        ...(set.performerId && { performerId: { from: row.performerId, to: set.performerId } }),
        ...(set.reviewerId && { reviewerId: { from: row.reviewerId, to: set.reviewerId } }),
        ...(set.nextDueOn && { nextDueOn: { from: row.nextDueOn, to: set.nextDueOn } }),
        ...(set.requirements && { requirements: { from: row.requirements, to: set.requirements } }),
      });
      return this.view(tx, auth, id);
    });
  }

  /** Ends a check (decision 7): no new occurrence; the open one may still be completed. */
  end(auth: AuthContext, id: string, input: { reason: Localized; revision: number }) {
    this.assertText(auth, [input.reason], []);
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const row = await this.changeable(tx, id, input.revision);
      await tx
        .update(controlChecks)
        .set({ active: false, endedAt: new Date(), endedReason: input.reason, revision: row.revision + 1, updatedAt: new Date() })
        .where(eq(controlChecks.id, id));
      await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'control_check_ended', 'control_check', id, { reasonGiven: true });
      return this.view(tx, auth, id);
    });
  }

  // An occurrence: performed, then signed.

  private async occurrence(tx: Transaction, auth: AuthContext, occurrenceId: string, lock = false) {
    const query = tx.select().from(controlCheckOccurrences).where(eq(controlCheckOccurrences.id, occurrenceId));
    const [occ] = lock ? await query.for('update') : await query;
    if (!occ) throw new NotFoundException();
    const check = await this.readable(tx, auth, occ.checkId);
    return { occ, check };
  }

  /**
   * Records what was done (decision 3), by the check's performer: the
   * result, a note, where the evidence is kept. Again, while not signed.
   * 403 `not_performer`; 409 `occurrence_signed`.
   */
  perform(auth: AuthContext, occurrenceId: string, input: { result: string; note: Localized | null; evidenceReference: string | null }) {
    this.assertText(auth, [], [input.note]);
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const { occ, check } = await this.occurrence(tx, auth, occurrenceId, true);
      if (check.performerId !== auth.user.id) throw new ForbiddenException({ code: 'not_performer' });
      if (occ.status === 'signed') throw new ConflictException({ code: 'occurrence_signed' });
      await tx
        .update(controlCheckOccurrences)
        .set({ status: 'performed', result: input.result, note: input.note, evidenceReference: input.evidenceReference, performedBy: auth.user.id, performedAt: new Date() })
        .where(eq(controlCheckOccurrences.id, occ.id));
      await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'control_check_performed', 'control_check', check.id, {
        occurrenceId: occ.id,
        dueOn: occ.dueOn,
        result: input.result,
        // That one was given, never its text (security review 36, M1).
        evidenceReferenceGiven: !!input.evidenceReference,
      });
      return this.view(tx, auth, check.id);
    });
  }

  /**
   * The independent review (decisions 2 to 5): by the check's reviewer, who
   * did not record the result (403 `same_person`), with their password; the
   * occurrence is then final, and the next one is due a frequency later
   * than this one was. 403 `not_reviewer`; 409 `not_performed`,
   * `occurrence_signed`, and `occurrence_changed` when the result was
   * recorded again since the reviewer read it (`performedAt` differs:
   * security review 36, L1) or its evidence files are not the ones the
   * reviewer saw (`attachmentIds`: security review 38, item 1), checked
   * again under the lock after the password. 403
   * `reviewer_not_compliance_manager` when the reviewer no longer holds
   * compliance.manage for the whole organization (security review 38, item 5).
   */
  async sign(
    auth: AuthContext,
    occurrenceId: string,
    input: { password: string; performedAt: Date; attachmentIds: string[]; reviewNote: Localized | null },
    ip: string | null,
  ) {
    this.assertText(auth, [], [input.reviewNote]);
    await this.tenantDb.withTenant(auth.tenant.id, async (tx) => this.asSeen(tx, await this.signable(tx, auth, occurrenceId, false), input));
    await this.auth.confirmPassword(auth, input.password, 'control_check', ip);
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const { occ, check, evidence } = await this.asSeen(tx, await this.signable(tx, auth, occurrenceId, true), input);
      const now = new Date();
      const signature = await this.signatures.sign(tx, auth.tenant.id, {
        userId: auth.user.id,
        meaning: 'control_check_reviewed',
        subjectType: 'control_check_occurrence',
        subjectId: occ.id,
        content: this.signedContent(check, occ, evidence, input.reviewNote),
      });
      await tx
        .update(controlCheckOccurrences)
        .set({ status: 'signed', reviewedBy: auth.user.id, reviewedAt: now, reviewNote: input.reviewNote, signatureId: signature.id })
        .where(eq(controlCheckOccurrences.id, occ.id));
      let nextDueOn: string | null = null;
      const [locked] = await tx.select().from(controlChecks).where(eq(controlChecks.id, check.id)).for('update');
      if (locked.active) {
        nextDueOn = monthsAfter(occ.dueOn, locked.frequencyMonths);
        await tx.insert(controlCheckOccurrences).values({ tenantId: auth.tenant.id, checkId: check.id, dueOn: nextDueOn }).onConflictDoNothing();
      }
      await tx.update(controlChecks).set({ nextDueOn, revision: locked.revision + 1, updatedAt: now }).where(eq(controlChecks.id, check.id));
      await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'control_check_signed', 'control_check', check.id, {
        occurrenceId: occ.id,
        dueOn: occ.dueOn,
        result: occ.result,
        signatureId: signature.id,
        evidenceFiles: evidence.length,
        nextDueOn,
      });
      return this.view(tx, auth, check.id);
    });
  }

  /**
   * The occurrence as the reviewer saw it, its result and its evidence
   * files, or 409 `occurrence_changed`. Under the signing's lock, a file
   * added or removed meanwhile has committed first or waits (attachments.ts).
   */
  private async asSeen<T extends { occ: Occurrence }>(tx: Transaction, found: T, seen: { performedAt: Date; attachmentIds: string[] }) {
    if (found.occ.performedAt?.getTime() !== seen.performedAt.getTime()) throw new ConflictException({ code: 'occurrence_changed' });
    const evidence = await this.attachments.kept(tx, 'control_check_occurrence', found.occ.id);
    const saw = new Set(seen.attachmentIds);
    if (saw.size !== evidence.length || evidence.some((f) => !saw.has(f.id))) throw new ConflictException({ code: 'occurrence_changed' });
    return { ...found, evidence };
  }

  private async signable(tx: Transaction, auth: AuthContext, occurrenceId: string, lock: boolean) {
    const found = await this.occurrence(tx, auth, occurrenceId, lock);
    const { occ, check } = found;
    if (check.reviewerId !== auth.user.id) throw new ForbiddenException({ code: 'not_reviewer' });
    // The independence 12.4.2.1 asks for holds when signing, not only when
    // named (security review 38, item 5).
    if (!this.manages(auth)) throw new ForbiddenException({ code: 'reviewer_not_compliance_manager' });
    if (occ.status === 'signed') throw new ConflictException({ code: 'occurrence_signed' });
    if (occ.status !== 'performed') throw new ConflictException({ code: 'not_performed' });
    // Independence where it counts: whoever recorded it never signs it.
    if (occ.performedBy === auth.user.id) throw new ForbiddenException({ code: 'same_person' });
    // A result not done or done with issues is signed only with its
    // remediation: a note and at least one action not cancelled (PCI DSS
    // 12.4.2.1; quality review 10, gap 3). 409 `remediation_required`.
    if (occ.result === 'not_done' || occ.result === 'done_with_issues') {
      const raised = (await this.actions.listOf(tx, 'control_check', occ.id)).filter((a) => a.status !== 'cancelled');
      const missing = [...(occ.remediationNote ? [] : ['note']), ...(raised.length > 0 ? [] : ['action'])];
      if (missing.length > 0) throw new ConflictException({ code: 'remediation_required', missing });
    }
    return found;
  }

  /**
   * What the reviewer signs: the check, the due day, what was recorded of
   * it, by whom and when, and the evidence files kept on it, by id and
   * SHA-256 (security review 38, item 1).
   */
  private signedContent(check: Check, occ: Occurrence, evidence: { id: string; sha256: string }[], reviewNote: Localized | null) {
    return {
      check: { id: check.id, reference: check.reference, title: check.title, requirements: check.requirements },
      occurrence: {
        id: occ.id,
        dueOn: occ.dueOn,
        result: occ.result,
        note: occ.note,
        evidenceReference: occ.evidenceReference,
        performedBy: occ.performedBy,
        performedAt: occ.performedAt?.toISOString() ?? null,
        remediationNote: occ.remediationNote,
      },
      evidence: evidence.map((f) => ({ id: f.id, sha256: f.sha256 })),
      reviewNote,
    };
  }
}
