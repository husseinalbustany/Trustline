import { Module } from '@nestjs/common';
import { JobRolesController } from './job-roles.controller.js';
import { JobRolesService } from './job-roles.service.js';
import { OrgUnitsController } from './org-units.controller.js';
import { OrgUnitsService } from './org-units.service.js';

/**
 * A hospital's structure: its facilities, departments and units; and its
 * job roles (docs/specs/training.md, "Job roles").
 */
@Module({
  controllers: [OrgUnitsController, JobRolesController],
  providers: [OrgUnitsService, JobRolesService],
  // For the areas that let someone pick a unit: users, role grants,
  // incidents; and for those that give people job roles or read them:
  // users, training.
  exports: [OrgUnitsService, JobRolesService],
})
export class OrganizationModule {}
