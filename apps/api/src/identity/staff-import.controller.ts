import { noCardNumber } from '../security/card-guard.js';
import { BadRequestException, Body, Controller, HttpCode, Post, Req, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { ForModule } from '../subscriptions/module.decorator.js';
import { requireEverywhere, SessionGuard, type AuthedRequest } from './session.guard.js';
import { StaffImportService } from './staff-import.service.js';

// About 100 kB, the request body's own limit (security review 30, L2).
// No card number in an imported file (security review 34).
const csvText = z.string().min(1).max(100_000).refine(noCardNumber);
const checkSchema = z.strictObject({ csv: csvText });
const importSchema = z.strictObject({
  csv: csvText,
  listHash: z.string().regex(/^[0-9a-f]{64}$/),
  // Email each person a first sign-in link once imported; otherwise none
  // is made, and each is given one from their page when wanted.
  sendInvites: z.boolean(),
});

/**
 * Staff from a CSV (the pilot set-up's staff list): checked first, then
 * imported, all or none. For those who manage users over the whole
 * organization, as the job-role import is.
 */
@Controller('staff-imports')
@UseGuards(SessionGuard)
@ForModule('core')
export class StaffImportController {
  constructor(private readonly staff: StaffImportService) {}

  @Post('check')
  @HttpCode(200)
  check(@Body() body: unknown, @Req() req: AuthedRequest) {
    requireEverywhere(req, 'users.manage');
    const parsed = checkSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException();
    return this.staff.check(req.auth, parsed.data.csv);
  }

  @Post()
  import(@Body() body: unknown, @Req() req: AuthedRequest) {
    requireEverywhere(req, 'users.manage');
    const parsed = importSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException();
    return this.staff.import(req.auth, parsed.data);
  }
}
