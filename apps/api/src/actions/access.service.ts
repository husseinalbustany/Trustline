import { Injectable, NotFoundException } from '@nestjs/common';
import { and, eq, inArray } from 'drizzle-orm';
import type { Transaction } from '../database/client.js';
import { actions, orgUnits, users } from '../database/schema.js';
import { TenantDb } from '../database/tenant-db.service.js';
import type { AuthContext } from '../identity/auth.service.js';
import { covers } from '../identity/scope.js';
import type { Localized } from '../i18n/locales.js';
import { actionColumns, ActionsService, sourceCondition, sourceIdOf, type ActionCaller, type ActionRow } from './actions.service.js';
import type { CompleteActionInput, CorrectActionInput, CreateActionInput, UpdateActionInput, VerifyActionInput } from './input.js';
import type { ActionSourceRules, ActionSourceType, SourceRecord } from './sources.js';

/** Whether the caller reads this action: the reach of the module serving the route. */
export type Readable = (tx: Transaction, action: ActionRow) => Promise<boolean>;

const OPEN = ['open', 'in_progress'] as const;

/**
 * Where a caller may put an action beyond its source's unit: the units they
 * hold `actions.manage` over (`ActionCaller.reaches`). Every module's caller
 * is built with it, so the engine applies one rule whichever route serves
 * the action.
 */
export const reachesOf = (auth: Pick<AuthContext, 'scope'>) => (unitId: string | null) => covers(auth, 'actions.manage', unitId);

/**
 * An action as any module's route serves it, whatever its source
 * (docs/specs/actions.md, "The actions module"): the tracker's routes and an
 * incident's both come through here. Who manages it is its source's rules'
 * answer (`managersOf`, the record's owner), worked out for the caller; who
 * reads it is the serving module's (`Readable`). The engine applies the rest.
 * Imports no module: modules register their sources' rules with the engine.
 */
@Injectable()
export class ActionAccess {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly engine: ActionsService,
  ) {}

  /**
   * What the engine needs of the caller for this action: its source's record
   * and whether they manage it or own it. Null: the source's module is off
   * for the client, so its actions are left alone (`modules-and-subscriptions.md`).
   */
  async callerOf(tx: Transaction, auth: AuthContext, action: Pick<ActionRow, 'id' | 'sourceType' | 'riskId' | 'assessmentId' | 'incidentId' | 'investigationId' | 'committeeMeetingId'> & { controlCheckOccurrenceId?: string | null }) {
    const rules: ActionSourceRules = this.engine.rulesOf(action.sourceType);
    // Core (committees) is always on; it is never in the list of modules.
    if (rules.module !== 'core' && !(auth.tenant.modules as string[]).includes(rules.module)) return null;
    const record = await rules.record(tx, sourceIdOf(action));
    if (!record) return null;
    const managers = await rules.managersOf(tx, record);
    const caller: ActionCaller = {
      tenant: auth.tenant,
      userId: auth.user.id,
      manages: managers.includes(auth.user.id),
      // As the source's own route says (security review 28, H1).
      ownsSource: rules.ownerManages !== false && record.ownerId === auth.user.id,
      suspended: auth.tenant.subscription.status === 'suspended',
      reaches: reachesOf(auth),
    };
    return { caller, record, rules };
  }

  /** Whether every open action of a record is weaker (the strength check). */
  async allWeaker(tx: Transaction, type: ActionSourceType, recordId: string) {
    if (type === 'standalone') return false;
    const open = (await this.engine.listOf(tx, type, recordId)).filter((a) => (OPEN as readonly string[]).includes(a.status));
    return open.length > 0 && open.every((a) => a.strength === 'weaker');
  }

  /** The names an action's screen needs: people and units, by id. */
  async names(tx: Transaction, people: (string | null)[], units: (string | null)[]) {
    const p = [...new Set(people.filter((x): x is string => !!x))];
    const u = [...new Set(units.filter((x): x is string => !!x))];
    const peopleRows = p.length ? await tx.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, p)) : [];
    const unitRows = u.length ? await tx.select({ id: orgUnits.id, name: orgUnits.name }).from(orgUnits).where(inArray(orgUnits.id, u)) : [];
    return {
      people: Object.fromEntries(peopleRows.map((r) => [r.id, r.name])) as Record<string, Localized>,
      units: Object.fromEntries(unitRows.map((r) => [r.id, r.name])) as Record<string, Localized>,
    };
  }

  /** The source as an action's page shows it: what it is and where to open it, never more. */
  private async sourceOf(tx: Transaction, action: ActionRow, record: SourceRecord) {
    if (action.sourceType === 'standalone') return null;
    return {
      type: action.sourceType,
      id: sourceIdOf(action),
      reference: record.reference,
      path: record.path ?? null,
      allWeaker: await this.allWeaker(tx, action.sourceType, sourceIdOf(action)),
    };
  }

  /** An action with its timeline, as the caller sees it. */
  async detailIn(tx: Transaction, auth: AuthContext, action: ActionRow, found: { caller: ActionCaller; record: SourceRecord }) {
    const raw = await this.engine.eventsOf(tx, action.id);
    // The reasons people were made to type, under their entries (quality
    // review 6, A2): a new due day's and a reopening's, as they now read.
    const notes = new Map((await this.engine.notesOf(tx, action.id)).map((n) => [n.id, n]));
    const events = raw.map((e) => {
      const d = (e.details ?? {}) as Record<string, unknown>;
      const note = typeof d.noteId === 'string' ? notes.get(d.noteId) : undefined;
      return {
        ...e,
        note: note ? { text: note.text, writtenBy: note.writtenBy, writtenAt: note.writtenAt, corrected: note.correctedAt !== null } : null,
      };
    });
    // Who and where an entry names (an owner or unit from and to), and who
    // wrote a reason, so that the timeline can say them.
    const fromTo = (key: string) =>
      raw.flatMap((e) => {
        const v = ((e.details ?? {}) as Record<string, unknown>)[key];
        if (typeof v === 'string') return [v];
        if (v && typeof v === 'object') return [(v as { from?: unknown }).from, (v as { to?: unknown }).to].filter((x): x is string => typeof x === 'string');
        return [];
      });
    const earlier = await this.engine.earlierOf(tx, action.id);
    return {
      ...this.engine.view(action, found.caller),
      source: await this.sourceOf(tx, action, found.record),
      awaitingCheck: action.status === 'completed',
      events,
      // A reopened action's earlier completions, checks and cancellations (A4).
      earlier,
      ...(await this.names(
        tx,
        [
          action.ownerId,
          action.createdBy,
          action.completedBy,
          action.verifiedBy,
          ...raw.map((e) => e.actorId),
          ...fromTo('ownerId'),
          ...[...notes.values()].map((n) => n.writtenBy),
          ...earlier.flatMap((c) => [c.completedBy, c.verifiedBy, c.reopenedBy].filter((x): x is string => typeof x === 'string')),
        ],
        [action.orgUnitId, ...fromTo('orgUnitId')],
      )),
    };
  }

  /** An action found, readable, with its caller: 404 otherwise. */
  private async find(tx: Transaction, auth: AuthContext, id: string, readable: Readable, lock: boolean) {
    const action = lock ? await this.engine.lock(tx, id) : ((await tx.select(actionColumns).from(actions).where(eq(actions.id, id)))[0] ?? null);
    if (!action || !(await readable(tx, action))) throw new NotFoundException();
    const found = await this.callerOf(tx, auth, action);
    if (!found) throw new NotFoundException();
    return { action, ...found };
  }

  /** `GET`: an action with its timeline, for a reader of it. */
  detail(auth: AuthContext, id: string, readable: Readable) {
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const found = await this.find(tx, auth, id, readable, false);
      return this.detailIn(tx, auth, found.action, found);
    });
  }

  /** Creates an action of a source record, in the caller's transaction, and answers it as they see it. */
  async createIn(
    tx: Transaction,
    auth: AuthContext,
    source: { type: ActionSourceType; record: SourceRecord; rowId?: string },
    caller: ActionCaller,
    input: Omit<CreateActionInput, 'revision'>,
  ) {
    const created = await this.engine.create(tx, caller, source, input);
    return this.detailIn(tx, auth, created, { caller, record: source.record });
  }

  /** Runs one change of an action, after the reader's check, and answers the action as it is then. */
  private change(
    auth: AuthContext,
    id: string,
    readable: Readable,
    op: (tx: Transaction, f: { action: ActionRow; caller: ActionCaller; record: SourceRecord }) => Promise<ActionRow>,
    after?: (tx: Transaction, action: ActionRow) => Promise<void>,
  ) {
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const found = await this.find(tx, auth, id, readable, true);
      const changed = await op(tx, found);
      if (after) await after(tx, changed);
      return this.detailIn(tx, auth, changed, found);
    });
  }

  update(auth: AuthContext, id: string, readable: Readable, input: UpdateActionInput, after?: (tx: Transaction, a: ActionRow) => Promise<void>) {
    // Where it may be moved is the engine's rule (`unit_out_of_reach`).
    return this.change(auth, id, readable, (tx, f) => this.engine.update(tx, f.caller, f.action, f.record, input), after);
  }

  complete(auth: AuthContext, id: string, readable: Readable, input: CompleteActionInput, after?: (tx: Transaction, a: ActionRow) => Promise<void>) {
    return this.change(auth, id, readable, (tx, f) => this.engine.complete(tx, f.caller, f.action, f.record, input), after);
  }

  verify(
    auth: AuthContext,
    id: string,
    readable: Readable,
    input: VerifyActionInput,
    after?: (tx: Transaction, a: ActionRow) => Promise<void>,
  ) {
    return this.change(auth, id, readable, (tx, f) => this.engine.verify(tx, f.caller, f.action, f.record, input), after);
  }

  cancel(auth: AuthContext, id: string, readable: Readable, input: { revision: number; reason: string }, after?: (tx: Transaction, a: ActionRow) => Promise<void>) {
    return this.change(auth, id, readable, (tx, f) => this.engine.cancel(tx, f.caller, f.action, input), after);
  }

  reopen(auth: AuthContext, id: string, readable: Readable, input: { revision: number; reason: string }, after?: (tx: Transaction, a: ActionRow) => Promise<void>) {
    return this.change(auth, id, readable, (tx, f) => this.engine.reopen(tx, f.caller, f.action, input), after);
  }

  correct(auth: AuthContext, id: string, readable: Readable, input: CorrectActionInput, after?: (tx: Transaction, a: ActionRow) => Promise<void>) {
    return this.change(auth, id, readable, (tx, f) => this.engine.correct(tx, f.caller, f.action, input), after);
  }

  /** The actions of one record, as its screen lists them, with the strength check. */
  async ofRecord(tx: Transaction, auth: AuthContext, type: ActionSourceType, recordId: string) {
    const list = await tx.select(actionColumns).from(actions).where(and(eq(actions.sourceType, type), sourceCondition(type, recordId)));
    const first = list[0];
    const found = first ? await this.callerOf(tx, auth, first) : null;
    return {
      items: found ? list.map((a) => ({ ...this.engine.view(a, found.caller), awaitingCheck: a.status === 'completed' })) : [],
      allWeaker: await this.allWeaker(tx, type, recordId),
      ...(await this.names(tx, list.map((a) => a.ownerId), list.map((a) => a.orgUnitId))),
    };
  }
}
