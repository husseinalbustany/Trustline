import { Module } from '@nestjs/common';
import { PoliciesModule } from '../policies/policies.module.js';
import { RisksModule } from '../risks/risks.module.js';
import { TrainingModule } from '../training/training.module.js';
import { StarterController } from './starter.controller.js';
import { StarterService } from './starter.service.js';

/** Starter content (docs/specs/starter-content.md): each item is made by its own module's service. */
@Module({
  imports: [RisksModule, PoliciesModule, TrainingModule],
  controllers: [StarterController],
  providers: [StarterService],
})
export class StarterModule {}
