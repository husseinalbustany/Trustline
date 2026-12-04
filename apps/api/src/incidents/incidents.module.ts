import { IncidentAttachments } from './attachments.js';
import { Module } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { CardNumberGuard } from '../security/card-number-guard.interceptor.js';
import { ActionsModule } from '../actions/actions.module.js';
import { PoliciesModule } from '../policies/policies.module.js';
import { ApprovalsModule } from '../approvals/approvals.module.js';
import { IncidentActionsController } from './incident-actions.controller.js';
import { IncidentActionsService } from './incident-actions.service.js';
import { OrganizationModule } from '../organization/organization.module.js';
import { IncidentAiSources } from './ai-sources.service.js';
import { ClosureGuards, IncidentInvestigations } from './closure-guards.js';
import { DeadlineCheck } from './deadline-check.service.js';
import {
  IncidentCategoriesController,
  IncidentsController,
} from './incidents.controller.js';
import { IncidentRecords } from './records.service.js';
import { IncidentsService } from './incidents.service.js';
import { LinkedIncidents } from './linked-incidents.js';
import { NotificationsController } from './notifications.controller.js';
import { NotificationsService } from './notifications.service.js';
import { Notifier } from './notifier.js';
import { PublicLimits } from './public-limits.js';
import { PublicReportingController } from './public.controller.js';
import { ResponseRulesService } from './response-rules.service.js';
import { IncidentSettingsController } from './settings.controller.js';
import { IncidentCategorySettingsController } from './categories.controller.js';
import { IncidentCategoriesService } from './categories.service.js';
import { NoticeCheck } from './notice-check.service.js';
import { IncidentNoticeSettingsController, IncidentNoticesController } from './notices.controller.js';
import { IncidentNotices } from './notices.service.js';

/**
 * Reporting an incident, triaging it, and following it to its close; its
 * deadlines, and the notifications about all of it.
 */
@Module({
  // The approval engine, for whether a notification's document can be
  // opened by its reader.
  imports: [ApprovalsModule, OrganizationModule, ActionsModule, PoliciesModule],
  controllers: [
    IncidentActionsController,
    IncidentCategoriesController,
    IncidentsController,
    IncidentSettingsController,
    IncidentCategorySettingsController,
    IncidentNoticesController,
    IncidentNoticeSettingsController,
    NotificationsController,
    PublicReportingController,
  ],
  providers: [IncidentAttachments, 
    // No cardholder data (industry profiles, decision 10): incidents and actions, signed in or not.
    { provide: APP_INTERCEPTOR, useClass: CardNumberGuard },
    IncidentCategoriesService,
    ClosureGuards,
    IncidentInvestigations,
    DeadlineCheck,
    IncidentAiSources,
    IncidentActionsService,
    IncidentsService,
    IncidentRecords,
    IncidentNotices,
    NoticeCheck,
    LinkedIncidents,
    NotificationsService,
    Notifier,
    PublicLimits,
    ResponseRulesService,
  ],
  // For the email digest: what is assigned to a person, as their screens
  // show it.
  // For other modules: what they may show of an incident they link to.
  // And for the AI assistant (insights/, assistant/): what it may read of
  // an incident.
  // And the guards that may stop a closure (closure-guards.ts).
  exports: [NoticeCheck, IncidentsService, LinkedIncidents, IncidentAiSources, ClosureGuards, IncidentInvestigations],
})
export class IncidentsModule {}
