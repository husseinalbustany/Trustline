import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { and, asc, count, desc, eq, inArray, sql } from 'drizzle-orm';
import type { Transaction } from '../database/client.js';
import { providerResponsibilities, providerReviews, providers, users } from '../database/schema.js';
import { TenantDb } from '../database/tenant-db.service.js';
import type { AuthContext } from '../identity/auth.service.js';
import { ProvisioningService } from '../identity/provisioning.service.js';
import { fitsLanguages, type Localized } from '../i18n/locales.js';
import { dayOf, shiftDay } from '../i18n/time-zones.js';
import { nextReference } from '../incidents/reference.js';
import { REQUIREMENTS, type CreateInput, type UpdateInput } from './input.js';

type Provider = typeof providers.$inferSelect;
type Line = { requirement: string; responsibility: string; note: Localized | null };

const PAGE = 20;
/** How far ahead an AOC's expiry or a review day counts as coming up (decision 6). */
export const DUE_WITHIN_DAYS = 30;

/** The same day a year later; 29 February gives 28 February. */
export function yearAfter(day: string) {
  const [y, m, d] = day.split('-').map(Number);
  const next = new Date(Date.UTC(y + 1, m - 1, d));
  if (next.getUTCMonth() !== m - 1) next.setUTCDate(0);
  return next.toISOString().slice(0, 10);
}

/** What a provider's standing is today: its AOC and its review, each `ok`, `due` (within 30 days) or `past`. */
export function standingOf(p: Pick<Provider, 'status' | 'aocExpiresOn' | 'nextReviewOn'>, today: string) {
  const soon = shiftDay(today, DUE_WITHIN_DAYS);
  const of = (day: string | null, pastWhen: (d: string) => boolean) =>
    p.status === 'ended' || !day ? null : pastWhen(day) ? ('past' as const) : day <= soon ? ('due' as const) : ('ok' as const);
  return {
    // Expired on the day it expires.
    aoc: of(p.aocExpiresOn, (d) => d <= today),
    // Overdue from the day after the review day.
    review: of(p.nextReviewOn, (d) => d < today),
  };
}

/**
 * The register of third-party service providers
 * (docs/specs/third-party-providers.md, PCI DSS 12.8): read with
 * `providers.view`, kept with `providers.manage`, both for the whole
 * organization (checked by the controller). Every change is audited in
 * its transaction; an ended provider is changed no more (409
 * `provider_ended`). Another client's provider is 404.
 */
@Injectable()
export class ProvidersService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly provisioning: ProvisioningService,
  ) {}

  private assertText(auth: AuthContext, required: (Localized | undefined)[], optional: (Localized | null | undefined)[]) {
    if (required.some((t) => t !== undefined && !fitsLanguages(t, auth.tenant)) || optional.some((t) => t !== undefined && !fitsLanguages(t, auth.tenant, { required: false }))) {
      throw new BadRequestException({ code: 'language_mismatch' });
    }
  }

  /** An owner is an active member of staff. */
  private async assertOwner(tx: Transaction, userId: string) {
    const [owner] = await tx
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.id, userId), eq(users.status, 'active'), eq(users.kind, 'staff')));
    if (!owner) throw new BadRequestException({ code: 'unknown_owner' });
  }

  /**
   * The AOC's dates as they will be: only with `aoc` (400
   * `aoc_without_attestation`), its expiry after its date (400
   * `aoc_expires_before`), and a year after it when not given.
   */
  private aocOf(compliance: string, aocDate: string | null, aocExpiresOn: string | null) {
    if (compliance !== 'aoc') {
      if (aocDate || aocExpiresOn) throw new BadRequestException({ code: 'aoc_without_attestation' });
      return { aocDate: null, aocExpiresOn: null };
    }
    const expires = aocExpiresOn ?? (aocDate ? yearAfter(aocDate) : null);
    if (aocDate && expires && expires <= aocDate) throw new BadRequestException({ code: 'aoc_expires_before', field: 'aocExpiresOn' });
    return { aocDate, aocExpiresOn: expires };
  }

  private async found(tx: Transaction, id: string, lock = false) {
    const query = tx.select().from(providers).where(eq(providers.id, id));
    const [row] = lock ? await query.for('update') : await query;
    if (!row) throw new NotFoundException();
    return row;
  }

  /** A provider to change: at its revision (409 `stale_provider`), not ended (409 `provider_ended`). */
  private async changeable(tx: Transaction, id: string, revision: number) {
    const row = await this.found(tx, id, true);
    if (row.revision !== revision) throw new ConflictException({ code: 'stale_provider' });
    if (row.status === 'ended') throw new ConflictException({ code: 'provider_ended' });
    return row;
  }

  private async touch(tx: Transaction, row: Provider, set: Partial<typeof providers.$inferInsert> = {}) {
    await tx
      .update(providers)
      .set({ ...set, revision: row.revision + 1, updatedAt: new Date() })
      .where(eq(providers.id, row.id));
  }

  // Reading.

  list(auth: AuthContext, query: { status?: string; q?: string; page: number }) {
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const like = query.q ? `%${query.q.replace(/[\\%_]/g, (c) => `\\${c}`)}%` : null;
      const where = and(
        query.status ? eq(providers.status, query.status) : undefined,
        like ? sql`(${providers.reference} ilike ${like} or exists (select from jsonb_each_text(${providers.name}) t where t.value ilike ${like}))` : undefined,
      );
      const [{ total }] = await tx.select({ total: count() }).from(providers).where(where);
      const rows = await tx
        .select({
          id: providers.id,
          reference: providers.reference,
          name: providers.name,
          status: providers.status,
          accountData: providers.accountData,
          compliance: providers.compliance,
          aocExpiresOn: providers.aocExpiresOn,
          nextReviewOn: providers.nextReviewOn,
          ownerId: providers.ownerId,
          ownerName: users.name,
        })
        .from(providers)
        .innerJoin(users, eq(users.id, providers.ownerId))
        .where(where)
        .orderBy(asc(providers.reference))
        .limit(PAGE)
        .offset((query.page - 1) * PAGE);
      const today = dayOf(new Date(), auth.tenant.timeZone);
      return {
        total,
        page: query.page,
        pageSize: PAGE,
        items: rows.map(({ ownerId, ownerName, ...r }) => ({ ...r, owner: { id: ownerId, name: ownerName }, standing: standingOf(r, today) })),
      };
    });
  }

  /**
   * One provider, for a reader of the register; or for its owner, who is
   * reminded of it. Anyone else: 403, whether it exists or not.
   */
  get(auth: AuthContext, id: string, readsRegister: boolean) {
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      if (!readsRegister) {
        const [own] = await tx.select({ id: providers.id }).from(providers).where(and(eq(providers.id, id), eq(providers.ownerId, auth.user.id)));
        if (!own) throw new ForbiddenException({ code: 'missing_permission', permission: 'providers.view' });
      }
      return this.view(tx, auth, id);
    });
  }

  private async view(tx: Transaction, auth: AuthContext, id: string) {
    const row = await this.found(tx, id);
    const lines = await tx
      .select({ requirement: providerResponsibilities.requirement, responsibility: providerResponsibilities.responsibility, note: providerResponsibilities.note })
      .from(providerResponsibilities)
      .where(eq(providerResponsibilities.providerId, id));
    const reviews = await tx
      .select({
        id: providerReviews.id,
        reviewedOn: providerReviews.reviewedOn,
        outcome: providerReviews.outcome,
        aocDate: providerReviews.aocDate,
        aocExpiresOn: providerReviews.aocExpiresOn,
        note: providerReviews.note,
        reviewedBy: providerReviews.reviewedBy,
        reviewerName: users.name,
        createdAt: providerReviews.createdAt,
      })
      .from(providerReviews)
      .innerJoin(users, eq(users.id, providerReviews.reviewedBy))
      .where(eq(providerReviews.providerId, id))
      .orderBy(desc(providerReviews.reviewedOn), desc(providerReviews.createdAt));
    const people = await tx.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, [row.ownerId]));
    const today = dayOf(new Date(), auth.tenant.timeZone);
    return {
      id: row.id,
      reference: row.reference,
      name: row.name,
      services: row.services,
      accountData: row.accountData,
      status: row.status,
      owner: { id: row.ownerId, name: people[0]?.name ?? null },
      dueDiligenceOn: row.dueDiligenceOn,
      dueDiligenceNote: row.dueDiligenceNote,
      writtenAcknowledgement: row.writtenAcknowledgement,
      agreementSignedOn: row.agreementSignedOn,
      agreementReference: row.agreementReference,
      compliance: row.compliance,
      aocDate: row.aocDate,
      aocExpiresOn: row.aocExpiresOn,
      nextReviewOn: row.nextReviewOn,
      ended: row.endedOn ? { on: row.endedOn, reason: row.endedReason } : null,
      standing: standingOf(row, today),
      // Every requirement, in order; one not stated is null.
      responsibilities: REQUIREMENTS.map((requirement) => {
        const l = lines.find((x) => x.requirement === requirement);
        return { requirement, responsibility: l?.responsibility ?? null, note: l?.note ?? null };
      }),
      reviews: reviews.map(({ reviewedBy, reviewerName, createdAt, ...r }) => ({ ...r, reviewedBy: { id: reviewedBy, name: reviewerName }, recordedAt: createdAt.toISOString() })),
      createdAt: row.createdAt.toISOString(),
      revision: row.revision,
    };
  }

  // Changing.

  create(auth: AuthContext, input: CreateInput) {
    this.assertText(auth, [input.name, input.services], [input.dueDiligenceNote]);
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      await this.assertOwner(tx, input.ownerId);
      const aoc = this.aocOf(input.compliance, input.aocDate, input.aocExpiresOn);
      const today = dayOf(new Date(), auth.tenant.timeZone);
      const reference = await nextReference(tx, auth.tenant.id, 'TPP', Number(today.slice(0, 4)));
      const [made] = await tx
        .insert(providers)
        .values({
          tenantId: auth.tenant.id,
          reference,
          name: input.name,
          services: input.services,
          accountData: input.accountData,
          status: input.status,
          ownerId: input.ownerId,
          dueDiligenceOn: input.dueDiligenceOn,
          dueDiligenceNote: input.dueDiligenceNote ?? null,
          writtenAcknowledgement: input.writtenAcknowledgement,
          agreementSignedOn: input.agreementSignedOn,
          agreementReference: input.agreementReference,
          compliance: input.compliance,
          ...aoc,
          // Active: its first review a year on, unless said (12.8.4).
          nextReviewOn: input.nextReviewOn ?? (input.status === 'active' ? yearAfter(today) : null),
          createdBy: auth.user.id,
        })
        .returning({ id: providers.id });
      await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'provider_created', 'provider', made.id, {
        reference,
        status: input.status,
        accountData: input.accountData,
        ownerId: input.ownerId,
        compliance: input.compliance,
      });
      return this.view(tx, auth, made.id);
    });
  }

  update(auth: AuthContext, id: string, input: UpdateInput) {
    this.assertText(auth, [input.name, input.services], [input.dueDiligenceNote]);
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const row = await this.changeable(tx, id, input.revision);
      if (input.ownerId !== undefined && input.ownerId !== row.ownerId) await this.assertOwner(tx, input.ownerId);
      // Back to onboarding once active: not so.
      if (input.status === 'onboarding' && row.status === 'active') throw new ConflictException({ code: 'already_active' });
      const { revision: _r, ...asked } = input;
      const next = { ...row, ...Object.fromEntries(Object.entries(asked).filter(([, v]) => v !== undefined)) } as Provider;
      // Leaving `aoc` clears its dates, unless new ones are sent (400); a new
      // AOC date without an expiry is valid for a year.
      const aoc =
        next.compliance !== 'aoc'
          ? this.aocOf(next.compliance, input.aocDate ?? null, input.aocExpiresOn ?? null)
          : this.aocOf('aoc', next.aocDate, input.aocExpiresOn !== undefined || input.aocDate === undefined ? next.aocExpiresOn : null);
      next.aocDate = aoc.aocDate;
      next.aocExpiresOn = aoc.aocExpiresOn;
      if (next.status === 'active' && row.status === 'onboarding' && !next.nextReviewOn) next.nextReviewOn = yearAfter(dayOf(new Date(), auth.tenant.timeZone));
      const keys = ['status', 'name', 'services', 'accountData', 'ownerId', 'dueDiligenceOn', 'dueDiligenceNote', 'writtenAcknowledgement', 'agreementSignedOn', 'agreementReference', 'compliance', 'aocDate', 'aocExpiresOn', 'nextReviewOn'] as const;
      const changed = keys.filter((k) => JSON.stringify(next[k] ?? null) !== JSON.stringify(row[k] ?? null));
      if (changed.length > 0) {
        await this.touch(tx, row, Object.fromEntries(changed.map((k) => [k, next[k] ?? null])));
        await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'provider_updated', 'provider', id, {
          changed: [...changed].sort(),
          ...(changed.includes('status') && { status: { from: row.status, to: next.status } }),
          ...(changed.includes('ownerId') && { ownerId: { from: row.ownerId, to: next.ownerId } }),
          ...(changed.includes('compliance') && { compliance: { from: row.compliance, to: next.compliance } }),
          ...(changed.includes('aocExpiresOn') && { aocExpiresOn: { from: row.aocExpiresOn, to: next.aocExpiresOn } }),
          ...(changed.includes('nextReviewOn') && { nextReviewOn: { from: row.nextReviewOn, to: next.nextReviewOn } }),
        });
      }
      return this.view(tx, auth, id);
    });
  }

  /** Ends the relationship, with the day and why. Its reminders stop. */
  end(auth: AuthContext, id: string, input: { endedOn: string; reason: Localized; revision: number }) {
    this.assertText(auth, [input.reason], []);
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const row = await this.changeable(tx, id, input.revision);
      await this.touch(tx, row, { status: 'ended', endedOn: input.endedOn, endedReason: input.reason });
      await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'provider_ended', 'provider', id, { endedOn: input.endedOn });
      return this.view(tx, auth, id);
    });
  }

  /** The responsibility matrix (12.8.5), replaced whole. 400 `duplicate_requirement` for a requirement twice. */
  setResponsibilities(auth: AuthContext, id: string, input: { lines: Line[]; revision: number }) {
    this.assertText(auth, [], input.lines.map((l) => l.note));
    if (new Set(input.lines.map((l) => l.requirement)).size !== input.lines.length) throw new BadRequestException({ code: 'duplicate_requirement' });
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const row = await this.changeable(tx, id, input.revision);
      await tx.delete(providerResponsibilities).where(eq(providerResponsibilities.providerId, id));
      if (input.lines.length > 0) {
        await tx.insert(providerResponsibilities).values(
          input.lines.map((l) => ({ tenantId: auth.tenant.id, providerId: id, requirement: l.requirement, responsibility: l.responsibility, note: l.note ?? null })),
        );
      }
      await this.touch(tx, row);
      const order = (r: string) => Number(r);
      await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'provider_responsibilities_set', 'provider', id, {
        responsibilities: [...input.lines].sort((a, b) => order(a.requirement) - order(b.requirement)).map((l) => `${l.requirement}: ${l.responsibility}`),
      });
      return this.view(tx, auth, id);
    });
  }

  /**
   * A yearly review (12.8.4), never changed afterwards: its day (not in the
   * future, 400 `review_in_future`), outcome, a new AOC's dates if one was
   * seen, and a note. The next review a year after it.
   */
  review(auth: AuthContext, id: string, input: { reviewedOn: string; outcome: string; aocDate: string | null; aocExpiresOn: string | null; note: Localized | null; revision: number }) {
    this.assertText(auth, [], [input.note]);
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const row = await this.changeable(tx, id, input.revision);
      if (input.reviewedOn > dayOf(new Date(), auth.tenant.timeZone)) throw new BadRequestException({ code: 'review_in_future', field: 'reviewedOn' });
      if (input.aocExpiresOn && !input.aocDate) throw new BadRequestException({ code: 'aoc_date_required', field: 'aocDate' });
      const aoc = input.aocDate ? this.aocOf('aoc', input.aocDate, input.aocExpiresOn) : null;
      const [made] = await tx
        .insert(providerReviews)
        .values({
          tenantId: auth.tenant.id,
          providerId: id,
          reviewedOn: input.reviewedOn,
          outcome: input.outcome,
          aocDate: aoc?.aocDate ?? null,
          aocExpiresOn: aoc?.aocExpiresOn ?? null,
          note: input.note ?? null,
          reviewedBy: auth.user.id,
        })
        .returning({ id: providerReviews.id });
      const nextReviewOn = yearAfter(input.reviewedOn);
      await this.touch(tx, row, { nextReviewOn, ...(aoc && { compliance: 'aoc', ...aoc }) });
      await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'provider_reviewed', 'provider', id, {
        reviewId: made.id,
        reviewedOn: input.reviewedOn,
        outcome: input.outcome,
        ...(aoc && { aocExpiresOn: aoc.aocExpiresOn }),
        nextReviewOn,
      });
      return this.view(tx, auth, id);
    });
  }

  /**
   * For the morning digest: the active providers this person looks after
   * (their own, or all for one who manages providers) whose AOC or review
   * is due within 30 days or past.
   */
  dueFor(auth: AuthContext, manages: boolean) {
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const today = dayOf(new Date(), auth.tenant.timeZone);
      const soon = shiftDay(today, DUE_WITHIN_DAYS);
      const rows = await tx
        .select({ id: providers.id, reference: providers.reference, status: providers.status, aocExpiresOn: providers.aocExpiresOn, nextReviewOn: providers.nextReviewOn })
        .from(providers)
        .where(
          and(
            sql`${providers.status} <> 'ended'`,
            manages ? undefined : eq(providers.ownerId, auth.user.id),
            sql`(${providers.aocExpiresOn} <= ${soon}::date or ${providers.nextReviewOn} <= ${soon}::date)`,
          ),
        )
        .orderBy(asc(providers.reference));
      return rows.map((r) => {
        const s = standingOf(r, today);
        return { id: r.id, reference: r.reference, overdue: s.aoc === 'past' || s.review === 'past' };
      });
    });
  }
}
