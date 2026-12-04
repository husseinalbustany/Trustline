import { Module } from '@nestjs/common';
import { PciEvidenceController } from './pci-evidence.controller.js';
import { PciEvidenceService } from './pci-evidence.service.js';

/** The PCI DSS evidence view (docs/specs/pci-evidence-view.md). */
@Module({
  controllers: [PciEvidenceController],
  providers: [PciEvidenceService],
})
export class EvidenceModule {}
