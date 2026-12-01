import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import { completeActionSchema, reasonSchema, updateActionSchema, verifyActionSchema } from '../actions/input.js';
import { requirePermission, SessionGuard, type AuthedRequest } from '../identity/session.guard.js';
import { actionCorrectionSchema } from '../risks/input.js';
import { ForModule, OpenWhileSuspended } from '../subscriptions/module.decorator.js';
import { makeActionSchema, parse, parseId, recommendationSchema, recommendationUpdateSchema, revisionQuery } from './input.js';
import { RecommendationsService } from './recommendations.service.js';

/**
 * Recommendations and their actions (docs/specs/investigations.md, step 3).
 * Recommendations are written by the team and the managers (the right comes
 * from the team, decision 4, checked in the service); an action is made by a
 * manager (`investigations.manage`). The actions are worked by their owners
 * and the investigation's managers, the shared engine deciding who may do
 * what (`movesFor`), as for a risk's actions.
 */
@Controller('investigations')
@UseGuards(SessionGuard)
@ForModule('investigations')
export class RecommendationsController {
  constructor(private readonly recommendations: RecommendationsService) {}

  // An investigation's actions, by the action's id.

  @Get('actions/:actionId')
  action(@Param('actionId') actionId: string, @Req() req: AuthedRequest) {
    return this.recommendations.action(req.auth, parseId(actionId));
  }

  /** For its owner (progress, due day) or a manager of the investigation. */
  @Patch('actions/:actionId')
  updateAction(@Param('actionId') actionId: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    const id = parseId(actionId);
    return this.recommendations.updateAction(req.auth, id, parse(updateActionSchema, body));
  }

  /** Safety work: open while suspended (business decision 16). */
  @Post('actions/:actionId/complete')
  @HttpCode(200)
  @OpenWhileSuspended()
  completeAction(@Param('actionId') actionId: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    const id = parseId(actionId);
    return this.recommendations.completeAction(req.auth, id, parse(completeActionSchema, body));
  }

  @Post('actions/:actionId/verify')
  @HttpCode(200)
  verifyAction(@Param('actionId') actionId: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    const id = parseId(actionId);
    return this.recommendations.verifyAction(req.auth, id, parse(verifyActionSchema, body));
  }

  @Post('actions/:actionId/cancel')
  @HttpCode(200)
  cancelAction(@Param('actionId') actionId: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    const id = parseId(actionId);
    return this.recommendations.cancelAction(req.auth, id, parse(reasonSchema, body));
  }

  @Post('actions/:actionId/reopen')
  @HttpCode(200)
  reopenAction(@Param('actionId') actionId: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    const id = parseId(actionId);
    return this.recommendations.reopenAction(req.auth, id, parse(reasonSchema, body));
  }

  /** A manager of the investigation corrects an action's text, audited without it. */
  @Post('actions/:actionId/corrections')
  @HttpCode(200)
  correctAction(@Param('actionId') actionId: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    const id = parseId(actionId);
    return this.recommendations.correctAction(req.auth, id, parse(actionCorrectionSchema, body));
  }

  // Recommendations.

  @Get(':id/recommendations')
  list(@Param('id') id: string, @Req() req: AuthedRequest) {
    return this.recommendations.list(req.auth, parseId(id));
  }

  @Post(':id/recommendations')
  add(@Param('id') id: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    const investigationId = parseId(id);
    return this.recommendations.add(req.auth, investigationId, parse(recommendationSchema, body));
  }

  @Patch(':id/recommendations/:recommendationId')
  update(@Param('id') id: string, @Param('recommendationId') recommendationId: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    const [investigationId, rid] = [parseId(id), parseId(recommendationId)];
    return this.recommendations.update(req.auth, investigationId, rid, parse(recommendationUpdateSchema, body));
  }

  @Delete(':id/recommendations/:recommendationId')
  remove(@Param('id') id: string, @Param('recommendationId') recommendationId: string, @Query() query: unknown, @Req() req: AuthedRequest) {
    const [investigationId, rid] = [parseId(id), parseId(recommendationId)];
    return this.recommendations.remove(req.auth, investigationId, rid, parse(revisionQuery, query).revision);
  }

  /** "Make an action": a manager, through the shared engine (source `investigation`). */
  @Post(':id/recommendations/:recommendationId/action')
  makeAction(@Param('id') id: string, @Param('recommendationId') recommendationId: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    requirePermission(req, 'investigations.manage');
    const [investigationId, rid] = [parseId(id), parseId(recommendationId)];
    return this.recommendations.makeAction(req.auth, investigationId, rid, parse(makeActionSchema, body));
  }
}
