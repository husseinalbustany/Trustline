import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import { requireEverywhere, SessionGuard, type AuthedRequest } from '../identity/session.guard.js';
import { ForModule } from '../subscriptions/module.decorator.js';
import { parse, parseId } from '../training/input.js';
import { ComplianceService } from './compliance.service.js';
import { createSchema, endSchema, listQuery, performSchema, signSchema, updateSchema } from './input.js';

/**
 * The compliance calendar (docs/specs/compliance-calendar.md), module
 * `compliance`. `compliance.view` reads it and `compliance.manage` keeps
 * it, both for the whole organization; a check's performer and reviewer
 * read it and act on its occurrences without them (the service checks
 * who). Another client's check is 404.
 */
@Controller('compliance')
@UseGuards(SessionGuard)
@ForModule('compliance')
export class ComplianceController {
  constructor(private readonly compliance: ComplianceService) {}

  /** The starter checks this client may bring in: an information-security client's (decision 9). */
  @Get('starters')
  starters(@Req() req: AuthedRequest) {
    requireEverywhere(req, 'compliance.manage');
    return this.compliance.starters(req.auth);
  }

  /** The checks: all of them with `compliance.view`; otherwise those the caller performs or reviews. */
  @Get('checks')
  list(@Query() query: unknown, @Req() req: AuthedRequest) {
    return this.compliance.list(req.auth, parse(listQuery, query));
  }

  @Get('checks/:id')
  get(@Param('id') id: string, @Req() req: AuthedRequest) {
    return this.compliance.get(req.auth, parseId(id));
  }

  @Post('checks')
  create(@Body() body: unknown, @Req() req: AuthedRequest) {
    requireEverywhere(req, 'compliance.manage');
    return this.compliance.create(req.auth, parse(createSchema, body));
  }

  @Patch('checks/:id')
  update(@Param('id') id: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    requireEverywhere(req, 'compliance.manage');
    const checkId = parseId(id);
    return this.compliance.update(req.auth, checkId, parse(updateSchema, body));
  }

  @Post('checks/:id/end')
  @HttpCode(200)
  end(@Param('id') id: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    requireEverywhere(req, 'compliance.manage');
    const checkId = parseId(id);
    return this.compliance.end(req.auth, checkId, parse(endSchema, body));
  }

  /** The performer records what was done. */
  @Post('occurrences/:id/perform')
  @HttpCode(200)
  perform(@Param('id') id: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    const occurrenceId = parseId(id);
    const input = parse(performSchema, body);
    return this.compliance.perform(req.auth, occurrenceId, { ...input, note: input.note ?? null });
  }

  /** The independent reviewer signs, with their password. */
  @Post('occurrences/:id/sign')
  @HttpCode(200)
  sign(@Param('id') id: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    const occurrenceId = parseId(id);
    const input = parse(signSchema, body);
    return this.compliance.sign(
      req.auth,
      occurrenceId,
      { password: input.password, performedAt: new Date(input.performedAt), attachmentIds: input.attachmentIds, reviewNote: input.reviewNote ?? null },
      req.ip ?? null,
    );
  }
}
