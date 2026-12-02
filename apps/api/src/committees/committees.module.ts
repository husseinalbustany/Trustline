import { Module } from '@nestjs/common';
import { ActionsModule } from '../actions/actions.module.js';
import { ApprovalsModule } from '../approvals/approvals.module.js';
import { PoliciesModule } from '../policies/policies.module.js';
import { CommitteeCheck } from './committee-check.service.js';
import { CommitteesController } from './committees.controller.js';
import { CommitteesService } from './committees.service.js';
import { CommitteeMeetings } from './meetings.service.js';

/** Committees: meetings, minutes signed by the chair, actions arising (docs/specs/committees.md). */
@Module({
  imports: [ActionsModule, ApprovalsModule, PoliciesModule],
  controllers: [CommitteesController],
  providers: [CommitteesService, CommitteeMeetings, CommitteeCheck],
  exports: [CommitteeCheck, CommitteeMeetings],
})
export class CommitteesModule {}
