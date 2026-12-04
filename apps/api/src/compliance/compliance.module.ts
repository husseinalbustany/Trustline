import { Module } from '@nestjs/common';
import { ActionsModule } from '../actions/actions.module.js';
import { ApprovalsModule } from '../approvals/approvals.module.js';
import { ControlCheckAttachments } from './attachments.js';
import { CheckActionsService } from './check-actions.service.js';
import { ComplianceCheck } from './compliance-check.service.js';
import { ComplianceController } from './compliance.controller.js';
import { ComplianceService } from './compliance.service.js';

/** The compliance calendar (docs/specs/compliance-calendar.md): recurring control checks with an independent reviewer. */
@Module({
  imports: [ApprovalsModule, ActionsModule],
  controllers: [ComplianceController],
  providers: [ComplianceService, ComplianceCheck, ControlCheckAttachments, CheckActionsService],
  exports: [ComplianceService, ComplianceCheck],
})
export class ComplianceModule {}
