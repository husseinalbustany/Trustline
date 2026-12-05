import { Body, Controller, ForbiddenException, Get, HttpCode, Param, Patch, Post, Put, Query, Req, UseGuards } from '@nestjs/common';
import { covers } from '../identity/scope.js';
import type { AuthContext } from '../identity/auth.service.js';
import { requireEverywhere, SessionGuard, type AuthedRequest } from '../identity/session.guard.js';
import { ForModule } from '../subscriptions/module.decorator.js';
import { parse, parseId } from '../training/input.js';
import { createSchema, endSchema, listQuery, responsibilitiesSchema, reviewSchema, updateSchema } from './input.js';
import { ProvidersService } from './providers.service.js';

/**
 * The third-party service provider register
 * (docs/specs/third-party-providers.md, PCI DSS 12.8), module `providers`.
 * `providers.view` reads it, `providers.manage` keeps it and reads it too
 * (security review 35, L2, as the web app does), both for the whole
 * organization; another client's provider is 404.
 */
/** Whether this person reads the whole register: `providers.view` or `providers.manage`, for the whole organization. */
/** Who reads the register: also the calendar's rule for providers (calendar contract). */
export const readsRegister = (auth: AuthContext) => covers(auth, 'providers.view', null) || covers(auth, 'providers.manage', null);

@Controller('providers')
@UseGuards(SessionGuard)
@ForModule('providers')
export class ProvidersController {
  constructor(private readonly providers: ProvidersService) {}

  @Get()
  list(@Query() query: unknown, @Req() req: AuthedRequest) {
    if (!readsRegister(req.auth)) throw new ForbiddenException({ code: 'missing_permission', permission: 'providers.view' });
    return this.providers.list(req.auth, parse(listQuery, query));
  }

  /** One provider: a reader of the register, or its owner, who is reminded of it (decision 6). */
  @Get(':id')
  get(@Param('id') id: string, @Req() req: AuthedRequest) {
    return this.providers.get(req.auth, parseId(id), readsRegister(req.auth));
  }

  @Post()
  create(@Body() body: unknown, @Req() req: AuthedRequest) {
    requireEverywhere(req, 'providers.manage');
    return this.providers.create(req.auth, parse(createSchema, body));
  }

  @Patch(':id')
  update(@Param('id') id: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    requireEverywhere(req, 'providers.manage');
    const providerId = parseId(id);
    return this.providers.update(req.auth, providerId, parse(updateSchema, body));
  }

  @Post(':id/end')
  @HttpCode(200)
  end(@Param('id') id: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    requireEverywhere(req, 'providers.manage');
    const providerId = parseId(id);
    return this.providers.end(req.auth, providerId, parse(endSchema, body));
  }

  @Put(':id/responsibilities')
  responsibilities(@Param('id') id: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    requireEverywhere(req, 'providers.manage');
    const providerId = parseId(id);
    const input = parse(responsibilitiesSchema, body);
    return this.providers.setResponsibilities(req.auth, providerId, { revision: input.revision, lines: input.lines.map((l) => ({ ...l, note: l.note ?? null })) });
  }

  @Post(':id/reviews')
  review(@Param('id') id: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    requireEverywhere(req, 'providers.manage');
    const providerId = parseId(id);
    const input = parse(reviewSchema, body);
    return this.providers.review(req.auth, providerId, { ...input, note: input.note ?? null });
  }
}
