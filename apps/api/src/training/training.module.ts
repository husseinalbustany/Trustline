import { Module } from '@nestjs/common';
import { ApprovalsModule } from '../approvals/approvals.module.js';
import { OrganizationModule } from '../organization/organization.module.js';
import { PoliciesModule } from '../policies/policies.module.js';
import { TrainingAssignmentsService } from './assignments.service.js';
import { TrainingCertificates } from './certificate/certificate.service.js';
import { TrainingFiles } from './file/file.service.js';
import { AttendanceSheets } from './sheet/sheet.js';
import { TrainingCatalogueService } from './catalogue.service.js';
import { TrainingRecordsService } from './records.service.js';
import { TrainingCheck } from './training-check.service.js';
import { TrainingController } from './training.controller.js';
import { TrainingCertificatesService } from './certificates.service.js';
import { TrainingSessionsController } from './sessions.controller.js';
import { TrainingSessionsService } from './sessions.service.js';
import { TrainingQuizzesService } from './quizzes.service.js';
import { TrainingPeopleService } from './people.service.js';
import { TrainingComplianceController } from './compliance.controller.js';
import { TrainingComplianceService } from './compliance.service.js';

/**
 * Training and awareness (docs/specs/training.md), steps 1 to 3: the
 * module's settings, the course catalogue, the training matrix and its
 * assignments, and the training check. All of it is the `training` module.
 * It shows the documents a course teaches through the policies module's
 * `LinkedDocuments`, only while the client has it, and reads job roles
 * through the organization's `JobRolesService`.
 */
@Module({
  imports: [PoliciesModule, ApprovalsModule, OrganizationModule],
  controllers: [TrainingController, TrainingSessionsController, TrainingComplianceController],
  providers: [
    TrainingQuizzesService,
    TrainingPeopleService,
    TrainingComplianceService,
    TrainingSessionsService,
    TrainingCertificatesService,
    TrainingCatalogueService,
    TrainingAssignmentsService,
    TrainingRecordsService,
    TrainingCheck,
    TrainingCertificates,
    TrainingFiles,
    AttendanceSheets,
  ],
  // For the email digest: what is asked of a person, as "My training" shows it.
  // And for starter content (docs/specs/starter-content.md): the catalogue, to make a draft course.
  exports: [TrainingCheck, TrainingAssignmentsService, TrainingCatalogueService, TrainingSessionsService],
})
export class TrainingModule {}
