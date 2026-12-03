import { Body, Controller, Get, HttpCode, Param, Patch, Post, Put, Query, Req, UseGuards } from '@nestjs/common';
import { covers } from '../identity/scope.js';
import { requireEverywhere, SessionGuard, type AuthedRequest } from '../identity/session.guard.js';
import { ForModule } from '../subscriptions/module.decorator.js';
import { parse, parseId } from '../training/input.js';
import { createSchema, endSchema, listQuery, responsibilitiesSchema, reviewSchema, updateSchema } from './input.js';
import { ProvidersService } from './providers.service.js';

/**
 * The third-party service provider register
 * (docs/specs/third-party-providers.md, PCI DSS 12.8), module `providers`.
 * `providers.view` reads it, `providers.manage` keeps it, both for the
 * whole organization; another client's provider is 404.
 */
@Controller('providers')
@UseGuards(SessionGuard)
@ForModule('providers')
export class ProvidersController {
  constructor(private readonly providers: ProvidersService) {}

  @Get()
  list(@Query() query: unknown, @Req() req: AuthedRequest) {
    requireEverywhere(req, 'providers.view');
    return this.providers.list(req.auth, parse(listQuery, query));
  }

  /** One provider: `providers.view`, or its owner, who is reminded of it (decision 6). */
  @Get(':id')
  get(@Param('id') id: string, @Req() req: AuthedRequest) {
    return this.providers.get(req.auth, parseId(id), covers(req.auth, 'providers.view', null));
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
