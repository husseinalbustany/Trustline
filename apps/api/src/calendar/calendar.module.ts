import { Module } from '@nestjs/common';
import { ComplianceModule } from '../compliance/compliance.module.js';
import { ActionTrackerModule } from '../tracker/tracker.module.js';
import { CalendarController } from './calendar.controller.js';
import { CalendarService } from './calendar.service.js';

/** The calendar (calendar contract): dates across modules, by each module's own read rule. */
@Module({
  imports: [ComplianceModule, ActionTrackerModule],
  controllers: [CalendarController],
  providers: [CalendarService],
})
export class CalendarModule {}
