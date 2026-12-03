import { Global, Module } from '@nestjs/common';
import { AttachmentsController } from './attachments.controller.js';
import { AttachmentsService } from './attachments.service.js';
import { AttachmentRegistry } from './registry.js';

/**
 * Evidence file attachments (docs/specs/attachments.md). Global, so that
 * each module registers its record types with AttachmentRegistry without
 * this module importing any of them.
 */
@Global()
@Module({
  controllers: [AttachmentsController],
  providers: [AttachmentRegistry, AttachmentsService],
  exports: [AttachmentRegistry, AttachmentsService],
})
export class AttachmentsModule {}
