import { reachesOf } from '../actions/access.service.js';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { and, asc, desc, eq, inArray, lt, lte, ne, sql } from 'drizzle-orm';
import { ActionsService, isOverdue, type ActionCaller, type ActionRow } from '../actions/actions.service.js';
import type { SourceRecord } from '../actions/sources.js';
import { contentHash, SignatureService } from '../approvals/signatures.js';
import type { Transaction } from '../database/client.js';
import {
  committeeItemRecords,
  committeeMeetingAttendees,
  committeeMeetingGuests,
  committeeMeetings,
  committees,
  committeeMinuteItems,
  committeeProposedActions,
  notifications,
  orgUnits,
  users,
} from '../database/schema.js';
import { TenantDb } from '../database/tenant-db.service.js';
import { MailQueue } from '../email/mail-queue.service.js';
import { AuthService, type AuthContext } from '../identity/auth.service.js';
import { ProvisioningService } from '../identity/provisioning.service.js';
import { covers } from '../identity/scope.js';
import { fitsLanguages, SUPPORTED_LOCALES, type Locale, type Localized } from '../i18n/locales.js';
import { PdfRenderer } from '../policies/pdf/renderer.js';
import { minutesPdfHtml } from './minutes-pdf.js';
import { keyOf, MAX_ITEM_RECORDS, recordsSeen, type RecordRef, type RecordType } from './item-records.js';
import { dayOf } from '../i18n/time-zones.js';
import { nextReference } from '../incidents/reference.js';
import { issuedPackOf } from '../reports/packs/committee-packs.js';
import {
  clock,
  clockOf,
  COMMITTEE_ACTION_SOURCE,
  committeeById,
  mayChair,
  membersOf,
  namesOf,
  rolesHeld,
  standingOf,
  type Committee,
  type Standing,
} from './access.js';

type Meeting = typeof committeeMeetings.$inferSelect;
type Minutes = Awaited<ReturnType<CommitteeMeetings['minutesOf']>>;
type Status = 'planned' | 'draft' | 'awaiting_signature' | 'signed' | 'cancelled';

export type ProposedActionInput = { title: Localized; description: Localized | null; ownerId: string; dueOn: string; orgUnitId?: string | null; strength?: 'stronger' | 'intermediate' | 'weaker' };

/** An action arising from a committee meeting, as screens and the minutes show it. */
export type ActionArising = {
  id: string;
  reference: string;
  title: Localized;
  owner: { id: string; name: Localized | null };
  dueOn: string;
  status: string;
  overdue: boolean;
  completedAt: string | null;
  /** The effectiveness check's outcome, once made (`effective`, `not_effective`); else null. */
  effectiveness: string | null;
  meeting: { id: string; reference: string; meetingOn: string };
  item: { id: string; title: Localized } | null;
  addedAfterSigning: boolean;
};

const OPEN = ['open', 'in_progress'];

/**
 * A committee's meetings and their minutes (docs/specs/committees.md):
 * planned by one who prepares them (`committees.manage`, or the committee's
 * chair), written item by item, sent to a chair with their content fixed
 * and hashed, and signed by that chair with their password, which creates
 * the actions the decisions call for through the shared actions engine
 * (source `committee`) and freezes the minutes, in the database too.
 * Readers: `committees.view`, `committees.manage`, and the committee's
 * members. Anyone else: 404.
 */
@Injectable()
export class CommitteeMeetings {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly provisioning: ProvisioningService,
    private readonly engine: ActionsService,
    private readonly signatures: SignatureService,
    private readonly authService: AuthService,
    private readonly mail: MailQueue,
    private readonly renderer: PdfRenderer,
  ) {}

  // Reading.

  /** The committee, if the caller reads it, with what they may do; 404 otherwise. */
  async committeeFor(tx: Transaction, auth: AuthContext, id: string): Promise<{ committee: Committee; standing: Standing }> {
    const committee = await committeeById(tx, id);
    if (!committee) throw new NotFoundException();
    const standing = standingOf(auth, committee, await rolesHeld(tx, auth.user.id));
    if (!standing.reads) throw new NotFoundException();
    return { committee, standing };
  }

  private async meetingFor(tx: Transaction, auth: AuthContext, id: string, lock = false) {
    const query = tx.select().from(committeeMeetings).where(eq(committeeMeetings.id, id));
    const [meeting] = lock ? await query.for('update') : await query;
    if (!meeting) throw new NotFoundException();
    const { committee, standing } = await this.committeeFor(tx, auth, meeting.committeeId);
    return { meeting, committee, standing };
  }

  /** A meeting to change: its preparer only (403 to another reader), at its revision, its minutes still open. */
  private async writable(tx: Transaction, auth: AuthContext, id: string, revision: number) {
    const found = await this.meetingFor(tx, auth, id, true);
    if (!found.standing.prepares) throw new ForbiddenException({ code: 'missing_permission', permission: 'committees.manage' });
    if (found.meeting.revision !== revision) throw new ConflictException({ code: 'stale_meeting' });
    if (found.meeting.status !== 'planned' && found.meeting.status !== 'draft') throw new ConflictException({ code: 'minutes_frozen' });
    return found;
  }

  /** Marks the change: the revision raised, a planned meeting now being written. */
  private async touch(tx: Transaction, meeting: Meeting, set: Partial<typeof committeeMeetings.$inferInsert> = {}, toDraft = true) {
    await tx
      .update(committeeMeetings)
      .set({ ...set, ...(toDraft && meeting.status === 'planned' ? { status: 'draft' } : {}), revision: meeting.revision + 1, updatedAt: new Date() })
      .where(eq(committeeMeetings.id, meeting.id));
  }

  /** The meetings of a committee, newest first. */
  async list(auth: AuthContext, committeeId: string) {
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      await this.committeeFor(tx, auth, committeeId);
      return { items: await this.meetingsOf(tx, committeeId) };
    });
  }

  meetingsOf(tx: Transaction, committeeId: string) {
    return tx
      .select({ id: committeeMeetings.id, reference: committeeMeetings.reference, meetingOn: committeeMeetings.meetingOn, startsAtTime: clock(committeeMeetings.startsAtTime), status: committeeMeetings.status })
      .from(committeeMeetings)
      .where(eq(committeeMeetings.committeeId, committeeId))
      .orderBy(desc(committeeMeetings.meetingOn), desc(committeeMeetings.reference));
  }

  /**
   * A meeting by its reference, for the command palette: the one meeting if
   * the caller reads it, else none, never 404 (nothing said of a meeting the
   * caller cannot read, or of none).
   */
  byReference(auth: AuthContext, reference: string) {
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const [meeting] = await tx.select().from(committeeMeetings).where(eq(committeeMeetings.reference, reference.toUpperCase()));
      if (!meeting) return { items: [] };
      const committee = await committeeById(tx, meeting.committeeId);
      if (!committee || !standingOf(auth, committee, await rolesHeld(tx, auth.user.id)).reads) return { items: [] };
      return {
        items: [{ id: meeting.id, reference: meeting.reference, meetingOn: meeting.meetingOn, startsAtTime: clockOf(meeting.startsAtTime), status: meeting.status as Status, committee: { id: committee.id, code: committee.code, name: committee.name } }],
      };
    });
  }

  get(auth: AuthContext, id: string) {
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const { meeting, committee, standing } = await this.meetingFor(tx, auth, id);
      return this.view(tx, auth, meeting, committee, standing);
    });
  }

  /** The attendees and items of a meeting, with the actions each item proposes. */
  private async minutesOf(tx: Transaction, meetingId: string) {
    const attendees = await tx
      .select({ userId: committeeMeetingAttendees.userId, status: committeeMeetingAttendees.status })
      .from(committeeMeetingAttendees)
      .where(eq(committeeMeetingAttendees.meetingId, meetingId))
      .orderBy(asc(committeeMeetingAttendees.userId));
    const items = await tx
      .select({ id: committeeMinuteItems.id, position: committeeMinuteItems.position, title: committeeMinuteItems.title, discussion: committeeMinuteItems.discussion, decision: committeeMinuteItems.decision })
      .from(committeeMinuteItems)
      .where(eq(committeeMinuteItems.meetingId, meetingId))
      .orderBy(asc(committeeMinuteItems.position), asc(committeeMinuteItems.id));
    const proposed = await tx
      .select()
      .from(committeeProposedActions)
      .where(eq(committeeProposedActions.meetingId, meetingId))
      .orderBy(asc(committeeProposedActions.position), asc(committeeProposedActions.id));
    // In attendance without being members (quality review 6, C2).
    const guests = await tx
      .select({ userId: committeeMeetingGuests.userId, name: committeeMeetingGuests.name })
      .from(committeeMeetingGuests)
      .where(eq(committeeMeetingGuests.meetingId, meetingId))
      .orderBy(asc(committeeMeetingGuests.position));
    // The records each item discussed (quality review 8, should-fix 2).
    const records = await tx
      .select({
        itemId: committeeItemRecords.itemId,
        type: committeeItemRecords.recordType,
        incidentId: committeeItemRecords.incidentId,
        investigationId: committeeItemRecords.investigationId,
        riskId: committeeItemRecords.riskId,
        reference: committeeItemRecords.reference,
      })
      .from(committeeItemRecords)
      .where(eq(committeeItemRecords.meetingId, meetingId))
      .orderBy(asc(committeeItemRecords.position), asc(committeeItemRecords.id));
    return {
      attendees,
      guests,
      items: items.map((i) => ({
        ...i,
        records: records
          .filter((r) => r.itemId === i.id)
          .map((r) => ({ type: r.type as RecordType, id: (r.incidentId ?? r.investigationId ?? r.riskId)!, reference: r.reference })),
        proposedActions: proposed
          .filter((p) => p.itemId === i.id)
          .map((p) => ({ id: p.id, title: p.title, description: p.description, ownerId: p.ownerId, dueOn: p.dueOn, orgUnitId: p.orgUnitId, strength: p.strength, actionId: p.actionId })),
      })),
    };
  }

  /**
   * The names the minutes show, as they are now (quality review 6, C3): the
   * committee's, and every person's the minutes name. Part of what is signed,
   * and kept with it, so that signed minutes print the names as signed.
   */
  private async namesFor(tx: Transaction, meeting: Meeting, committee: Pick<Committee, 'name'>, minutes: Minutes) {
    const people = await namesOf(tx, [
      ...minutes.attendees.map((a) => a.userId),
      ...minutes.guests.map((g) => g.userId),
      ...minutes.items.flatMap((i) => i.proposedActions.map((p) => p.ownerId)),
      meeting.chairId,
      meeting.sentBy,
    ]);
    return { committee: committee.name, people: Object.fromEntries([...people.entries()].sort(([a], [b]) => a.localeCompare(b))) as Record<string, Localized> };
  }

  /** The quorum line (C2): the members present against the number the committee asks. */
  private static quorumOf(required: number | null, minutes: Pick<Minutes, 'attendees'>) {
    const present = minutes.attendees.filter((a) => a.status === 'present').length;
    return { required, present, met: required === null ? null : present >= required };
  }

  /** What the chair signs, and its hash: the minutes as they were sent, with the server's salt. */
  private signedContent(
    meeting: Meeting,
    pack: { id: string; number: string; contentHash: string | null } | null,
    minutes: Minutes,
    salt: string,
    names: { committee: Localized; people: Record<string, Localized> },
  ) {
    return {
      salt,
      meetingId: meeting.id,
      reference: meeting.reference,
      committeeId: meeting.committeeId,
      meetingOn: meeting.meetingOn,
      // Only when given, so that minutes sent or signed before keep their hash.
      ...(meeting.startsAtTime && { startsAtTime: clockOf(meeting.startsAtTime) }),
      place: meeting.place ?? null,
      pack: pack ? { id: pack.id, number: pack.number, contentHash: pack.contentHash } : null,
      attendees: minutes.attendees,
      guests: minutes.guests,
      quorum: CommitteeMeetings.quorumOf(meeting.quorumRequired, minutes),
      preparedBy: meeting.sentBy,
      names,
      mattersArising: meeting.mattersArising ?? [],
      items: minutes.items.map((i) => ({
        id: i.id,
        position: i.position,
        title: i.title,
        discussion: i.discussion,
        decision: i.decision,
        actions: i.proposedActions.map((p) => ({ id: p.id, title: p.title, description: p.description, ownerId: p.ownerId, dueOn: p.dueOn, orgUnitId: p.orgUnitId, strength: p.strength })),
        // Only when named, so that minutes signed before keep their hash.
        ...(i.records.length > 0 && { records: i.records }),
      })),
    };
  }

  /**
   * The actions arising from these meetings of a committee, as the engine
   * holds them: each with its meeting, its item, and whether it was added
   * after the minutes were signed.
   */
  async arising(tx: Transaction, zone: string, meetings: { id: string; reference: string; meetingOn: string }[]): Promise<ActionArising[]> {
    if (meetings.length === 0) return [];
    const rows: ActionRow[] = [];
    for (const m of meetings) rows.push(...(await this.engine.listOf(tx, COMMITTEE_ACTION_SOURCE, m.id)));
    if (rows.length === 0) return [];
    const itemIds = [...new Set(rows.map((r) => r.committeeItemId).filter((i): i is string => !!i))];
    const items = itemIds.length
      ? await tx.select({ id: committeeMinuteItems.id, title: committeeMinuteItems.title }).from(committeeMinuteItems).where(inArray(committeeMinuteItems.id, itemIds))
      : [];
    const proposed = await tx
      .select({ actionId: committeeProposedActions.actionId })
      .from(committeeProposedActions)
      .where(inArray(committeeProposedActions.meetingId, meetings.map((m) => m.id)));
    const fromMinutes = new Set(proposed.map((p) => p.actionId));
    const names = await namesOf(tx, rows.map((r) => r.ownerId));
    const today = dayOf(new Date(), zone);
    const byId = new Map(meetings.map((m) => [m.id, m]));
    return rows.map((r) => {
      const m = byId.get(r.committeeMeetingId!)!;
      const item = items.find((i) => i.id === r.committeeItemId);
      return {
        id: r.id,
        reference: r.reference,
        title: r.title,
        owner: { id: r.ownerId, name: names.get(r.ownerId) ?? null },
        dueOn: r.dueOn,
        status: r.status,
        overdue: isOverdue(r, today),
        completedAt: r.completedAt ? new Date(r.completedAt).toISOString() : null,
        effectiveness: r.effectiveness ?? null,
        meeting: { id: m.id, reference: m.reference, meetingOn: m.meetingOn },
        item: item ? { id: item.id, title: item.title } : null,
        addedAfterSigning: !fromMinutes.has(r.id),
      };
    });
  }

  /** Open actions first overdue, then by due day. */
  static byUrgency(this: void, a: ActionArising, b: ActionArising) {
    return Number(b.overdue) - Number(a.overdue) || a.dueOn.localeCompare(b.dueOn) || a.reference.localeCompare(b.reference);
  }

  /**
   * The signed meetings of a committee up to a day, that day included, but
   * not the meeting asking (none: every one). A meeting signed the same day
   * as the next is earlier for it: its actions are matters arising there.
   */
  signedBefore(tx: Transaction, committeeId: string, upTo?: string, except?: string) {
    return tx
      .select({ id: committeeMeetings.id, reference: committeeMeetings.reference, meetingOn: committeeMeetings.meetingOn })
      .from(committeeMeetings)
      .where(
        and(
          eq(committeeMeetings.committeeId, committeeId),
          eq(committeeMeetings.status, 'signed'),
          upTo ? lte(committeeMeetings.meetingOn, upTo) : undefined,
          except ? ne(committeeMeetings.id, except) : undefined,
        ),
      )
      .orderBy(asc(committeeMeetings.meetingOn));
  }

  /** Matters arising: the open actions of the committee's other meetings signed up to this day, overdue first. */
  async mattersArising(tx: Transaction, zone: string, committeeId: string, upTo?: string, except?: string) {
    const all = await this.arising(tx, zone, await this.signedBefore(tx, committeeId, upTo, except));
    return all.filter((a) => OPEN.includes(a.status)).sort(CommitteeMeetings.byUrgency);
  }

  private async view(tx: Transaction, auth: AuthContext, meeting: Meeting, committee: Committee, standing: Standing) {
    // A reader who is neither a member nor one who prepares (committees.view,
    // the External reviewer) reads signed minutes only (security review 27,
    // M5): of any other, its header and nothing else.
    if (!standing.member && !standing.prepares && meeting.status !== 'signed') {
      return {
        id: meeting.id,
        reference: meeting.reference,
        committee: { id: committee.id, code: committee.code, name: committee.name },
        meetingOn: meeting.meetingOn,
        startsAtTime: clockOf(meeting.startsAtTime),
        place: null,
        status: meeting.status as Status,
        pack: null,
        attendees: [],
        inAttendance: [],
        quorum: null,
        preparedBy: null,
        items: [],
        mattersArising: [],
        addedAfterSigning: 0,
        returned: null,
        chair: null,
        contentHash: null,
        sentAt: null,
        signedBy: null,
        signedAt: null,
        signatureId: null,
        cancelled: meeting.cancelledAt ? { at: meeting.cancelledAt.toISOString(), reason: null } : null,
        you: { prepares: false, signs: false, addsActions: false, maySendBack: false, mayCancel: false },
        revision: meeting.revision,
        headerOnly: true as const,
      };
    }
    const minutes = await this.minutesOf(tx, meeting.id);
    const pack = meeting.packId ? await issuedPackOf(tx, meeting.packId, committee.id) : null;
    const actions = meeting.status === 'signed' ? await this.arising(tx, auth.tenant.timeZone, [meeting]) : [];
    const signer = meeting.signatureId ? meeting.chairId : null;
    // Signed minutes show the names as signed (C3); others, as they are now.
    const signedNames = (meeting.signedContent as { names?: { committee: Localized; people: Record<string, Localized> } } | null)?.names;
    const live = await this.namesFor(tx, meeting, committee, minutes);
    const frozenNames = signedNames ?? live;
    const names = new Map(Object.entries({ ...live.people, ...frozenNames.people }));
    const preparedById = meeting.sentBy ?? meeting.createdBy;
    if (!names.has(preparedById)) for (const [k, v] of await namesOf(tx, [preparedById])) names.set(k, v);
    const quorumRequired = meeting.status === 'planned' || meeting.status === 'draft' ? committee.quorum : meeting.quorumRequired;
    const frozen = meeting.mattersArising !== null && meeting.status !== 'draft' && meeting.status !== 'planned';
    const matters = frozen ? (meeting.mattersArising as unknown as ActionArising[]) : await this.mattersArising(tx, auth.tenant.timeZone, committee.id, meeting.meetingOn, meeting.id);
    const refs = new Map(actions.map((a) => [a.id, a.reference]));
    // A reader who cannot open a record discussed sees its reference only.
    const seen = await recordsSeen(tx, auth, minutes.items.flatMap((i) => i.records));
    // One of a module the client no longer has: a preparer for the whole
    // organization may take it off while the minutes are open (security review 32, L1).
    const keeper = covers(auth, 'committees.manage', null) && (meeting.status === 'planned' || meeting.status === 'draft');
    return {
      id: meeting.id,
      reference: meeting.reference,
      committee: { id: committee.id, code: committee.code, name: frozenNames.committee },
      meetingOn: meeting.meetingOn,
      startsAtTime: clockOf(meeting.startsAtTime),
      place: meeting.place,
      status: meeting.status as Status,
      pack: pack ? { id: pack.id, number: pack.number, month: pack.month.slice(0, 7), contentHash: pack.contentHash } : null,
      attendees: minutes.attendees.map((a) => ({ id: a.userId, name: names.get(a.userId) ?? null, status: a.status })),
      // In attendance without being members (C2): staff by id and name, or someone from outside by name.
      inAttendance: minutes.guests.map((g) => (g.userId ? { userId: g.userId, name: names.get(g.userId) ?? null } : { userId: null, name: g.name })),
      quorum: CommitteeMeetings.quorumOf(quorumRequired, minutes),
      preparedBy: { id: preparedById, name: names.get(preparedById) ?? null },
      items: minutes.items.map((i) => ({
        id: i.id,
        position: i.position,
        title: i.title,
        discussion: i.discussion,
        decision: i.decision,
        records: i.records.map((r) =>
          seen.get(keyOf(r))?.canOpen
            ? { type: r.type, id: r.id, reference: r.reference, canOpen: true }
            : keeper && seen.get(keyOf(r))?.moduleOff
              ? // Its id too, so that sending it keeps it and leaving it out takes it off.
                { type: r.type, id: r.id, reference: r.reference, canOpen: false, removable: true }
              : { type: r.type, id: null, reference: r.reference, canOpen: false },
        ),
        proposedActions: i.proposedActions.map((p) => ({
          id: p.id,
          title: p.title,
          description: p.description,
          owner: { id: p.ownerId, name: names.get(p.ownerId) ?? null },
          dueOn: p.dueOn,
          orgUnitId: p.orgUnitId,
          strength: p.strength,
          action: p.actionId ? { id: p.actionId, reference: refs.get(p.actionId) ?? null } : null,
        })),
        // Those the minutes created name their owners as signed (C3).
        actions: actions
          .filter((a) => a.item?.id === i.id)
          .map((a) => (!a.addedAfterSigning && signedNames?.people[a.owner.id] ? { ...a, owner: { id: a.owner.id, name: signedNames.people[a.owner.id] } } : a)),
      })),
      mattersArising: matters,
      // Actions added to its items once signed (C3): not in the minutes signed.
      addedAfterSigning: actions.filter((a) => a.addedAfterSigning).length,
      // The last sending back, with its comment (C1), for those who prepare or chair it.
      returned:
        meeting.returnedAt && (standing.prepares || meeting.chairId === auth.user.id || meeting.returnedBy === auth.user.id)
          ? { at: meeting.returnedAt.toISOString(), by: meeting.returnedBy ? { id: meeting.returnedBy, name: (await namesOf(tx, [meeting.returnedBy])).get(meeting.returnedBy) ?? null } : null, comment: meeting.returnedComment }
          : null,
      chair: meeting.chairId ? { id: meeting.chairId, name: names.get(meeting.chairId) ?? null } : null,
      contentHash: meeting.contentHash,
      sentAt: meeting.sentAt ? meeting.sentAt.toISOString() : null,
      signedBy: signer ? { id: signer, name: names.get(signer) ?? null } : null,
      signedAt: meeting.signedAt ? meeting.signedAt.toISOString() : null,
      signatureId: meeting.signatureId,
      cancelled: meeting.cancelledAt ? { at: meeting.cancelledAt.toISOString(), reason: meeting.cancelledReason } : null,
      you: {
        prepares: standing.prepares && (meeting.status === 'planned' || meeting.status === 'draft'),
        signs: meeting.status === 'awaiting_signature' && meeting.chairId === auth.user.id,
        addsActions: meeting.status === 'signed' && standing.prepares,
        // As `sendBack` and `cancel` decide (Omar's screens).
        maySendBack: meeting.status === 'awaiting_signature' && (standing.prepares || meeting.chairId === auth.user.id),
        mayCancel: standing.prepares && meeting.status !== 'signed' && meeting.status !== 'cancelled',
      },
      revision: meeting.revision,
    };
  }

  private async reread(tx: Transaction, auth: AuthContext, id: string) {
    const { meeting, committee, standing } = await this.meetingFor(tx, auth, id);
    return this.view(tx, auth, meeting, committee, standing);
  }

  private assertText(auth: AuthContext, ...texts: (Localized | null | undefined)[]) {
    if (texts.some((t) => t !== undefined && !fitsLanguages(t, auth.tenant, { required: false }))) {
      throw new BadRequestException({ code: 'language_mismatch' });
    }
  }

  // Planning.

  /** Plans a meeting of a committee; its members are told. */
  plan(auth: AuthContext, committeeId: string, input: { meetingOn: string; startsAtTime?: string | null; place?: Localized | null; packId?: string | null }) {
    this.assertText(auth, input.place);
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const { committee, standing } = await this.committeeFor(tx, auth, committeeId);
      if (!standing.prepares) throw new ForbiddenException({ code: 'missing_permission', permission: 'committees.manage' });
      if (!committee.active) throw new ConflictException({ code: 'committee_inactive' });
      if (input.packId && !(await issuedPackOf(tx, input.packId, committee.id))) throw new BadRequestException({ code: 'unknown_pack', field: 'packId' });
      const reference = await nextReference(tx, auth.tenant.id, 'CMT', Number(input.meetingOn.slice(0, 4)));
      const [meeting] = await tx
        .insert(committeeMeetings)
        .values({
          tenantId: auth.tenant.id,
          committeeId,
          reference,
          meetingOn: input.meetingOn,
          startsAtTime: input.startsAtTime ?? null,
          place: input.place ?? null,
          packId: input.packId ?? null,
          createdBy: auth.user.id,
        })
        .returning();
      await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'committee_meeting_planned', 'committee_meeting', meeting.id, {
        reference,
        committeeId,
        meetingOn: input.meetingOn,
        startsAtTime: input.startsAtTime ?? null,
        packId: input.packId ?? null,
      });
      await this.tellMembers(tx, auth, committee, meeting, 'committee_meeting_scheduled');
      return this.view(tx, auth, meeting, committee, standing);
    });
  }

  /** Its day, time of day, place or pack; members are told of a new day. */
  update(auth: AuthContext, id: string, input: { meetingOn?: string; startsAtTime?: string | null; place?: Localized | null; packId?: string | null; revision: number }) {
    this.assertText(auth, input.place);
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const { meeting, committee } = await this.writable(tx, auth, id, input.revision);
      if (input.packId && !(await issuedPackOf(tx, input.packId, committee.id))) throw new BadRequestException({ code: 'unknown_pack', field: 'packId' });
      const changes: Record<string, unknown> = {};
      if (input.meetingOn !== undefined && input.meetingOn !== meeting.meetingOn) changes.meetingOn = input.meetingOn;
      if (input.startsAtTime !== undefined && input.startsAtTime !== clockOf(meeting.startsAtTime)) changes.startsAtTime = input.startsAtTime;
      if (input.place !== undefined && JSON.stringify(input.place) !== JSON.stringify(meeting.place)) changes.place = input.place;
      if (input.packId !== undefined && input.packId !== meeting.packId) changes.packId = input.packId;
      if (Object.keys(changes).length > 0) {
        await this.touch(tx, meeting, changes as Partial<typeof committeeMeetings.$inferInsert>, false);
        await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'committee_meeting_updated', 'committee_meeting', id, {
          ...('meetingOn' in changes && { meetingOn: changes.meetingOn }),
          ...('startsAtTime' in changes && { startsAtTime: changes.startsAtTime }),
          ...('packId' in changes && { packId: changes.packId }),
          changed: Object.keys(changes).sort(),
        });
        if (changes.meetingOn) await this.tellMembers(tx, auth, committee, { ...meeting, meetingOn: input.meetingOn! }, 'committee_meeting_scheduled');
      }
      return this.reread(tx, auth, id);
    });
  }

  /**
   * Who attended, from the committee's members, each present, with apologies
   * or absent: the list replaced. With `inAttendance` (quality review 6, C2),
   * who else was there, replaced too: staff who are not members (400
   * `member_in_attendance` for a member), or someone from outside by name.
   */
  setAttendees(
    auth: AuthContext,
    id: string,
    input: { attendees: { userId: string; status: 'present' | 'apologies' | 'absent' }[]; inAttendance?: ({ userId: string } | { name: string })[]; revision: number },
  ) {
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const { meeting, committee } = await this.writable(tx, auth, id, input.revision);
      const ids = input.attendees.map((a) => a.userId);
      if (new Set(ids).size !== ids.length) throw new BadRequestException({ code: 'duplicate_attendee' });
      const { chairs, members } = await membersOf(tx, committee);
      const allowed = new Set([...chairs, ...members].map((m) => m.id));
      const outside = ids.filter((u) => !allowed.has(u));
      if (outside.length > 0) throw new BadRequestException({ code: 'not_a_member', userIds: outside });
      const guests = input.inAttendance;
      if (guests) {
        const staff = guests.flatMap((g) => ('userId' in g ? [g.userId] : []));
        if (new Set(staff).size !== staff.length) throw new BadRequestException({ code: 'duplicate_attendee' });
        const members = staff.filter((u) => allowed.has(u));
        if (members.length > 0) throw new BadRequestException({ code: 'member_in_attendance', userIds: members });
        if (staff.length > 0) {
          const found = await tx.select({ id: users.id }).from(users).where(and(inArray(users.id, staff), eq(users.status, 'active'), eq(users.kind, 'staff')));
          if (found.length !== staff.length) throw new BadRequestException({ code: 'unknown_person' });
        }
        await tx.delete(committeeMeetingGuests).where(eq(committeeMeetingGuests.meetingId, id));
        if (guests.length > 0) {
          await tx.insert(committeeMeetingGuests).values(
            guests.map((g, i) => ({ tenantId: auth.tenant.id, meetingId: id, position: i + 1, userId: 'userId' in g ? g.userId : null, name: 'name' in g ? g.name : null })),
          );
        }
      }
      await tx.delete(committeeMeetingAttendees).where(eq(committeeMeetingAttendees.meetingId, id));
      if (input.attendees.length > 0) {
        await tx.insert(committeeMeetingAttendees).values(input.attendees.map((a) => ({ tenantId: auth.tenant.id, meetingId: id, userId: a.userId, status: a.status })));
      }
      await this.touch(tx, meeting);
      await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'committee_attendees_set', 'committee_meeting', id, {
        present: input.attendees.filter((a) => a.status === 'present').map((a) => a.userId).sort(),
        apologies: input.attendees.filter((a) => a.status === 'apologies').map((a) => a.userId).sort(),
        absent: input.attendees.filter((a) => a.status === 'absent').map((a) => a.userId).sort(),
        // Who else, by id; outsiders counted, never named in the trail.
        ...(guests && { inAttendance: guests.flatMap((g) => ('userId' in g ? [g.userId] : [])).sort(), outsiders: guests.filter((g) => 'name' in g).length }),
      });
      return this.reread(tx, auth, id);
    });
  }

  // Minutes items.

  addItem(auth: AuthContext, id: string, input: { title: Localized; discussion?: Localized | null; decision?: Localized | null; revision: number }) {
    this.assertText(auth, input.title, input.discussion, input.decision);
    if (!fitsLanguages(input.title, auth.tenant)) throw new BadRequestException({ code: 'language_mismatch' });
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const { meeting } = await this.writable(tx, auth, id, input.revision);
      const [{ next }] = await tx
        .select({ next: sql<number>`coalesce(max(${committeeMinuteItems.position}), 0) + 1` })
        .from(committeeMinuteItems)
        .where(eq(committeeMinuteItems.meetingId, id));
      const [item] = await tx
        .insert(committeeMinuteItems)
        .values({ tenantId: auth.tenant.id, meetingId: id, position: Number(next), title: input.title, discussion: input.discussion ?? null, decision: input.decision ?? null })
        .returning({ id: committeeMinuteItems.id });
      await this.touch(tx, meeting);
      await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'committee_item_added', 'committee_meeting', id, { itemId: item.id, position: Number(next) });
      return this.reread(tx, auth, id);
    });
  }

  private async itemOf(tx: Transaction, meetingId: string, itemId: string) {
    const [item] = await tx
      .select()
      .from(committeeMinuteItems)
      .where(and(eq(committeeMinuteItems.id, itemId), eq(committeeMinuteItems.meetingId, meetingId)));
    if (!item) throw new NotFoundException();
    return item;
  }

  updateItem(auth: AuthContext, id: string, itemId: string, input: { title?: Localized; discussion?: Localized | null; decision?: Localized | null; revision: number }) {
    this.assertText(auth, input.discussion, input.decision);
    if (input.title !== undefined && !fitsLanguages(input.title, auth.tenant)) throw new BadRequestException({ code: 'language_mismatch' });
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const { meeting } = await this.writable(tx, auth, id, input.revision);
      const item = await this.itemOf(tx, id, itemId);
      const changes: Record<string, unknown> = {};
      for (const k of ['title', 'discussion', 'decision'] as const) {
        if (input[k] !== undefined && JSON.stringify(input[k]) !== JSON.stringify(item[k])) changes[k] = input[k];
      }
      if (Object.keys(changes).length > 0) {
        // A decision taken away takes its proposed actions with it.
        if ('decision' in changes && changes.decision === null) {
          await tx.delete(committeeProposedActions).where(eq(committeeProposedActions.itemId, itemId));
        }
        await tx.update(committeeMinuteItems).set({ ...changes, updatedAt: new Date() }).where(eq(committeeMinuteItems.id, itemId));
        await this.touch(tx, meeting);
        await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'committee_item_updated', 'committee_meeting', id, { itemId, changed: Object.keys(changes).sort() });
      }
      return this.reread(tx, auth, id);
    });
  }

  removeItem(auth: AuthContext, id: string, itemId: string, revision: number) {
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const { meeting } = await this.writable(tx, auth, id, revision);
      await this.itemOf(tx, id, itemId);
      await tx.delete(committeeProposedActions).where(eq(committeeProposedActions.itemId, itemId));
      await tx.delete(committeeItemRecords).where(eq(committeeItemRecords.itemId, itemId));
      await tx.delete(committeeMinuteItems).where(eq(committeeMinuteItems.id, itemId));
      await this.renumber(tx, id);
      await this.touch(tx, meeting);
      await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'committee_item_removed', 'committee_meeting', id, { itemId });
      return this.reread(tx, auth, id);
    });
  }

  private async renumber(tx: Transaction, meetingId: string, order?: string[]) {
    const items = await tx
      .select({ id: committeeMinuteItems.id })
      .from(committeeMinuteItems)
      .where(eq(committeeMinuteItems.meetingId, meetingId))
      .orderBy(asc(committeeMinuteItems.position), asc(committeeMinuteItems.id));
    const ids = order ?? items.map((i) => i.id);
    for (const [index, itemId] of ids.entries()) {
      await tx.update(committeeMinuteItems).set({ position: index + 1 }).where(eq(committeeMinuteItems.id, itemId));
    }
  }

  reorder(auth: AuthContext, id: string, input: { itemIds: string[]; revision: number }) {
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const { meeting } = await this.writable(tx, auth, id, input.revision);
      const items = await tx.select({ id: committeeMinuteItems.id }).from(committeeMinuteItems).where(eq(committeeMinuteItems.meetingId, id));
      const have = items.map((i) => i.id).sort();
      if (JSON.stringify([...input.itemIds].sort()) !== JSON.stringify(have)) throw new BadRequestException({ code: 'items_mismatch' });
      await this.renumber(tx, id, input.itemIds);
      await this.touch(tx, meeting);
      await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'committee_items_reordered', 'committee_meeting', id, { itemIds: input.itemIds });
      return this.reread(tx, auth, id);
    });
  }

  /** Checks what an action asks: its text, an active owner, a due day not past, a unit that exists. */
  private async assertProposed(tx: Transaction, auth: AuthContext, actions: ProposedActionInput[]) {
    const today = dayOf(new Date(), auth.tenant.timeZone);
    for (const a of actions) {
      if (!fitsLanguages(a.title, auth.tenant) || !fitsLanguages(a.description, auth.tenant, { required: false })) {
        throw new BadRequestException({ code: 'language_mismatch' });
      }
      if (a.dueOn < today) throw new BadRequestException({ code: 'due_in_past' });
    }
    const owners = [...new Set(actions.map((a) => a.ownerId))];
    if (owners.length > 0) {
      const found = await tx
        .select({ id: users.id })
        .from(users)
        .where(and(inArray(users.id, owners), eq(users.status, 'active'), eq(users.kind, 'staff')));
      if (found.length !== owners.length) throw new BadRequestException({ code: 'unknown_owner' });
    }
    const units = [...new Set(actions.map((a) => a.orgUnitId).filter((u): u is string => !!u))];
    if (units.length > 0) {
      const found = await tx.select({ id: orgUnits.id }).from(orgUnits).where(inArray(orgUnits.id, units));
      if (found.length !== units.length) throw new BadRequestException({ code: 'unknown_unit' });
    }
  }

  /** The actions an item's decision proposes, replaced. 400 `no_decision` for an item without one. */
  setItemActions(auth: AuthContext, id: string, itemId: string, input: { actions: ProposedActionInput[]; revision: number }) {
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const { meeting } = await this.writable(tx, auth, id, input.revision);
      const item = await this.itemOf(tx, id, itemId);
      if (input.actions.length > 0 && !item.decision) throw new BadRequestException({ code: 'no_decision' });
      await this.assertProposed(tx, auth, input.actions);
      await tx.delete(committeeProposedActions).where(eq(committeeProposedActions.itemId, itemId));
      if (input.actions.length > 0) {
        await tx.insert(committeeProposedActions).values(
          input.actions.map((a, index) => ({
            tenantId: auth.tenant.id,
            meetingId: id,
            itemId,
            position: index + 1,
            title: a.title,
            description: a.description ?? null,
            ownerId: a.ownerId,
            dueOn: a.dueOn,
            orgUnitId: a.orgUnitId ?? null,
            strength: a.strength ?? 'intermediate',
          })),
        );
      }
      await this.touch(tx, meeting);
      await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'committee_item_actions_set', 'committee_meeting', id, {
        itemId,
        actions: input.actions.map((a) => ({ ownerId: a.ownerId, dueOn: a.dueOn })),
      });
      return this.reread(tx, auth, id);
    });
  }

  /**
   * The records an item discussed, replaced (quality review 8, should-fix
   * 2): incidents, investigations and risks, at most ten. The caller adds
   * and takes off only records they read: one they send must be one they
   * read (400 `unknown_record` otherwise, as for one that does not exist).
   * A record already on the item that the caller cannot read (shown to them
   * with `id: null`) is kept as it is, in its place, whatever the request
   * says: it can be neither sent back nor taken off by them. The ten count
   * them too. Each is kept with its reference as it is now.
   *
   * A record whose module the client no longer has, which nobody can open,
   * is the exception (security review 32, L1): a preparer with
   * `committees.manage` for the whole organization may keep it (by sending
   * it) or take it off (by not sending it); the audit says which were taken
   * off so.
   */
  setItemRecords(auth: AuthContext, id: string, itemId: string, input: { records: RecordRef[]; revision: number }) {
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const { meeting } = await this.writable(tx, auth, id, input.revision);
      await this.itemOf(tx, id, itemId);
      const wanted = [...new Map(input.records.map((r) => [keyOf(r), r])).values()];
      if (wanted.length > MAX_ITEM_RECORDS) throw new BadRequestException({ code: 'too_many_records', max: MAX_ITEM_RECORDS });
      const current = (await this.minutesOf(tx, id)).items.find((i) => i.id === itemId)?.records ?? [];
      const seen = await recordsSeen(tx, auth, [...current, ...wanted]);
      const opens = (r: RecordRef) => seen.get(keyOf(r))?.canOpen === true;
      // Of a module the client no longer has: for a preparer for the whole
      // organization, kept if sent, taken off if not (security review 32, L1).
      const keeper = covers(auth, 'committees.manage', null);
      const orphan = (r: RecordRef) => keeper && seen.get(keyOf(r))?.moduleOff === true;
      const asked = new Set(wanted.map(keyOf));
      const takenOff = current.filter((r) => orphan(r) && !asked.has(keyOf(r)));
      // Those the caller cannot read stay in their places (sent again or
      // not); the ones sent fill the other places, in the order sent.
      const hidden: (RecordRef | null)[] = current.map((r) =>
        opens(r) || (orphan(r) && !asked.has(keyOf(r))) ? null : { type: r.type, id: r.id },
      );
      const kept = new Set(hidden.filter((r): r is RecordRef => r !== null).map(keyOf));
      const sent = wanted.filter((r) => !kept.has(keyOf(r)));
      for (const r of sent) {
        if (!opens(r)) throw new BadRequestException({ code: 'unknown_record', type: r.type, id: r.id });
      }
      const records: RecordRef[] = hidden.map((r) => r ?? sent.shift() ?? null).filter((r): r is RecordRef => r !== null);
      records.push(...sent);
      if (records.length > MAX_ITEM_RECORDS) throw new BadRequestException({ code: 'too_many_records', max: MAX_ITEM_RECORDS });
      const referenceOf = (r: RecordRef) => seen.get(keyOf(r))?.reference ?? current.find((c) => keyOf(c) === keyOf(r))!.reference;
      await tx.delete(committeeItemRecords).where(eq(committeeItemRecords.itemId, itemId));
      if (records.length > 0) {
        await tx.insert(committeeItemRecords).values(
          records.map((r, index) => ({
            tenantId: auth.tenant.id,
            meetingId: id,
            itemId,
            position: index + 1,
            recordType: r.type,
            incidentId: r.type === 'incident' ? r.id : null,
            investigationId: r.type === 'investigation' ? r.id : null,
            riskId: r.type === 'risk' ? r.id : null,
            reference: referenceOf(r),
            addedBy: auth.user.id,
          })),
        );
      }
      await this.touch(tx, meeting);
      await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'committee_item_records_set', 'committee_meeting', id, {
        itemId,
        records: records.map((r) => ({ type: r.type, reference: referenceOf(r) })),
        ...(takenOff.length > 0 && { takenOffUnavailable: takenOff.map((r) => ({ type: r.type, reference: r.reference })) }),
      });
      return this.reread(tx, auth, id);
    });
  }

  /**
   * Where a record was discussed (quality review 8, should-fix 2): the
   * signed minutes that name it, of the committees the caller reads, each
   * with the item that named it; for a reader of the record only (404
   * otherwise, as for one that does not exist). Newest first.
   */
  discussed(auth: AuthContext, ref: RecordRef) {
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      if (!(await recordsSeen(tx, auth, [ref])).get(keyOf(ref))?.canOpen) throw new NotFoundException();
      const column = ref.type === 'incident' ? committeeItemRecords.incidentId : ref.type === 'investigation' ? committeeItemRecords.investigationId : committeeItemRecords.riskId;
      const rows = await tx
        .select({
          meetingId: committeeMeetings.id,
          reference: committeeMeetings.reference,
          meetingOn: committeeMeetings.meetingOn,
          signedContent: committeeMeetings.signedContent,
          committeeId: committeeMeetings.committeeId,
          itemId: committeeMinuteItems.id,
          position: committeeMinuteItems.position,
          title: committeeMinuteItems.title,
        })
        .from(committeeItemRecords)
        .innerJoin(committeeMeetings, eq(committeeMeetings.id, committeeItemRecords.meetingId))
        .innerJoin(committeeMinuteItems, eq(committeeMinuteItems.id, committeeItemRecords.itemId))
        .where(and(eq(column, ref.id), eq(committeeMeetings.status, 'signed')))
        .orderBy(desc(committeeMeetings.meetingOn), asc(committeeMeetings.reference), asc(committeeMinuteItems.position));
      const held = await rolesHeld(tx, auth.user.id);
      const committeesRead = new Map<string, Committee | null>();
      const out = [];
      for (const r of rows) {
        if (!committeesRead.has(r.committeeId)) {
          const committee = await committeeById(tx, r.committeeId);
          committeesRead.set(r.committeeId, committee && standingOf(auth, committee, held).reads ? committee : null);
        }
        const committee = committeesRead.get(r.committeeId);
        if (!committee) continue;
        // The committee's name as signed, as the minutes print it.
        const signedName = (r.signedContent as { names?: { committee?: Localized } } | null)?.names?.committee;
        out.push({
          committee: { id: committee.id, code: committee.code, name: signedName ?? committee.name },
          meeting: { id: r.meetingId, reference: r.reference, meetingOn: r.meetingOn },
          item: { id: r.itemId, position: r.position, title: r.title },
        });
      }
      return { items: out };
    });
  }

  // Sending and signing.

  /**
   * Sends the minutes to a chair (a holder of the committee's chair role):
   * the matters arising as they stand are kept with them, and what the
   * chair will sign is fixed and hashed. The meeting must have taken place
   * (409 `meeting_not_held`), with an item (409 `no_items`) and someone
   * present (409 `no_attendees`).
   */
  send(auth: AuthContext, id: string, input: { chairId: string; revision: number }) {
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const { meeting, committee } = await this.writable(tx, auth, id, input.revision);
      if (meeting.meetingOn > dayOf(new Date(), auth.tenant.timeZone)) throw new ConflictException({ code: 'meeting_not_held' });
      // Who sends the minutes does not sign them (security review 27, M3):
      // as for packs, two people stand behind the committee's decisions.
      if (input.chairId === auth.user.id) throw new ConflictException({ code: 'chair_is_preparer', field: 'chairId' });
      if (!(await mayChair(tx, input.chairId, committee.chairRoleId))) throw new BadRequestException({ code: 'chair_not_eligible', field: 'chairId' });
      const minutes = await this.minutesOf(tx, id);
      if (minutes.items.length === 0) throw new ConflictException({ code: 'no_items' });
      if (!minutes.attendees.some((a) => a.status === 'present')) throw new ConflictException({ code: 'no_attendees' });
      const matters = await this.mattersArising(tx, auth.tenant.timeZone, committee.id, meeting.meetingOn, meeting.id);
      const pack = meeting.packId ? await issuedPackOf(tx, meeting.packId, committee.id) : null;
      const salt = randomBytes(32).toString('hex');
      const now = new Date();
      const sent = { ...meeting, mattersArising: matters as unknown as Record<string, unknown>[], quorumRequired: committee.quorum, sentBy: auth.user.id, chairId: input.chairId };
      const sentNames = await this.namesFor(tx, sent, committee, minutes);
      const hash = contentHash(this.signedContent(sent, pack, minutes, salt, sentNames));
      await this.touch(tx, meeting, {
        status: 'awaiting_signature',
        chairId: input.chairId,
        contentHash: hash,
        contentSalt: salt,
        mattersArising: sent.mattersArising,
        quorumRequired: committee.quorum,
        sentNames,
        sentAt: now,
        sentBy: auth.user.id,
      }, false);
      await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'committee_minutes_sent', 'committee_meeting', id, {
        reference: meeting.reference,
        contentHash: hash,
        chairId: input.chairId,
      });
      await this.tell(tx, auth.tenant.id, [input.chairId], 'committee_minutes_to_sign', committee, meeting);
      return this.reread(tx, auth, id);
    });
  }

  /**
   * Back to draft, by one who prepares it or the chair it was sent to, with a
   * comment (quality review 6, C1): the hash and the kept matters arising
   * cleared, the comment kept on the meeting (never in the trail), and who
   * sent the minutes told (`committee_minutes_returned`, no text).
   */
  sendBack(auth: AuthContext, id: string, input: { comment: string; revision: number }) {
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const { meeting, committee, standing } = await this.meetingFor(tx, auth, id, true);
      if (!standing.prepares && meeting.chairId !== auth.user.id) throw new ForbiddenException({ code: 'missing_permission', permission: 'committees.manage' });
      if (meeting.revision !== input.revision) throw new ConflictException({ code: 'stale_meeting' });
      if (meeting.status !== 'awaiting_signature') throw new ConflictException({ code: 'not_awaiting_signature' });
      const sender = meeting.sentBy;
      await this.touch(
        tx,
        meeting,
        { status: 'draft', chairId: null, contentHash: null, contentSalt: null, mattersArising: null, quorumRequired: null, sentNames: null, sentAt: null, sentBy: null, returnedComment: input.comment, returnedAt: new Date(), returnedBy: auth.user.id },
        false,
      );
      await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'committee_minutes_returned', 'committee_meeting', id, { reference: meeting.reference, reasonGiven: true });
      if (sender && sender !== auth.user.id) await this.tell(tx, auth.tenant.id, [sender], 'committee_minutes_returned', committee, meeting);
      return this.reread(tx, auth, id);
    });
  }

  /** The meeting as the actions engine names it: its reference, no unit, the chair as its owner. */
  /**
   * How many meetings' minutes wait for the caller's signature, in their
   * transaction (the sidebar, `GET /me/waiting`): sent to them as chair.
   */
  async toSignIn(tx: Transaction, auth: AuthContext) {
    // Only for committees the caller still reads (their chair or member
    // role, or committees.view/manage), as the meeting's page asks
    // (security review 30, L5).
    const rows = await tx
      .select({ memberRoleId: committees.memberRoleId, chairRoleId: committees.chairRoleId })
      .from(committeeMeetings)
      .innerJoin(committees, eq(committees.id, committeeMeetings.committeeId))
      .where(and(eq(committeeMeetings.status, 'awaiting_signature'), eq(committeeMeetings.chairId, auth.user.id)));
    if (rows.length === 0) return 0;
    const held = await rolesHeld(tx, auth.user.id);
    return rows.filter((c) => standingOf(auth, c, held).reads).length;
  }

  static sourceOf(meeting: Pick<Meeting, 'id' | 'reference' | 'chairId'>): SourceRecord {
    return { id: meeting.id, reference: meeting.reference, orgUnitId: null, ownerId: meeting.chairId, serious: false };
  }

  private callerFor(auth: AuthContext, standing: Standing, meeting: Pick<Meeting, 'chairId'>): ActionCaller {
    return {
      tenant: auth.tenant,
      userId: auth.user.id,
      manages: standing.prepares,
      ownsSource: meeting.chairId === auth.user.id,
      suspended: auth.tenant.subscription.status === 'suspended',
      reaches: reachesOf(auth),
    };
  }

  /**
   * The chair's signature of the minutes they were sent, with their password
   * (checked first, outside the transaction), of the hash they were shown,
   * which must still be the minutes'. Creates the proposed actions through
   * the engine (their owners are told by it), and those present are told.
   */
  async sign(auth: AuthContext, id: string, input: { password: string; contentHash: string }, ip: string | null) {
    await this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const { meeting } = await this.meetingFor(tx, auth, id);
      if (meeting.chairId !== auth.user.id) throw new ForbiddenException({ code: 'not_the_chair' });
      if (meeting.status !== 'awaiting_signature') throw new ConflictException({ code: 'not_awaiting_signature' });
      await this.assertDueDaysAhead(tx, auth, id);
    });
    await this.authService.confirmPassword(auth, input.password, 'committee_minutes', ip);
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const { meeting, committee, standing } = await this.meetingFor(tx, auth, id, true);
      if (meeting.chairId !== auth.user.id) throw new ForbiddenException({ code: 'not_the_chair' });
      if (meeting.status !== 'awaiting_signature') throw new ConflictException({ code: 'not_awaiting_signature' });
      if (!committee.active || !(await mayChair(tx, auth.user.id, committee.chairRoleId))) throw new ForbiddenException({ code: 'chair_not_eligible' });
      await this.assertDueDaysAhead(tx, auth, id);
      const minutes = await this.minutesOf(tx, id);
      const pack = meeting.packId ? await issuedPackOf(tx, meeting.packId, committee.id) : null;
      // The names as they were sent (security review 29, L3); read again only
      // for minutes sent before they were kept.
      const content = this.signedContent(meeting, pack, minutes, meeting.contentSalt ?? '', meeting.sentNames ?? (await this.namesFor(tx, meeting, committee, minutes)));
      const hash = contentHash(content);
      if (!meeting.contentSalt || hash !== meeting.contentHash || input.contentHash !== meeting.contentHash) {
        throw new ConflictException({ code: 'content_changed' });
      }
      const signature = await this.signatures.sign(tx, auth.tenant.id, {
        userId: auth.user.id,
        meaning: 'committee_minutes_signed',
        subjectType: 'committee_meeting',
        subjectId: id,
        content,
      });
      // The actions the decisions call for, created now: an unsigned
      // decision is not yet one (decision 6).
      const who = this.callerFor(auth, { ...standing, prepares: true }, meeting);
      const source = CommitteeMeetings.sourceOf(meeting);
      const actionIds: string[] = [];
      for (const item of minutes.items) {
        for (const p of item.proposedActions) {
          const created = await this.engine.create(tx, who, { type: COMMITTEE_ACTION_SOURCE, record: source, rowId: item.id }, {
            title: p.title,
            description: p.description,
            ownerId: p.ownerId,
            orgUnitId: p.orgUnitId,
            dueOn: p.dueOn,
            strength: p.strength as 'stronger' | 'intermediate' | 'weaker',
            hierarchy: null,
          });
          await tx.update(committeeProposedActions).set({ actionId: created.id }).where(eq(committeeProposedActions.id, p.id));
          actionIds.push(created.id);
        }
      }
      // Kept as signed (C3), without the salt, which stays in its column.
      const { salt: _salt, ...kept } = content;
      await this.touch(tx, meeting, { status: 'signed', signatureId: signature.id, signedAt: signature.signedAt, signedContent: kept }, false);
      await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'committee_minutes_signed', 'committee_meeting', id, {
        reference: meeting.reference,
        contentHash: hash,
        signatureId: signature.id,
        actionIds,
      }, ip);
      const present = minutes.attendees.filter((a) => a.status === 'present').map((a) => a.userId);
      await this.tell(tx, auth.tenant.id, present.filter((u) => u !== auth.user.id), 'committee_minutes_signed', committee, meeting);
      return this.reread(tx, auth, id);
    });
  }

  /**
   * A proposed action whose due day has passed since the minutes were sent
   * cannot be created when they are signed (security review 27, L6): said
   * before the password and the signature, 409 `action_due_passed` with the
   * items concerned; the minutes go back to draft for a new day.
   */
  private async assertDueDaysAhead(tx: Transaction, auth: AuthContext, meetingId: string) {
    const today = dayOf(new Date(), auth.tenant.timeZone);
    const late = await tx
      .select({ itemId: committeeProposedActions.itemId })
      .from(committeeProposedActions)
      .where(and(eq(committeeProposedActions.meetingId, meetingId), lt(committeeProposedActions.dueOn, today)));
    if (late.length > 0) throw new ConflictException({ code: 'action_due_passed', itemIds: [...new Set(late.map((l) => l.itemId))] });
  }

  /** Cancelled before its minutes are signed, with a reason. */
  cancel(auth: AuthContext, id: string, input: { reason: string; revision: number }) {
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const { meeting, standing } = await this.meetingFor(tx, auth, id, true);
      if (!standing.prepares) throw new ForbiddenException({ code: 'missing_permission', permission: 'committees.manage' });
      if (meeting.revision !== input.revision) throw new ConflictException({ code: 'stale_meeting' });
      if (meeting.status === 'signed' || meeting.status === 'cancelled') throw new ConflictException({ code: 'minutes_frozen' });
      await this.touch(tx, meeting, { status: 'cancelled', cancelledAt: new Date(), cancelledBy: auth.user.id, cancelledReason: input.reason, chairId: null, contentHash: null, contentSalt: null, sentAt: null, sentBy: null }, false);
      await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'committee_meeting_cancelled', 'committee_meeting', id, { reference: meeting.reference, reasonGiven: true });
      return this.reread(tx, auth, id);
    });
  }

  /** An action added to an item of signed minutes, by one who prepares the committee's meetings: through the engine. */
  addAction(auth: AuthContext, id: string, itemId: string, input: ProposedActionInput) {
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const { meeting, standing } = await this.meetingFor(tx, auth, id);
      if (!standing.prepares) throw new ForbiddenException({ code: 'missing_permission', permission: 'committees.manage' });
      if (meeting.status !== 'signed') throw new ConflictException({ code: 'not_signed' });
      await this.itemOf(tx, id, itemId);
      await this.assertProposed(tx, auth, [input]);
      const created = await this.engine.create(tx, this.callerFor(auth, standing, meeting), { type: COMMITTEE_ACTION_SOURCE, record: CommitteeMeetings.sourceOf(meeting), rowId: itemId }, {
        title: input.title,
        description: input.description,
        ownerId: input.ownerId,
        orgUnitId: input.orgUnitId ?? null,
        dueOn: input.dueOn,
        strength: input.strength ?? 'intermediate',
        hierarchy: null,
      });
      const [arising] = (await this.arising(tx, auth.tenant.timeZone, [meeting])).filter((a) => a.id === created.id);
      return arising;
    });
  }

  /** Signed minutes as a PDF, in one of the client's languages (409 `not_signed` before). Audited. */
  async pdf(auth: AuthContext, id: string, input: { locale?: Locale }, ip: string | null) {
    const locale = input.locale ?? (auth.tenant.defaultLocale as Locale);
    if (!auth.tenant.locales.includes(locale) || !(SUPPORTED_LOCALES as readonly string[]).includes(locale)) {
      throw new BadRequestException({ code: 'language_mismatch', field: 'locale' });
    }
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const { meeting, committee, standing } = await this.meetingFor(tx, auth, id);
      if (meeting.status !== 'signed') throw new ConflictException({ code: 'not_signed' });
      const view = await this.view(tx, auth, meeting, committee, standing);
      // The actions of each item as the minutes proposed them, with their references now.
      const today = dayOf(new Date(), auth.tenant.timeZone);
      const html = minutesPdfHtml(
        {
          ...view,
          items: view.items.map((i) => ({
            ...i,
            actions: i.actions.filter((a) => !a.addedAfterSigning),
          })),
        },
        { locale, defaultLocale: auth.tenant.defaultLocale, organization: auth.tenant.name as Localized, zone: auth.tenant.timeZone, today, fontFaces: this.renderer.fontFaces },
      );
      const body = await this.renderer.render(html, auth.tenant);
      const sha256 = createHash('sha256').update(body).digest('hex');
      const pages = (body.toString('latin1').match(/\/Type\s*\/Page[^s]/g) ?? []).length;
      await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'committee_minutes_printed', 'committee_meeting', id, { reference: meeting.reference, locale, pages, sha256 }, ip);
      return { body, sha256, fileName: `${meeting.reference}-${locale}.pdf` };
    });
  }

  // Notifications.

  async tell(
    tx: Transaction,
    tenantId: string,
    to: string[],
    kind:
      | 'committee_meeting_scheduled'
      | 'committee_meeting_tomorrow'
      | 'committee_minutes_to_sign'
      | 'committee_minutes_signed'
      | 'committee_minutes_returned'
      | 'committee_minutes_not_sent'
      | 'committee_minutes_signature_due',
    committee: Pick<Committee, 'id'>,
    meeting: Pick<Meeting, 'id' | 'reference' | 'meetingOn'>,
    extra: Record<string, string | number> = {},
  ) {
    const rows = [...new Set(to)].map((userId) => ({
      id: randomUUID(),
      tenantId,
      userId,
      kind,
      data: { committeeId: committee.id, meetingId: meeting.id, reference: meeting.reference, meetingOn: meeting.meetingOn, ...extra, serious: false },
    }));
    if (rows.length === 0) return;
    await tx.insert(notifications).values(rows);
    await this.mail.enqueue(tx, tenantId, rows);
  }

  /** Tells the committee's members (the caller left out). */
  async tellMembers(
    tx: Transaction,
    auth: { user: { id: string }; tenant: { id: string } } | null,
    committee: Committee,
    meeting: Pick<Meeting, 'id' | 'reference' | 'meetingOn'>,
    kind: 'committee_meeting_scheduled' | 'committee_meeting_tomorrow',
    extra: Record<string, string | number> = {},
    tenantId = auth?.tenant.id ?? '',
  ) {
    const { chairs, members } = await membersOf(tx, committee);
    const to = [...chairs, ...members].map((m) => m.id).filter((u) => u !== auth?.user.id);
    await this.tell(tx, tenantId, to, kind, committee, meeting, extra);
    return to.length;
  }
}
