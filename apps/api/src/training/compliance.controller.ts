import { Controller, Get, Query, Req, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { SessionGuard, type AuthedRequest } from '../identity/session.guard.js';
import { SUPPORTED_LOCALES } from '../i18n/locales.js';
import { CSV_CONTENT_TYPE } from '../policies/csv.js';
import { ForModule } from '../subscriptions/module.decorator.js';
import { TrainingComplianceService } from './compliance.service.js';
import { parse } from './input.js';

const blank = (v: unknown) =>
  v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).filter(([, x]) => x !== '' && x !== undefined)) : v;
const filters = {
  orgUnitId: z.uuid().optional(),
  courseId: z.uuid().optional(),
  jobRoleId: z.uuid().optional(),
};
const by = z.enum(['unit', 'course', 'job_role']);
const state = z.enum(['overdue', 'expired', 'expiring', 'compliant']);
const locale = z.enum(SUPPORTED_LOCALES).optional();
export const complianceQuery = z.preprocess(blank, z.strictObject({ by: by.default('unit'), ...filters }));
export const peopleQuery = z.preprocess(blank, z.strictObject({ state, ...filters }));
export const complianceExportQuery = z.preprocess(blank, z.strictObject({ by: by.default('unit'), locale, ...filters }));
export const peopleExportQuery = z.preprocess(blank, z.strictObject({ state, locale, ...filters }));

/**
 * Training compliance (quality review 5, T1), for readers of training
 * (`training.view` or `training.manage`), within their reach: the figure
 * by unit, course or job role; the people behind it; a CSV of each.
 */
@Controller('training/compliance')
@UseGuards(SessionGuard)
@ForModule('training')
export class TrainingComplianceController {
  constructor(private readonly compliance: TrainingComplianceService) {}

  @Get()
  summary(@Query() query: unknown, @Req() req: AuthedRequest) {
    const q = parse(complianceQuery, query);
    return this.compliance.summary(req.auth, q.by, q);
  }

  @Get('people')
  people(@Query() query: unknown, @Req() req: AuthedRequest) {
    const q = parse(peopleQuery, query);
    return this.compliance.people(req.auth, q.state, q);
  }

  @Get('export')
  async exportSummary(@Query() query: unknown, @Req() req: AuthedRequest, @Res({ passthrough: true }) res: Response) {
    const file = await this.compliance.exportCsv(req.auth, { view: 'summary', ...parse(complianceExportQuery, query) });
    return this.send(res, file);
  }

  @Get('people/export')
  async exportPeople(@Query() query: unknown, @Req() req: AuthedRequest, @Res({ passthrough: true }) res: Response) {
    const file = await this.compliance.exportCsv(req.auth, { view: 'people', ...parse(peopleExportQuery, query) });
    return this.send(res, file);
  }

  private send(res: Response, file: { body: string; fileName: string }) {
    res.setHeader('Content-Type', CSV_CONTENT_TYPE);
    res.setHeader('Content-Disposition', `attachment; filename="${file.fileName}"`);
    res.setHeader('Cache-Control', 'no-store');
    return file.body;
  }
}
