import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { and, asc, eq, inArray, isNull, max } from 'drizzle-orm';
import type { Transaction } from '../database/client.js';
import {
  investigationCategories,
  investigationCauses,
  investigationNotes,
  investigationNoteVersions,
  investigationRecommendationCauses,
  investigationRecommendations,
  investigationTimeline,
  investigationWhyChains,
  users,
} from '../database/schema.js';
import { TenantDb } from '../database/tenant-db.service.js';
import type { AuthContext } from '../identity/auth.service.js';
import { ProvisioningService } from '../identity/provisioning.service.js';
import { fitsLanguages, sameText, type Localized } from '../i18n/locales.js';
import { dayOf, startOfDay } from '../i18n/time-zones.js';
import type { MomentInput } from './input.js';
import { InvestigationsService } from './investigations.service.js';

export type EntryKind = 'timeline' | 'note' | 'chain' | 'category' | 'cause';

/** How the audit names each kind of entry and each classification (worded in `audit/wording`). */
const AUDITED_AS: Record<EntryKind, string> = {
  timeline: 'timeline_entry',
  note: 'investigation_note',
  chain: 'why_chain',
  category: 'fishbone_category',
  cause: 'cause',
};
const classAudited = (c: 'none' | 'contributing' | 'root') => (c === 'none' ? 'unclassified' : c);

const TABLES = {
  timeline: investigationTimeline,
  note: investigationNotes,
  chain: investigationWhyChains,
  category: investigationCategories,
  cause: investigationCauses,
} as const;

type AnalysisTable = (typeof TABLES)[EntryKind];

type Caller = { auth: AuthContext; id: string };

/**
 * The analysis of an investigation (docs/specs/investigations.md, step 2,
 * decisions 8 to 12): its timeline, notes, chains of 5 Whys, the fishbone's
 * categories and the causes, classified. Read by whoever reads the
 * investigation, but the notes only by its team and managers; written by
 * the team and the managers while it is open. Each entry carries its own
 * revision, so two members writing different entries never collide. The
 * audit says what kind of entry and which, never its text.
 */
@Injectable()
export class AnalysisService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly provisioning: ProvisioningService,
    private readonly investigations: InvestigationsService,
  ) {}

  // Reading.

  get(auth: AuthContext, id: string) {
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const { row, onTeam, manages } = await this.investigations.readable(tx, auth, id);
      return { revision: row.revision, ...(await this.analysisOf(tx, auth, id, onTeam || manages)), canWrite: (onTeam || manages) && row.status === 'open' };
    });
  }

  /** The analysis as it stands; the notes only when `withNotes`. Also for the report (step 4). */
  async analysisOf(tx: Transaction, auth: AuthContext, id: string, withNotes: boolean) {
    const live = (t: AnalysisTable) => and(eq(t.investigationId, id), isNull(t.removedAt));
    const timeline = await tx
      .select({
        id: investigationTimeline.id,
        at: investigationTimeline.at,
        precision: investigationTimeline.precision,
        text: investigationTimeline.text,
        source: investigationTimeline.source,
        writtenBy: investigationTimeline.writtenBy,
        writtenAt: investigationTimeline.writtenAt,
        revision: investigationTimeline.revision,
      })
      .from(investigationTimeline)
      .where(live(investigationTimeline))
      .orderBy(asc(investigationTimeline.at), asc(investigationTimeline.writtenAt));
    const notes = withNotes
      ? await tx
          .select({
            id: investigationNotes.id,
            kind: investigationNotes.kind,
            text: investigationNotes.text,
            evidenceReference: investigationNotes.evidenceReference,
            writtenBy: investigationNotes.writtenBy,
            writtenAt: investigationNotes.writtenAt,
            correctedAt: investigationNotes.correctedAt,
            correctedBy: investigationNotes.correctedBy,
            correctionReason: investigationNotes.correctionReason,
            revision: investigationNotes.revision,
          })
          .from(investigationNotes)
          .where(live(investigationNotes))
          .orderBy(asc(investigationNotes.writtenAt))
      : null;
    const chains = await tx
      .select({
        id: investigationWhyChains.id,
        problem: investigationWhyChains.problem,
        whys: investigationWhyChains.whys,
        position: investigationWhyChains.position,
        writtenBy: investigationWhyChains.writtenBy,
        writtenAt: investigationWhyChains.writtenAt,
        revision: investigationWhyChains.revision,
      })
      .from(investigationWhyChains)
      .where(live(investigationWhyChains))
      .orderBy(asc(investigationWhyChains.position));
    const categories = await tx
      .select({
        id: investigationCategories.id,
        code: investigationCategories.code,
        name: investigationCategories.name,
        position: investigationCategories.position,
        revision: investigationCategories.revision,
      })
      .from(investigationCategories)
      .where(live(investigationCategories))
      .orderBy(asc(investigationCategories.position));
    const causes = await tx
      .select({
        id: investigationCauses.id,
        text: investigationCauses.text,
        categoryId: investigationCauses.categoryId,
        chainId: investigationCauses.chainId,
        classification: investigationCauses.classification,
        writtenBy: investigationCauses.writtenBy,
        writtenAt: investigationCauses.writtenAt,
        revision: investigationCauses.revision,
      })
      .from(investigationCauses)
      .where(live(investigationCauses))
      .orderBy(asc(investigationCauses.writtenAt), asc(investigationCauses.id));
    const authorIds = [
      ...new Set([...timeline, ...(notes ?? []), ...chains, ...causes].flatMap((e) => ['correctedBy' in e && e.correctedBy ? [e.correctedBy] : [], e.writtenBy].flat())),
    ];
    const people =
      authorIds.length > 0 ? await tx.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, authorIds)) : [];
    const nameOf = (userId: string | null) => (userId ? (people.find((p) => p.id === userId) ?? null) : null);
    const tz = auth.tenant.timeZone;
    return {
      timeline: timeline.map(({ writtenBy, ...e }) => ({
        ...e,
        on: dayOf(e.at, tz),
        writtenBy: nameOf(writtenBy),
      })),
      notes: notes?.map(({ writtenBy, correctedBy, ...n }) => ({ ...n, writtenBy: nameOf(writtenBy), correctedBy: nameOf(correctedBy) })) ?? null,
      chains: chains.map(({ writtenBy, ...c }) => ({ ...c, writtenBy: nameOf(writtenBy) })),
      categories,
      causes: causes.map(({ writtenBy, ...c }) => ({ ...c, writtenBy: nameOf(writtenBy) })),
      rootCauses: causes.filter((c) => c.classification === 'root').length,
      contributingFactors: causes.filter((c) => c.classification === 'contributing').length,
    };
  }

  // The timeline (decision 9).

  addTimeline(auth: AuthContext, id: string, input: { moment: MomentInput; text: Localized; source: 'statement' | 'record' | 'observation' }) {
    this.assertLanguages(auth, input.text);
    return this.write({ auth, id }, async (tx) => {
      const [made] = await tx
        .insert(investigationTimeline)
        .values({ tenantId: auth.tenant.id, investigationId: id, writtenBy: auth.user.id, ...this.momentOf(auth, input.moment), text: input.text, source: input.source })
        .returning({ id: investigationTimeline.id });
      return this.added(tx, auth, id, 'timeline', made.id);
    });
  }

  updateTimeline(
    auth: AuthContext,
    id: string,
    entryId: string,
    input: { moment?: MomentInput; text?: Localized; source?: 'statement' | 'record' | 'observation'; revision: number },
  ) {
    if (input.text) this.assertLanguages(auth, input.text);
    return this.write({ auth, id }, async (tx) => {
      const [entry] = await tx
        .select({ text: investigationTimeline.text, at: investigationTimeline.at, precision: investigationTimeline.precision, source: investigationTimeline.source, revision: investigationTimeline.revision })
        .from(investigationTimeline)
        .where(this.entryWhere(investigationTimeline, id, entryId))
        .for('update');
      this.assertEntry(entry, input.revision);
      const set: Partial<typeof investigationTimeline.$inferInsert> = {};
      const changed: string[] = [];
      if (input.moment) {
        const next = this.momentOf(auth, input.moment);
        if (next.at.getTime() !== entry.at.getTime() || next.precision !== entry.precision) {
          Object.assign(set, next);
          changed.push('moment');
        }
      }
      if (input.text && !sameText(input.text, entry.text)) {
        set.text = input.text;
        changed.push('text');
      }
      if (input.source && input.source !== entry.source) {
        set.source = input.source;
        changed.push('source');
      }
      return this.changed(tx, auth, id, 'timeline', investigationTimeline, entryId, entry.revision, set, changed);
    });
  }

  // Notes (decision 8): one language, corrected with a reason.

  addNote(auth: AuthContext, id: string, input: { kind: 'interview' | 'evidence' | 'observation' | 'meeting'; text: Localized; evidenceReference?: string | null }) {
    this.assertNoteLanguage(auth, input.text);
    return this.write({ auth, id }, async (tx) => {
      const [made] = await tx
        .insert(investigationNotes)
        .values({ tenantId: auth.tenant.id, investigationId: id, writtenBy: auth.user.id, kind: input.kind, text: input.text, evidenceReference: input.evidenceReference ?? null })
        .returning({ id: investigationNotes.id });
      return this.added(tx, auth, id, 'note', made.id, { noteKind: input.kind });
    });
  }

  correctNote(auth: AuthContext, id: string, noteId: string, input: { text?: Localized; evidenceReference?: string | null; reason: string; revision: number }) {
    if (input.text) this.assertNoteLanguage(auth, input.text);
    return this.write({ auth, id }, async (tx) => {
      const [entry] = await tx
        .select({ text: investigationNotes.text, evidenceReference: investigationNotes.evidenceReference, revision: investigationNotes.revision })
        .from(investigationNotes)
        .where(this.entryWhere(investigationNotes, id, noteId))
        .for('update');
      this.assertEntry(entry, input.revision);
      const set: Partial<typeof investigationNotes.$inferInsert> = {};
      const changed: string[] = [];
      if (input.text && !sameText(input.text, entry.text)) {
        set.text = input.text;
        changed.push('text');
      }
      if (input.evidenceReference !== undefined && input.evidenceReference !== entry.evidenceReference) {
        set.evidenceReference = input.evidenceReference;
        changed.push('evidenceReference');
      }
      if (changed.length > 0) {
        Object.assign(set, { correctedAt: new Date(), correctedBy: auth.user.id, correctionReason: input.reason });
        // What it said before, kept (security review 28, L3).
        await tx.insert(investigationNoteVersions).values({
          tenantId: auth.tenant.id,
          noteId,
          text: entry.text,
          evidenceReference: entry.evidenceReference,
          revision: entry.revision,
          replacedBy: auth.user.id,
        });
      }
      return this.changed(tx, auth, id, 'note', investigationNotes, noteId, entry.revision, set, changed, { reasonGiven: true });
    });
  }

  // Chains of 5 Whys (decision 10).

  addChain(auth: AuthContext, id: string, input: { problem: Localized; whys: Localized[] }) {
    for (const t of [input.problem, ...input.whys]) this.assertLanguages(auth, t);
    return this.write({ auth, id }, async (tx) => {
      const position = await this.nextPosition(tx, investigationWhyChains, id);
      const [made] = await tx
        .insert(investigationWhyChains)
        .values({ tenantId: auth.tenant.id, investigationId: id, writtenBy: auth.user.id, problem: input.problem, whys: input.whys, position })
        .returning({ id: investigationWhyChains.id });
      return this.added(tx, auth, id, 'chain', made.id, { whys: input.whys.length });
    });
  }

  updateChain(auth: AuthContext, id: string, chainId: string, input: { problem?: Localized; whys?: Localized[]; revision: number }) {
    for (const t of [input.problem, ...(input.whys ?? [])]) if (t) this.assertLanguages(auth, t);
    return this.write({ auth, id }, async (tx) => {
      const [entry] = await tx
        .select({ problem: investigationWhyChains.problem, whys: investigationWhyChains.whys, revision: investigationWhyChains.revision })
        .from(investigationWhyChains)
        .where(this.entryWhere(investigationWhyChains, id, chainId))
        .for('update');
      this.assertEntry(entry, input.revision);
      const set: Partial<typeof investigationWhyChains.$inferInsert> = {};
      const changed: string[] = [];
      if (input.problem && !sameText(input.problem, entry.problem)) {
        set.problem = input.problem;
        changed.push('problem');
      }
      if (input.whys && (input.whys.length !== entry.whys.length || input.whys.some((w, i) => !sameText(w, entry.whys[i])))) {
        set.whys = input.whys;
        changed.push('whys');
      }
      return this.changed(tx, auth, id, 'chain', investigationWhyChains, chainId, entry.revision, set, changed, set.whys ? { whys: input.whys!.length } : {});
    });
  }

  // The fishbone's categories (decision 11).

  addCategory(auth: AuthContext, id: string, input: { name: Localized }) {
    this.assertLanguages(auth, input.name);
    return this.write({ auth, id }, async (tx) => {
      const position = await this.nextPosition(tx, investigationCategories, id);
      const [made] = await tx
        .insert(investigationCategories)
        .values({ tenantId: auth.tenant.id, investigationId: id, writtenBy: auth.user.id, name: input.name, position })
        .returning({ id: investigationCategories.id });
      return this.added(tx, auth, id, 'category', made.id);
    });
  }

  /** Renames a team's own category; a starting one keeps its wording (409 `starting_category`). */
  renameCategory(auth: AuthContext, id: string, categoryId: string, input: { name: Localized; revision: number }) {
    this.assertLanguages(auth, input.name);
    return this.write({ auth, id }, async (tx) => {
      const [entry] = await tx
        .select({ code: investigationCategories.code, name: investigationCategories.name, revision: investigationCategories.revision })
        .from(investigationCategories)
        .where(this.entryWhere(investigationCategories, id, categoryId))
        .for('update');
      this.assertEntry(entry, input.revision);
      if (entry.code) throw new ConflictException({ code: 'starting_category' });
      const changed = sameText(input.name, entry.name) ? [] : ['name'];
      return this.changed(tx, auth, id, 'category', investigationCategories, categoryId, entry.revision, { name: input.name }, changed);
    });
  }

  // Causes (decision 12).

  addCause(auth: AuthContext, id: string, input: { text: Localized; categoryId?: string | null; chainId?: string | null; classification: 'none' | 'contributing' | 'root' }) {
    this.assertLanguages(auth, input.text);
    return this.write({ auth, id }, async (tx) => {
      await this.assertPlace(tx, id, input.categoryId, input.chainId);
      const [made] = await tx
        .insert(investigationCauses)
        .values({
          tenantId: auth.tenant.id,
          investigationId: id,
          writtenBy: auth.user.id,
          text: input.text,
          categoryId: input.categoryId ?? null,
          chainId: input.chainId ?? null,
          classification: input.classification,
        })
        .returning({ id: investigationCauses.id });
      return this.added(tx, auth, id, 'cause', made.id, { classification: classAudited(input.classification) });
    });
  }

  updateCause(
    auth: AuthContext,
    id: string,
    causeId: string,
    input: { text?: Localized; categoryId?: string | null; chainId?: string | null; classification?: 'none' | 'contributing' | 'root'; revision: number },
  ) {
    if (input.text) this.assertLanguages(auth, input.text);
    return this.write({ auth, id }, async (tx) => {
      const [entry] = await tx
        .select({
          text: investigationCauses.text,
          categoryId: investigationCauses.categoryId,
          chainId: investigationCauses.chainId,
          classification: investigationCauses.classification,
          revision: investigationCauses.revision,
        })
        .from(investigationCauses)
        .where(this.entryWhere(investigationCauses, id, causeId))
        .for('update');
      this.assertEntry(entry, input.revision);
      await this.assertPlace(tx, id, input.categoryId, input.chainId);
      const set: Partial<typeof investigationCauses.$inferInsert> = {};
      const changed: string[] = [];
      if (input.text && !sameText(input.text, entry.text)) {
        set.text = input.text;
        changed.push('text');
      }
      if (input.categoryId !== undefined && input.categoryId !== entry.categoryId) {
        set.categoryId = input.categoryId;
        changed.push('categoryId');
      }
      if (input.chainId !== undefined && input.chainId !== entry.chainId) {
        set.chainId = input.chainId;
        changed.push('chainId');
      }
      if (input.classification && input.classification !== entry.classification) {
        set.classification = input.classification;
        changed.push('classification');
      }
      return this.changed(
        tx,
        auth,
        id,
        'cause',
        investigationCauses,
        causeId,
        entry.revision,
        set,
        changed,
        set.classification ? { classification: { from: classAudited(entry.classification), to: classAudited(set.classification) } } : {},
      );
    });
  }

  // Taking off.

  /**
   * Takes an entry off (kept, with when and by whom). A category or a chain
   * that a cause still stands under stays (409 `in_use`); so does a cause a
   * recommendation answers (step 3).
   */
  remove(auth: AuthContext, id: string, kind: EntryKind, entryId: string, revision: number) {
    return this.write({ auth, id }, async (tx) => {
      const table = TABLES[kind] as typeof investigationTimeline;
      const [entry] = await tx.select({ revision: table.revision }).from(table).where(this.entryWhere(table, id, entryId)).for('update');
      this.assertEntry(entry, revision);
      if (kind === 'category' || kind === 'chain') {
        const column = kind === 'category' ? investigationCauses.categoryId : investigationCauses.chainId;
        const [used] = await tx
          .select({ id: investigationCauses.id })
          .from(investigationCauses)
          .where(and(eq(investigationCauses.investigationId, id), eq(column, entryId), isNull(investigationCauses.removedAt)))
          .limit(1);
        if (used) throw new ConflictException({ code: 'in_use' });
      }
      if (kind === 'cause') {
        const [answered] = await tx
          .select({ id: investigationRecommendations.id })
          .from(investigationRecommendationCauses)
          .innerJoin(investigationRecommendations, eq(investigationRecommendations.id, investigationRecommendationCauses.recommendationId))
          .where(and(eq(investigationRecommendationCauses.causeId, entryId), isNull(investigationRecommendations.removedAt)))
          .limit(1);
        if (answered) throw new ConflictException({ code: 'in_use' });
      }
      await tx
        .update(table)
        .set({ removedAt: new Date(), removedBy: auth.user.id, revision: entry.revision + 1, updatedAt: new Date() })
        .where(eq(table.id, entryId));
      await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'investigation_entry_removed', 'investigation', id, { entry: AUDITED_AS[kind], entryId });
      return { removed: true };
    });
  }

  // Shared.

  /**
   * Runs a write on the analysis: the investigation read by the caller
   * (else 404), the caller on its team or managing it (else 403
   * `not_on_team`), open (else 409 `not_open`). The investigation's row is
   * locked, so a submission (step 4) waits for the write and sees it.
   */
  async write<T>(caller: Caller, work: (tx: Transaction) => Promise<T>) {
    return this.tenantDb.withTenant(caller.auth.tenant.id, async (tx) => {
      await this.writable(tx, caller.auth, caller.id);
      return work(tx);
    });
  }

  async writable(tx: Transaction, auth: AuthContext, id: string) {
    const found = await this.investigations.readable(tx, auth, id, true);
    if (!found.onTeam && !found.manages) throw new ForbiddenException({ code: 'not_on_team' });
    if (found.row.status !== 'open') throw new ConflictException({ code: 'not_open' });
    return found;
  }

  private async added(tx: Transaction, auth: AuthContext, id: string, kind: EntryKind, entryId: string, extra: Record<string, unknown> = {}) {
    await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'investigation_entry_added', 'investigation', id, { entry: AUDITED_AS[kind], entryId, ...extra });
    return { id: entryId, revision: 1 };
  }

  private async changed(
    tx: Transaction,
    auth: AuthContext,
    id: string,
    kind: EntryKind,
    table: AnalysisTable,
    entryId: string,
    revision: number,
    set: object,
    changed: string[],
    extra: Record<string, unknown> = {},
  ) {
    if (changed.length === 0) return { id: entryId, revision };
    const t = table as typeof investigationTimeline;
    await tx
      .update(t)
      .set({ ...set, revision: revision + 1, updatedAt: new Date() })
      .where(eq(t.id, entryId));
    await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'investigation_entry_changed', 'investigation', id, { entry: AUDITED_AS[kind], entryId, changed, ...extra });
    return { id: entryId, revision: revision + 1 };
  }

  private entryWhere(t: AnalysisTable, id: string, entryId: string) {
    return and(eq(t.id, entryId), eq(t.investigationId, id), isNull(t.removedAt));
  }

  private assertEntry<E extends { revision: number }>(entry: E | undefined, revision: number): asserts entry is E {
    if (!entry) throw new NotFoundException();
    if (entry.revision !== revision) throw new ConflictException({ code: 'stale_entry' });
  }

  private async nextPosition(tx: Transaction, table: typeof investigationWhyChains | typeof investigationCategories, id: string) {
    const [{ top }] = await tx.select({ top: max(table.position) }).from(table).where(eq(table.investigationId, id));
    return (top ?? 0) + 1;
  }

  /** A cause stands under a live category and comes from a live chain of this investigation, or neither. */
  private async assertPlace(tx: Transaction, id: string, categoryId?: string | null, chainId?: string | null) {
    if (categoryId) {
      const [found] = await tx
        .select({ id: investigationCategories.id })
        .from(investigationCategories)
        .where(this.entryWhere(investigationCategories, id, categoryId));
      if (!found) throw new BadRequestException({ code: 'unknown_category' });
    }
    if (chainId) {
      const [found] = await tx.select({ id: investigationWhyChains.id }).from(investigationWhyChains).where(this.entryWhere(investigationWhyChains, id, chainId));
      if (!found) throw new BadRequestException({ code: 'unknown_chain' });
    }
  }

  private momentOf(auth: AuthContext, input: MomentInput) {
    const at = input.precision === 'day' ? startOfDay(input.on, auth.tenant.timeZone) : new Date(input.at);
    const today = dayOf(new Date(), auth.tenant.timeZone);
    if (input.precision === 'day' ? input.on > today : at.getTime() > Date.now() + 60_000) throw new BadRequestException({ code: 'in_future' });
    return { at, precision: input.precision };
  }

  private assertLanguages(auth: AuthContext, text: Localized) {
    if (!fitsLanguages(text, auth.tenant)) throw new BadRequestException({ code: 'unsupported_language' });
  }

  /** A note is in any one of the client's languages, not necessarily its default. */
  private assertNoteLanguage(auth: AuthContext, text: Localized) {
    if (!fitsLanguages(text, auth.tenant, { required: false })) throw new BadRequestException({ code: 'unsupported_language' });
  }
}
