import { BadRequestException, Body, Controller, Get, HttpCode, NotFoundException, Param, Patch, Post, Req, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { completeActionSchema, createActionSchema, reasonSchema, updateActionSchema, verifyActionSchema } from '../actions/input.js';
import { SessionGuard, type AuthedRequest } from '../identity/session.guard.js';
import { ForModule } from '../subscriptions/module.decorator.js';
import { IncidentActionsService } from './incident-actions.service.js';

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

/**
 * Actions on incidents (docs/specs/actions.md, "Incidents"), under the
 * incidents module: they work without the actions module. Like the rest of
 * the module, open while the subscription is suspended; the engine lets a
 * suspended client only complete actions.
 */
@Controller('incidents')
@UseGuards(SessionGuard)
@ForModule('incidents')
export class IncidentActionsController {
  constructor(private readonly actions: IncidentActionsService) {}

  @Get('actions/:actionId')
  detail(@Param('actionId') actionId: string, @Req() req: AuthedRequest) {
    return this.actions.detail(req.auth, id(actionId));
  }

  @Patch('actions/:actionId')
  update(@Param('actionId') actionId: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    return this.actions.update(req.auth, id(actionId), parse(updateActionSchema, body));
  }

  @Post('actions/:actionId/complete')
  @HttpCode(200)
  complete(@Param('actionId') actionId: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    return this.actions.complete(req.auth, id(actionId), parse(completeActionSchema, body));
  }

  @Post('actions/:actionId/verify')
  @HttpCode(200)
  verify(@Param('actionId') actionId: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    return this.actions.verify(req.auth, id(actionId), parse(verifyActionSchema, body));
  }

  @Post('actions/:actionId/cancel')
  @HttpCode(200)
  cancel(@Param('actionId') actionId: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    return this.actions.cancel(req.auth, id(actionId), parse(reasonSchema, body));
  }

  @Post('actions/:actionId/reopen')
  @HttpCode(200)
  reopen(@Param('actionId') actionId: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    return this.actions.reopen(req.auth, id(actionId), parse(reasonSchema, body));
  }

  @Get(':id/actions')
  list(@Param('id') incidentId: string, @Req() req: AuthedRequest) {
    return this.actions.list(req.auth, id(incidentId));
  }

  @Post(':id/actions')
  create(@Param('id') incidentId: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    return this.actions.create(req.auth, id(incidentId), parse(createActionSchema, body));
  }
}
