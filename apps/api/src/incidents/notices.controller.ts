import { Body, Controller, ForbiddenException, Get, HttpCode, Param, Patch, Post, Put, Req, UseGuards } from '@nestjs/common';
import { covers } from '../identity/scope.js';
import { z } from 'zod';
import { line, text } from '../i18n/text.js';
import { requirePermission, SessionGuard, type AuthedRequest } from '../identity/session.guard.js';
import { ForModule } from '../subscriptions/module.decorator.js';
import { parse, parseId } from '../training/input.js';
import { IncidentNotices, METHODS, RECIPIENT_TYPES } from './notices.service.js';

/**
 * What the external notifications' routes take
 * (docs/specs/incident-notifications.md). Strict objects; free text goes
 * through the shared text schemas, so through the card-number guard too.
 */
const moment = z.iso.datetime({ offset: true });
const clockSchema = z.strictObject({ suspectedAt: moment });
const addSchema = z.strictObject({
  recipientType: z.enum(RECIPIENT_TYPES),
  name: line(1, 200),
  dueHours: z.number().int().min(0).max(8760).optional(),
  dueAt: moment.optional(),
  note: text(0, 2000).nullable().optional(),
});
const updateSchema = z.strictObject({
  revision: z.number().int().min(1),
  name: line(1, 200).optional(),
  dueAt: moment.optional(),
  note: text(0, 2000).nullable().optional(),
  sent: z.strictObject({ at: moment, method: z.enum(METHODS), theirReference: line(1, 200).nullable().optional() }).optional(),
  notRequired: z.strictObject({ reason: text(1, 1000) }).optional(),
});
const defaultsSchema = z.strictObject({
  defaults: z.array(z.strictObject({ recipientType: z.enum(RECIPIENT_TYPES), name: line(1, 200), hours: z.number().int().min(0).max(8760) })).max(20),
});

/** An incident's external notifications: read by those who see it in full, kept by those who triage it. */
@Controller('incidents')
@UseGuards(SessionGuard)
@ForModule('incidents')
export class IncidentNoticesController {
  constructor(private readonly notices: IncidentNotices) {}

  /**
   * The log, for whoever sees the incident in full (`seenInFull`), its
   * assignee included, as the PDF and the overdue reminder have it
   * (security review 36, L4): no permission of its own, so the service's
   * rule is the one rule. Anyone else, 404.
   */
  @Get(':id/notices')
  list(@Param('id') id: string, @Req() req: AuthedRequest) {
    return this.notices.get(req.auth, parseId(id));
  }

  @Put(':id/notices/clock')
  clock(@Param('id') id: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    requirePermission(req, 'incidents.triage');
    const incidentId = parseId(id);
    return this.notices.setClock(req.auth, incidentId, new Date(parse(clockSchema, body).suspectedAt));
  }

  @Post(':id/notices')
  add(@Param('id') id: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    requirePermission(req, 'incidents.triage');
    const incidentId = parseId(id);
    return this.notices.add(req.auth, incidentId, parse(addSchema, body));
  }

  @Patch(':id/notices/:noticeId')
  @HttpCode(200)
  update(@Param('id') id: string, @Param('noticeId') noticeId: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    requirePermission(req, 'incidents.triage');
    const incidentId = parseId(id);
    const notice = parseId(noticeId);
    return this.notices.update(req.auth, incidentId, notice, parse(updateSchema, body));
  }
}

/**
 * The client's default external notifications: `settings.manage`, or
 * `incidents.triage`, for the whole organization (the security officer,
 * decided 4 December).
 */
function requireDefaultsKeeper(req: AuthedRequest) {
  if (!covers(req.auth, 'settings.manage', null) && !covers(req.auth, 'incidents.triage', null)) {
    throw new ForbiddenException({ code: 'missing_permission', permission: 'settings.manage' });
  }
}

@Controller('settings/incident-notices')
@UseGuards(SessionGuard)
@ForModule('incidents')
export class IncidentNoticeSettingsController {
  constructor(private readonly notices: IncidentNotices) {}

  @Get()
  get(@Req() req: AuthedRequest) {
    requireDefaultsKeeper(req);
    return this.notices.getDefaults(req.auth);
  }

  @Put()
  set(@Body() body: unknown, @Req() req: AuthedRequest) {
    requireDefaultsKeeper(req);
    return this.notices.setDefaults(req.auth, parse(defaultsSchema, body).defaults);
  }
}
