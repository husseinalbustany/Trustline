import { Injectable, type OnModuleInit } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { AttachmentRegistry } from '../attachments/registry.js';
import { providerReviews, providers } from '../database/schema.js';
import { covers } from '../identity/scope.js';

/**
 * A provider review's evidence (docs/specs/attachments.md; PCI DSS 12.8.4:
 * the AOC, the provider's letter): seen by those who read the register for
 * the whole organization and the provider's owner; added and removed by
 * those who manage it; until the provider is ended. Filed under the provider.
 */
@Injectable()
export class ProviderReviewAttachments implements OnModuleInit {
  constructor(private readonly registry: AttachmentRegistry) {}

  onModuleInit() {
    this.registry.register('provider_review', async (tx, auth, id) => {
      const [row] = await tx
        .select({ providerId: providers.id, ownerId: providers.ownerId, status: providers.status })
        .from(providerReviews)
        .innerJoin(providers, eq(providers.id, providerReviews.providerId))
        .where(eq(providerReviews.id, id));
      if (!row) return null;
      const managesRegister = covers(auth, 'providers.manage', null);
      const canSee = managesRegister || covers(auth, 'providers.view', null) || row.ownerId === auth.user.id;
      if (!canSee) return null;
      return {
        module: 'providers',
        canSee: true,
        canAdd: managesRegister,
        canRemoveAny: managesRegister,
        open: row.status !== 'ended',
        purposes: ['evidence'],
        auditEntity: { type: 'provider', id: row.providerId },
      };
    });
  }
}
