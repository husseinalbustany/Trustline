import { BadRequestException, ConflictException, Injectable, NotFoundException, OnModuleInit } from '@nestjs/common';
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import { ActionsService } from '../actions/actions.service.js';
import { committeeMeetings, committees, roleAssignments, roles, users } from '../database/schema.js';
import { pgErrorCode } from '../database/errors.js';
import { ProvisioningService } from '../identity/provisioning.service.js';
import { fitsLanguages, sameText, type Localized } from '../i18n/locales.js';
import { committeeUsedByRisks } from '../risks/committee-risks.js';
import type { Transaction } from '../database/client.js';
import { TenantDb } from '../database/tenant-db.service.js';
import { AccessService } from '../identity/access.service.js';
import type { AuthContext } from '../identity/auth.service.js';
import { covers } from '../identity/scope.js';
import { dayOf } from '../i18n/time-zones.js';
import { packsOfCommittee } from '../reports/packs/committee-packs.js';
import { risksBeforeCommittee } from '../risks/committee-risks.js';
import { assertMayNameRoles, cadenceOf, clock, COMMITTEE_ACTION_SOURCE, committeeFields, membersOf, rolesHeld, standingOf } from './access.js';
import { CommitteeMeetings } from './meetings.service.js';

const OPEN = ['open', 'in_progress'];

/**
 * The committees as their own area (docs/specs/committees.md, decision 1):
 * the list a caller reads and each committee's page; and the rules the
 * actions engine applies to actions arising from its meetings (source
 * `committee`, core): the meeting is the source record, its signing chair
 * its owner, and the holders of its chair role and of `committees.manage`
 * its managers.
 */
@Injectable()
export class CommitteesService implements OnModuleInit {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly engine: ActionsService,
    private readonly meetings: CommitteeMeetings,
    private readonly access: AccessService,
    private readonly provisioning: ProvisioningService,
  ) {}

  onModuleInit() {
    this.engine.register(COMMITTEE_ACTION_SOURCE, {
      module: 'core',
      // A committee's decisions reach any unit: its managers are the whole organization's.
      anyUnit: true,
      record: async (tx, id) => {
        const [m] = await tx
          .select({ id: committeeMeetings.id, reference: committeeMeetings.reference, chairId: committeeMeetings.chairId })
          .from(committeeMeetings)
          .where(eq(committeeMeetings.id, id));
        return m ? CommitteeMeetings.sourceOf(m) : null;
      },
      managersOf: async (tx, record) => {
        const [m] = await tx
          .select({ chairRoleId: committees.chairRoleId })
          .from(committeeMeetings)
          .innerJoin(committees, eq(committees.id, committeeMeetings.committeeId))
          .where(eq(committeeMeetings.id, record.id));
        const chairs = m?.chairRoleId
          ? await tx
              .selectDistinct({ id: users.id })
              .from(roleAssignments)
              .innerJoin(users, eq(users.id, roleAssignments.userId))
              .where(and(eq(roleAssignments.roleId, m.chairRoleId), isNull(roleAssignments.orgUnitId), eq(users.status, 'active')))
          : [];
        const holders = await this.access.holders(tx, ['committees.manage'], [null]);
        return [...new Set([...chairs.map((c) => c.id), ...holders.of('committees.manage', [null])])];
      },
    });
  }

  /** The committees the caller reads, with their open and overdue actions and next meeting. */
  list(auth: AuthContext) {
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const all = await tx.select(committeeFields).from(committees).orderBy(asc(committees.position), asc(committees.code));
      const held = await rolesHeld(tx, auth.user.id);
      const roleNames = await this.roleNames(tx, auth);
      const items = [];
      for (const c of all) {
        const standing = standingOf(auth, c, held);
        if (!standing.reads) continue;
        const open = (await this.meetings.arising(tx, auth.tenant.timeZone, await this.meetings.signedBefore(tx, c.id))).filter((a) => OPEN.includes(a.status));
        const [next] = await tx
          .select({ id: committeeMeetings.id, meetingOn: committeeMeetings.meetingOn, startsAtTime: clock(committeeMeetings.startsAtTime) })
          .from(committeeMeetings)
          .where(and(eq(committeeMeetings.committeeId, c.id), inArray(committeeMeetings.status, ['planned', 'draft'])))
          .orderBy(asc(committeeMeetings.meetingOn), asc(committeeMeetings.startsAtTime))
          .limit(1);
        items.push({
          id: c.id,
          code: c.code,
          name: c.name,
          active: c.active,
          role: standing.chairs ? 'chair' : standing.member ? 'member' : 'reader',
          openActions: open.length,
          overdueActions: open.filter((a) => a.overdue).length,
          nextMeeting: next ?? null,
          // Not met in its frequency (quality review 6, C5).
          notMet: (await cadenceOf(tx, c, dayOf(new Date(), auth.tenant.timeZone), auth.tenant.timeZone)).notMet,
          ...(roleNames && this.rolesOf(c, roleNames)),
        });
      }
      return { items };
    });
  }

  /** A committee's page: members by role, its packs, its escalated risks, its meetings, open actions and matters arising. */
  page(auth: AuthContext, id: string) {
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const { committee, standing } = await this.meetings.committeeFor(tx, auth, id);
      const roleNames = await this.roleNames(tx, auth);
      const members = await membersOf(tx, committee);
      // The risks escalated to it: for its members (who read them) and for
      // those who read every risk; when the client has risk management.
      const readsRisks = auth.tenant.modules.includes('risks') && (standing.member || covers(auth, 'risks.view', null));
      const all = await this.meetings.arising(tx, auth.tenant.timeZone, await this.meetings.signedBefore(tx, id));
      const open = all.filter((a) => OPEN.includes(a.status)).sort(CommitteeMeetings.byUrgency);
      return {
        committee: {
          id: committee.id,
          code: committee.code,
          name: committee.name,
          active: committee.active,
          revision: committee.revision,
          // Quality review 6, C2 and C1: its quorum and reminder days.
          quorum: committee.quorum,
          minutesDueDays: committee.minutesDueDays,
          signatureDueDays: committee.signatureDueDays,
          ...(roleNames && this.rolesOf(committee, roleNames)),
        },
        // How often it meets, and whether it has (C5).
        cadence: await cadenceOf(tx, committee, dayOf(new Date(), auth.tenant.timeZone), auth.tenant.timeZone),
        members,
        you: { reads: true, prepares: standing.prepares, chairs: standing.chairs },
        packs: await packsOfCommittee(tx, id),
        escalatedRisks: readsRisks ? await risksBeforeCommittee(tx, id) : null,
        meetings: await this.meetings.meetingsOf(tx, id),
        openActions: open,
        mattersArising: open,
        // Every action it decided, whatever its status (C4): newest meeting first, then by due day.
        allActions: [...all].sort((a, b) => b.meeting.meetingOn.localeCompare(a.meeting.meetingOn) || a.dueOn.localeCompare(b.dueOn) || a.reference.localeCompare(b.reference)),
      };
    });
  }

  // Keeping the committees (decision 2): `committees.manage` for the whole
  // organization, checked by the route. The risk settings' routes change
  // the same rows.

  /** 400 `unknown_role` for a role the client does not have. */
  private async assertRoles(tx: Transaction, ids: (string | null | undefined)[]) {
    const wanted = [...new Set(ids.filter((id): id is string => !!id))];
    if (wanted.length === 0) return;
    const found = await tx.select({ id: roles.id }).from(roles).where(inArray(roles.id, wanted));
    if (found.length !== wanted.length) throw new BadRequestException({ code: 'unknown_role' });
  }

  /** A new committee; 409 `code_taken` for a code in use. Audited. */
  async create(
    auth: AuthContext,
    input: { code: string; name: Localized; position: number; memberRoleId: string | null; chairRoleId: string | null; frequency?: string | null; quorum?: number | null; minutesDueDays?: number; signatureDueDays?: number },
  ) {
    if (!fitsLanguages(input.name, auth.tenant)) throw new BadRequestException({ code: 'language_mismatch' });
    try {
      return await this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
        await this.assertRoles(tx, [input.memberRoleId, input.chairRoleId]);
        await assertMayNameRoles(tx, auth, [input.memberRoleId, input.chairRoleId].filter((r) => r !== null));
        const [created] = await tx.insert(committees).values({ ...input, tenantId: auth.tenant.id }).returning(committeeFields);
        await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'committee_created', 'risk_committee', created.id, input);
        return { ...created, position: input.position };
      });
    } catch (e) {
      if (pgErrorCode(e) === '23505') throw new ConflictException({ code: 'code_taken' });
      throw e;
    }
  }

  /**
   * Changes a committee at its revision (409 `stale_committee`). One the
   * risk module relies on, or with a meeting not yet signed or cancelled,
   * is not switched off (409 `committee_in_use`). Audited with what changed.
   */
  update(
    auth: AuthContext,
    id: string,
    input: {
      name?: Localized;
      position?: number;
      memberRoleId?: string | null;
      chairRoleId?: string | null;
      active?: boolean;
      frequency?: string | null;
      quorum?: number | null;
      minutesDueDays?: number;
      signatureDueDays?: number;
      revision: number;
    },
  ) {
    if (input.name && !fitsLanguages(input.name, auth.tenant)) throw new BadRequestException({ code: 'language_mismatch' });
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const [before] = await tx.select({ ...committeeFields, position: committees.position }).from(committees).where(eq(committees.id, id)).for('update');
      if (!before) throw new NotFoundException();
      if (before.revision !== input.revision) throw new ConflictException({ code: 'stale_committee' });
      const { revision: _revision, ...fields } = input;
      await this.assertRoles(tx, [fields.memberRoleId, fields.chairRoleId]);
      const changes: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(fields) as [keyof typeof fields, unknown][]) {
        if (v === undefined) continue;
        const was = before[k as keyof typeof before];
        const same = k === 'name' ? sameText(v as Localized, was as Localized) : v === was;
        if (!same) changes[k] = v;
      }
      if (Object.keys(changes).length === 0) return before;
      await assertMayNameRoles(tx, auth, (['memberRoleId', 'chairRoleId'] as const).filter((k) => k in changes).map((k) => changes[k] as string | null));
      if (changes.active === false) {
        const [pending] = await tx
          .select({ id: committeeMeetings.id })
          .from(committeeMeetings)
          .where(and(eq(committeeMeetings.committeeId, id), inArray(committeeMeetings.status, ['planned', 'draft', 'awaiting_signature'])))
          .limit(1);
        if (pending || (await committeeUsedByRisks(tx, id))) throw new ConflictException({ code: 'committee_in_use' });
      }
      const [after] = await tx
        .update(committees)
        .set({ ...changes, revision: before.revision + 1, updatedAt: new Date() })
        .where(eq(committees.id, id))
        .returning({ ...committeeFields, position: committees.position });
      await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'committee_updated', 'risk_committee', id, changes);
      return after;
    });
  }

  // Its roles, for the form (Omar's screens): to holders of committees.manage only.

  /** The client's roles by id and name, for one who keeps committees; null for anyone else. */
  private async roleNames(tx: Transaction, auth: AuthContext) {
    if (!covers(auth, 'committees.manage', null)) return null;
    const rows = await tx.select({ id: roles.id, name: roles.name }).from(roles);
    return new Map(rows.map((r) => [r.id, r.name]));
  }

  private rolesOf(c: { memberRoleId: string | null; chairRoleId: string | null }, names: Map<string, Localized>) {
    return {
      memberRoleId: c.memberRoleId,
      chairRoleId: c.chairRoleId,
      memberRole: c.memberRoleId ? { id: c.memberRoleId, name: names.get(c.memberRoleId) ?? null } : null,
      chairRole: c.chairRoleId ? { id: c.chairRoleId, name: names.get(c.chairRoleId) ?? null } : null,
    };
  }

  /** `GET /committees/roles`: the roles a committee may name, by id and name; for committees.manage. */
  roles(auth: AuthContext) {
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => ({
      items: await tx.select({ id: roles.id, name: roles.name }).from(roles).orderBy(asc(roles.code)),
    }));
  }
}
