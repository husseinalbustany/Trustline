import { Injectable, type OnModuleInit } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { AttachmentRegistry } from '../attachments/registry.js';
import { controlCheckOccurrences, controlChecks } from '../database/schema.js';
import { covers } from '../identity/scope.js';

/**
 * A control check occurrence's evidence files (quality review 10, gap 2):
 * seen by whoever reads the check (compliance readers and managers for the
 * whole organization, its performer and its reviewer); added by its
 * performer and by compliance managers; removed by whoever added one or a
 * compliance manager; while the occurrence is not signed, so the reviewer
 * signs what was there. Filed in the audit trail under the check.
 */
@Injectable()
export class ControlCheckAttachments implements OnModuleInit {
  constructor(private readonly registry: AttachmentRegistry) {}

  onModuleInit() {
    this.registry.register('control_check_occurrence', async (tx, auth, id) => {
      const [row] = await tx
        .select({ status: controlCheckOccurrences.status, checkId: controlChecks.id, performerId: controlChecks.performerId, reviewerId: controlChecks.reviewerId })
        .from(controlCheckOccurrences)
        .innerJoin(controlChecks, eq(controlChecks.id, controlCheckOccurrences.checkId))
        .where(eq(controlCheckOccurrences.id, id))
        // A file added or removed waits for a signing under way, which
        // locks the occurrence for update, and then finds it signed
        // (security review 38, item 1).
        .for('share', { of: controlCheckOccurrences });
      if (!row) return null;
      const manages = covers(auth, 'compliance.manage', null);
      const reads = manages || covers(auth, 'compliance.view', null);
      const performs = row.performerId === auth.user.id;
      if (!reads && !performs && row.reviewerId !== auth.user.id) return null;
      return {
        module: 'compliance',
        canSee: true,
        canAdd: manages || performs,
        canRemoveAny: manages,
        open: row.status !== 'signed',
        purposes: ['evidence'],
        auditEntity: { type: 'control_check', id: row.checkId },
      };
    });
  }
}
