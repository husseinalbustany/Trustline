import { Injectable, type OnModuleInit } from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';
import { AttachmentRegistry } from '../attachments/registry.js';
import { incidents } from '../database/schema.js';
import { covers } from '../identity/scope.js';
import { seenInFull, visibleTo } from './visibility.js';

/**
 * An incident's evidence files (docs/specs/attachments.md): seen by those who
 * see it in full (its handlers; never its reporter as such), added by those
 * who may triage it and its assignee, removed by whoever added one or may
 * triage it, while it is not closed, set aside or a duplicate.
 */
@Injectable()
export class IncidentAttachments implements OnModuleInit {
  constructor(private readonly registry: AttachmentRegistry) {}

  onModuleInit() {
    this.registry.register('incident', async (tx, auth, id) => {
      const [row] = await tx
        .select({
          orgUnitId: incidents.orgUnitId,
          ownerUnitId: incidents.ownerUnitId,
          assignedTo: incidents.assignedTo,
          status: incidents.status,
          full: sql<boolean>`${seenInFull(auth)}`,
        })
        .from(incidents)
        .where(and(eq(incidents.id, id), visibleTo(auth)));
      if (!row || !row.full) return null;
      const triages = covers(auth, 'incidents.triage', row.orgUnitId) || (row.ownerUnitId !== null && covers(auth, 'incidents.triage', row.ownerUnitId));
      return {
        module: 'incidents',
        canSee: true,
        canAdd: triages || row.assignedTo === auth.user.id,
        canRemoveAny: triages,
        open: !['closed', 'rejected', 'duplicate'].includes(row.status),
        purposes: ['evidence'],
        auditEntity: { type: 'incident', id },
      };
    });
  }
}
