import { Module } from '@nestjs/common';
import { IncidentsModule } from '../incidents/incidents.module.js';
import { MyWhatsAppController, WhatsAppSettingsController } from './account.controller.js';
import { WHATSAPP_API, whatsappApiFromEnvironment } from './cloud-api.js';
import { WhatsAppReportsController } from './reports.controller.js';
import { TRANSCRIPTION, transcriptionFromEnvironment } from './transcription.js';
import { WhatsAppWebhookController } from './webhook.controller.js';
import { WhatsAppWorker } from './whatsapp-worker.service.js';
import { WhatsAppService } from './whatsapp.service.js';

/**
 * Reporting an incident on WhatsApp, by text or voice note
 * (docs/specs/whatsapp-reporting.md): Meta's webhook, the worker that reads
 * what came in, the review screen that turns it into an incident, and a
 * member of staff's linked number.
 */
@Module({
  imports: [IncidentsModule],
  controllers: [WhatsAppWebhookController, WhatsAppReportsController, MyWhatsAppController, WhatsAppSettingsController],
  providers: [
    WhatsAppService,
    WhatsAppWorker,
    { provide: WHATSAPP_API, useFactory: () => whatsappApiFromEnvironment() },
    { provide: TRANSCRIPTION, useFactory: () => transcriptionFromEnvironment().provider },
  ],
  exports: [WhatsAppService, WhatsAppWorker, WHATSAPP_API, TRANSCRIPTION],
})
export class WhatsAppModule {}
