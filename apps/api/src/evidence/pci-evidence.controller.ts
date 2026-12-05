import { Controller, Get, Query, Req, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { SUPPORTED_LOCALES } from '../i18n/locales.js';
import { parse } from '../training/input.js';
import { SessionGuard, type AuthedRequest } from '../identity/session.guard.js';
import { ForModule } from '../subscriptions/module.decorator.js';
import { PciEvidenceService } from './pci-evidence.service.js';

/**
 * The PCI DSS evidence view (docs/specs/pci-evidence-view.md): read only,
 * for whoever holds `audit.view` or `reports.view` for the whole
 * organization. Core: it shows records of several modules, each kind only
 * to whoever reads all of that kind, which the service checks.
 */
const exportQuery = z.strictObject({ format: z.enum(['csv', 'pdf']), locale: z.enum(SUPPORTED_LOCALES).optional() });

@Controller('pci-evidence')
@UseGuards(SessionGuard)
@ForModule('core')
export class PciEvidenceController {
  constructor(private readonly evidence: PciEvidenceService) {}

  @Get()
  view(@Req() req: AuthedRequest) {
    return this.evidence.view(req.auth);
  }

  /** The same view as a file: CSV or PDF, for the same reader, audited. */
  @Get('export')
  async export(@Query() query: unknown, @Req() req: AuthedRequest, @Res() res: Response) {
    const file = await this.evidence.export(req.auth, parse(exportQuery, query), req.ip ?? null);
    res.status(200);
    res.setHeader('Content-Type', file.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${file.fileName}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-SHA256', file.sha256);
    res.end(file.body);
  }
}
