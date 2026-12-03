import { noCardNumber } from '../security/card-guard.js';
import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { z } from 'zod';
import {
  requireEverywhere,
  SessionGuard,
  type AuthedRequest,
} from '../identity/session.guard.js';
import { localizedText } from '../i18n/locales.js';
import { ForModule } from '../subscriptions/module.decorator.js';
import { JobRolesService } from './job-roles.service.js';

// No card number in an imported file (security review 34).
const csvText = z.string().min(1).max(100_000).refine(noCardNumber);
const importCheckSchema = z.strictObject({ csv: csvText });
const importSchema = z.strictObject({ csv: csvText, listHash: z.string().regex(/^[0-9a-f]{64}$/) });
const listSchema = z.strictObject({
  includeInactive: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
});

const createSchema = z.strictObject({
  // Lowercase; cannot be changed after creation.
  code: z.string().regex(/^[a-z][a-z0-9_]{1,39}$/),
  name: localizedText(200),
});

const updateSchema = z
  .strictObject({
    name: localizedText(200).optional(),
    active: z.boolean().optional(),
    revision: z.number().int().min(1),
  })
  .refine((v) => v.name !== undefined || v.active !== undefined);

/**
 * The client's job roles (docs/specs/training.md, "Job roles"). Core. Read
 * by anyone signed in, since the forms that give people job roles or set a
 * training requirement need them; those switched off, and every change,
 * only with `organization.manage` for the whole organization, as the
 * structure is.
 */
@Controller('job-roles')
@UseGuards(SessionGuard)
@ForModule('core')
export class JobRolesController {
  constructor(private readonly jobRoles: JobRolesService) {}

  @Get()
  list(@Query() query: unknown, @Req() req: AuthedRequest) {
    const parsed = listSchema.safeParse(query);
    if (!parsed.success) throw new BadRequestException();
    if (parsed.data.includeInactive) requireEverywhere(req, 'organization.manage');
    return this.jobRoles.list(req.auth, parsed.data.includeInactive);
  }

  @Post()
  create(@Body() body: unknown, @Req() req: AuthedRequest) {
    requireEverywhere(req, 'organization.manage');
    const parsed = createSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException();
    return this.jobRoles.create(req.auth, parsed.data);
  }

  /**
   * Who holds which job role, from a CSV (quality review 5, T9): checked
   * first, writing nothing, then imported, added to what people hold. For
   * those who manage users over the whole organization.
   */
  @Post('imports/check')
  @HttpCode(200)
  checkImport(@Body() body: unknown, @Req() req: AuthedRequest) {
    requireEverywhere(req, 'users.manage');
    const parsed = importCheckSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException();
    return this.jobRoles.checkImport(req.auth, parsed.data.csv);
  }

  @Post('imports')
  importHolders(@Body() body: unknown, @Req() req: AuthedRequest) {
    requireEverywhere(req, 'users.manage');
    const parsed = importSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException();
    return this.jobRoles.importHolders(req.auth, parsed.data);
  }

  @Patch(':id')
  update(@Param('id') id: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    requireEverywhere(req, 'organization.manage');
    const jobRoleId = z.uuid().safeParse(id);
    if (!jobRoleId.success) throw new NotFoundException();
    const parsed = updateSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException();
    return this.jobRoles.update(req.auth, jobRoleId.data, parsed.data);
  }
}
