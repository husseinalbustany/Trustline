import { AttachmentsService } from './attachments/attachments.service.js';
import './env.js';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';
import { API_PREFIX, listen, setupApp } from './app.setup.js';
import { AuditKeys, SIGNING_KEY_VARIABLE } from './audit/audit-keys.js';
import { RedactionKeys, redactionKeysBootProblem } from './audit/redaction-keys.js';
import { ActionCheck } from './actions/action-check.service.js';
import { AuditChainCheck } from './audit/chain-check.service.js';
import { EmailWorker } from './email/email-worker.service.js';
import { DeadlineCheck } from './incidents/deadline-check.service.js';
import { PolicyCheck } from './policies/policy-check.service.js';
import { MeasureSnapshotCheck } from './reports/measure-snapshot.check.js';
import { EXPORT_SIGNING_KEY_VARIABLE, ExportKeys } from './exports/export-keys.js';
import { ExportWorker } from './exports/export-worker.service.js';
import { InsightsCheck } from './insights/check.service.js';
import { AssistantCheck } from './assistant/assistant-check.service.js';
import { ContractNotices } from './exports/contract-notices.check.js';
import { PdfRenderer } from './policies/pdf/renderer.js';
import { ExportStorage, STORAGE_DIR_VARIABLE, STORAGE_KEY_VARIABLE } from './exports/storage.js';
import { twoFactorBootProblem } from './security/totp.js';
import { twoFactorEnforcementWarning } from './identity/two-factor.service.js';
import { RiskCheck } from './risks/risk-check.service.js';
import { ProviderCheck } from './providers/provider-check.service.js';
import { NoticeCheck } from './incidents/notice-check.service.js';
import { ComplianceCheck } from './compliance/compliance-check.service.js';
import { InventoryCheck } from './inventory/inventory-check.service.js';
import { TrainingCheck } from './training/training-check.service.js';
import { CommitteeCheck } from './committees/committee-check.service.js';
import { InvestigationCheck } from './investigations/investigation-check.service.js';

import { WhatsAppWorker } from './whatsapp/whatsapp-worker.service.js';
import { whatsappBootProblem } from './whatsapp/keys.js';
import { transcriptionFromEnvironment } from './whatsapp/transcription.js';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  // In production, the audit trail's checkpoints are signed or the API
  // does not start (security review 12, L5): the variable's name, never a
  // value.
  if (process.env.NODE_ENV === 'production' && !app.get(AuditKeys, { strict: false }).signer) {
    throw new Error(`${SIGNING_KEY_VARIABLE} must hold a valid Ed25519 private key in production`);
  }
  // So too a full data export's manifest, and its archive's encryption
  // (docs/specs/data-export.md): the variables' names, never a value.
  // The redaction register's keys (security review 43, S2): every problem
  // logged; in production, none, and never the private key in this process.
  const redactionKeys = app.get(RedactionKeys, { strict: false });
  for (const problem of redactionKeys.problems) new Logger('RedactionKeys').warn(problem);
  const redactionProblem = redactionKeysBootProblem(redactionKeys);
  if (redactionProblem) throw new Error(redactionProblem);
  if (process.env.NODE_ENV === 'production' && !app.get(ExportKeys, { strict: false }).signer) {
    throw new Error(`${EXPORT_SIGNING_KEY_VARIABLE} must hold a valid Ed25519 private key in production`);
  }
  // Two-factor sign-in's key (security review 46, S6): without it every
  // administrator would be answered 503 at sign-in.
  const twoFactorProblem = twoFactorBootProblem();
  if (twoFactorProblem) throw new Error(twoFactorProblem);
  // Said once when the requirement is switched off (security review 46, C7).
  const twoFactorWarning = twoFactorEnforcementWarning();
  if (twoFactorWarning) Logger.warn(twoFactorWarning, 'Bootstrap');
  // Attachments' store, and its malware scan mode (docs/specs/attachments.md).
  const attachmentProblem = app.get(AttachmentsService, { strict: false }).problem;
  if (process.env.NODE_ENV === 'production' && attachmentProblem) throw new Error(attachmentProblem);
  if (attachmentProblem) Logger.warn(`Attachments: ${attachmentProblem}`, 'Bootstrap');
  if (process.env.NODE_ENV === 'production' && app.get(ExportStorage, { strict: false }).problem) {
    throw new Error(`${STORAGE_KEY_VARIABLE} must hold 32 bytes in base64 in production`);
  }
  // Where archives wait, named, never the system's temporary directory;
  // and the export key never the audit key (security review 19, L5).
  if (process.env.NODE_ENV === 'production' && !process.env[STORAGE_DIR_VARIABLE]?.trim()) {
    throw new Error(`${STORAGE_DIR_VARIABLE} must be set in production`);
  }
  const auditKeyId = app.get(AuditKeys, { strict: false }).signer?.keyId;
  if (auditKeyId && auditKeyId === app.get(ExportKeys, { strict: false }).signer?.keyId) {
    throw new Error(`${EXPORT_SIGNING_KEY_VARIABLE} must not be the key of ${SIGNING_KEY_VARIABLE}`);
  }
  // WhatsApp reporting (docs/specs/whatsapp-reporting.md): set up whole or
  // not at all, and a transcription provider that can be used.
  const whatsappProblem = whatsappBootProblem();
  const transcriptionProblem = transcriptionFromEnvironment().problem;
  for (const problem of [whatsappProblem, transcriptionProblem]) {
    if (!problem) continue;
    if (process.env.NODE_ENV === 'production') throw new Error(problem);
    Logger.warn(`WhatsApp: ${problem}`, 'Bootstrap');
  }
  // The prefix, so that what is matched by path is matched whole.
  setupApp(app, { prefix: `/${API_PREFIX}` });
  // Versioned so web and mobile clients on an older release keep working.
  app.setGlobalPrefix(API_PREFIX);
  app.enableShutdownHooks();
  // On this machine only, unless API_HOST says otherwise; and said in the
  // log, with how far the forwarding header is trusted: see app.setup.ts.
  await listen(app);
  // The check behind the "due soon" and "overdue" notifications, every five
  // minutes. Started here and nowhere else, so nothing that merely builds
  // the application (a test, a script) runs it. Safe in every API process
  // at once; it stops with the application.
  app.get(DeadlineCheck, { strict: false }).start();
  // The daily check of the policies module (scheduled publishing, review
  // and acknowledgement reminders), every fifteen minutes, with the same
  // safety for several processes.
  app.get(PolicyCheck, { strict: false }).start();
  // The risk check (review reminders, the weekly email to managers) and the
  // shared actions engine's reminders, every fifteen minutes each, with the
  // same safety for several processes.
  app.get(RiskCheck, { strict: false }).start();
  app.get(ActionCheck, { strict: false }).start();
  app.get(TrainingCheck, { strict: false }).start();
  // Third-party providers: AOC expiry and yearly review reminders, hourly.
  app.get(ProviderCheck, { strict: false }).start();
  app.get(ComplianceCheck, { strict: false }).start();
  app.get(InventoryCheck, { strict: false }).start();
  // External notifications of incidents past their due time (PCI DSS 12.10.1).
  app.get(NoticeCheck, { strict: false }).start();
  // The day before a committee meeting, its members (docs/specs/committees.md).
  app.get(CommitteeCheck, { strict: false }).start();
  // Investigations: deadline reminders and the weekly count to managers.
  app.get(InvestigationCheck, { strict: false }).start();
  // Email (docs/specs/email.md): sends the queue every 30 seconds, and
  // queues each organization's daily digest. Says once how mail is sent, or
  // that it is not configured and kept in the outbox. Safe in every process.
  app.get(EmailWorker, { strict: false }).start();
  // The daily check of each client's audit chain, from 02:00 on its clock
  // (docs/specs/audit-trail.md), every fifteen minutes, safe in every
  // process. Says once if checkpoints cannot be signed, naming the
  // variable, never its value.
  app.get(AuditChainCheck, { strict: false }).start();
  // The month-end snapshots of the measures, from midnight on the first of
  // each month on the client's clock (docs/specs/reports-and-measures.md),
  // every fifteen minutes, safe in every process.
  app.get(MeasureSnapshotCheck, { strict: false }).start();
  // Full data exports (docs/specs/data-export.md): makes the approved ones,
  // lapses and expires the others, every 30 seconds. Safe in every process.
  app.get(ExportWorker, { strict: false }).start();
  // AI insights on incidents (docs/specs/ai-insights.md): the triage
  // suggestions of the clients that opted in to running them on arrival or
  // daily, every five minutes. Safe in every process: a report is claimed
  // once per kind.
  app.get(InsightsCheck, { strict: false }).start();
  // The chat assistant's conversations past each client's retention period
  // (docs/specs/ai-conversational-assistant.md), every hour. Safe in every
  // process.
  app.get(AssistantCheck, { strict: false }).start();
  // WhatsApp reports (docs/specs/whatsapp-reporting.md): voice notes
  // fetched and transcribed, reports read by the AI once the sender goes
  // quiet, answers sent, and what is past its time removed, every 15
  // seconds. Safe in every process: each row is claimed once.
  app.get(WhatsAppWorker, { strict: false }).start();
  // The notices 90, 30 and 7 days before a contract ends, every hour.
  app.get(ContractNotices, { strict: false }).start();
  // What the PDFs lack here, said once (docs/specs/document-pdf.md).
  app.get(PdfRenderer, { strict: false }).warn();
}
await bootstrap();
