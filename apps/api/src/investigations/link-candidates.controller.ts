import { Controller, Get, Param, Query, Req, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { requirePermission, SessionGuard, type AuthedRequest } from '../identity/session.guard.js';
import { line } from '../i18n/text.js';
import { ForModule } from '../subscriptions/module.decorator.js';
import { parse, parseId } from './input.js';
import { InvestigationsService } from './investigations.service.js';

const candidatesQuery = z.preprocess(
  (q) => (q && typeof q === 'object' ? Object.fromEntries(Object.entries(q).filter(([, v]) => v !== '')) : q),
  z.strictObject({
    q: line(1, 100).optional(),
    unitId: z.uuid().optional(),
    page: z.coerce.number().int().min(1).max(10_000).default(1),
  }),
);

/**
 * "Link to an investigation" on an incident's page: the open
 * investigations it could join, for those who manage investigations. The
 * link itself is `POST /investigations/:id/incidents`.
 */
@Controller('incidents')
@UseGuards(SessionGuard)
@ForModule('investigations')
export class LinkCandidatesController {
  constructor(private readonly investigations: InvestigationsService) {}

  @Get(':id/investigation-candidates')
  candidates(@Param('id') id: string, @Query() query: unknown, @Req() req: AuthedRequest) {
    requirePermission(req, 'investigations.manage');
    const incidentId = parseId(id);
    return this.investigations.linkCandidates(req.auth, incidentId, parse(candidatesQuery, query));
  }
}
