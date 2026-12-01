import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Put, Query, Req, UseGuards } from '@nestjs/common';
import { requireEverywhere, requirePermission, SessionGuard, type AuthedRequest } from '../identity/session.guard.js';
import { ForModule } from '../subscriptions/module.decorator.js';
import {
  cancelSchema,
  linkSchema,
  listQuery,
  membersSchema,
  openSchema,
  parse,
  parseId,
  revisionQuery,
  settingsSchema,
  updateSchema,
} from './input.js';
import { InvestigationsService } from './investigations.service.js';

/**
 * Investigations and root cause analysis (docs/specs/investigations.md),
 * step 1. Reading is open to anyone with the module, the service answering
 * 404 for an investigation out of reach; what only managers do checks
 * `investigations.manage` here and its unit in the service.
 */
@Controller('investigations')
@UseGuards(SessionGuard)
@ForModule('investigations')
export class InvestigationsController {
  constructor(private readonly investigations: InvestigationsService) {}

  // Settings: read by anyone with the module; changed for the whole organization.
  @Get('settings')
  settings(@Req() req: AuthedRequest) {
    return this.investigations.settings(req.auth);
  }

  @Patch('settings')
  updateSettings(@Body() body: unknown, @Req() req: AuthedRequest) {
    requireEverywhere(req, 'investigations.manage');
    return this.investigations.updateSettings(req.auth, parse(settingsSchema, body));
  }

  @Get()
  list(@Query() query: unknown, @Req() req: AuthedRequest) {
    return this.investigations.list(req.auth, parse(listQuery, query));
  }

  @Post()
  open(@Body() body: unknown, @Req() req: AuthedRequest) {
    requirePermission(req, 'investigations.manage');
    return this.investigations.open(req.auth, parse(openSchema, body));
  }

  /** The sentinel events without an approved investigation, in the caller's reach (quality review 6, I1). */
  @Get('sentinel-events')
  sentinelEvents(@Req() req: AuthedRequest) {
    return this.investigations.sentinelEvents(req.auth);
  }

  @Get(':id')
  get(@Param('id') id: string, @Req() req: AuthedRequest) {
    return this.investigations.get(req.auth, parseId(id));
  }

  @Patch(':id')
  update(@Param('id') id: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    requirePermission(req, 'investigations.manage');
    const investigationId = parseId(id);
    return this.investigations.update(req.auth, investigationId, parse(updateSchema, body));
  }

  @Put(':id/members')
  members(@Param('id') id: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    requirePermission(req, 'investigations.manage');
    const investigationId = parseId(id);
    return this.investigations.members(req.auth, investigationId, parse(membersSchema, body));
  }

  @Post(':id/incidents')
  @HttpCode(200)
  link(@Param('id') id: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    requirePermission(req, 'investigations.manage');
    const investigationId = parseId(id);
    return this.investigations.link(req.auth, investigationId, parse(linkSchema, body));
  }

  @Delete(':id/incidents/:incidentId')
  unlink(@Param('id') id: string, @Param('incidentId') incidentId: string, @Query() query: unknown, @Req() req: AuthedRequest) {
    requirePermission(req, 'investigations.manage');
    const investigationId = parseId(id);
    const incident = parseId(incidentId);
    return this.investigations.unlink(req.auth, investigationId, incident, parse(revisionQuery, query).revision);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  cancel(@Param('id') id: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    requirePermission(req, 'investigations.manage');
    const investigationId = parseId(id);
    return this.investigations.cancel(req.auth, investigationId, parse(cancelSchema, body));
  }
}
