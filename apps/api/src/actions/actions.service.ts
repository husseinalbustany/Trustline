import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, asc, eq, inArray, sql, type SQL } from 'drizzle-orm';
import type { Transaction } from '../database/client.js';
import { actionEvents, actionNotes, actions, actionTextVersions, notifications, orgUnits, users } from '../database/schema.js';
import { ProvisioningService } from '../identity/provisioning.service.js';
import { fitsLanguages, type LanguageSettings, type Localized } from '../i18n/locales.js';
import { dayOf, shiftDay } from '../i18n/time-zones.js';
import { nextReference } from '../incidents/reference.js';
import { ActionNotifier } from './action-notifier.js';
import { actionSettingsOf } from './settings.service.js';
import type { CompleteActionInput, CorrectActionInput, CreateActionInput, UpdateActionInput, VerifyActionInput } from './input.js';
import type { ActionSourceRules, ActionSourceType, SourceRecord } from './sources.js';

/**
 * Who is asking, as the source's module has worked it out: the engine
 * applies its rules to that, and knows nothing of permissions.
 */
export type ActionCaller = {
  tenant: { id: string; timeZone: string } & LanguageSettings;
  userId: string;
  /** Manages actions of this source record (for a risk: `risks.manage` over it). */
  manages: boolean;
  /** Owns the source record (a risk's owner). */
  ownsSource: boolean;
  suspended: boolean;
  /**
   * Whether the caller holds `actions.manage` over a unit (null: the whole
   * organization): where they may put an action beyond its source's unit
   * (`reachesOf` in access.service.ts).
   */
  reaches: (unitId: string | null) => boolean;
};

export const actionColumns = {
  id: actions.id,
  reference: actions.reference,
  sourceType: actions.sourceType,
  riskId: actions.riskId,
  assessmentId: actions.assessmentId,
  assessmentRowId: actions.assessmentRowId,
  incidentId: actions.incidentId,
  investigationId: actions.investigationId,
  committeeMeetingId: actions.committeeMeetingId,
  committeeItemId: actions.committeeItemId,
  controlCheckOccurrenceId: actions.controlCheckOccurrenceId,
  title: actions.title,
  description: actions.description,
  ownerId: actions.ownerId,
  orgUnitId: actions.orgUnitId,
  dueOn: actions.dueOn,
  originalDueOn: actions.originalDueOn,
  strength: actions.strength,
  hierarchy: actions.hierarchy,
  status: actions.status,
  completedAt: actions.completedAt,
  completedBy: actions.completedBy,
  completionNote: actions.completionNote,
  effectiveness: actions.effectiveness,
  verifiedBy: actions.verifiedBy,
  verifiedAt: actions.verifiedAt,
  verificationNote: actions.verificationNote,
  cancelReason: actions.cancelReason,
  checkRequired: actions.checkRequired,
  checkDueOn: actions.checkDueOn,
  evidenceReference: actions.evidenceReference,
  createdBy: actions.createdBy,
  createdAt: actions.createdAt,
  updatedAt: actions.updatedAt,
  revision: actions.revision,
};

export type ActionRow = Pick<typeof actions.$inferSelect, keyof typeof actionColumns>;

/** An earlier cycle of a reopened action, as kept when it was reopened. */
type EarlierText = { completionNote: string | null; evidenceReference: string | null; verificationNote: string | null; cancelReason: string | null };
type EarlierContext = {
  status: string;
  completedAt: string | null;
  completedBy: string | null;
  checkDueOn: string | null;
  effectiveness: string | null;
  verifiedBy: string | null;
  verifiedAt: string | null;
};

export type ActionMove ='edit' | 'complete' | 'verify' | 'cancel' | 'reopen';

const OPEN = ['open', 'in_progress'] as const;
const isOpen = (status: string) => (OPEN as readonly string[]).includes(status);

/** Open, and past its due day. */
export const isOverdue = (a: { status: string; dueOn: string }, today: string) =>
  isOpen(a.status) && a.dueOn < today;

/** Completed, and its effectiveness check past its due day. */
export const isCheckOverdue = (a: { status: string; checkDueOn: string | null }, today: string) =>
  a.status === 'completed' && a.checkDueOn !== null && a.checkDueOn < today;

const forbidden = (code = 'missing_permission') => new ForbiddenException({ code });

/**
 * The columns an action of a source sets (each a composite key with the
 * tenant; `actions_source_column` holds exactly these): its record's, and
 * for an assessment its row, for a committee its minute item. A standalone
 * action sets none.
 */
export function sourceColumns(type: ActionSourceType, recordId: string, rowId?: string) {
  return {
    riskId: type === 'risk' ? recordId : null,
    assessmentId: type === 'assessment' ? recordId : null,
    assessmentRowId: type === 'assessment' ? (rowId ?? null) : null,
    incidentId: type === 'incident' ? recordId : null,
    investigationId: type === 'investigation' ? recordId : null,
    committeeMeetingId: type === 'committee' ? recordId : null,
    committeeItemId: type === 'committee' ? (rowId ?? null) : null,
    controlCheckOccurrenceId: type === 'control_check' ? recordId : null,
  };
}

/**
 * The id a source's rules read an action's record by: its source record's;
 * for a standalone action, the action's own (its rules read its unit).
 */
export function sourceIdOf(a: {
  id: string;
  sourceType: ActionSourceType;
  riskId: string | null;
  assessmentId: string | null;
  incidentId: string | null;
  investigationId: string | null;
  committeeMeetingId: string | null;
  controlCheckOccurrenceId?: string | null;
}) {
  if (a.sourceType === 'standalone') return a.id;
  return (a.riskId ?? a.assessmentId ?? a.incidentId ?? a.investigationId ?? a.committeeMeetingId ?? a.controlCheckOccurrenceId)!;
}

/** The condition for the actions of one source record. */
export function sourceCondition(type: ActionSourceType, recordId: string) {
  const column = {
    risk: actions.riskId,
    assessment: actions.assessmentId,
    incident: actions.incidentId,
    investigation: actions.investigationId,
    committee: actions.committeeMeetingId,
    control_check: actions.controlCheckOccurrenceId,
  } as const;
  if (type === 'standalone') throw new Error('A standalone action has no source record');
  return eq(column[type], recordId);
}

/**
 * The shared actions engine (docs/specs/actions.md): one table and one set
 * of rules for every corrective and preventive action, whatever called for
 * it. It serves no routes: a module calls it in its own transaction, after
 * its own checks, with what it has worked out of the caller
 * (`ActionCaller`), and the engine applies the rules of the spec:
 *
 * - a manager of the source, or its owner, does everything;
 * - the action's owner marks it in progress, moves its due day with a
 *   reason, and completes it with a note;
 * - the effectiveness check is never the action's owner's (403
 *   `same_person`);
 * - every change takes the action's revision (409 `stale_action`), is
 *   written to its timeline and audited in the same transaction.
 */
@Injectable()
export class ActionsService {
  private readonly sources = new Map<ActionSourceType, ActionSourceRules>();

  constructor(
    private readonly provisioning: ProvisioningService,
    private readonly notifier: ActionNotifier,
  ) {}

  /** Called once by the module a source belongs to. */
  register(type: ActionSourceType, rules: ActionSourceRules) {
    this.sources.set(type, rules);
  }

  rulesOf(type: ActionSourceType) {
    const rules = this.sources.get(type);
    if (!rules) throw new Error(`No rules registered for actions of ${type}`);
    return rules;
  }

  /** The source types registered, with their rules. */
  registered() {
    return [...this.sources.entries()];
  }

  // Reading.

  /** What the caller may do next with an action. */
  movesFor(action: Pick<ActionRow, 'status' | 'ownerId' | 'completedBy'>, who: ActionCaller): ActionMove[] {
    const manager = who.manages || who.ownsSource;
    const owner = action.ownerId === who.userId;
    if (who.suspended) {
      return isOpen(action.status) && (manager || owner) ? ['complete'] : [];
    }
    if (isOpen(action.status)) {
      return [
        ...(manager || owner ? (['edit', 'complete'] as const) : []),
        ...(manager ? (['cancel'] as const) : []),
      ];
    }
    if (action.status === 'completed') {
      return [
        // Never by its owner, nor by whoever completed it (security review 17, L2).
        ...(manager && !owner && action.completedBy !== who.userId ? (['verify'] as const) : []),
        ...(manager ? (['reopen'] as const) : []),
      ];
    }
    return manager ? ['reopen'] : [];
  }

  /** An action as a screen shows it, with what the caller may do. */
  view(action: ActionRow, who: ActionCaller) {
    const today = dayOf(new Date(), who.tenant.timeZone);
    const manager = who.manages || who.ownsSource;
    return {
      ...action,
      overdue: isOverdue(action, today),
      checkOverdue: isCheckOverdue(action, today),
      dueMoved: action.dueOn !== action.originalDueOn,
      // What `edit` may change: everything for a manager, progress and the
      // due day for the action's owner.
      editable: manager ? ('all' as const) : action.ownerId === who.userId ? ('progress' as const) : null,
      moves: this.movesFor(action, who),
    };
  }

  /** The actions of one source record, oldest first. */
  listOf(tx: Transaction, type: ActionSourceType, sourceId: string) {
    return tx
      .select(actionColumns)
      .from(actions)
      .where(and(eq(actions.sourceType, type), sourceCondition(type, sourceId)))
      .orderBy(asc(actions.createdAt), asc(actions.id));
  }

  /** An action, locked for a change, or null. */
  async lock(tx: Transaction, id: string) {
    const [action] = await tx.select(actionColumns).from(actions).where(eq(actions.id, id)).for('update');
    return action ?? null;
  }

  /** An action's timeline, oldest first. */
  eventsOf(tx: Transaction, id: string) {
    return tx
      .select({
        id: actionEvents.id,
        kind: actionEvents.kind,
        actorId: actionEvents.actorId,
        occurredAt: actionEvents.occurredAt,
        details: actionEvents.details,
      })
      .from(actionEvents)
      .where(eq(actionEvents.actionId, id))
      .orderBy(asc(actionEvents.occurredAt), asc(actionEvents.id));
  }

  /**
   * "My actions": the person's open and in-progress actions, overdue and
   * due first.
   */
  mine(tx: Transaction, userId: string, types?: ActionSourceType[]) {
    return tx
      .select(actionColumns)
      .from(actions)
      .where(and(eq(actions.ownerId, userId), inArray(actions.status, [...OPEN]), types ? inArray(actions.sourceType, types) : undefined))
      .orderBy(asc(actions.dueOn), asc(actions.reference))
      .limit(200);
  }

  /**
   * The completed actions whose effectiveness check waits on this person:
   * those `ActionCheck` reminded them of (`action_check_*`, which go only to
   * whoever may check them) since the action was last completed, not yet
   * checked; check day first. Of the given source types.
   */
  checksAwaiting(tx: Transaction, userId: string, types: ActionSourceType[], within?: SQL) {
    if (types.length === 0) return Promise.resolve([]);
    return tx
      .select({ id: actions.id, reference: actions.reference, checkDueOn: actions.checkDueOn })
      .from(actions)
      .where(
        and(
          eq(actions.status, 'completed'),
          inArray(actions.sourceType, types),
          sql`exists (select from ${notifications} n
            where n.action_id = ${actions.id} and n.user_id = ${userId}
              and n.kind::text in ('action_check_due_soon', 'action_check_overdue', 'action_check_escalated')
              and n.created_at >= ${actions.completedAt})`,
          // And only those they can still open (security review 30, decision 4).
          within,
        ),
      )
      .orderBy(asc(actions.checkDueOn), asc(actions.reference))
      .limit(200);
  }

  /**
   * Who checks an action's effectiveness, and is told when it is completed
   * and when its check is due (decision Q3): the source's owner where the
   * owner manages its actions; otherwise, or when the source has no owner
   * (an improvement idea, an incident assigned to nobody), its managers.
   * Never the action's owner nor whoever completed it, who may not check it.
   */
  async checkersOf(tx: Transaction, type: ActionSourceType, record: SourceRecord, action: { ownerId: string; completedBy: string | null }) {
    const rules = this.sources.get(type);
    const owner = rules?.ownerManages !== false ? record.ownerId : null;
    const people = owner ? [owner] : rules ? await rules.managersOf(tx, record) : [];
    return people.filter((id) => id !== action.ownerId && id !== action.completedBy);
  }

  /**
   * The earlier cycles of a reopened action (A4): what was completed,
   * checked or cancelled before it was reopened, labelled as earlier. Never
   * the text a correction replaced, which is kept for the full export only.
   */
  async earlierOf(tx: Transaction, actionId: string) {
    const rows = await tx
      .select({
        id: actionTextVersions.id,
        text: actionTextVersions.text,
        context: actionTextVersions.context,
        reopenedAt: actionTextVersions.supersededAt,
        reopenedBy: actionTextVersions.supersededBy,
      })
      .from(actionTextVersions)
      .where(
        and(
          eq(actionTextVersions.actionId, actionId),
          eq(actionTextVersions.reason, 'reopened'),
          // A corrected cycle shows as corrected (security review 29, M1).
          sql`not exists (select from action_text_versions r where r.replaces = ${actionTextVersions.id})`,
        ),
      )
      .orderBy(asc(actionTextVersions.supersededAt), asc(actionTextVersions.id));
    // `versionId` names the cycle for its correction; a corrected one keeps who reopened it and when.
    return rows.map((r) => {
      const context = r.context as EarlierContext & { reopenedAt?: string; reopenedBy?: string };
      return {
        versionId: r.id,
        ...(r.text as EarlierText),
        ...context,
        reopenedAt: context.reopenedAt ? new Date(context.reopenedAt) : r.reopenedAt,
        reopenedBy: context.reopenedBy ?? r.reopenedBy,
        corrected: context.reopenedBy !== undefined,
      };
    });
  }

  /** Keeps text the action no longer shows (decision Q8): insert-only. */
  private async keep(
    tx: Transaction,
    who: ActionCaller,
    actionId: string,
    row: { reason: 'corrected' | 'reopened'; field: string; text: unknown; noteId?: string; context?: Record<string, unknown> },
  ) {
    await tx.insert(actionTextVersions).values({
      tenantId: who.tenant.id,
      actionId,
      reason: row.reason,
      field: row.field,
      noteId: row.noteId ?? null,
      text: row.text,
      context: row.context ?? {},
      supersededBy: who.userId,
    });
  }

  // Checks on what a body names.

  private assertText(who: ActionCaller, title?: Localized, description?: Localized | null) {
    if (
      (title !== undefined && !fitsLanguages(title, who.tenant)) ||
      !fitsLanguages(description, who.tenant, { required: false })
    ) {
      throw new BadRequestException({ code: 'language_mismatch' });
    }
  }

  private async assertOwner(tx: Transaction, userId: string) {
    const [found] = await tx
      .select({ id: users.id })
      .from(users)
      // Active staff only: an External reviewer reads and never works an action (security review 27, L4).
      .where(and(eq(users.id, userId), eq(users.status, 'active'), eq(users.kind, 'staff')));
    if (!found) throw new BadRequestException({ code: 'unknown_owner' });
  }

  /**
   * 403 `unit_out_of_reach` for an action put in a unit the caller may not
   * put it in (security review 28, L1): the unit decides which
   * `actions.manage` holders read and manage it. A standalone action: a unit
   * the caller manages actions over. A sourced one: its source's unit, such
   * a unit, or any unit when its source says so (a committee's).
   */
  private assertUnitReach(who: ActionCaller, type: ActionSourceType, record: SourceRecord, unitId: string | null) {
    if (who.reaches(unitId)) return;
    if (type !== 'standalone' && (unitId === record.orgUnitId || this.sources.get(type)?.anyUnit === true)) return;
    throw forbidden('unit_out_of_reach');
  }

  private async assertUnit(tx: Transaction, unitId: string | null) {
    if (unitId === null) return;
    const [found] = await tx
      .select({ id: orgUnits.id })
      .from(orgUnits)
      .where(and(eq(orgUnits.id, unitId), eq(orgUnits.active, true)));
    if (!found) throw new BadRequestException({ code: 'unknown_unit' });
  }

  /** 400 `due_in_past` for a due day before today. */
  private assertDue(who: ActionCaller, dueOn: string) {
    if (dueOn < dayOf(new Date(), who.tenant.timeZone)) {
      throw new BadRequestException({ code: 'due_in_past' });
    }
  }

  private async event(
    tx: Transaction,
    who: ActionCaller,
    actionId: string,
    kind: (typeof actionEvents.$inferInsert)['kind'],
    details: Record<string, unknown>,
  ) {
    await tx.insert(actionEvents).values({
      tenantId: who.tenant.id,
      actionId,
      kind,
      actorId: who.userId,
      details,
    });
  }

  private async after(tx: Transaction, id: string) {
    const [row] = await tx.select(actionColumns).from(actions).where(eq(actions.id, id));
    return row;
  }

  // Writing. Each in the caller's transaction, after its own checks.

  /**
   * The effectiveness check becomes required of a record's open actions
   * (open or in progress) when the record becomes serious after they were
   * made (quality review 7): an incident flagged a sentinel event, or linked
   * to a sentinel event's investigation; an investigation that comes to
   * cover a sentinel event. Only when the client's settings ask it, as when
   * an action is made; each action changed is audited
   * (`action_check_required`). In the caller's transaction; answers how
   * many changed.
   */
  async requireCheck(
    tx: Transaction,
    tenantId: string,
    actorId: string | null,
    source: { type: Exclude<ActionSourceType, 'standalone'>; id: string },
    reason: 'incident_sentinel' | 'linked_to_sentinel_investigation' | 'investigation_sentinel',
  ) {
    if (!(await actionSettingsOf(tx)).checkRequiredWhenSerious) return 0;
    const changed = await tx
      .update(actions)
      .set({ checkRequired: true, revision: sql`${actions.revision} + 1` })
      .where(
        and(
          eq(actions.sourceType, source.type),
          sourceCondition(source.type, source.id),
          inArray(actions.status, ['open', 'in_progress']),
          eq(actions.checkRequired, false),
        ),
      )
      .returning({ id: actions.id, reference: actions.reference });
    for (const a of changed) {
      await this.provisioning.audit(tx, tenantId, actorId, 'action_check_required', 'action', a.id, {
        reference: a.reference,
        sourceType: source.type,
        sourceId: source.id,
        reason,
      });
    }
    return changed.length;
  }

  /** Adds an action to a source record, for a manager of it or its owner. */
  async create(
    tx: Transaction,
    who: ActionCaller,
    // An assessment's action names its row, a committee's its minute item
    // (`rowId`). A standalone action's record is the tracker's own
    // (`standaloneRecord`): no column is set.
    source: { type: ActionSourceType; record: SourceRecord; rowId?: string },
    input: Omit<CreateActionInput, 'revision'>,
    // A follow-up of an action found not effective: it may stay in that action's unit.
    options: { followUpOf?: Pick<ActionRow, 'id' | 'reference' | 'orgUnitId'> } = {},
  ) {
    if (who.suspended) throw forbidden('subscription_suspended');
    if (!who.manages && !who.ownsSource) throw forbidden();
    this.assertText(who, input.title, input.description);
    this.assertDue(who, input.dueOn);
    await this.assertOwner(tx, input.ownerId);
    const orgUnitId = input.orgUnitId === undefined ? source.record.orgUnitId : input.orgUnitId;
    if (!(options.followUpOf && orgUnitId === options.followUpOf.orgUnitId)) this.assertUnitReach(who, source.type, source.record, orgUnitId);
    await this.assertUnit(tx, orgUnitId);
    const today = dayOf(new Date(), who.tenant.timeZone);
    // Its effectiveness check, required of a serious record's actions when
    // the client's settings ask it (actions.md, "Settings").
    const rules = this.sources.get(source.type);
    const checkRequired =
      !!rules?.checkRequired && (await actionSettingsOf(tx)).checkRequiredWhenSerious && (await rules.checkRequired(tx, source.record));
    const reference = await nextReference(tx, who.tenant.id, 'ACT', Number(today.slice(0, 4)));
    const [created] = await tx
      .insert(actions)
      .values({
        tenantId: who.tenant.id,
        reference,
        sourceType: source.type,
        ...sourceColumns(source.type, source.record.id, source.rowId),
        title: input.title,
        description: input.description,
        ownerId: input.ownerId,
        orgUnitId,
        dueOn: input.dueOn,
        // Set by the database to the due day, whatever is sent.
        originalDueOn: input.dueOn,
        strength: input.strength,
        hierarchy: input.hierarchy,
        checkRequired,
        createdBy: who.userId,
      })
      .returning(actionColumns);
    const details = {
      reference,
      sourceType: source.type,
      sourceId: source.type === 'standalone' ? null : source.record.id,
      ownerId: created.ownerId,
      orgUnitId,
      dueOn: created.dueOn,
      strength: created.strength,
      hierarchy: created.hierarchy,
      ...(options.followUpOf && { followUpOf: options.followUpOf.id, followUpOfReference: options.followUpOf.reference }),
    };
    await this.event(tx, who, created.id, 'created', details);
    await this.provisioning.audit(tx, who.tenant.id, who.userId, 'action_created', 'action', created.id, details);
    await this.notifier.send(tx, who.tenant.id, created, source.record, who.userId, [
      { kind: 'action_assigned', to: [created.ownerId], data: { dueOn: created.dueOn } },
    ]);
    return created;
  }

  /**
   * 403 for an owner moving their own due day a second time
   * (`due_moved_once`), or once it is overdue (`due_move_overdue`): a
   * manager moves it then (decision Q1). Counted from the timeline: the
   * moves made by the owner, not as a manager (`byOwner`; before it was
   * recorded, a move by whoever owns it now).
   */
  async ownerMayMoveDue(tx: Transaction, who: ActionCaller, action: Pick<ActionRow, 'id' | 'dueOn' | 'ownerId'>) {
    if (action.dueOn < dayOf(new Date(), who.tenant.timeZone)) return 'due_move_overdue' as const;
    const [moved] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(actionEvents)
      .where(
        and(
          eq(actionEvents.actionId, action.id),
          eq(actionEvents.kind, 'due_changed'),
          sql`(${actionEvents.details} ->> 'byOwner' = 'true' or (${actionEvents.details} -> 'byOwner' is null and ${actionEvents.actorId} = ${action.ownerId}))`,
        ),
      );
    return Number(moved?.n ?? 0) > 0 ? ('due_moved_once' as const) : null;
  }

  private async assertOwnerMayMove(tx: Transaction, who: ActionCaller, action: ActionRow) {
    const refused = await this.ownerMayMoveDue(tx, who, action);
    if (refused) throw forbidden(refused);
  }

  private assertFresh(action: ActionRow, revision: number) {
    if (action.revision !== revision) throw new ConflictException({ code: 'stale_action' });
  }

  /**
   * Changes an action. A manager changes anything; the action's owner only
   * its progress and its due day. A new due day needs a reason (400
   * `reason_required`), is audited as `action_due_changed`, and keeps the
   * first one. Only an open action changes (409 `action_not_open`).
   */
  async update(
    tx: Transaction,
    who: ActionCaller,
    action: ActionRow,
    source: SourceRecord,
    input: UpdateActionInput,
  ) {
    // While suspended, only completing (security review 28, L2).
    if (who.suspended) throw forbidden('subscription_suspended');
    const manager = who.manages || who.ownsSource;
    const owner = action.ownerId === who.userId;
    if (!manager && !owner) throw forbidden();
    this.assertFresh(action, input.revision);
    if (!isOpen(action.status)) throw new ConflictException({ code: 'action_not_open' });
    const { revision: _revision, reason, ...fields } = input;
    const changed = Object.fromEntries(
      Object.entries(fields).filter(
        ([k, v]) =>
          v !== undefined &&
          JSON.stringify(v) !== JSON.stringify(action[k as keyof ActionRow] ?? null),
      ),
    ) as Partial<typeof fields>;
    if (Object.keys(changed).length === 0) return action;
    if (!manager && Object.keys(changed).some((k) => k !== 'status' && k !== 'dueOn')) {
      throw forbidden();
    }
    if (changed.dueOn !== undefined) {
      if (!reason) throw new BadRequestException({ code: 'reason_required' });
      this.assertDue(who, changed.dueOn);
      // Its owner moves it once, and never once overdue; then a manager
      // does (decision Q1).
      if (!manager) await this.assertOwnerMayMove(tx, who, action);
    }
    this.assertText(who, changed.title, changed.description);
    if (changed.ownerId) await this.assertOwner(tx, changed.ownerId);
    if (changed.orgUnitId !== undefined) {
      this.assertUnitReach(who, action.sourceType, source, changed.orgUnitId);
      await this.assertUnit(tx, changed.orgUnitId);
    }
    await tx
      .update(actions)
      .set({ ...changed, revision: sql`${actions.revision} + 1`, updatedAt: new Date() })
      .where(eq(actions.id, action.id));
    const { dueOn, ...rest } = changed;
    // Text people write is never copied into the trail or the timeline
    // (security review 15, M1): only that it changed.
    const fromTo = Object.fromEntries(
      Object.entries(rest).map(([k, v]) => [
        k,
        k === 'title' || k === 'description'
          ? { changed: true }
          : { from: action[k as keyof ActionRow] ?? null, to: v },
      ]),
    );
    if (Object.keys(fromTo).length > 0) {
      await this.event(tx, who, action.id, 'updated', fromTo);
      await this.provisioning.audit(tx, who.tenant.id, who.userId, 'action_updated', 'action', action.id, fromTo);
    }
    if (dueOn !== undefined) {
      // The reason stays on the record, correctable, named by its id
      // (security review 17, L5): never in the trail or the timeline.
      const noteId = await this.note(tx, who, action.id, 'due_change_reason', reason!);
      const due = { from: action.dueOn, to: dueOn, noteId, originalDueOn: action.originalDueOn, byOwner: !manager };
      await this.event(tx, who, action.id, 'due_changed', due);
      await this.provisioning.audit(tx, who.tenant.id, who.userId, 'action_due_changed', 'action', action.id, due);
    }
    if (changed.ownerId) {
      await this.notifier.send(tx, who.tenant.id, action, source, who.userId, [
        { kind: 'action_assigned', to: [changed.ownerId], data: { dueOn: dueOn ?? action.dueOn } },
      ]);
    }
    return this.after(tx, action.id);
  }

  /** Completes an open action with a note of what was done. */
  async complete(tx: Transaction, who: ActionCaller, action: ActionRow, source: SourceRecord, input: Omit<CompleteActionInput, 'revision'> & { revision: number }) {
    if (!(who.manages || who.ownsSource || action.ownerId === who.userId)) throw forbidden();
    this.assertFresh(action, input.revision);
    if (!isOpen(action.status)) throw new ConflictException({ code: 'action_not_open' });
    const now = new Date();
    const today = dayOf(now, who.tenant.timeZone);
    // Its effectiveness check is due the client's days after (decision Q3).
    const checkDueOn = shiftDay(today, (await actionSettingsOf(tx)).checkDueDays);
    await tx
      .update(actions)
      .set({
        status: 'completed',
        completedAt: now,
        completedBy: who.userId,
        completionNote: input.note,
        evidenceReference: input.evidenceReference ?? null,
        checkDueOn,
        revision: sql`${actions.revision} + 1`,
        updatedAt: now,
      })
      .where(eq(actions.id, action.id));
    const details = { from: action.status, onTime: action.dueOn >= today, dueOn: action.dueOn, checkDueOn };
    await this.event(tx, who, action.id, 'completed', { ...details, noteGiven: true, evidenceReferenceGiven: !!input.evidenceReference });
    await this.provisioning.audit(tx, who.tenant.id, who.userId, 'action_completed', 'action', action.id, details);
    // To whoever checks it: the source's owner, else its managers (A1); and
    // the source's owner in any case (an investigation's lead is told).
    const checkers = await this.checkersOf(tx, action.sourceType, source, { ownerId: action.ownerId, completedBy: who.userId });
    await this.notifier.send(tx, who.tenant.id, action, source, who.userId, [
      { kind: 'action_completed', to: [...checkers, source.ownerId], data: { checkDueOn } },
    ]);
    return this.after(tx, action.id);
  }

  /**
   * The effectiveness check of a completed action, by a manager of the
   * source or its owner, never by the action's owner (403 `same_person`).
   */
  async verify(tx: Transaction, who: ActionCaller, action: ActionRow, source: SourceRecord, input: VerifyActionInput) {
    if (who.suspended) throw forbidden('subscription_suspended');
    if (!who.manages && !who.ownsSource) throw forbidden();
    if (action.ownerId === who.userId || action.completedBy === who.userId) throw forbidden('same_person');
    this.assertFresh(action, input.revision);
    if (action.status !== 'completed') throw new ConflictException({ code: 'action_not_completed' });
    // Not effective: why, and what next (quality review 6, A1).
    if (input.outcome === 'not_effective' && !input.note) throw new BadRequestException({ code: 'note_required' });
    if (input.next && input.outcome !== 'not_effective') throw new BadRequestException({ code: 'next_not_allowed' });
    if ((input.next === 'follow_up') !== !!input.followUp) throw new BadRequestException({ code: 'follow_up_required' });
    // Nothing next (left out: the same) is not allowed when the check was
    // required (a sentinel event's, a High or Extreme risk's): it is
    // reopened or followed up (quality review 7, decision 1).
    const nothingNext = input.outcome === 'not_effective' && (input.next ?? 'nothing') === 'nothing';
    if (nothingNext && action.checkRequired) throw new BadRequestException({ code: 'next_required' });
    const now = new Date();
    await tx
      .update(actions)
      .set({
        status: 'verified',
        effectiveness: input.outcome,
        verifiedBy: who.userId,
        verifiedAt: now,
        verificationNote: input.note ?? null,
        revision: sql`${actions.revision} + 1`,
        updatedAt: now,
      })
      .where(eq(actions.id, action.id));
    // A follow-up of the same source (and the same row or minute item), in
    // the checked action's unit unless another is asked.
    const followUp =
      input.next === 'follow_up' && input.followUp
        ? await this.create(
            tx,
            who,
            { type: action.sourceType, record: source, rowId: action.assessmentRowId ?? action.committeeItemId ?? undefined },
            { ...input.followUp, orgUnitId: input.followUp.orgUnitId === undefined ? action.orgUnitId : input.followUp.orgUnitId },
            { followUpOf: action },
          )
        : null;
    const details = {
      outcome: input.outcome,
      noteGiven: !!input.note,
      ...(input.next && { next: input.next }),
      ...(followUp && { followUpId: followUp.id, followUpReference: followUp.reference }),
    };
    await this.event(tx, who, action.id, 'verified', details);
    await this.provisioning.audit(tx, who.tenant.id, who.userId, 'action_verified', 'action', action.id, {
      outcome: input.outcome,
      ...(input.next && { next: input.next }),
      ...(followUp && { followUpId: followUp.id }),
    });
    const verified = await this.after(tx, action.id);
    // Reopened, its note the reason: back to its owner to do again.
    if (input.next === 'reopen') return this.reopen(tx, who, verified, { revision: verified.revision, reason: input.note! });
    // Not effective and nothing more: the source's managers are told, by
    // email at once, so that it does not end unseen (quality review 7).
    if (nothingNext) {
      const managers = await this.rulesOf(action.sourceType).managersOf(tx, source);
      await this.notifier.send(tx, who.tenant.id, action, source, who.userId, [{ kind: 'action_not_effective', to: managers }]);
    }
    return verified;
  }

  /** Cancels an open action, with a reason, for a manager. */
  async cancel(tx: Transaction, who: ActionCaller, action: ActionRow, input: { revision: number; reason: string }) {
    if (who.suspended) throw forbidden('subscription_suspended');
    if (!who.manages && !who.ownsSource) throw forbidden();
    this.assertFresh(action, input.revision);
    if (!isOpen(action.status)) throw new ConflictException({ code: 'action_not_open' });
    await tx
      .update(actions)
      .set({ status: 'cancelled', cancelReason: input.reason, revision: sql`${actions.revision} + 1`, updatedAt: new Date() })
      .where(eq(actions.id, action.id));
    const details = { from: action.status, reasonGiven: true };
    await this.event(tx, who, action.id, 'cancelled', details);
    await this.provisioning.audit(tx, who.tenant.id, who.userId, 'action_cancelled', 'action', action.id, details);
    return this.after(tx, action.id);
  }

  /**
   * Reopens a completed, verified or cancelled action, with a reason, for a
   * manager. Its completion, check and cancellation move to its earlier
   * cycles (`earlierOf`), shown as earlier; the timeline says what
   * happened, without the text.
   */
  async reopen(tx: Transaction, who: ActionCaller, action: ActionRow, input: { revision: number; reason: string }) {
    if (who.suspended) throw forbidden('subscription_suspended');
    if (!who.manages && !who.ownsSource) throw forbidden();
    this.assertFresh(action, input.revision);
    if (isOpen(action.status)) throw new ConflictException({ code: 'action_open' });
    // The cycle that ends here is kept and shown as earlier, and the action
    // starts again with none (A4): its next completion, check or
    // cancellation never overwrites this one.
    await this.keep(tx, who, action.id, {
      reason: 'reopened',
      field: 'cycle',
      text: {
        completionNote: action.completionNote,
        evidenceReference: action.evidenceReference,
        verificationNote: action.verificationNote,
        cancelReason: action.cancelReason,
      },
      context: {
        status: action.status,
        completedAt: action.completedAt,
        completedBy: action.completedBy,
        checkDueOn: action.checkDueOn,
        effectiveness: action.effectiveness,
        verifiedBy: action.verifiedBy,
        verifiedAt: action.verifiedAt,
      },
    });
    await tx
      .update(actions)
      .set({
        status: 'open',
        completedAt: null,
        completedBy: null,
        completionNote: null,
        evidenceReference: null,
        checkDueOn: null,
        effectiveness: null,
        verifiedBy: null,
        verifiedAt: null,
        verificationNote: null,
        cancelReason: null,
        revision: sql`${actions.revision} + 1`,
        updatedAt: new Date(),
      })
      .where(eq(actions.id, action.id));
    const noteId = await this.note(tx, who, action.id, 'reopen_reason', input.reason);
    const details = { from: action.status, noteId, effectiveness: action.effectiveness };
    await this.event(tx, who, action.id, 'reopened', details);
    await this.provisioning.audit(tx, who.tenant.id, who.userId, 'action_reopened', 'action', action.id, {
      from: action.status,
      noteId,
    });
    return this.after(tx, action.id);
  }

  /** Writes a reason on the record, correctable, and returns its id. */
  private async note(
    tx: Transaction,
    who: ActionCaller,
    actionId: string,
    kind: 'due_change_reason' | 'reopen_reason',
    text: string,
  ) {
    const [row] = await tx
      .insert(actionNotes)
      .values({ tenantId: who.tenant.id, actionId, kind, text, writtenBy: who.userId })
      .returning({ id: actionNotes.id });
    return row.id;
  }

  /** The reasons written on an action, oldest first. */
  notesOf(tx: Transaction, actionId: string) {
    return tx
      .select({
        id: actionNotes.id,
        kind: actionNotes.kind,
        text: actionNotes.text,
        writtenBy: actionNotes.writtenBy,
        writtenAt: actionNotes.writtenAt,
        correctedAt: actionNotes.correctedAt,
      })
      .from(actionNotes)
      .where(eq(actionNotes.actionId, actionId))
      .orderBy(asc(actionNotes.writtenAt), asc(actionNotes.id));
  }

  /**
   * Corrects text written on an action, for a manager of the source, at any
   * status (security reviews 15, M1, and 17, L4 and L5): what was done, the
   * effectiveness note, the reason it was cancelled, its title and
   * description (a finished action is not otherwise edited), and a reason
   * kept as a note (`note`, with its id). So that a detail of a person typed
   * by mistake can be taken out. Audited and written to the timeline as
   * which was corrected, never the text. 409 `nothing_to_correct` for a
   * note the action does not have; 404 for a note of another action.
   */
  async correct(
    tx: Transaction,
    who: ActionCaller,
    action: ActionRow,
    input: CorrectActionInput,
  ) {
    if (who.suspended) throw forbidden('subscription_suspended');
    if (!who.manages && !who.ownsSource) throw forbidden();
    this.assertFresh(action, input.revision);
    let details: Record<string, unknown> = { field: input.field };
    if (input.field === 'earlier') {
      details = { ...details, ...(await this.correctEarlier(tx, who, action, input)) };
    } else if (input.field === 'note') {
      // The text replaced is kept, restricted (decision Q8).
      const [before] = await tx
        .select({ text: actionNotes.text })
        .from(actionNotes)
        .where(and(eq(actionNotes.id, input.noteId), eq(actionNotes.actionId, action.id)));
      if (!before) throw new NotFoundException();
      await this.keep(tx, who, action.id, { reason: 'corrected', field: 'note', noteId: input.noteId, text: before.text });
      const done = await tx
        .update(actionNotes)
        .set({ text: input.text, correctedBy: who.userId, correctedAt: new Date() })
        .where(and(eq(actionNotes.id, input.noteId), eq(actionNotes.actionId, action.id)))
        .returning({ id: actionNotes.id });
      if (done.length === 0) throw new NotFoundException();
      details = { ...details, noteId: input.noteId };
    } else {
      if (input.field === 'title' || input.field === 'description') {
        this.assertText(who, input.field === 'title' ? input.text : undefined, input.field === 'description' ? input.text : undefined);
      } else if (action[input.field] === null) {
        throw new ConflictException({ code: 'nothing_to_correct' });
      }
      if (action[input.field] !== null) {
        await this.keep(tx, who, action.id, { reason: 'corrected', field: input.field, text: action[input.field] });
      }
      await tx
        .update(actions)
        .set({ [input.field]: input.text, updatedAt: new Date() })
        .where(eq(actions.id, action.id));
    }
    await tx.update(actions).set({ revision: sql`${actions.revision} + 1` }).where(eq(actions.id, action.id));
    await this.event(tx, who, action.id, 'text_corrected', details);
    await this.provisioning.audit(tx, who.tenant.id, who.userId, 'action_text_corrected', 'action', action.id, details);
    return this.after(tx, action.id);
  }

  /**
   * Corrects a part of an earlier cycle of a reopened action (security
   * review 29, M1): a `reopened` row replacing the one shown, with the part
   * corrected and who reopened it and when kept; the text replaced kept,
   * restricted (`corrected`). Nothing is updated or deleted. 404 for a cycle
   * of another action or one already replaced; 409 `nothing_to_correct` for
   * a part the cycle does not have.
   */
  private async correctEarlier(
    tx: Transaction,
    who: ActionCaller,
    action: ActionRow,
    input: Extract<CorrectActionInput, { field: 'earlier' }>,
  ) {
    const [shown] = await tx
      .select({
        id: actionTextVersions.id,
        text: actionTextVersions.text,
        context: actionTextVersions.context,
        at: actionTextVersions.supersededAt,
        by: actionTextVersions.supersededBy,
      })
      .from(actionTextVersions)
      .where(
        and(
          eq(actionTextVersions.id, input.versionId),
          eq(actionTextVersions.actionId, action.id),
          eq(actionTextVersions.reason, 'reopened'),
          sql`not exists (select from action_text_versions r where r.replaces = ${actionTextVersions.id})`,
        ),
      );
    // No row lock: the table is insert-only (no UPDATE grant). The action's
    // row, locked for this change, makes corrections of it take turns, and a
    // unique index allows one replacement per row.
    if (!shown) throw new NotFoundException();
    const text = shown.text as EarlierText;
    if (text[input.part] === null || text[input.part] === undefined) throw new ConflictException({ code: 'nothing_to_correct' });
    if (input.part === 'evidenceReference' && input.text.length > 300) throw new BadRequestException({ code: 'invalid' });
    await this.keep(tx, who, action.id, { reason: 'corrected', field: input.part, text: text[input.part], context: { versionId: shown.id } });
    const context = shown.context as { reopenedAt?: unknown; reopenedBy?: unknown };
    const [made] = await tx
      .insert(actionTextVersions)
      .values({
        tenantId: who.tenant.id,
        actionId: action.id,
        reason: 'reopened',
        field: 'cycle',
        text: { ...text, [input.part]: input.text },
        // Who reopened it and when, as the cycle first said.
        context: { ...shown.context, reopenedAt: context.reopenedAt ?? shown.at, reopenedBy: context.reopenedBy ?? shown.by },
        supersededBy: who.userId,
        replaces: shown.id,
      })
      .returning({ id: actionTextVersions.id });
    return { part: input.part, versionId: made.id, replaces: shown.id };
  }

  /** The newest first, for a source's page: the counts a screen shows. */
  static summaryOf(list: ActionRow[], today: string) {
    const open = list.filter((a) => isOpen(a.status));
    return {
      open: open.length,
      overdue: open.filter((a) => a.dueOn < today).length,
      // Every open action of the treatment is weaker: the strength check.
      allWeaker: open.length > 0 && open.every((a) => a.strength === 'weaker'),
    };
  }
}
