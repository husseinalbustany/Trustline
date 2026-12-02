import { Module } from '@nestjs/common';
import { ActionsModule } from '../actions/actions.module.js';
import { ApprovalsModule } from '../approvals/approvals.module.js';
import { PoliciesModule } from '../policies/policies.module.js';
import { PacksController } from './packs/packs.controller.js';
import { PacksService } from './packs/packs.service.js';
import { MeasureSnapshotCheck } from './measure-snapshot.check.js';
import { ReportsController } from './reports.controller.js';
import { ReportsService } from './reports.service.js';
import { MeasureSnapshots } from './snapshots.service.js';

/** Reports and measures over time (docs/specs/reports-and-measures.md). */
@Module({
  imports: [ApprovalsModule, PoliciesModule, ActionsModule],
  controllers: [ReportsController, PacksController],
  providers: [MeasureSnapshots, MeasureSnapshotCheck, ReportsService, PacksService],
  exports: [MeasureSnapshotCheck, PacksService],
})
export class ReportsModule {}
