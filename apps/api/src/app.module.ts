import { Module } from '@nestjs/common';
import { AiModule } from './ai/ai.module.js';
import { AttachmentsModule } from './attachments/attachments.module.js';
import { AuditModule } from './audit/audit.module.js';
import { DatabaseModule } from './database/database.module.js';
import { DraftingModule } from './drafting/drafting.module.js';
import { EmailModule } from './email/email.module.js';
import { MailModule } from './email/mail.module.js';
import { HealthController } from './health/health.controller.js';
import { IdentityModule } from './identity/identity.module.js';
import { IncidentsModule } from './incidents/incidents.module.js';
import { WhatsAppModule } from './whatsapp/whatsapp.module.js';
import { InsightsModule } from './insights/insights.module.js';
import { AssistantModule } from './assistant/assistant.module.js';
import { OrganizationModule } from './organization/organization.module.js';
import { PlatformModule } from './platform/platform.module.js';
import { PoliciesModule } from './policies/policies.module.js';
import { CommitteesModule } from './committees/committees.module.js';
import { ProvidersModule } from './providers/providers.module.js';
import { ComplianceModule } from './compliance/compliance.module.js';
import { InventoryModule } from './inventory/inventory.module.js';
import { StarterModule } from './starter/starter.module.js';
import { EvidenceModule } from './evidence/evidence.module.js';
import { ReportsModule } from './reports/reports.module.js';
import { ExportsModule } from './exports/exports.module.js';
import { RisksModule } from './risks/risks.module.js';
import { ActionTrackerModule } from './tracker/tracker.module.js';
import { CalendarModule } from './calendar/calendar.module.js';
import { WaitingModule } from './waiting/waiting.module.js';
import { TrainingModule } from './training/training.module.js';
import { InvestigationsModule } from './investigations/investigations.module.js';
import { SubscriptionsModule } from './subscriptions/subscriptions.module.js';

@Module({
  imports: [
    DatabaseModule,
    SubscriptionsModule,
    IdentityModule,
    AttachmentsModule,
    MailModule,
    OrganizationModule,
    IncidentsModule,
    WhatsAppModule,
    PoliciesModule,
    RisksModule,
    ActionTrackerModule,
    CalendarModule,
    WaitingModule,
    TrainingModule,
    InvestigationsModule,
    EmailModule,
    PlatformModule,
    AuditModule,
    ReportsModule,
    CommitteesModule,
    ProvidersModule,
    ComplianceModule,
    InventoryModule,
    StarterModule,
    EvidenceModule,
    ExportsModule,
    AiModule,
    DraftingModule,
    InsightsModule,
    AssistantModule,
  ],
  controllers: [HealthController],
})
export class AppModule {}
