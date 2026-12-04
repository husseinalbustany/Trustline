import { Injectable, type OnModuleInit } from '@nestjs/common';
import { ApprovalEngine } from '../approvals/approval-engine.service.js';
import { AttachmentRegistry } from '../attachments/registry.js';
import { loadDocument } from './document-access.js';
import { viewerOf } from './visibility.js';

/** The engine holds no state: its reading of roles serves every caller. */
const engine = new ApprovalEngine();

/**
 * A controlled document's supporting files (docs/specs/attachments.md):
 * never its own text. Seen by those with full sight of it and its owner;
 * added by its owner and whoever manages it; removed by whoever added one
 * or manages it; until it is retired.
 */
@Injectable()
export class DocumentAttachments implements OnModuleInit {
  constructor(private readonly registry: AttachmentRegistry) {}

  onModuleInit() {
    this.registry.register('document', async (tx, auth, id) => {
      const doc = await loadDocument(tx, await viewerOf(tx, auth, engine), engine, id);
      if (!doc) return null;
      const { full, manages, owner } = doc.access;
      return {
        module: 'policies',
        canSee: full || manages || owner,
        canAdd: manages || owner,
        canRemoveAny: manages,
        open: doc.status !== 'retired',
        purposes: ['supporting'],
        auditEntity: { type: 'document', id },
      };
    });
  }
}
