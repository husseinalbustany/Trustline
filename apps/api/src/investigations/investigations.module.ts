import { Module } from '@nestjs/common';
import { ActionsModule } from '../actions/actions.module.js';
import { IncidentsModule } from '../incidents/incidents.module.js';
import { AnalysisController } from './analysis.controller.js';
import { AnalysisService } from './analysis.service.js';
import { InvestigationsController } from './investigations.controller.js';
import { InvestigationsService } from './investigations.service.js';
import { RecommendationsController } from './recommendations.controller.js';
import { RecommendationsService } from './recommendations.service.js';

/**
 * Investigations and root cause analysis (docs/specs/investigations.md):
 * the `investigations` module, which needs the incidents module. It reads
 * incidents only through the incidents module's `LinkedIncidents`, and makes
 * actions only through the shared actions engine (source `investigation`).
 */
@Module({
  imports: [IncidentsModule, ActionsModule],
  controllers: [InvestigationsController, AnalysisController, RecommendationsController],
  providers: [InvestigationsService, AnalysisService, RecommendationsService],
  exports: [InvestigationsService],
})
export class InvestigationsModule {}
