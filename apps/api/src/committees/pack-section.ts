import { and, eq } from 'drizzle-orm';
import { isOverdue, type ActionsService } from '../actions/actions.service.js';
import type { Transaction } from '../database/client.js';
import { committeeMeetings } from '../database/schema.js';
import { namesOf } from './access.js';
import { COMMITTEE_ACTION_SOURCE } from './access.js';

/**
 * The committee pack's "Actions from the committee" section
 * (docs/specs/committees.md, decision 8): the actions arising from the
 * committee's signed minutes, as they stand when the pack is sent to its
 * chair: how many are open and overdue, the overdue ones listed, and how
 * many were completed in the pack's month. In the caller's transaction.
 */
export async function committeeActionsSection(
  tx: Transaction,
  engine: ActionsService,
  input: { committeeId: string; month: string; today: string; asAt: Date },
) {
  const meetings = await tx
    .select({ id: committeeMeetings.id, reference: committeeMeetings.reference })
    .from(committeeMeetings)
    .where(and(eq(committeeMeetings.committeeId, input.committeeId), eq(committeeMeetings.status, 'signed')));
  const rows = [];
  for (const m of meetings) rows.push(...(await engine.listOf(tx, COMMITTEE_ACTION_SOURCE, m.id)).map((a) => ({ ...a, meetingReference: m.reference })));
  const open = rows.filter((a) => a.status === 'open' || a.status === 'in_progress');
  const overdue = open.filter((a) => isOverdue(a, input.today)).sort((a, b) => a.dueOn.localeCompare(b.dueOn) || a.reference.localeCompare(b.reference));
  const month = input.month.slice(0, 7);
  const completedInMonth = rows.filter((a) => a.completedAt && new Date(a.completedAt).toISOString().slice(0, 7) === month).length;
  const names = await namesOf(tx, overdue.map((a) => a.ownerId));
  return {
    asAt: input.asAt.toISOString(),
    open: open.length,
    overdue: overdue.length,
    completedInMonth,
    overdueList: overdue.map((a) => ({ reference: a.reference, title: a.title, owner: names.get(a.ownerId) ?? null, dueOn: a.dueOn, meeting: a.meetingReference })),
  };
}
