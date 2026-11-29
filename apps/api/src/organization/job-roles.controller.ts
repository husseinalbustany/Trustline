import {
  BadRequestException,
  Body,
  Controller,
  Get,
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
