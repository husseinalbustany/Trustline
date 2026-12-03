import { BadRequestException, Body, Controller, Get, HttpCode, NotFoundException, Param, Post, Query, Req, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { attachmentPurpose, attachmentRecordType } from '../database/schema.js';
import { SessionGuard, type AuthedRequest } from '../identity/session.guard.js';
import { text } from '../i18n/text.js';
import { ForModule } from '../subscriptions/module.decorator.js';
import { AttachmentsService } from './attachments.service.js';

const recordSchema = z.strictObject({
  recordType: z.enum(attachmentRecordType.enumValues),
  recordId: z.uuid(),
});
const uploadSchema = recordSchema.extend({ purpose: z.enum(attachmentPurpose.enumValues) });
const removeSchema = z.strictObject({ reason: text(1, 2000) });

/**
 * Evidence file attachments (docs/specs/attachments.md). Core: each record
 * type answers 404 when its own module is off. Who may do what is the
 * record's module's (AttachmentRegistry).
 */
@Controller('attachments')
@UseGuards(SessionGuard)
@ForModule('core')
export class AttachmentsController {
  constructor(private readonly attachments: AttachmentsService) {}

  /** The file is the raw body (application/octet-stream); its name in X-File-Name, percent-encoded UTF-8. */
  @Post()
  upload(@Query() query: unknown, @Req() req: AuthedRequest & { body?: unknown }) {
    const parsed = uploadSchema.safeParse(query);
    if (!parsed.success) throw new BadRequestException();
    if (!Buffer.isBuffer(req.body) || req.body.length === 0) throw new BadRequestException({ code: 'file_required' });
    const header = req.headers['x-file-name'];
    let rawName: string;
    try {
      rawName = decodeURIComponent(typeof header === 'string' ? header : '');
    } catch {
      throw new BadRequestException({ code: 'invalid_file_name' });
    }
    return this.attachments.upload(req.auth, { ...parsed.data, rawName }, req.body, req.ip ?? null);
  }

  @Get()
  list(@Query() query: unknown, @Req() req: AuthedRequest) {
    const parsed = recordSchema.safeParse(query);
    if (!parsed.success) throw new BadRequestException();
    return this.attachments.list(req.auth, parsed.data.recordType, parsed.data.recordId);
  }

  /** Always a download, never shown in the app's origin (spec, "Serving files"). */
  @Get(':id/download')
  async download(@Param('id') id: string, @Req() req: AuthedRequest, @Res() res: Response) {
    const file = await this.attachments.download(req.auth, this.parseId(id), req.ip ?? null);
    const ascii = file.fileName.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(file.fileName)}`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'");
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-SHA256', file.sha256);
    res.end(file.bytes);
  }

  @Post(':id/remove')
  @HttpCode(200)
  remove(@Param('id') id: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    const attachmentId = this.parseId(id);
    const parsed = removeSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException();
    return this.attachments.remove(req.auth, attachmentId, parsed.data.reason, req.ip ?? null);
  }

  private parseId(id: string) {
    const parsed = z.uuid().safeParse(id);
    if (!parsed.success) throw new NotFoundException();
    return parsed.data;
  }
}
