import {
  BadRequestException,
  Body,
  Controller,
  Put,
  Req,
  UseGuards,
} from '@nestjs/common';
import { z } from 'zod';
import { ForModule } from '../subscriptions/module.decorator.js';
import { HOSPITAL_LOOKS } from './auth.service.js';
import {
  requireEverywhere,
  SessionGuard,
  type AuthedRequest,
} from './session.guard.js';
import { TenantSettingsService } from './tenant-settings.service.js';

const lookSchema = z.strictObject({ look: z.enum(HOSPITAL_LOOKS) });

/**
 * How the hospital's screens look, for everyone in it
 * (docs/specs/hospital-looks.md). The look in force comes with the session
 * (`tenant.look` in /auth/me); this route changes it. It is a setting of the
 * hospital as a whole, so it needs `settings.manage` for the whole
 * organization. Part of the core: every client has it.
 */
@Controller('settings')
@UseGuards(SessionGuard)
@ForModule('core')
export class LookController {
  constructor(private readonly settings: TenantSettingsService) {}

  @Put('look')
  setLook(@Body() body: unknown, @Req() req: AuthedRequest) {
    requireEverywhere(req, 'settings.manage');
    const parsed = lookSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException();
    return this.settings.setLook(req.auth, parsed.data.look, req.ip ?? null);
  }
}
