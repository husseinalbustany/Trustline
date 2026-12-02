import { Module } from '@nestjs/common';
import { CommitteesModule } from '../committees/committees.module.js';
import { InvestigationsModule } from '../investigations/investigations.module.js';
import { PoliciesModule } from '../policies/policies.module.js';
import { ReportsModule } from '../reports/reports.module.js';
import { RisksModule } from '../risks/risks.module.js';
import { ActionTrackerModule } from '../tracker/tracker.module.js';
import { TrainingModule } from '../training/training.module.js';
import { WaitingController } from './waiting.controller.js';
import { WaitingService } from './waiting.service.js';

/**
 * The sidebar's counts (`GET /me/waiting`): what waits on the signed-in
 * person, asked of the areas that own each count. Imported by no area.
 */
@Module({
  imports: [ActionTrackerModule, PoliciesModule, RisksModule, TrainingModule, InvestigationsModule, CommitteesModule, ReportsModule],
  controllers: [WaitingController],
  providers: [WaitingService],
})
export class WaitingModule {}
