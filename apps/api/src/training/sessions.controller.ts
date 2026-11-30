import { Controller, Get, NotFoundException, Param, Req, UseGuards } from '@nestjs/common';
import { SessionGuard, type AuthedRequest } from '../identity/session.guard.js';
import { ForModule } from '../subscriptions/module.decorator.js';
import { TrainingCertificatesService } from './certificates.service.js';
import { parseId } from './input.js';

/** A certificate number as it is printed. */
const CERTIFICATE_NUMBER = /^CRT-\d{4}-\d{5,}$/;

/**
 * Training sessions, signed attendance and certificates
 * (docs/specs/training.md, steps 4 to 6), beside the routes of
 * `training.controller.ts`. Each route checks its permission or the
 * caller's place (the person, a trainer, a manager of the unit) in its
 * service, through `training/visibility.ts`.
 */
@Controller('training')
@UseGuards(SessionGuard)
@ForModule('training')
export class TrainingSessionsController {
  constructor(private readonly certificates: TrainingCertificatesService) {}

  /** What a record's certificate says, for the PDF: the person and readers of their training. */
  @Get('records/:id/certificate-data')
  certificateData(@Param('id') id: string, @Req() req: AuthedRequest) {
    return this.certificates.certificate(req.auth, parseId(id));
  }

  /** A certificate checked by its number (its QR code opens this). */
  @Get('certificates/:number')
  verify(@Param('number') number: string, @Req() req: AuthedRequest) {
    if (!CERTIFICATE_NUMBER.test(number)) throw new NotFoundException();
    return this.certificates.verify(req.auth, number);
  }
}
