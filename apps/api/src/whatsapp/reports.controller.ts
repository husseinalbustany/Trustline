import { BadRequestException, Body, Controller, Get, HttpCode, NotFoundException, Param, Post, Query, Req, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { whatsappReportStatus } from '../database/schema.js';
import { text } from '../i18n/text.js';
import { requireEverywhere, SessionGuard, type AuthedRequest } from '../identity/session.guard.js';
import { parseReport, publicReportSchema } from '../incidents/report-input.js';
import { ForModule } from '../subscriptions/module.decorator.js';
import { WhatsAppService } from './whatsapp.service.js';

const listSchema = z.strictObject({
  status: z.enum(whatsappReportStatus.enumValues).default('pending_review'),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

const rejectSchema = z.strictObject({ reason: text(1, 1000) });

const uuid = (id: string) => {
  const parsed = z.uuid().safeParse(id);
  if (!parsed.success) throw new NotFoundException();
  return parsed.data;
};

/**
 * Reports that came in on WhatsApp, waiting for someone to check what the
 * AI read from them before they become incidents (no report is filed on
 * the AI's word alone). For whoever may triage incidents for the whole
 * organization: a WhatsApp report has no department until it is confirmed.
 */
@Controller('whatsapp/reports')
@UseGuards(SessionGuard)
@ForModule('incidents')
export class WhatsAppReportsController {
  constructor(private readonly whatsapp: WhatsAppService) {}

  @Get()
  list(@Query() query: unknown, @Req() req: AuthedRequest) {
    requireEverywhere(req, 'incidents.triage');
    const parsed = listSchema.safeParse(query);
    if (!parsed.success) throw new BadRequestException();
    return this.whatsapp.list(req.auth, parsed.data);
  }

  @Get(':id')
  get(@Param('id') id: string, @Req() req: AuthedRequest) {
    requireEverywhere(req, 'incidents.triage');
    return this.whatsapp.get(req.auth, uuid(id));
  }

  /** A voice note, to listen to. Never shown as a page in the app's origin. */
  @Get(':id/messages/:messageId/audio')
  async audio(@Param('id') id: string, @Param('messageId') messageId: string, @Req() req: AuthedRequest, @Res() res: Response) {
    requireEverywhere(req, 'incidents.triage');
    const file = await this.whatsapp.audio(req.auth, uuid(id), uuid(messageId));
    res.setHeader('Content-Type', file.contentType);
    res.setHeader('Content-Disposition', 'inline; filename="voice-note"');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'");
    res.setHeader('Cache-Control', 'no-store');
    res.end(file.bytes);
  }

  /** Files the report as an incident, with the fields as the reviewer has them. */
  @Post(':id/confirm')
  @HttpCode(200)
  confirm(@Param('id') id: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    requireEverywhere(req, 'incidents.triage');
    const reportId = uuid(id);
    const input = parseReport(publicReportSchema, body);
    return this.whatsapp.confirm(req.auth, reportId, input);
  }

  @Post(':id/reject')
  @HttpCode(200)
  reject(@Param('id') id: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    requireEverywhere(req, 'incidents.triage');
    const reportId = uuid(id);
    const parsed = rejectSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException();
    return this.whatsapp.reject(req.auth, reportId, parsed.data.reason);
  }
}
