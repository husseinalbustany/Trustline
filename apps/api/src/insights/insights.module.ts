import { Module } from '@nestjs/common';
import { IncidentsModule } from '../incidents/incidents.module.js';
import { InsightsCheck } from './check.service.js';
import { InsightsController } from './insights.controller.js';
import { InsightSettingsService } from './settings.service.js';
import { SuggestionsService } from './suggestions.service.js';

/**
 * AI insights on incidents (docs/specs/ai-insights.md), on the AI
 * foundation (ai/), reading the incidents through the incidents area's own
 * service (IncidentAiSources).
 */
@Module({
  imports: [IncidentsModule],
  controllers: [InsightsController],
  providers: [InsightSettingsService, SuggestionsService, InsightsCheck],
  exports: [InsightSettingsService],
})
export class InsightsModule {}
