import { Controller, ForbiddenException, Get, Query, Req, UseGuards } from '@nestjs/common';
import { and, asc, eq, inArray, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import { chairsACommittee } from '../committees/access.js';
import { orgUnits, users } from '../database/schema.js';
import { TenantDb } from '../database/tenant-db.service.js';
import { line } from '../i18n/text.js';
import { ForModule } from '../subscriptions/module.decorator.js';
import { parse } from '../training/input.js';
import { permissionInUse, type Permission } from './permissions.js';
import { covers, reachOf } from './scope.js';
import { SessionGuard, type AuthedRequest } from './session.guard.js';

/** At most this many people per answer: a picker narrows by search. */
const LIMIT = 50;

/** Those who manage an action, whatever its source (the sources' `managersOf`). */
const ACTION_MANAGERS: Permission[] = ['actions.manage', 'risks.manage', 'incidents.triage', 'investigations.manage'];

const query = z.preprocess(
  (q) => (q && typeof q === 'object' ? Object.fromEntries(Object.entries(q).filter(([, v]) => v !== '')) : q),
  z.strictObject({
    for: z.enum(['committee', 'action']),
    search: line(1, 100).optional(),
    orgUnitId: z.uuid().optional(),
  }),
);

/**
 * A people picker for whoever must choose a person (Omar's screens): active
 * staff by id, name and unit, never an email or anything else. Only within
 * what the caller may assign:
 *
 * - `for=committee` (attendees, owners of a committee's actions, a chair):
 *   everyone, for holders of `committees.manage` and the chairs of an active
 *   committee, who manage committees for the whole organization;
 * - `for=action` (an action's owner): the people of the units where the
 *   caller manages actions of any source (`actions.manage`, `risks.manage`,
 *   `incidents.triage`, `investigations.manage`), everyone with one for the
 *   whole organization.
 *
 * Anyone else: 403. Sorted by name, at most 50, `more` when there are more.
 */
@Controller('people')
@UseGuards(SessionGuard)
@ForModule('core')
export class PeopleController {
  constructor(private readonly tenantDb: TenantDb) {}

  @Get()
  list(@Query() q: unknown, @Req() req: AuthedRequest) {
    const input = parse(query, q);
    const auth = req.auth;
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      let reach: 'all' | string[];
      if (input.for === 'committee') {
        if (!covers(auth, 'committees.manage', null) && !(await chairsACommittee(tx, auth.user.id))) {
          throw new ForbiddenException({ code: 'missing_permission', permission: 'committees.manage' });
        }
        reach = 'all';
      } else {
        const inUse = ACTION_MANAGERS.filter((p) => permissionInUse(p, auth.tenant.modules));
        reach = reachOf(auth, inUse);
        if (reach !== 'all' && reach.length === 0) throw new ForbiddenException({ code: 'missing_permission', permission: 'actions.manage' });
      }
      const where: (SQL | undefined)[] = [eq(users.status, 'active'), eq(users.kind, 'staff')];
      if (reach !== 'all') where.push(inArray(users.orgUnitId, reach));
      if (input.orgUnitId) where.push(eq(users.orgUnitId, input.orgUnitId));
      if (input.search) {
        const like = `%${input.search.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
        where.push(sql`exists (select from jsonb_each_text(${users.name}) n where n.value ilike ${like})`);
      }
      const rows = await tx
        .select({ id: users.id, name: users.name, unitId: users.orgUnitId, unitName: orgUnits.name })
        .from(users)
        .leftJoin(orgUnits, eq(orgUnits.id, users.orgUnitId))
        .where(and(...where))
        .orderBy(asc(sql`${users.name}::text`), asc(users.id))
        .limit(LIMIT + 1);
      return {
        items: rows.slice(0, LIMIT).map((r) => ({ id: r.id, name: r.name, unit: r.unitId ? { id: r.unitId, name: r.unitName } : null })),
        more: rows.length > LIMIT,
      };
    });
  }
}
