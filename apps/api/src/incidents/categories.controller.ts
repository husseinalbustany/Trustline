import { BadRequestException, Body, Controller, Get, NotFoundException, Param, Patch, Post, Put, Req, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { requireEverywhere, SessionGuard, type AuthedRequest } from '../identity/session.guard.js';
import { localizedText } from '../i18n/locales.js';
import { ForModule } from '../subscriptions/module.decorator.js';
import { IncidentCategoriesService } from './categories.service.js';

const createSchema = z.strictObject({
  // Lowercase; never changes after creation.
  code: z.string().regex(/^[a-z][a-z0-9_]{1,39}$/),
  name: localizedText(100),
});

const updateSchema = z
  .strictObject({
    name: localizedText(100).optional(),
    active: z.boolean().optional(),
    revision: z.number().int().min(1),
  })
  .refine((v) => v.name !== undefined || v.active !== undefined);

const orderSchema = z.strictObject({
  ids: z
    .array(z.uuid())
    .min(1)
    .max(500)
    .refine((ids) => new Set(ids).size === ids.length),
});

/**
 * The client's incident categories, as kept (quality review 8, decision
 * 7): for the hospital as a whole, so `settings.manage` for the whole
 * organization, as its other incident settings (settings.controller.ts).
 */
@Controller('settings/incident-categories')
@UseGuards(SessionGuard)
@ForModule('incidents')
export class IncidentCategorySettingsController {
  constructor(private readonly categories: IncidentCategoriesService) {}

  @Get()
  list(@Req() req: AuthedRequest) {
    requireEverywhere(req, 'settings.manage');
    return this.categories.list(req.auth);
  }

  @Post()
  create(@Body() body: unknown, @Req() req: AuthedRequest) {
    requireEverywhere(req, 'settings.manage');
    const parsed = createSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException();
    return this.categories.create(req.auth, parsed.data, req.ip ?? null);
  }

  /** The whole list in its new order. Declared before `:id`. */
  @Put('order')
  reorder(@Body() body: unknown, @Req() req: AuthedRequest) {
    requireEverywhere(req, 'settings.manage');
    const parsed = orderSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException();
    return this.categories.reorder(req.auth, parsed.data.ids, req.ip ?? null);
  }

  @Patch(':id')
  update(@Param('id') id: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    requireEverywhere(req, 'settings.manage');
    const categoryId = z.uuid().safeParse(id);
    if (!categoryId.success) throw new NotFoundException();
    const parsed = updateSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException();
    return this.categories.update(req.auth, categoryId.data, parsed.data, req.ip ?? null);
  }
}
