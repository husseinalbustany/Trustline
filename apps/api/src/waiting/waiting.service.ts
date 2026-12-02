import { Injectable } from '@nestjs/common';
import { TenantDb } from '../database/tenant-db.service.js';
import type { AuthContext } from '../identity/auth.service.js';
import { CommitteeMeetings } from '../committees/meetings.service.js';
import { InvestigationsService } from '../investigations/investigations.service.js';
import { ReportService } from '../investigations/report.service.js';
import { LibraryService } from '../policies/library.service.js';
import { PacksService } from '../reports/packs/packs.service.js';
import { RiskWorkService } from '../risks/work.service.js';
import { ActionTrackerService } from '../tracker/tracker.service.js';
import { TrainingAssignmentsService } from '../training/assignments.service.js';

/** The answer of `GET /me/waiting`: see `.branch-backups/contracts/waiting-api-contract.md`. */
export type Waiting = {
  /** The caller's own open actions, of every source whose module the client has, and the effectiveness checks waiting on them. */
  actions: { open: number; overdue: number; dueSoon: number; checksDue: number; checksOverdue: number };
  /** Steps and signatures waiting on the caller. A module the client lacks: null. While suspended, all 0 (nothing can be signed). */
  approvals: {
    total: number;
    documents: number | null;
    risks: number | null;
    investigations: number | null;
    committeeMinutes: number;
    reportPacks: number;
  };
  /** Documents waiting for the caller's acknowledgement; null without the policies module. */
  acknowledgements: number | null;
  /** The caller's own courses due within 7 days or past; null without the training module. */
  training: { due: number; overdue: number } | null;
  /** Open investigations the caller is on the team of; null without the investigations module. */
  investigations: { assigned: number; overdue: number } | null;
  suspended: boolean;
};

/**
 * What waits on the signed-in person, as counts, for the sidebar
 * (`GET /me/waiting`): in one transaction under the caller's client, each
 * count asked of the area that owns it, with its own visibility and
 * assignment rules, so that nothing is counted the person could not open
 * or act on. Counts only: never a title, a reference or a name.
 */
@Injectable()
export class WaitingService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly tracker: ActionTrackerService,
    private readonly library: LibraryService,
    private readonly risks: RiskWorkService,
    private readonly training: TrainingAssignmentsService,
    private readonly investigationsService: InvestigationsService,
    private readonly reports: ReportService,
    private readonly meetings: CommitteeMeetings,
    private readonly packs: PacksService,
  ) {}

  of(auth: AuthContext): Promise<Waiting> {
    const has = (module: string) => (auth.tenant.modules as string[]).includes(module);
    const suspended = auth.tenant.subscription.status === 'suspended';
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const mine = await this.tracker.mineCountsIn(tx, auth);
      const checks = await this.tracker.checksIn(tx, auth);
      const policies = has('policies') ? await this.library.waitingIn(tx, auth) : null;
      const approvals = suspended
        ? { documents: has('policies') ? 0 : null, risks: has('risks') ? 0 : null, investigations: has('investigations') ? 0 : null, committeeMinutes: 0, reportPacks: 0 }
        : {
            documents: policies ? policies.approve : null,
            risks: has('risks') ? await this.risks.stepsWaitingIn(tx, auth) : null,
            investigations: has('investigations') ? await this.reports.stepsWaitingIn(tx, auth) : null,
            committeeMinutes: await this.meetings.toSignIn(tx, auth),
            reportPacks: await this.packs.toSignIn(tx, auth),
          };
      const total = Object.values(approvals).reduce<number>((sum, n) => sum + (n ?? 0), 0);
      return {
        actions: { ...mine, checksDue: checks.due, checksOverdue: checks.overdue },
        approvals: { total, ...approvals },
        acknowledgements: policies ? policies.acknowledge : null,
        training: has('training') ? await this.training.waitingIn(tx, auth) : null,
        investigations: has('investigations') ? await this.investigationsService.waitingIn(tx, auth) : null,
        suspended,
      };
    });
  }
}
