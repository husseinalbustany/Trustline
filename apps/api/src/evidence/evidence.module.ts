import { Module } from '@nestjs/common';
import { PoliciesModule } from '../policies/policies.module.js';
import { PciEvidenceController } from './pci-evidence.controller.js';
import { PciEvidenceService } from './pci-evidence.service.js';

/** The PCI DSS evidence view (docs/specs/pci-evidence-view.md). */
@Module({
  // The PDF renderer, for the exported view.
  imports: [PoliciesModule],
  controllers: [PciEvidenceController],
  providers: [PciEvidenceService],
})
export class EvidenceModule {}
