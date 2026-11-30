import { ForbiddenException, Injectable } from '@nestjs/common';
import { and, asc, count, eq, sql } from 'drizzle-orm';
import { users } from '../database/schema.js';
import { TenantDb } from '../database/tenant-db.service.js';
import type { AuthContext } from '../identity/auth.service.js';
import { covers } from '../identity/scope.js';
import { readsAnyTraining, unitWithin } from './visibility.js';

/**
 * The people a training manager or reader may choose (for a session's list
 * and trainers, an assignment, a record): active staff of the units within
 * their training reach (`training.view` or `training.manage`; with no unit,
 * only for a grant for the whole organization). Their id, name and unit,
 * and nothing else, so that choosing people needs no `users.manage`.
 */
@Injectable()
export class TrainingPeopleService {
  constructor(private readonly tenantDb: TenantDb) {}

  list(auth: AuthContext, query: { search?: string; orgUnitId?: string; page: number; pageSize: number }) {
    if (!readsAnyTraining(auth)) throw new ForbiddenException({ code: 'missing_permission', permission: 'training.view' });
    const everywhere = covers(auth, 'training.view', null) || covers(auth, 'training.manage', null);
    const where = and(
      eq(users.status, 'active'),
      eq(users.kind, 'staff'),
      everywhere ? undefined : unitWithin(auth, ['training.view', 'training.manage'], users.orgUnitId),
      query.orgUnitId ? eq(users.orgUnitId, query.orgUnitId) : undefined,
      query.search ? sql`${users.name}::text ilike ${`%${query.search.replace(/[\\%_]/g, (c) => `\\${c}`)}%`}` : undefined,
    );
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const [{ total }] = await tx.select({ total: count() }).from(users).where(where);
      const items = await tx
        .select({ id: users.id, name: users.name, orgUnitId: users.orgUnitId })
        .from(users)
        .where(where)
        .orderBy(asc(sql`${users.name}::text`), asc(users.id))
        .limit(query.pageSize)
        .offset((query.page - 1) * query.pageSize);
      return { items, total };
    });
  }
}
