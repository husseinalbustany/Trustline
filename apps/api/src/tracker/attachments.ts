import { Injectable, type OnModuleInit } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { ActionAccess } from '../actions/access.service.js';
import { actionColumns } from '../actions/actions.service.js';
import { AttachmentRegistry } from '../attachments/registry.js';
import { actions } from '../database/schema.js';
import { ActionTrackerService } from './tracker.service.js';

/**
 * An action's files (docs/specs/attachments.md): evidence, and the proof of
 * its completion. Seen by whoever reads the action; added by its owner and
 * whoever manages it (as its source's rules say); removed by whoever added
 * one or manages it; while it is open or in progress.
 */
@Injectable()
export class ActionAttachments implements OnModuleInit {
  constructor(
    private readonly registry: AttachmentRegistry,
    private readonly tracker: ActionTrackerService,
    private readonly access: ActionAccess,
  ) {}

  onModuleInit() {
    this.registry.register('action', async (tx, auth, id) => {
      const [action] = await tx.select(actionColumns).from(actions).where(eq(actions.id, id));
      if (!action || !(await this.tracker.readable(auth)(tx, action))) return null;
      const found = await this.access.callerOf(tx, auth, action);
      if (!found) return null;
      const manager = found.caller.manages || found.caller.ownsSource;
      return {
        module: found.rules.module,
        canSee: true,
        canAdd: manager || action.ownerId === auth.user.id,
        canRemoveAny: manager,
        open: action.status === 'open' || action.status === 'in_progress',
        purposes: ['evidence', 'completion_evidence'],
        auditEntity: { type: 'action', id },
      };
    });
  }
}
