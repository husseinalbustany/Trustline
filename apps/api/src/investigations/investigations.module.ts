import { InvestigationAttachments } from './attachments.js';
import { Module } from '@nestjs/common';
import { ActionsModule } from '../actions/actions.module.js';
import { ApprovalsModule } from '../approvals/approvals.module.js';
import { IncidentsModule } from '../incidents/incidents.module.js';
import { PoliciesModule } from '../policies/policies.module.js';
import { AnalysisController } from './analysis.controller.js';
import { AnalysisService } from './analysis.service.js';
import { InvestigationCheck } from './investigation-check.service.js';
import { InvestigationsController } from './investigations.controller.js';
import { LinkCandidatesController } from './link-candidates.controller.js';
import { InvestigationsService } from './investigations.service.js';
import { InvestigationNotifier } from './notifier.js';
import { RecommendationsController } from './recommendations.controller.js';
import { RecommendationsService } from './recommendations.service.js';
import { ReportController } from './report.controller.js';
import { ReportService } from './report.service.js';

/**
 * Investigations and root cause analysis (docs/specs/investigations.md):
 * the `investigations` module, which needs the incidents module. It reads
 * incidents only through the incidents module's `LinkedIncidents`, stops a
 * sentinel event's closure through its `ClosureGuards`, makes actions only
 * through the shared actions engine (source `investigation`), and takes
 * its reports through the shared approval engine and signatures. The PDF
 * renderer is the policies module's.
 */
@Module({
  imports: [IncidentsModule, ActionsModule, ApprovalsModule, PoliciesModule],
  // The report's routes before the investigation's own, whose `:id` would otherwise take `settings`.
  controllers: [ReportController, InvestigationsController, AnalysisController, RecommendationsController, LinkCandidatesController],
  providers: [InvestigationAttachments, InvestigationsService, AnalysisService, RecommendationsService, ReportService, InvestigationNotifier, InvestigationCheck],
  // For other modules: who reads an investigation (`readsInvestigation`), and the check, started by main.ts.
  exports: [InvestigationsService, InvestigationCheck, ReportService],
})
export class InvestigationsModule {}
