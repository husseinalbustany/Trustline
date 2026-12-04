import { Controller, Get, Req, UseGuards } from '@nestjs/common';
import { SessionGuard, type AuthedRequest } from '../identity/session.guard.js';
import { ForModule } from '../subscriptions/module.decorator.js';
import { PciEvidenceService } from './pci-evidence.service.js';

/**
 * The PCI DSS evidence view (docs/specs/pci-evidence-view.md): read only,
 * for whoever holds `audit.view` or `reports.view` for the whole
 * organization. Core: it shows records of several modules, each kind only
 * to whoever reads all of that kind, which the service checks.
 */
@Controller('pci-evidence')
@UseGuards(SessionGuard)
@ForModule('core')
export class PciEvidenceController {
  constructor(private readonly evidence: PciEvidenceService) {}

  @Get()
  view(@Req() req: AuthedRequest) {
    return this.evidence.view(req.auth);
  }
}
