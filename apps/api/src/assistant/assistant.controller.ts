import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Post,
  Put,
  Req,
  UseGuards,
} from '@nestjs/common';
import { z } from 'zod';
import { text } from '../i18n/text.js';
import { requireEverywhere, requirePermission, SessionGuard, type AuthedRequest } from '../identity/session.guard.js';
import { ForModule, OpenWhileSuspended } from '../subscriptions/module.decorator.js';
import { AssistantService } from './assistant.service.js';
import { assistantSettingsSchema, saySchema, startSchema } from './input.js';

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
 * The chat assistant (docs/specs/ai-conversational-assistant.md). Of the
 * AI module. Offered to no client until Trustline's staff clear it, with
 * insights (`PUT /platform/ai/insights-clearance`): until then every
 * message is refused as `ai_not_offered` (`reason: "not_cleared"`).
 */

/** A comment's text, within the limit of an incident comment written by hand. */
const COMMENT_BODY = text(1, 2000);

@Controller('ai/assistant')
@UseGuards(SessionGuard)
@ForModule('ai_assistant')
export class AssistantController {
  constructor(private readonly assistant: AssistantService) {}

  /** `settings.manage` for the whole organization. */
  @Get('settings')
  getSettings(@Req() req: AuthedRequest) {
    requireEverywhere(req, 'settings.manage');
    return this.assistant.settings(req.auth);
  }

  @Put('settings')
  putSettings(@Body() body: unknown, @Req() req: AuthedRequest) {
    requireEverywhere(req, 'settings.manage');
    return this.assistant.updateSettings(req.auth, parse(assistantSettingsSchema, body));
  }

  /** The rest: `assistant.use`, each person their own conversations. */
  @Get('conversations')
  list(@Req() req: AuthedRequest) {
    requirePermission(req, 'assistant.use');
    return this.assistant.list(req.auth);
  }

  @Post('conversations')
  start(@Body() body: unknown, @Req() req: AuthedRequest) {
    requirePermission(req, 'assistant.use');
    const input = parse(startSchema, body);
    return this.assistant.say(req.auth, null, input.message, input.locale);
  }

  @Get('conversations/:id')
  get(@Param('id') id: string, @Req() req: AuthedRequest) {
    requirePermission(req, 'assistant.use');
    return this.assistant.get(req.auth, parseId(id));
  }

  @Post('conversations/:id/messages')
  @HttpCode(200)
  say(@Param('id') id: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    requirePermission(req, 'assistant.use');
    const conversationId = parseId(id);
    return this.assistant.say(req.auth, conversationId, parse(saySchema, body).message);
  }

  // A person can always remove what they said, and not go on with a
  // proposal, the subscription suspended or not (security review 22, L5).
  @Delete('conversations/:id')
  @OpenWhileSuspended()
  @HttpCode(204)
  async remove(@Param('id') id: string, @Req() req: AuthedRequest) {
    requirePermission(req, 'assistant.use');
    await this.assistant.remove(req.auth, parseId(id));
  }

  @Post('actions/:id/confirm')
  @HttpCode(200)
  confirm(@Param('id') id: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    requirePermission(req, 'assistant.use');
    const actionId = parseId(id);
    // For a comment, who may read it: the person's choice, internal unless they say (security review 22, M4).
    // And its text, as the person edited it before confirming (quality review 4, A1).
    const input = parse(
      z.strictObject({ visibility: z.enum(['everyone', 'internal']).optional(), body: COMMENT_BODY.optional() }),
      body ?? {},
    );
    return this.assistant.confirm(req.auth, actionId, input);
  }

  @Post('actions/:id/cancel')
  @OpenWhileSuspended()
  @HttpCode(200)
  cancel(@Param('id') id: string, @Body() body: unknown, @Req() req: AuthedRequest) {
    requirePermission(req, 'assistant.use');
    const actionId = parseId(id);
    parse(z.strictObject({}), body ?? {});
    return this.assistant.cancel(req.auth, actionId);
  }
}
