import { Controller, ForbiddenException, Get, HttpCode, Logger, NotFoundException, Post, Query, Req, Res, UnauthorizedException } from '@nestjs/common';
import type { Response } from 'express';
import { ForModule } from '../subscriptions/module.decorator.js';
import { signedByMeta, verifyTokenMatches, whatsappConfigured } from './keys.js';
import type { WithRawBody } from './webhook-body.js';
import { readWebhook } from './webhook-input.js';
import { WhatsAppService } from './whatsapp.service.js';

/**
 * Meta's WhatsApp Cloud API webhook (docs/specs/whatsapp-reporting.md,
 * "Webhook"). Open to the internet: no session guard. Meta proves itself
 * with the verify token when the webhook is set up, and with a signature of
 * the exact body (X-Hub-Signature-256, the app secret) on every post. A
 * post that is not signed is refused before anything in it is read. A
 * signed one is stored and answered at once; the worker does the rest, so
 * Meta never waits on a download, a transcript or the AI.
 *
 * Which hospital a message is for comes only from the number it was sent
 * to (its phone_number_id), never from anything the sender wrote.
 */
// Core: Meta's one address for every client's number, named in no
// hospital's URL, so it cannot answer as a hospital without incidents
// would. What a message may become is decided per client by the worker,
// which takes it only from a client with the incidents module.
@Controller('integrations/whatsapp')
@ForModule('core')
export class WhatsAppWebhookController {
  private readonly log = new Logger(WhatsAppWebhookController.name);

  constructor(private readonly whatsapp: WhatsAppService) {}

  /** Meta's check when the webhook's address is saved: echo the challenge if the token is ours. */
  @Get('webhook')
  verify(@Query() query: Record<string, unknown>, @Res() res: Response) {
    if (!whatsappConfigured()) throw new NotFoundException();
    const mode = query['hub.mode'];
    const token = query['hub.verify_token'];
    const challenge = query['hub.challenge'];
    if (mode !== 'subscribe' || typeof token !== 'string' || typeof challenge !== 'string' || !/^[0-9A-Za-z_-]{1,200}$/.test(challenge)) {
      throw new ForbiddenException();
    }
    if (!verifyTokenMatches(token)) throw new ForbiddenException();
    res.status(200).type('text/plain').send(challenge);
  }

  @Post('webhook')
  @HttpCode(200)
  async receive(@Req() req: WithRawBody) {
    if (!whatsappConfigured()) throw new NotFoundException();
    const raw = req.rawBody;
    const signature = req.headers['x-hub-signature-256'];
    if (!raw || !signedByMeta(raw, typeof signature === 'string' ? signature : undefined)) {
      throw new UnauthorizedException();
    }
    const read = readWebhook(req.body);
    // Signed by Meta but not a shape we read: acknowledged, so Meta does
    // not resend it for days, and logged without its content.
    if (!read) {
      this.log.warn('A signed WhatsApp webhook post had no messages or statuses we read.');
      return { received: true };
    }
    await this.whatsapp.receive(read.messages, read.statuses);
    return { received: true };
  }
}
