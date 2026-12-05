import { ActionAttachments } from './attachments.js';
import { Module } from '@nestjs/common';
import { ActionsModule } from '../actions/actions.module.js';
import { ComplianceModule } from '../compliance/compliance.module.js';
import { InvestigationsModule } from '../investigations/investigations.module.js';
import { PoliciesModule } from '../policies/policies.module.js';
import { ActionTrackerController, ActionWorkController } from './tracker.controller.js';
import { ActionTrackerService } from './tracker.service.js';

/**
 * The actions module (docs/specs/actions.md, "The actions module"): the
 * tracker across every source, on the shared engine, and standalone
 * actions. It reads what the risks and incidents modules let a person read
 * of their records, through their plain visibility rules.
 */
@Module({
  imports: [ActionsModule, InvestigationsModule, PoliciesModule, ComplianceModule],
  controllers: [ActionTrackerController, ActionWorkController],
  providers: [ActionAttachments, ActionTrackerService],
  exports: [ActionTrackerService],
})
export class ActionTrackerModule {}
