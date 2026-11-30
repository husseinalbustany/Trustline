import { BadRequestException, Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, Req, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import type { Locale } from '../../i18n/locales.js';
import { requirePermission, SessionGuard, type AuthedRequest } from '../../identity/session.guard.js';
import { ForModule } from '../../subscriptions/module.decorator.js';
import { chairsQuery, commentarySchema, createPackSchema, listPacksQuery, pdfQuery, revisionSchema, sendBackSchema, signSchema, submitSchema } from './input.js';
import { PacksService } from './packs.service.js';

function parse<T>(schema: { safeParse(v: unknown): { success: true; data: T } | { success: false } }, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new BadRequestException();
  return parsed.data;
}

/**
 * Committee packs (docs/specs/reports-and-measures.md, "Committee packs"),
 * under `/reports/packs`. `reports.view` on every route; preparing needs
 * `reports.manage` over the pack's scope, and signing is the named chair's
 * alone (PacksService). A pack the caller may not read is 404.
 */
@Controller('reports/packs')
@UseGuards(SessionGuard)
@ForModule('core')
export class PacksController {
  constructor(private readonly packs: PacksService) {}

  @Get()
  list(@Query() query: unknown, @Req() req: AuthedRequest) {
    requirePermission(req, 'reports.view');
    return this.packs.list(req.auth, parse(listPacksQuery, query));
  }

  @Post()
  @HttpCode(201)
  create(@Body() body: unknown, @Req() req: AuthedRequest) {
    requirePermission(req, 'reports.view');
    requirePermission(req, 'reports.manage');
    return this.packs.create(req.auth, parse(createPackSchema, body));
  }

  /** Who may chair this pack: for one who prepares it. */
  @Get(':id/chairs')
  chairs(@Param('id', ParseUUIDPipe) id: string, @Query() query: unknown, @Req() req: AuthedRequest) {
    requirePermission(req, 'reports.view');
    return this.packs.chairs(req.auth, id, parse(chairsQuery, query).committeeId);
  }

  /** The committees a pack may be presented to: for one who prepares it. */
  @Get(':id/committees')
  committees(@Param('id', ParseUUIDPipe) id: string, @Req() req: AuthedRequest) {
    requirePermission(req, 'reports.view');
    return this.packs.committees(req.auth, id);
  }

  @Get(':id')
  get(@Param('id', ParseUUIDPipe) id: string, @Req() req: AuthedRequest) {
    requirePermission(req, 'reports.view');
    return this.packs.get(req.auth, id);
  }

  @Patch(':id')
  comment(@Param('id', ParseUUIDPipe) id: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    requirePermission(req, 'reports.view');
    return this.packs.comment(req.auth, id, parse(commentarySchema, body));
  }

  @Post(':id/refresh')
  @HttpCode(200)
  refresh(@Param('id', ParseUUIDPipe) id: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    requirePermission(req, 'reports.view');
    return this.packs.refresh(req.auth, id, parse(revisionSchema, body));
  }

  @Post(':id/submit')
  @HttpCode(200)
  submit(@Param('id', ParseUUIDPipe) id: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    requirePermission(req, 'reports.view');
    return this.packs.submit(req.auth, id, parse(submitSchema, body));
  }

  @Post(':id/send-back')
  @HttpCode(200)
  sendBack(@Param('id', ParseUUIDPipe) id: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    requirePermission(req, 'reports.view');
    return this.packs.sendBack(req.auth, id, parse(sendBackSchema, body));
  }

  /** The chair's signature, with their password, which issues the pack. */
  @Post(':id/sign')
  @HttpCode(200)
  sign(@Param('id', ParseUUIDPipe) id: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    requirePermission(req, 'reports.view');
    return this.packs.sign(req.auth, id, parse(signSchema, body), req.ip ?? null);
  }

  @Get(':id/pdf')
  async pdf(@Param('id', ParseUUIDPipe) id: string, @Query() query: unknown, @Req() req: AuthedRequest, @Res() res: Response) {
    requirePermission(req, 'reports.view');
    const { locale: asked } = parse(pdfQuery, query);
    const locale = (asked ?? req.auth.tenant.defaultLocale) as Locale;
    if (!req.auth.tenant.locales.includes(locale)) throw new BadRequestException({ code: 'language_mismatch', field: 'locale' });
    const file = await this.packs.pdf(req.auth, id, locale);
    // The bytes as they are: no charset, no transformation.
    res.status(200);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${file.fileName}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-SHA256', file.sha256);
    res.end(file.pdf);
  }
}
