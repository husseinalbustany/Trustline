import { Module } from '@nestjs/common';
import { DraftingModule } from '../drafting/drafting.module.js';
import { IncidentsModule } from '../incidents/incidents.module.js';
import { InsightsModule } from '../insights/insights.module.js';
import { RisksModule } from '../risks/risks.module.js';
import { AssistantCheck } from './assistant-check.service.js';
import { AssistantController } from './assistant.controller.js';
import { AssistantService } from './assistant.service.js';

/**
 * The chat assistant (docs/specs/ai-conversational-assistant.md), on the AI
 * foundation (ai/). It reads incidents through the incidents area's
 * service, documents and drafts through the drafting area's, and the
 * medical option through the insights area's; it acts only through the
 * same services as the screens.
 */
@Module({
  imports: [IncidentsModule, DraftingModule, InsightsModule, RisksModule],
  controllers: [AssistantController],
  providers: [AssistantService, AssistantCheck],
})
export class AssistantModule {}
