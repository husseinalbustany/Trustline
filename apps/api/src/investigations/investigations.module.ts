import { Module } from '@nestjs/common';
import { IncidentsModule } from '../incidents/incidents.module.js';
import { AnalysisController } from './analysis.controller.js';
import { AnalysisService } from './analysis.service.js';
import { InvestigationsController } from './investigations.controller.js';
import { InvestigationsService } from './investigations.service.js';

/**
 * Investigations and root cause analysis (docs/specs/investigations.md):
 * the `investigations` module, which needs the incidents module. It reads
 * incidents only through the incidents module's `LinkedIncidents`.
 */
@Module({
  imports: [IncidentsModule],
  controllers: [InvestigationsController, AnalysisController],
  providers: [InvestigationsService, AnalysisService],
  exports: [InvestigationsService],
})
export class InvestigationsModule {}
