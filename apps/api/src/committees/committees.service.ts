import { Injectable, OnModuleInit } from '@nestjs/common';
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import { ActionsService } from '../actions/actions.service.js';
import { committeeMeetings, committees, roleAssignments, users } from '../database/schema.js';
import { TenantDb } from '../database/tenant-db.service.js';
import { AccessService } from '../identity/access.service.js';
import type { AuthContext } from '../identity/auth.service.js';
import { covers } from '../identity/scope.js';
import { packsOfCommittee } from '../reports/packs/committee-packs.js';
import { risksBeforeCommittee } from '../risks/committee-risks.js';
import { COMMITTEE_ACTION_SOURCE, committeeFields, membersOf, rolesHeld, standingOf } from './access.js';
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
  ) {}

  onModuleInit() {
    this.engine.register(COMMITTEE_ACTION_SOURCE, {
      module: 'core',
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
      const items = [];
      for (const c of all) {
        const standing = standingOf(auth, c, held);
        if (!standing.reads) continue;
        const open = (await this.meetings.arising(tx, auth.tenant.timeZone, await this.meetings.signedBefore(tx, c.id))).filter((a) => OPEN.includes(a.status));
        const [next] = await tx
          .select({ id: committeeMeetings.id, meetingOn: committeeMeetings.meetingOn })
          .from(committeeMeetings)
          .where(and(eq(committeeMeetings.committeeId, c.id), inArray(committeeMeetings.status, ['planned', 'draft'])))
          .orderBy(asc(committeeMeetings.meetingOn))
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
        });
      }
      return { items };
    });
  }

  /** A committee's page: members by role, its packs, its escalated risks, its meetings, open actions and matters arising. */
  page(auth: AuthContext, id: string) {
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const { committee, standing } = await this.meetings.committeeFor(tx, auth, id);
      const members = await membersOf(tx, committee);
      // The risks escalated to it: for its members (who read them) and for
      // those who read every risk; when the client has risk management.
      const readsRisks = auth.tenant.modules.includes('risks') && (standing.member || covers(auth, 'risks.view', null));
      const open = (await this.meetings.arising(tx, auth.tenant.timeZone, await this.meetings.signedBefore(tx, id)))
        .filter((a) => OPEN.includes(a.status))
        .sort(CommitteeMeetings.byUrgency);
      return {
        committee: { id: committee.id, code: committee.code, name: committee.name, active: committee.active, revision: committee.revision },
        members,
        you: { reads: true, prepares: standing.prepares, chairs: standing.chairs },
        packs: await packsOfCommittee(tx, id),
        escalatedRisks: readsRisks ? await risksBeforeCommittee(tx, id) : null,
        meetings: await this.meetings.meetingsOf(tx, id),
        openActions: open,
        mattersArising: open,
      };
    });
  }
}
