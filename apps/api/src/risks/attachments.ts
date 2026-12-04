import { Injectable, type OnModuleInit } from '@nestjs/common';
import { eq, sql } from 'drizzle-orm';
import { AttachmentRegistry } from '../attachments/registry.js';
import { riskReviews, risks } from '../database/schema.js';
import { manages, riskViewerOf, visible } from './visibility.js';

/**
 * A risk review's evidence files (docs/specs/attachments.md): seen by whoever
 * sees the risk; added by whoever recorded the review and those who manage
 * the risk; removed by whoever added one or manages the risk; while the risk
 * is open. Filed in the audit trail under the risk.
 */
@Injectable()
export class RiskReviewAttachments implements OnModuleInit {
  constructor(private readonly registry: AttachmentRegistry) {}

  onModuleInit() {
    this.registry.register('risk_review', async (tx, auth, id) => {
      const [review] = await tx.select({ riskId: riskReviews.riskId, reviewedBy: riskReviews.reviewedBy }).from(riskReviews).where(eq(riskReviews.id, id));
      if (!review) return null;
      const viewer = await riskViewerOf(tx, auth);
      const [risk] = await tx
        .select({ status: risks.status, sees: sql<boolean>`${visible(viewer)}`, manages: sql<boolean>`coalesce(${manages(viewer)}, false)` })
        .from(risks)
        .where(eq(risks.id, review.riskId));
      if (!risk || !risk.sees) return null;
      return {
        module: 'risks',
        canSee: true,
        canAdd: risk.manages || review.reviewedBy === auth.user.id,
        canRemoveAny: risk.manages,
        open: risk.status === 'open',
        purposes: ['evidence'],
        auditEntity: { type: 'risk', id: review.riskId },
      };
    });
  }
}
