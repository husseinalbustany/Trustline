import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { z } from 'zod';
import { requireEverywhere, requirePermission, SessionGuard, type AuthedRequest } from '../identity/session.guard.js';
import { ForModule } from '../subscriptions/module.decorator.js';
import {
  agreementQuerySchema,
  askSchema,
  dismissSchema,
  insightSettingsSchema,
  listQuerySchema,
  signAgreementSchema,
  useSchema,
} from './input.js';
import { InsightSettingsService } from './settings.service.js';
import { SuggestionsService } from './suggestions.service.js';

function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new BadRequestException();
  return parsed.data;
}

function parseId(id: string) {
  const parsed = z.uuid().safeParse(id);
  if (!parsed.success) throw new NotFoundException();
  return parsed.data;
}

/**
 * AI insights on incidents (docs/specs/ai-insights.md): the client's
 * settings and the medical option's agreement, and the suggestions on an
 * incident. Of the AI module. Offered to no client until Trustline's
 * staff clear insights (`PUT /platform/ai/insights-clearance`): until
 * then the foundation refuses every request as `ai_not_offered`
 * (`reason: "not_cleared"`).
 */
@Controller('ai/insights')
@UseGuards(SessionGuard)
@ForModule('ai_assistant')
export class InsightsController {
  constructor(
    private readonly settings: InsightSettingsService,
    private readonly suggestions: SuggestionsService,
  ) {}

  /** `settings.manage` for the whole organization. */
  @Get('settings')
  getSettings(@Req() req: AuthedRequest) {
    requireEverywhere(req, 'settings.manage');
    return this.settings.view(req.auth);
  }

  @Put('settings')
  putSettings(@Body() body: unknown, @Req() req: AuthedRequest) {
    requireEverywhere(req, 'settings.manage');
    return this.settings.update(req.auth, parse(insightSettingsSchema, body));
  }

  /** The agreement to read before signing: `ai.medical_agreement` for the whole organization. */
  @Get('medical-agreement')
  getAgreement(@Query() query: unknown, @Req() req: AuthedRequest) {
    requireEverywhere(req, 'ai.medical_agreement');
    return this.settings.agreement(req.auth, parse(agreementQuerySchema, query).locale);
  }

  @Post('medical-agreement')
  signAgreement(@Body() body: unknown, @Req() req: AuthedRequest) {
    requireEverywhere(req, 'ai.medical_agreement');
    return this.settings.sign(req.auth, parse(signAgreementSchema, body), req.ip ?? null);
  }

  /** Whoever may triage the incident. */
  @Get('incidents/:id/suggestions')
  list(@Param('id') id: string, @Query() query: unknown, @Req() req: AuthedRequest) {
    requirePermission(req, 'incidents.triage');
    const incidentId = parseId(id);
    const input = parse(listQuerySchema, query);
    return this.suggestions.list(req.auth, incidentId, input.causes ?? 'hidden', input.locale);
  }

  @Post('incidents/:id/suggestions')
  ask(@Param('id') id: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    requirePermission(req, 'incidents.triage');
    const incidentId = parseId(id);
    return this.suggestions.ask(req.auth, incidentId, parse(askSchema, body));
  }

  @Post('suggestions/:id/use')
  @HttpCode(200)
  use(@Param('id') id: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    requirePermission(req, 'incidents.triage');
    const suggestionId = parseId(id);
    return this.suggestions.use(req.auth, suggestionId, parse(useSchema, body));
  }

  @Post('suggestions/:id/dismiss')
  @HttpCode(200)
  dismiss(@Param('id') id: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    requirePermission(req, 'incidents.triage');
    const suggestionId = parseId(id);
    return this.suggestions.dismiss(req.auth, suggestionId, parse(dismissSchema, body));
  }
}
