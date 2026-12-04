import { Injectable } from '@nestjs/common';
import type { AuthContext } from '../identity/auth.service.js';
import { IncidentsService } from '../incidents/incidents.service.js';
import { LibraryService } from '../policies/library.service.js';
import { RiskWorkService } from '../risks/work.service.js';
import { TrainingAssignmentsService } from '../training/assignments.service.js';
import { ActionTrackerService } from '../tracker/tracker.service.js';
import { ProvidersService } from '../providers/providers.service.js';
import { covers } from '../identity/scope.js';
import { READ_PERMISSIONS } from '../policies/visibility.js';
import { DIGEST_ITEMS, type DigestSection } from './render.js';

/** A path in the web app, in the recipient's language, as a full link. */
export type LinkTo = (path: string) => string;

/**
 * What waits for one person, for their daily digest (docs/specs/email.md,
 * section 1): the same lists their screens show them, asked of the services
 * that show them, as that person (BackgroundContext), so that
 * the digest can hold nothing they could not see. References and counts
 * only: each item is a number or a reference and a link.
 *
 * `safetyOnly` while the subscription is suspended: incidents and
 * documents to acknowledge, not approvals or reviews.
 */
@Injectable()
export class DigestService {
  constructor(
    private readonly incidents: IncidentsService,
    private readonly library: LibraryService,
    private readonly risks: RiskWorkService,
    private readonly training: TrainingAssignmentsService,
    private readonly tracker: ActionTrackerService,
    private readonly providers: ProvidersService,
  ) {}

  async sectionsFor(
    auth: AuthContext,
    link: LinkTo,
    safetyOnly: boolean,
  ): Promise<DigestSection[]> {
    const { modules } = auth.tenant;
    const sections: DigestSection[] = [];
    const reads = READ_PERMISSIONS.some((p) => auth.permissions.includes(p));

    // Third-party providers whose AOC or yearly review is due within 30
    // days or past (docs/specs/third-party-providers.md, decision 6): all
    // of them for one who manages providers; one's own otherwise.
    if (modules.includes('providers') && !safetyOnly) {
      const due = await this.providers.dueFor(auth, covers(auth, 'providers.manage', null));
      if (due.length > 0) {
        sections.push({
          key: 'providers',
          count: due.length,
          overdueCount: due.filter((p) => p.overdue).length,
          items: due.slice(0, DIGEST_ITEMS).map((p) => ({ label: p.reference, href: link(`/providers/${p.id}`), overdue: p.overdue })),
        });
      }
    }

    if (modules.includes('policies') && reads) {
      const awaiting = await this.library.list(auth, {
        appliesToMe: false,
        awaitingMyAcknowledgement: true,
        reissueDue: false,
        sort: 'number',
        page: 1,
        pageSize: DIGEST_ITEMS,
      });
      if (awaiting.total > 0) {
        sections.push({
          key: 'acknowledge',
          count: awaiting.total,
          items: awaiting.items.map((d) => ({
            label: d.number,
            href: link(`/policies/${d.id}`),
            overdue: d.myAcknowledgement?.overdue === true,
          })),
        });
      }
    }

    if (
      modules.includes('policies') &&
      !safetyOnly &&
      auth.permissions.includes('policies.approve')
    ) {
      const steps = await this.library.myApprovals(auth);
      // With the "no change" reviews awaiting their signature (business
      // decision 6).
      const total = steps.total + steps.reviews.length;
      if (total > 0) {
        sections.push({
          key: 'approve',
          count: total,
          items: [
            ...steps.items.map((s) => ({
              label: s.document.number,
              href: link(`/policies/${s.document.id}/versions/${s.version.id}`),
              overdue: s.overdue,
            })),
            ...steps.reviews.map((r) => ({
              label: r.number,
              href: link(`/policies/${r.documentId}`),
            })),
          ].slice(0, DIGEST_ITEMS),
        });
      }
    }

    // For those who manage documents: the approval steps overdue on the
    // documents they manage (quality review 3, S2), so that a stalled
    // approval reaches someone who rarely signs in.
    if (
      modules.includes('policies') &&
      !safetyOnly &&
      auth.permissions.includes('policies.manage')
    ) {
      const steps = await this.library.overdueSteps(auth);
      if (steps.total > 0) {
        sections.push({
          key: 'stepsOverdue',
          count: steps.total,
          items: steps.items.slice(0, DIGEST_ITEMS).map((s) => ({
            label: s.document.number,
            href: link(`/policies/${s.document.id}/versions/${s.version.id}`),
            overdue: true,
          })),
        });
      }
    }

    if (modules.includes('policies') && !safetyOnly && reads) {
      const reviews = await this.library.reviewsDue(auth);
      // Their own documents ahead of time, as the reminders do; and, for
      // those who manage documents, the ones whose review has passed.
      const theirs = reviews.items.filter((r) => r.mine || r.state === 'overdue');
      if (theirs.length > 0) {
        sections.push({
          key: 'reviews',
          count: theirs.length,
          items: theirs.slice(0, DIGEST_ITEMS).map((r) => ({
            label: r.number,
            href: link(`/policies/${r.id}`),
            overdue: r.state === 'overdue',
          })),
        });
      }
    }

    // Risks (risk management, "Notifications and email"): risks to review,
    // actions due and, for managers, proposals. Reviews and proposals wait
    // while suspended; completing an action is safety work and stays.
    if (modules.includes('risks')) {
      const waiting = await this.risks.digestFor(auth);
      if (!safetyOnly && waiting.reviews.length > 0) {
        sections.push({
          key: 'riskReviews',
          count: waiting.reviews.length,
          items: waiting.reviews.slice(0, DIGEST_ITEMS).map((r) => ({
            label: r.reference,
            href: link(`/risks/${r.id}`),
            overdue: r.overdue,
          })),
        });
      }
      // Actions due: of every source, below (quality review 8, B2).
      // Steps to sign wait while suspended, as for documents.
      if (!safetyOnly && waiting.steps.length > 0) {
        sections.push({
          key: 'riskSteps',
          count: waiting.steps.length,
          items: waiting.steps.slice(0, DIGEST_ITEMS).map((r) => ({
            label: r.reference,
            href: link(`/risks/${r.riskId}`),
            overdue: r.overdue,
          })),
        });
      }
      if (!safetyOnly && waiting.proposals.length > 0) {
        sections.push({
          key: 'riskProposals',
          count: waiting.proposals.length,
          items: waiting.proposals.slice(0, DIGEST_ITEMS).map((r) => ({
            label: r.reference,
            href: link(`/risks/${r.id}`),
          })),
        });
      }
    }

    if (modules.includes('incidents')) {
      const mine = {
        open: true,
        serious: false,
        assignedToMe: true,
        mine: false,
        sort: 'due' as const,
        page: 1,
      };
      const assigned = await this.incidents.list(auth, {
        ...mine,
        overdue: false,
        pageSize: DIGEST_ITEMS,
      });
      if (assigned.total > 0) {
        const late = await this.incidents.list(auth, {
          ...mine,
          overdue: true,
          pageSize: 1,
        });
        sections.push({
          key: 'incidents',
          count: assigned.total,
          overdueCount: late.total,
          items: assigned.items.map((i) => ({
            label: i.reference,
            href: link(`/incidents/${i.id}`),
            overdue: i.overdue !== null,
          })),
        });
      }
    }
    // Training (docs/specs/training.md, step 3): the person's own courses
    // due within 7 days or overdue, by code. Reminders wait while
    // suspended.
    if (modules.includes('training') && !safetyOnly) {
      const due = await this.training.digestFor(auth);
      if (due.length > 0) {
        sections.push({
          key: 'trainingDue',
          count: due.length,
          overdueCount: due.filter((a) => a.overdue).length,
          items: due.slice(0, DIGEST_ITEMS).map((a) => ({
            label: a.code,
            href: link('/training'),
            overdue: a.overdue,
          })),
        });
      }
    }
    // The rest of training's morning sections (docs/specs/training.md,
    // "Email"): what the person may see as a learner, a trainer or one who
    // manages the course; references and counts only. Held while suspended,
    // as the courses due are.
    if (modules.includes('training') && !safetyOnly) {
      const more = await this.training.moreForDigest(auth);
      const push = (key: DigestSection['key'], items: { label: string; href: string; overdue?: boolean }[], count = items.length) => {
        if (count > 0) sections.push({ key, count, items: items.slice(0, DIGEST_ITEMS) });
      };
      push('trainingExpiring', more.expiring.map((a) => ({ label: a.code, href: link('/training') })));
      push('trainingSessions', more.sessions.map((s) => ({ label: s.reference, href: link(`/training/sessions/${s.id}`) })));
      push('trainingToSignOff', more.toSignOff.map((s) => ({ label: s.reference, href: link(`/training/sessions/${s.id}`), overdue: true })));
      push('trainingOutOfAttempts', more.outOfAttempts.map((c) => ({ label: c.code, href: link(`/training/courses/${c.id}`) })));
      push('trainingRevised', more.revised.map((c) => ({ label: c.code, href: link(`/training/courses/${c.id}`) })));
    }
    // Actions due (docs/specs/actions.md, "Reminders"; quality review 8,
    // B2): the person's own open actions of every source whose module the
    // client has, due within 7 days or past, with or without the actions or
    // risks module; each opens at /actions/:id. Completing an action is
    // safety work: listed while suspended too.
    const due = await this.tracker.actionsDigestFor(auth);
    if (due.length > 0) {
      sections.push({
        key: 'actionsDue',
        count: due.length,
        overdueCount: due.filter((a) => a.overdue).length,
        items: due.slice(0, DIGEST_ITEMS).map((a) => ({
          label: a.reference,
          href: link(`/actions/${a.id}`),
          overdue: a.overdue,
        })),
      });
    }
    // The effectiveness checks waiting on the person (quality review 6, A1):
    // those `ActionCheck` reminded them of, still not checked, of every
    // source whose module the client has. Checks wait while suspended, as
    // approvals do.
    if (!safetyOnly) {
      const checks = await this.tracker.checksDigestFor(auth);
      if (checks.length > 0) {
        sections.push({
          key: 'checksDue',
          count: checks.length,
          overdueCount: checks.filter((c) => c.overdue).length,
          items: checks.slice(0, DIGEST_ITEMS).map((c) => ({
            label: c.reference,
            href: link(`/actions/${c.id}`),
            overdue: c.overdue,
          })),
        });
      }
    }
    return sections;
  }
}
