import { BadRequestException, Body, Controller, Get, HttpCode, NotFoundException, Param, Patch, Post, Put, Query, Req, Res, UseGuards } from '@nestjs/common';
import { ActionSettingsService } from '../actions/settings.service.js';
import type { Response } from 'express';
import { z } from 'zod';
import { completeActionSchema, correctActionSchema, createActionSchema, reasonSchema, updateActionSchema, verifyActionSchema } from '../actions/input.js';
import { actionEffectiveness, actionSource, actionStatus, actionStrength } from '../database/schema.js';
import { SessionGuard, type AuthedRequest } from '../identity/session.guard.js';
import { SUPPORTED_LOCALES } from '../i18n/locales.js';
import { CSV_CONTENT_TYPE } from '../policies/csv.js';
import { ForModule, OpenWhileSuspended } from '../subscriptions/module.decorator.js';
import { ActionTrackerService } from './tracker.service.js';

const parse = <T extends z.ZodType>(schema: T, value: unknown): z.infer<T> => {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new BadRequestException();
  return parsed.data;
};
const id = (value: string) => {
  const parsed = z.uuid().safeParse(value);
  if (!parsed.success) throw new NotFoundException();
  return parsed.data;
};
const blank = (v: unknown) =>
  v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).filter(([, x]) => x !== '' && x !== undefined)) : v;

const filters = {
  view: z.enum(['mine', 'unit', 'all']).optional(),
  source: z.enum(actionSource.enumValues).optional(),
  status: z.enum(actionStatus.enumValues).optional(),
  state: z.enum(['overdue', 'due_soon', 'awaiting_check', 'check_required', 'check_overdue']).optional(),
  // The outcome of its effectiveness check (`not_effective`: those found not to work).
  effectiveness: z.enum(actionEffectiveness.enumValues).optional(),
  ownerId: z.uuid().optional(),
  orgUnitId: z.uuid().optional(),
  strength: z.enum(actionStrength.enumValues).optional(),
  dueMoved: z.enum(['true', 'false']).transform((v) => v === 'true').optional(),
  q: z.string().trim().min(1).max(200).optional(),
  // A committee's actions, every meeting's (quality review 6, C4).
  committeeId: z.uuid().optional(),
  // The command palette's lookup: one reference, in any case.
  reference: z.string().trim().regex(/^act-\d{4}-\d{5,}$/i).optional(),
};
export const listQuery = z.preprocess(
  blank,
  z.strictObject({ ...filters, page: z.coerce.number().int().min(1).max(10_000).default(1), pageSize: z.coerce.number().int().min(1).max(200).default(50) }),
);
// The tabs' counts are over every view: `view` is taken and left aside.
export const pdfQuery = z.preprocess(blank, z.strictObject({ locale: z.enum(SUPPORTED_LOCALES).optional() }));
export const countsQuery = z.preprocess(blank, z.strictObject(filters));
export const exportQuery = z.preprocess(blank, z.strictObject({ ...filters, locale: z.enum(SUPPORTED_LOCALES).optional() }));
// The action settings, on the revision read; at least one change.
export const settingsSchema = z
  .strictObject({
    reminderDays: z.number().int().min(1).max(60).optional(),
    escalateAfterDays: z.number().int().min(1).max(90).optional(),
    checkRequiredWhenSerious: z.boolean().optional(),
    checkDueDays: z.number().int().min(1).max(365).optional(),
    revision: z.number().int().min(0),
  })
  .refine((v) => Object.keys(v).length > 1);
// A standalone action: no source; its unit is required (null: the whole organization).
export const standaloneSchema = createActionSchema.omit({ revision: true, orgUnitId: true }).extend({ orgUnitId: z.uuid().nullable() });

/**
 * The actions module's tracker (docs/specs/actions.md, "The actions
 * module"): its tab counts, its CSV and standalone actions, while the
 * client has the module. Registered before `ActionWorkController`, so that
 * `/actions/export` is never taken for an action's id.
 */
@Controller('actions')
@UseGuards(SessionGuard)
@ForModule('actions')
export class ActionTrackerController {
  constructor(private readonly tracker: ActionTrackerService) {}

  @Get('counts')
  counts(@Query() query: unknown, @Req() req: AuthedRequest) {
    return this.tracker.counts(req.auth, parse(countsQuery, query));
  }

  /** The list as a CSV file, audited. */
  @Get('export')
  async export(@Query() query: unknown, @Req() req: AuthedRequest, @Res({ passthrough: true }) res: Response) {
    const file = await this.tracker.exportCsv(req.auth, parse(exportQuery, query));
    res.setHeader('Content-Type', CSV_CONTENT_TYPE);
    res.setHeader('Content-Disposition', `attachment; filename="${file.fileName}"`);
    res.setHeader('Cache-Control', 'no-store');
    return file.body;
  }

  /** A standalone action: an improvement idea tied to no record. */
  @Post()
  create(@Body() body: unknown, @Req() req: AuthedRequest) {
    return this.tracker.create(req.auth, parse(standaloneSchema, body));
  }
}

/**
 * Working an action, whatever the client's modules (core): its owner and
 * its source's managers open and work it; the list answers `view=mine` to
 * everyone and the other views with the actions module only; the action
 * settings, for `actions.manage` over the whole organization.
 */
@Controller('actions')
@UseGuards(SessionGuard)
@ForModule('core')
export class ActionWorkController {
  constructor(
    private readonly tracker: ActionTrackerService,
    private readonly settings: ActionSettingsService,
  ) {}

  @Get('settings')
  readSettings(@Req() req: AuthedRequest) {
    return this.settings.read(req.auth);
  }

  @Put('settings')
  writeSettings(@Body() body: unknown, @Req() req: AuthedRequest) {
    return this.settings.write(req.auth, parse(settingsSchema, body));
  }

  @Get()
  list(@Query() query: unknown, @Req() req: AuthedRequest) {
    return this.tracker.list(req.auth, parse(listQuery, query));
  }

  /**
   * "My tasks" on the dashboard, for every source, with or without the
   * actions module (quality review 6, A3): how many of the caller's own
   * actions are open, overdue and due soon. The list is `GET /actions?view=mine`.
   */
  @Get('mine/counts')
  mineCounts(@Req() req: AuthedRequest) {
    return this.tracker.mineCounts(req.auth);
  }

  /** One action printed, for whoever reads it (quality review 6, A6). Audited. */
  @Get(':id/pdf')
  async pdf(@Param('id') actionId: string, @Query() query: unknown, @Req() req: AuthedRequest, @Res() res: Response) {
    const file = await this.tracker.pdf(req.auth, id(actionId), parse(pdfQuery, query), req.ip ?? null);
    res.status(200);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${file.fileName}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-SHA256', file.sha256);
    res.end(file.body);
  }

  @Get(':id')
  detail(@Param('id') actionId: string, @Req() req: AuthedRequest) {
    return this.tracker.detail(req.auth, id(actionId));
  }

  @Patch(':id')
  update(@Param('id') actionId: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    return this.tracker.update(req.auth, id(actionId), parse(updateActionSchema, body));
  }

  /** Safety work: open while suspended (business decision 16). */
  @Post(':id/complete')
  @HttpCode(200)
  @OpenWhileSuspended()
  complete(@Param('id') actionId: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    return this.tracker.complete(req.auth, id(actionId), parse(completeActionSchema, body));
  }

  @Post(':id/verify')
  @HttpCode(200)
  verify(@Param('id') actionId: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    return this.tracker.verify(req.auth, id(actionId), parse(verifyActionSchema, body));
  }

  @Post(':id/cancel')
  @HttpCode(200)
  cancel(@Param('id') actionId: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    return this.tracker.cancel(req.auth, id(actionId), parse(reasonSchema, body));
  }

  @Post(':id/reopen')
  @HttpCode(200)
  reopen(@Param('id') actionId: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    return this.tracker.reopen(req.auth, id(actionId), parse(reasonSchema, body));
  }

  /**
   * Corrects text written on an action, for a manager of its source:
   * its notes, title, description, a reason, and a part of an earlier
   * cycle (security review 29, M1). The text replaced is kept, restricted.
   */
  @Post(':id/corrections')
  @HttpCode(200)
  correct(@Param('id') actionId: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    return this.tracker.correct(req.auth, id(actionId), parse(correctActionSchema, body));
  }
}
