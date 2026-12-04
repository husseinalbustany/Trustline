import { ProviderReviewAttachments } from './attachments.js';
import { Module } from '@nestjs/common';
import { ProviderCheck } from './provider-check.service.js';
import { ProvidersController } from './providers.controller.js';
import { ProvidersService } from './providers.service.js';

/** Third-party service providers (docs/specs/third-party-providers.md, PCI DSS 12.8). */
@Module({
  controllers: [ProvidersController],
  providers: [ProviderReviewAttachments, ProvidersService, ProviderCheck],
  exports: [ProvidersService, ProviderCheck],
})
export class ProvidersModule {}
