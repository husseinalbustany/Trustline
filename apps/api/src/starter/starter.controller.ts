import { Body, Controller, Get, HttpCode, Post, Req, UseGuards } from '@nestjs/common';
import { SessionGuard, type AuthedRequest } from '../identity/session.guard.js';
import { ForModule } from '../subscriptions/module.decorator.js';
import { parse } from '../training/input.js';
import { loadSchema, StarterService } from './starter.service.js';

/**
 * Starter content (docs/specs/starter-content.md): what the client's
 * industry profile offers, and loading some of it. Each kind is for whoever
 * manages its module for the whole organization (`risks.manage`,
 * `policies.manage`, `training.manage`) with the module on; the service
 * checks it, since one page serves the three.
 */
@Controller('starter')
@UseGuards(SessionGuard)
// Core: one page serves three modules, so each kind's module is checked with its permission.
@ForModule('core')
export class StarterController {
  constructor(private readonly starter: StarterService) {}

  @Get()
  list(@Req() req: AuthedRequest) {
    return this.starter.list(req.auth);
  }

  @Post('risks')
  @HttpCode(200)
  risks(@Body() body: unknown, @Req() req: AuthedRequest) {
    return this.starter.load(req.auth, 'risk', parse(loadSchema, body).keys, null);
  }

  @Post('documents')
  @HttpCode(200)
  documents(@Body() body: unknown, @Req() req: AuthedRequest) {
    const input = parse(loadSchema, body);
    return this.starter.load(req.auth, 'document', input.keys, input.unitId ?? null);
  }

  @Post('courses')
  @HttpCode(200)
  courses(@Body() body: unknown, @Req() req: AuthedRequest) {
    return this.starter.load(req.auth, 'course', parse(loadSchema, body).keys, null);
  }
}
