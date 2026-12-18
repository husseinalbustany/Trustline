import { BadRequestException, Body, Controller, Delete, Get, HttpCode, Post, Put, Req, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { requireEverywhere, SessionGuard, type AuthedRequest } from '../identity/session.guard.js';
import { ForModule } from '../subscriptions/module.decorator.js';
import { WhatsAppService } from './whatsapp.service.js';

const settingsSchema = z.strictObject({ anonymousAllowed: z.boolean() });

/**
 * A member of staff's own WhatsApp number: linked by sending a one-time
 * code from it, so that what they report on WhatsApp is reported as them.
 * Anyone signed in may link their own number; nobody can link another's.
 */
@Controller('me/whatsapp')
@UseGuards(SessionGuard)
@ForModule('incidents')
export class MyWhatsAppController {
  constructor(private readonly whatsapp: WhatsAppService) {}

  @Get()
  mine(@Req() req: AuthedRequest) {
    return this.whatsapp.mine(req.auth);
  }

  @Post('link-code')
  @HttpCode(200)
  linkCode(@Req() req: AuthedRequest) {
    return this.whatsapp.newLinkCode(req.auth);
  }

  @Delete()
  unlink(@Req() req: AuthedRequest) {
    return this.whatsapp.unlink(req.auth);
  }
}

/** Whether anonymous WhatsApp reports are taken: for the hospital as a whole. */
@Controller('settings/whatsapp')
@UseGuards(SessionGuard)
@ForModule('incidents')
export class WhatsAppSettingsController {
  constructor(private readonly whatsapp: WhatsAppService) {}

  @Get()
  get(@Req() req: AuthedRequest) {
    requireEverywhere(req, 'settings.manage');
    return this.whatsapp.settings(req.auth);
  }

  @Put()
  set(@Body() body: unknown, @Req() req: AuthedRequest) {
    requireEverywhere(req, 'settings.manage');
    const parsed = settingsSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException();
    return this.whatsapp.updateSettings(req.auth, parsed.data);
  }
}
