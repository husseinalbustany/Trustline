import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { and, eq, inArray } from 'drizzle-orm';
import type { Transaction } from '../database/client.js';
import { notifications, users, type NotificationData } from '../database/schema.js';
import { MailQueue } from '../email/mail-queue.service.js';
import type { AuthContext } from '../identity/auth.service.js';
import { inChunks, type NotificationKind } from '../incidents/notifier.js';

type Kind = Extract<
  NotificationKind,
  'investigation_team_added' | 'investigation_due_soon' | 'investigation_overdue' | 'investigation_step_assigned' | 'investigation_decided'
>;

/** What the notifier needs of an investigation. */
export type NotifiedInvestigation = { id: string; reference: string; sentinel: boolean };

/**
 * Writes the notifications of the investigations module, and is the one
 * place that does (docs/specs/investigations.md, "Audit, notifications,
 * export"): about one investigation (`investigation_id`), with its
 * reference and whether it is a sentinel event's (`serious`), and for some
 * kinds a step, an outcome or a day; never a title, a text or a name.
 * Nobody is told of their own action, nobody twice of one event, only
 * active people; and only people who read the investigation, which callers
 * see to: its team, its managers, the assignees of a step (who hold
 * `investigations.manage` over its unit). In the transaction of the change;
 * the kinds that are emailed are queued with it.
 */
@Injectable()
export class InvestigationNotifier {
  constructor(private readonly mail: MailQueue) {}

  async send(
    tx: Transaction,
    tenantId: string,
    inv: NotifiedInvestigation,
    actorId: string | null,
    kind: Kind,
    to: Iterable<string | null>,
    data: Record<string, string | number | boolean> = {},
  ) {
    const wanted = [...new Set([...to].filter((u): u is string => !!u && u !== actorId))];
    if (wanted.length === 0) return 0;
    const active = new Set<string>();
    for (const chunk of inChunks(wanted)) {
      const found = await tx.select({ id: users.id }).from(users).where(and(inArray(users.id, chunk), eq(users.status, 'active')));
      for (const u of found) active.add(u.id);
    }
    const rows = wanted
      .filter((u) => active.has(u))
      .map((userId) => ({
        id: randomUUID(),
        tenantId,
        userId,
        kind,
        investigationId: inv.id,
        data: { ...data, reference: inv.reference, serious: inv.sentinel } satisfies NotificationData,
      }));
    for (const chunk of inChunks(rows)) await tx.insert(notifications).values(chunk);
    await this.mail.enqueue(tx, tenantId, rows);
    return rows.length;
  }

  /** Put on the team (or made its lead). */
  teamAdded(tx: Transaction, auth: AuthContext, inv: NotifiedInvestigation, to: string[]) {
    return this.send(tx, auth.tenant.id, inv, auth.user.id, 'investigation_team_added', to);
  }

  /** A step of the report's approval is now theirs: emailed at once, as approval steps are. */
  stepAssigned(tx: Transaction, auth: AuthContext, inv: NotifiedInvestigation, step: { position: number; kind: string }, to: string[]) {
    return this.send(tx, auth.tenant.id, inv, auth.user.id, 'investigation_step_assigned', to, { position: step.position, step: step.kind });
  }

  /** The report approved or returned: to whoever prepared it. */
  decided(tx: Transaction, auth: AuthContext, inv: NotifiedInvestigation, outcome: 'approved' | 'returned', to: string[]) {
    return this.send(tx, auth.tenant.id, inv, auth.user.id, 'investigation_decided', to, { outcome });
  }

  /**
   * A sentinel event with no investigation some days after it was
   * reported, to those who manage investigations over it (quality review
   * 6, I1): about the incident, its reference only.
   */
  async untracked(tx: Transaction, tenantId: string, incident: { id: string; reference: string }, to: string[], days: number) {
    const wanted = [...new Set(to)];
    if (wanted.length === 0) return 0;
    const rows = wanted.map((userId) => ({
      id: randomUUID(),
      tenantId,
      userId,
      kind: 'sentinel_without_investigation' as const,
      incidentId: incident.id,
      data: { reference: incident.reference, serious: true, days } satisfies NotificationData,
    }));
    for (const chunk of inChunks(rows)) await tx.insert(notifications).values(chunk);
    await this.mail.enqueue(tx, tenantId, rows);
    return rows.length;
  }

  /**
   * A sentinel event still with no investigation once its deadline has
   * passed (quality review 7, finding 2): as `untracked`, with the deadline.
   */
  async untrackedPastDeadline(tx: Transaction, tenantId: string, incident: { id: string; reference: string }, to: string[], deadline: string) {
    const wanted = [...new Set(to)];
    if (wanted.length === 0) return 0;
    const rows = wanted.map((userId) => ({
      id: randomUUID(),
      tenantId,
      userId,
      kind: 'sentinel_untracked_past_deadline' as const,
      incidentId: incident.id,
      data: { reference: incident.reference, serious: true, dueOn: deadline } satisfies NotificationData,
    }));
    for (const chunk of inChunks(rows)) await tx.insert(notifications).values(chunk);
    await this.mail.enqueue(tx, tenantId, rows);
    return rows.length;
  }

  /**
   * The weekly count of overdue investigations, and of sentinel events past
   * their deadline with no investigation (`untracked`), to those who manage
   * them: about no one investigation.
   */
  async digest(tx: Transaction, tenantId: string, digests: { userId: string; overdue: number; untracked: number }[]) {
    if (digests.length === 0) return 0;
    const rows = digests.map((d) => ({
      id: randomUUID(),
      tenantId,
      userId: d.userId,
      kind: 'investigations_overdue_digest' as const,
      data: { overdue: d.overdue, untracked: d.untracked, serious: false } satisfies NotificationData,
    }));
    for (const chunk of inChunks(rows)) await tx.insert(notifications).values(chunk);
    await this.mail.enqueue(tx, tenantId, rows);
    return rows.length;
  }
}
