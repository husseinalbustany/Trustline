import { BadRequestException, Body, Controller, Get, HttpCode, NotFoundException, Param, Patch, Post, Query, Req, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { completeActionSchema, createActionSchema, reasonSchema, updateActionSchema, verifyActionSchema } from '../actions/input.js';
import { actionSource, actionStatus, actionStrength } from '../database/schema.js';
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
  state: z.enum(['overdue', 'due_soon', 'awaiting_check']).optional(),
  ownerId: z.uuid().optional(),
  orgUnitId: z.uuid().optional(),
  strength: z.enum(actionStrength.enumValues).optional(),
  dueMoved: z.enum(['true', 'false']).transform((v) => v === 'true').optional(),
  q: z.string().trim().min(1).max(200).optional(),
  // The command palette's lookup: one reference, in any case.
  reference: z.string().trim().regex(/^act-\d{4}-\d{5,}$/i).optional(),
};
export const listQuery = z.preprocess(
  blank,
  z.strictObject({ ...filters, page: z.coerce.number().int().min(1).max(10_000).default(1), pageSize: z.coerce.number().int().min(1).max(200).default(50) }),
);
// The tabs' counts are over every view: `view` is taken and left aside.
export const countsQuery = z.preprocess(blank, z.strictObject(filters));
export const exportQuery = z.preprocess(blank, z.strictObject({ ...filters, locale: z.enum(SUPPORTED_LOCALES).optional() }));
// A standalone action: no source; its unit is required (null: the whole organization).
export const standaloneSchema = createActionSchema.omit({ revision: true, orgUnitId: true }).extend({ orgUnitId: z.uuid().nullable() });

/**
 * The actions module's tracker (docs/specs/actions.md, "The actions
 * module"): every action of every source the client has, standalone
 * actions, and an action's page and changes, whatever its source.
 */
@Controller('actions')
@UseGuards(SessionGuard)
@ForModule('actions')
export class ActionTrackerController {
  constructor(private readonly tracker: ActionTrackerService) {}

  @Get()
  list(@Query() query: unknown, @Req() req: AuthedRequest) {
    return this.tracker.list(req.auth, parse(listQuery, query));
  }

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
}
