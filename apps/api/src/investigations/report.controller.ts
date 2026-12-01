import { Body, Controller, Get, HttpCode, Param, Patch, Post, Put, Query, Req, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { requireEverywhere, requirePermission, SessionGuard, type AuthedRequest } from '../identity/session.guard.js';
import { ForModule } from '../subscriptions/module.decorator.js';
import { approveSchema, parse, parseId, pdfQuery, reportDraftSchema, returnSchema, routeSchema, submitSchema } from './input.js';
import { ReportService } from './report.service.js';

/**
 * The report of an investigation (docs/specs/investigations.md, step 4).
 * The draft and the submission are the team's and the managers' (the
 * right comes from the team, decision 4, checked in the service); a
 * decision needs `investigations.manage` and being an assignee of the
 * current step who did not prepare the report; the PDF is for the
 * investigation's readers. The route is set for the whole organization.
 */
@Controller('investigations')
@UseGuards(SessionGuard)
@ForModule('investigations')
export class ReportController {
  constructor(private readonly report: ReportService) {}

  @Get('settings/route')
  route(@Req() req: AuthedRequest) {
    requirePermission(req, 'investigations.manage');
    return this.report.route(req.auth);
  }

  /** The roles a step of the route may name: those holding `investigations.manage`. Id and name only. */
  @Get('settings/route/roles')
  routeRoles(@Req() req: AuthedRequest) {
    requirePermission(req, 'investigations.manage');
    return this.report.routeRoles(req.auth);
  }

  @Put('settings/route')
  setRoute(@Body() body: unknown, @Req() req: AuthedRequest) {
    requireEverywhere(req, 'investigations.manage');
    return this.report.setRoute(req.auth, parse(routeSchema, body));
  }

  @Get(':id/report')
  get(@Param('id') id: string, @Req() req: AuthedRequest) {
    return this.report.get(req.auth, parseId(id));
  }

  @Patch(':id/report')
  saveDraft(@Param('id') id: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    const investigationId = parseId(id);
    return this.report.saveDraft(req.auth, investigationId, parse(reportDraftSchema, body));
  }

  @Post(':id/report/submit')
  @HttpCode(200)
  submit(@Param('id') id: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    const investigationId = parseId(id);
    return this.report.submit(req.auth, investigationId, parse(submitSchema, body));
  }

  @Post(':id/report/approve')
  @HttpCode(200)
  approve(@Param('id') id: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    requirePermission(req, 'investigations.manage');
    const investigationId = parseId(id);
    return this.report.approve(req.auth, investigationId, parse(approveSchema, body), req.ip ?? null);
  }

  @Post(':id/report/return')
  @HttpCode(200)
  returnReport(@Param('id') id: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    requirePermission(req, 'investigations.manage');
    const investigationId = parseId(id);
    return this.report.returnReport(req.auth, investigationId, parse(returnSchema, body), req.ip ?? null);
  }

  /** The latest report in review or approved, as a PDF: `?locale=` and a `second` language side by side. */
  @Get(':id/report/pdf')
  async pdf(@Param('id') id: string, @Query() query: unknown, @Req() req: AuthedRequest, @Res() res: Response) {
    const investigationId = parseId(id);
    const file = await this.report.pdf(req.auth, investigationId, parse(pdfQuery, query), req.ip ?? null);
    res.status(200);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${file.fileName}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-SHA256', file.sha256);
    res.end(file.pdf);
  }
}
