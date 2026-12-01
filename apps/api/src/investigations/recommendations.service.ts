import { reachesOf } from '../actions/access.service.js';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, type OnModuleInit } from '@nestjs/common';
import { and, asc, eq, inArray, isNull, max } from 'drizzle-orm';
import { ActionsService, type ActionCaller, type ActionRow } from '../actions/actions.service.js';
import type { SourceRecord } from '../actions/sources.js';
import type { Transaction } from '../database/client.js';
import {
  investigationCauses,
  investigationRecommendationCauses,
  investigationRecommendations,
  investigations,
  users,
} from '../database/schema.js';
import { TenantDb } from '../database/tenant-db.service.js';
import { AccessService } from '../identity/access.service.js';
import type { AuthContext } from '../identity/auth.service.js';
import { ProvisioningService } from '../identity/provisioning.service.js';
import { fitsLanguages, sameText } from '../i18n/locales.js';
import { dayOf } from '../i18n/time-zones.js';
import { AnalysisService } from './analysis.service.js';
import type { CompleteActionInput, UpdateActionInput, VerifyActionInput } from '../actions/input.js';
import type { ActionCorrectionInput } from '../risks/input.js';
import type { MakeActionInput, RecommendationInput, RecommendationUpdate } from './input.js';
import { InvestigationsService } from './investigations.service.js';
import { managesUnit } from './visibility.js';

type Strength = 'stronger' | 'intermediate' | 'weaker';

/**
 * Whether everything proposed is weaker (decision 13: "training alone
 * rarely prevents a repeat"): every recommendation still standing and every
 * open action of the investigation, when there is at least one.
 */
export function weakOnly(strengths: Strength[]) {
  return strengths.length > 0 && strengths.every((s) => s === 'weaker');
}

/**
 * Recommendations and their actions (docs/specs/investigations.md, step 3,
 * decision 13). The team and the managers write recommendations while the
 * investigation is open, each answering causes classified as root causes or
 * contributing factors; a manager makes one into an action of the shared
 * engine, with source `investigation`, while the investigation is not
 * cancelled. Its actions are worked here too, by their owners and the
 * investigation's managers, the engine applying its own rules.
 */
@Injectable()
export class RecommendationsService implements OnModuleInit {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly provisioning: ProvisioningService,
    private readonly investigations: InvestigationsService,
    private readonly analysis: AnalysisService,
    private readonly engine: ActionsService,
    private readonly access: AccessService,
  ) {}

  /** The investigations module's rules for actions whose source is an investigation. */
  onModuleInit() {
    this.engine.register('investigation', {
      module: 'investigations',
      // The lead is told of its actions, but manages none by being lead (security review 28, H1).
      ownerManages: false,
      record: (tx, id) => this.recordOf(tx, id),
      managersOf: async (tx, record) => {
        const holders = await this.access.holders(tx, ['investigations.manage'], [record.orgUnitId]);
        return [...holders.of('investigations.manage', [record.orgUnitId])];
      },
      // A sentinel event's investigation: its actions need their
      // effectiveness checked, when the client's settings ask it (actions.md,
      // "Settings"), as an incident's do. `serious` is the sentinel flag.
      checkRequired: (_tx, record) => Promise.resolve(record.serious),
    });
  }

  /** An investigation as the engine knows a source: its lead told, serious when a sentinel event. */
  private async recordOf(tx: Transaction, id: string): Promise<SourceRecord | null> {
    const [r] = await tx
      .select({ id: investigations.id, reference: investigations.reference, orgUnitId: investigations.orgUnitId, leadId: investigations.leadId, sentinel: investigations.sentinel })
      .from(investigations)
      .where(eq(investigations.id, id));
    return r ? { id: r.id, reference: r.reference, orgUnitId: r.orgUnitId, ownerId: r.leadId, serious: r.sentinel } : null;
  }

  /**
   * What the engine needs to know of the caller. Managing the
   * investigation's unit manages its actions; nobody owns the source (the
   * lead is told of its actions, but makes none by being lead).
   */
  callerFor(auth: AuthContext, orgUnitId: string | null): ActionCaller {
    return {
      tenant: auth.tenant,
      userId: auth.user.id,
      manages: managesUnit(auth, orgUnitId),
      ownsSource: false,
      suspended: auth.tenant.subscription.status === 'suspended',
      reaches: reachesOf(auth),
    };
  }

  // Reading.

  list(auth: AuthContext, id: string) {
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const { row, onTeam, manages } = await this.investigations.readable(tx, auth, id);
      const caller = this.callerFor(auth, row.orgUnitId);
      const items = await this.recommendationsOf(tx, id);
      const list = await this.engine.listOf(tx, 'investigation', id);
      const today = dayOf(new Date(), auth.tenant.timeZone);
      const people = await this.names(tx, [...items.map((r) => r.proposedOwnerId), ...list.map((a) => a.ownerId)]);
      return {
        revision: row.revision,
        items: items.map((r) => ({ ...r, proposedOwner: people.get(r.proposedOwnerId ?? '') ?? null })),
        actions: list.map((a) => ({ ...this.engine.view(a, caller), owner: people.get(a.ownerId) ?? null })),
        summary: ActionsService.summaryOf(list, today),
        weakOnly: this.weakOnlyOf(items, list),
        canWrite: (onTeam || manages) && row.status === 'open',
        canMakeActions: manages && row.status !== 'cancelled' && !caller.suspended,
      };
    });
  }

  /** The recommendations standing, in order, with the causes each answers. */
  async recommendationsOf(tx: Transaction, id: string) {
    const rows = await tx
      .select({
        id: investigationRecommendations.id,
        text: investigationRecommendations.text,
        strength: investigationRecommendations.strength,
        hierarchy: investigationRecommendations.hierarchy,
        proposedOwnerId: investigationRecommendations.proposedOwnerId,
        proposedDueOn: investigationRecommendations.proposedDueOn,
        actionId: investigationRecommendations.actionId,
        position: investigationRecommendations.position,
        revision: investigationRecommendations.revision,
      })
      .from(investigationRecommendations)
      .where(and(eq(investigationRecommendations.investigationId, id), isNull(investigationRecommendations.removedAt)))
      .orderBy(asc(investigationRecommendations.position));
    const links =
      rows.length > 0
        ? await tx
            .select({ recommendationId: investigationRecommendationCauses.recommendationId, causeId: investigationRecommendationCauses.causeId })
            .from(investigationRecommendationCauses)
            .where(inArray(investigationRecommendationCauses.recommendationId, rows.map((r) => r.id)))
        : [];
    return rows.map((r) => ({ ...r, causeIds: links.filter((l) => l.recommendationId === r.id).map((l) => l.causeId).sort() }));
  }

  /** Every recommendation standing and every open action weaker. */
  weakOnlyOf(items: { strength: Strength }[], list: Pick<ActionRow, 'status' | 'strength'>[]) {
    const open = list.filter((a) => a.status === 'open' || a.status === 'in_progress');
    return weakOnly([...items.map((r) => r.strength), ...open.map((a) => a.strength)]);
  }

  // Writing recommendations: the team and managers, while open.

  add(auth: AuthContext, id: string, input: RecommendationInput) {
    this.assertLanguages(auth, input.text);
    return this.analysis.write({ auth, id }, async (tx) => {
      const causeIds = [...new Set(input.causeIds)].sort();
      await this.assertCauses(tx, id, causeIds);
      if (input.proposedOwnerId) await this.assertStaff(tx, input.proposedOwnerId);
      if (input.proposedDueOn) this.assertDue(auth, input.proposedDueOn);
      const [{ top }] = await tx
        .select({ top: max(investigationRecommendations.position) })
        .from(investigationRecommendations)
        .where(eq(investigationRecommendations.investigationId, id));
      const [made] = await tx
        .insert(investigationRecommendations)
        .values({
          tenantId: auth.tenant.id,
          investigationId: id,
          writtenBy: auth.user.id,
          text: input.text,
          strength: input.strength,
          hierarchy: input.hierarchy ?? null,
          proposedOwnerId: input.proposedOwnerId ?? null,
          proposedDueOn: input.proposedDueOn ?? null,
          position: (top ?? 0) + 1,
        })
        .returning({ id: investigationRecommendations.id });
      await tx
        .insert(investigationRecommendationCauses)
        .values(causeIds.map((causeId) => ({ tenantId: auth.tenant.id, recommendationId: made.id, causeId })));
      await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'investigation_recommendation_added', 'investigation', id, {
        recommendationId: made.id,
        strength: input.strength,
        hierarchy: input.hierarchy ?? null,
        causeIds,
      });
      return { id: made.id, revision: 1, weakOnly: await this.weakNow(tx, id) };
    });
  }

  update(auth: AuthContext, id: string, recommendationId: string, input: RecommendationUpdate) {
    if (input.text) this.assertLanguages(auth, input.text);
    return this.analysis.write({ auth, id }, async (tx) => {
      const rec = await this.lockRecommendation(tx, id, recommendationId, input.revision);
      if (rec.actionId) throw new ConflictException({ code: 'action_made' });
      const set: Partial<typeof investigationRecommendations.$inferInsert> = {};
      const changed: string[] = [];
      const details: Record<string, unknown> = {};
      if (input.text && !sameText(input.text, rec.text)) {
        set.text = input.text;
        changed.push('text');
      }
      if (input.strength && input.strength !== rec.strength) {
        set.strength = input.strength;
        changed.push('strength');
        details.strength = { from: rec.strength, to: input.strength };
      }
      if (input.hierarchy !== undefined && input.hierarchy !== rec.hierarchy) {
        set.hierarchy = input.hierarchy;
        changed.push('hierarchy');
        details.hierarchy = { from: rec.hierarchy, to: input.hierarchy };
      }
      if (input.proposedOwnerId !== undefined && input.proposedOwnerId !== rec.proposedOwnerId) {
        if (input.proposedOwnerId) await this.assertStaff(tx, input.proposedOwnerId);
        set.proposedOwnerId = input.proposedOwnerId;
        changed.push('proposedOwnerId');
      }
      if (input.proposedDueOn !== undefined && input.proposedDueOn !== rec.proposedDueOn) {
        if (input.proposedDueOn) this.assertDue(auth, input.proposedDueOn);
        set.proposedDueOn = input.proposedDueOn;
        changed.push('proposedDueOn');
      }
      if (input.causeIds) {
        const causeIds = [...new Set(input.causeIds)].sort();
        const before = (
          await tx
            .select({ causeId: investigationRecommendationCauses.causeId })
            .from(investigationRecommendationCauses)
            .where(eq(investigationRecommendationCauses.recommendationId, recommendationId))
        )
          .map((l) => l.causeId)
          .sort();
        if (before.join() !== causeIds.join()) {
          await this.assertCauses(tx, id, causeIds);
          await tx.delete(investigationRecommendationCauses).where(eq(investigationRecommendationCauses.recommendationId, recommendationId));
          await tx
            .insert(investigationRecommendationCauses)
            .values(causeIds.map((causeId) => ({ tenantId: auth.tenant.id, recommendationId, causeId })));
          changed.push('causeIds');
          details.causeIds = { from: before, to: causeIds };
        }
      }
      if (changed.length === 0) return { id: recommendationId, revision: rec.revision, weakOnly: await this.weakNow(tx, id) };
      await tx
        .update(investigationRecommendations)
        .set({ ...set, revision: rec.revision + 1, updatedAt: new Date() })
        .where(eq(investigationRecommendations.id, recommendationId));
      await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'investigation_recommendation_changed', 'investigation', id, {
        recommendationId,
        changed,
        ...details,
      });
      return { id: recommendationId, revision: rec.revision + 1, weakOnly: await this.weakNow(tx, id) };
    });
  }

  /** Takes a recommendation off; never one made into an action (409 `action_made`). */
  remove(auth: AuthContext, id: string, recommendationId: string, revision: number) {
    return this.analysis.write({ auth, id }, async (tx) => {
      const rec = await this.lockRecommendation(tx, id, recommendationId, revision);
      if (rec.actionId) throw new ConflictException({ code: 'action_made' });
      await tx
        .update(investigationRecommendations)
        .set({ removedAt: new Date(), removedBy: auth.user.id, revision: rec.revision + 1, updatedAt: new Date() })
        .where(eq(investigationRecommendations.id, recommendationId));
      await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'investigation_recommendation_removed', 'investigation', id, { recommendationId });
      return { removed: true, weakOnly: await this.weakNow(tx, id) };
    });
  }

  // Making an action: a manager, while the investigation is not cancelled.

  makeAction(auth: AuthContext, id: string, recommendationId: string, input: MakeActionInput) {
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const { row, manages } = await this.investigations.readable(tx, auth, id, true);
      if (!manages) throw new ForbiddenException({ code: 'missing_permission', permission: 'investigations.manage' });
      if (row.status === 'cancelled') throw new ConflictException({ code: 'not_open' });
      const rec = await this.lockRecommendation(tx, id, recommendationId, input.revision);
      if (rec.actionId) throw new ConflictException({ code: 'action_made' });
      const ownerId = input.ownerId ?? rec.proposedOwnerId;
      const dueOn = input.dueOn ?? rec.proposedDueOn;
      if (!ownerId) throw new BadRequestException({ code: 'owner_required' });
      if (!dueOn) throw new BadRequestException({ code: 'due_required' });
      const caller = this.callerFor(auth, row.orgUnitId);
      const record = (await this.recordOf(tx, id))!;
      const created = await this.engine.create(
        tx,
        caller,
        { type: 'investigation', record },
        {
          title: input.title,
          description: input.description,
          ownerId,
          orgUnitId: input.orgUnitId,
          dueOn,
          strength: input.strength ?? rec.strength,
          hierarchy: input.hierarchy === undefined ? rec.hierarchy : input.hierarchy,
        },
      );
      await tx
        .update(investigationRecommendations)
        .set({ actionId: created.id, revision: rec.revision + 1, updatedAt: new Date() })
        .where(eq(investigationRecommendations.id, recommendationId));
      await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'investigation_action_made', 'investigation', id, {
        recommendationId,
        actionId: created.id,
        reference: created.reference,
        strength: created.strength,
      });
      return {
        recommendation: { id: recommendationId, revision: rec.revision + 1, actionId: created.id },
        action: this.engine.view(created, caller),
        weakOnly: await this.weakNow(tx, id),
      };
    });
  }

  // Working an investigation's actions: the engine's rules, applied to what
  // the investigation says of the caller.

  /**
   * An action of an investigation, locked, for its owner or whoever reads
   * the investigation (404 otherwise, and for an action of any other source).
   */
  private async actionFor(tx: Transaction, auth: AuthContext, actionId: string) {
    // The engine reads an action only to change it: locked for a read too,
    // for as long as this short transaction lasts.
    const action = await this.engine.lock(tx, actionId);
    if (!action || action.sourceType !== 'investigation' || !action.investigationId) throw new NotFoundException();
    const [inv] = await tx
      .select({ id: investigations.id, reference: investigations.reference, title: investigations.title, orgUnitId: investigations.orgUnitId })
      .from(investigations)
      .where(eq(investigations.id, action.investigationId));
    if (!inv) throw new NotFoundException();
    // Its owner reads it while it is open, in progress or completed, as the
    // tracker and the incidents' actions allow (security review 28, L6);
    // anyone else, and the owner after that, by reading the investigation.
    const ownersStill = action.ownerId === auth.user.id && ['open', 'in_progress', 'completed'].includes(action.status);
    let reads = true;
    if (!ownersStill) await this.investigations.readable(tx, auth, inv.id);
    else reads = await this.investigations.readable(tx, auth, inv.id).then(() => true, () => false);
    const caller = this.callerFor(auth, inv.orgUnitId);
    return { action, caller, record: (await this.recordOf(tx, inv.id))!, investigation: { id: inv.id, reference: inv.reference, ...(reads ? { title: inv.title } : {}) } };
  }

  /** An action with its timeline, for its owner or the investigation's readers. */
  action(auth: AuthContext, actionId: string) {
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const found = await this.actionFor(tx, auth, actionId);
      const events = await this.engine.eventsOf(tx, actionId);
      const people = await this.names(tx, [found.action.ownerId, found.action.createdBy, found.action.completedBy, found.action.verifiedBy, ...events.map((e) => e.actorId)]);
      return {
        ...this.engine.view(found.action, found.caller),
        investigation: found.investigation,
        events,
        people: Object.fromEntries([...people.values()].map((p) => [p.id, p.name])),
      };
    });
  }

  /** Runs a change of an action in one transaction, and answers the action as the caller sees it. */
  changeAction(auth: AuthContext, actionId: string, change: (tx: Transaction, found: Awaited<ReturnType<RecommendationsService['actionFor']>>) => Promise<ActionRow>) {
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const found = await this.actionFor(tx, auth, actionId);
      const after = await change(tx, found);
      return this.engine.view(after, found.caller);
    });
  }

  updateAction(auth: AuthContext, actionId: string, input: UpdateActionInput) {
    return this.changeAction(auth, actionId, (tx, f) => this.engine.update(tx, f.caller, f.action, f.record, input));
  }

  completeAction(auth: AuthContext, actionId: string, input: CompleteActionInput) {
    return this.changeAction(auth, actionId, (tx, f) => this.engine.complete(tx, f.caller, f.action, f.record, input));
  }

  verifyAction(auth: AuthContext, actionId: string, input: VerifyActionInput) {
    return this.changeAction(auth, actionId, (tx, f) => this.engine.verify(tx, f.caller, f.action, f.record, input));
  }

  cancelAction(auth: AuthContext, actionId: string, input: { revision: number; reason: string }) {
    return this.changeAction(auth, actionId, (tx, f) => this.engine.cancel(tx, f.caller, f.action, input));
  }

  reopenAction(auth: AuthContext, actionId: string, input: { revision: number; reason: string }) {
    return this.changeAction(auth, actionId, (tx, f) => this.engine.reopen(tx, f.caller, f.action, input));
  }

  correctAction(auth: AuthContext, actionId: string, input: ActionCorrectionInput) {
    return this.changeAction(auth, actionId, (tx, f) => this.engine.correct(tx, f.caller, f.action, input));
  }

  // Shared.

  private async weakNow(tx: Transaction, id: string) {
    return this.weakOnlyOf(await this.recommendationsOf(tx, id), await this.engine.listOf(tx, 'investigation', id));
  }

  private async lockRecommendation(tx: Transaction, id: string, recommendationId: string, revision: number) {
    const [rec] = await tx
      .select({
        text: investigationRecommendations.text,
        strength: investigationRecommendations.strength,
        hierarchy: investigationRecommendations.hierarchy,
        proposedOwnerId: investigationRecommendations.proposedOwnerId,
        proposedDueOn: investigationRecommendations.proposedDueOn,
        actionId: investigationRecommendations.actionId,
        revision: investigationRecommendations.revision,
      })
      .from(investigationRecommendations)
      .where(
        and(
          eq(investigationRecommendations.id, recommendationId),
          eq(investigationRecommendations.investigationId, id),
          isNull(investigationRecommendations.removedAt),
        ),
      )
      .for('update');
    if (!rec) throw new NotFoundException();
    if (rec.revision !== revision) throw new ConflictException({ code: 'stale_entry' });
    return rec;
  }

  /** Causes standing in this investigation, marked as root causes or contributing factors (400 `unknown_cause`). */
  private async assertCauses(tx: Transaction, id: string, causeIds: string[]) {
    const found = await tx
      .select({ id: investigationCauses.id })
      .from(investigationCauses)
      .where(
        and(
          inArray(investigationCauses.id, causeIds),
          eq(investigationCauses.investigationId, id),
          isNull(investigationCauses.removedAt),
          inArray(investigationCauses.classification, ['root', 'contributing']),
        ),
      );
    if (found.length !== causeIds.length) throw new BadRequestException({ code: 'unknown_cause' });
  }

  private async assertStaff(tx: Transaction, userId: string) {
    const [found] = await tx
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.id, userId), eq(users.status, 'active'), eq(users.kind, 'staff')));
    if (!found) throw new BadRequestException({ code: 'unknown_person' });
  }

  private assertDue(auth: AuthContext, day: string) {
    if (day < dayOf(new Date(), auth.tenant.timeZone)) throw new BadRequestException({ code: 'due_in_past' });
  }

  private assertLanguages(auth: AuthContext, text: Parameters<typeof fitsLanguages>[0]) {
    if (!fitsLanguages(text, auth.tenant)) throw new BadRequestException({ code: 'unsupported_language' });
  }

  private async names(tx: Transaction, ids: (string | null)[]) {
    const wanted = [...new Set(ids.filter((i): i is string => !!i))];
    if (wanted.length === 0) return new Map<string, { id: string; name: unknown }>();
    const rows = await tx.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, wanted));
    return new Map(rows.map((r) => [r.id, r]));
  }
}
