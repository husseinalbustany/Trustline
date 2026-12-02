import { Controller, Get, Req, UseGuards } from '@nestjs/common';
import { SessionGuard, type AuthedRequest } from '../identity/session.guard.js';
import { ForModule } from '../subscriptions/module.decorator.js';
import { WaitingService } from './waiting.service.js';

/**
 * What waits on the signed-in person, for the sidebar's counts. About the
 * person themselves, as `/auth/me` is: no permission is needed, and each
 * count follows the rules of the area that owns it.
 */
@Controller('me')
@UseGuards(SessionGuard)
@ForModule('core')
export class WaitingController {
  constructor(private readonly waiting: WaitingService) {}

  @Get('waiting')
  of(@Req() req: AuthedRequest) {
    return this.waiting.of(req.auth);
  }
}
