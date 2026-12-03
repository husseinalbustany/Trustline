import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Put, Query, Req, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { requireEverywhere, SessionGuard, type AuthedRequest } from '../identity/session.guard.js';
import { ForModule } from '../subscriptions/module.decorator.js';
import { parse, parseId } from '../training/input.js';
import { CommitteesService } from './committees.service.js';
import {
  addActionSchema,
  attendeesSchema,
  cancelSchema,
  discussedQuery,
  byReferenceQuery,
  committeeCreateSchema,
  committeeUpdateSchema,
  itemActionsSchema,
  itemCreateSchema,
  itemRecordsSchema,
  itemUpdateSchema,
  meetingUpdateSchema,
  pdfQuery,
  planSchema,
  reorderSchema,
  returnSchema,
  revisionQuery,
  sendSchema,
  signSchema,
} from './input.js';
import { CommitteeMeetings } from './meetings.service.js';

/**
 * Committees, their meetings, minutes and actions arising
 * (docs/specs/committees.md), core. Who may do what is the committee's to
 * say, not one permission's: `committees.view` and `committees.manage` for
 * the whole organization, or membership of the committee by its roles
 * (decision 2), checked by the services on every route. A committee or
 * meeting the caller does not read is 404, another client's included.
 */
@Controller('committees')
@UseGuards(SessionGuard)
@ForModule('core')
export class CommitteesController {
  constructor(
    private readonly committees: CommitteesService,
    private readonly meetings: CommitteeMeetings,
  ) {}

  @Get()
  list(@Req() req: AuthedRequest) {
    return this.committees.list(req.auth);
  }

  /** A new committee: `committees.manage` for the whole organization. */
  @Post()
  create(@Body() body: unknown, @Req() req: AuthedRequest) {
    requireEverywhere(req, 'committees.manage');
    return this.committees.create(req.auth, parse(committeeCreateSchema, body));
  }

  /** The client's roles by id and name, for the committee form: committees.manage. */
  @Get('roles')
  roles(@Req() req: AuthedRequest) {
    requireEverywhere(req, 'committees.manage');
    return this.committees.roles(req.auth);
  }

  /** A meeting by its reference (the command palette): `{ items }`, empty when not read, never 404. */
  @Get('meetings')
  byReference(@Query() query: unknown, @Req() req: AuthedRequest) {
    return this.meetings.byReference(req.auth, parse(byReferenceQuery, query).reference);
  }

  /**
   * Where a record was discussed (quality review 8, should-fix 2): the
   * signed minutes that name it, of the committees the caller reads.
   * `?type=incident|investigation|risk&id=`; 404 to one who does not read
   * the record.
   */
  @Get('discussed')
  discussed(@Query() query: unknown, @Req() req: AuthedRequest) {
    return this.meetings.discussed(req.auth, parse(discussedQuery, query));
  }

  // Meetings, declared before ':id' as a habit.

  @Get('meetings/:id')
  meeting(@Param('id') id: string, @Req() req: AuthedRequest) {
    return this.meetings.get(req.auth, parseId(id));
  }

  @Patch('meetings/:id')
  updateMeeting(@Param('id') id: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    const meetingId = parseId(id);
    return this.meetings.update(req.auth, meetingId, parse(meetingUpdateSchema, body));
  }

  @Put('meetings/:id/attendees')
  attendees(@Param('id') id: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    const meetingId = parseId(id);
    return this.meetings.setAttendees(req.auth, meetingId, parse(attendeesSchema, body));
  }

  @Post('meetings/:id/items')
  addItem(@Param('id') id: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    const meetingId = parseId(id);
    return this.meetings.addItem(req.auth, meetingId, parse(itemCreateSchema, body));
  }

  @Put('meetings/:id/items/order')
  reorder(@Param('id') id: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    const meetingId = parseId(id);
    return this.meetings.reorder(req.auth, meetingId, parse(reorderSchema, body));
  }

  @Patch('meetings/:id/items/:itemId')
  updateItem(@Param('id') id: string, @Param('itemId') itemId: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    const meetingId = parseId(id);
    const item = parseId(itemId);
    return this.meetings.updateItem(req.auth, meetingId, item, parse(itemUpdateSchema, body));
  }

  @Delete('meetings/:id/items/:itemId')
  removeItem(@Param('id') id: string, @Param('itemId') itemId: string, @Query() query: unknown, @Req() req: AuthedRequest) {
    const meetingId = parseId(id);
    const item = parseId(itemId);
    return this.meetings.removeItem(req.auth, meetingId, item, parse(revisionQuery, query).revision);
  }

  @Put('meetings/:id/items/:itemId/actions')
  itemActions(@Param('id') id: string, @Param('itemId') itemId: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    const meetingId = parseId(id);
    const item = parseId(itemId);
    return this.meetings.setItemActions(req.auth, meetingId, item, parse(itemActionsSchema, body));
  }

  /** The records an item discussed, replaced: its preparer, while the minutes are open. */
  @Put('meetings/:id/items/:itemId/records')
  itemRecords(@Param('id') id: string, @Param('itemId') itemId: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    const meetingId = parseId(id);
    const item = parseId(itemId);
    return this.meetings.setItemRecords(req.auth, meetingId, item, parse(itemRecordsSchema, body));
  }

  /** An action added to an item of signed minutes, through the actions engine. */
  @Post('meetings/:id/items/:itemId/actions')
  addAction(@Param('id') id: string, @Param('itemId') itemId: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    const meetingId = parseId(id);
    const item = parseId(itemId);
    return this.meetings.addAction(req.auth, meetingId, item, parse(addActionSchema, body));
  }

  @Post('meetings/:id/send')
  @HttpCode(200)
  send(@Param('id') id: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    const meetingId = parseId(id);
    return this.meetings.send(req.auth, meetingId, parse(sendSchema, body));
  }

  @Post('meetings/:id/return')
  @HttpCode(200)
  sendBack(@Param('id') id: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    const meetingId = parseId(id);
    return this.meetings.sendBack(req.auth, meetingId, parse(returnSchema, body));
  }

  @Post('meetings/:id/sign')
  @HttpCode(200)
  sign(@Param('id') id: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    const meetingId = parseId(id);
    return this.meetings.sign(req.auth, meetingId, parse(signSchema, body), req.ip ?? null);
  }

  @Post('meetings/:id/cancel')
  @HttpCode(200)
  cancel(@Param('id') id: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    const meetingId = parseId(id);
    return this.meetings.cancel(req.auth, meetingId, parse(cancelSchema, body));
  }

  /** The signed minutes as a PDF. Audited. */
  @Get('meetings/:id/minutes.pdf')
  async minutesPdf(@Param('id') id: string, @Query() query: unknown, @Req() req: AuthedRequest, @Res() res: Response) {
    const meetingId = parseId(id);
    const file = await this.meetings.pdf(req.auth, meetingId, parse(pdfQuery, query), req.ip ?? null);
    res.status(200);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${file.fileName}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-SHA256', file.sha256);
    res.end(file.body);
  }

  // A committee.

  @Get(':id')
  page(@Param('id') id: string, @Req() req: AuthedRequest) {
    return this.committees.page(req.auth, parseId(id));
  }

  /** Its name, roles, order, or switched off: `committees.manage` for the whole organization. */
  @Patch(':id')
  update(@Param('id') id: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    requireEverywhere(req, 'committees.manage');
    const committeeId = parseId(id);
    return this.committees.update(req.auth, committeeId, parse(committeeUpdateSchema, body));
  }

  @Get(':id/meetings')
  meetingsOf(@Param('id') id: string, @Req() req: AuthedRequest) {
    return this.meetings.list(req.auth, parseId(id));
  }

  @Post(':id/meetings')
  plan(@Param('id') id: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    const committeeId = parseId(id);
    return this.meetings.plan(req.auth, committeeId, parse(planSchema, body));
  }
}
