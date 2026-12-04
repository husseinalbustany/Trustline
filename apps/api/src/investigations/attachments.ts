import { Injectable, type OnModuleInit } from '@nestjs/common';
import { AttachmentRegistry } from '../attachments/registry.js';
import { InvestigationsService } from './investigations.service.js';

/**
 * An investigation's evidence files (docs/specs/attachments.md): seen by
 * whoever reads it; added by its team and those who manage investigations
 * covering it; removed by whoever added one, its lead or a manager; while it
 * is open or in review.
 */
@Injectable()
export class InvestigationAttachments implements OnModuleInit {
  constructor(
    private readonly registry: AttachmentRegistry,
    private readonly investigations: InvestigationsService,
  ) {}

  onModuleInit() {
    this.registry.register('investigation', async (tx, auth, id) => {
      const found = await this.investigations.readable(tx, auth, id).catch(() => null);
      if (!found) return null;
      const { row, onTeam, manages } = found;
      return {
        module: 'investigations',
        canSee: true,
        canAdd: manages || onTeam,
        canRemoveAny: manages || row.leadId === auth.user.id,
        open: row.status === 'open' || row.status === 'in_review',
        purposes: ['evidence'],
        auditEntity: { type: 'investigation', id },
      };
    });
  }
}
