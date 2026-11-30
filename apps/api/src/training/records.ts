import { randomUUID } from 'node:crypto';
import { sql, type SQL } from 'drizzle-orm';
import type { Transaction } from '../database/client.js';
import { notifications } from '../database/schema.js';
import type { MailQueue } from '../email/mail-queue.service.js';
import { inChunks } from '../incidents/notifier.js';

/**
 * Which training records count (docs/specs/training.md, "Training
 * records"): not voided, not expired on `today`, and not of a version
 * before one published with "retraining needed". As a condition on a
 * record aliased `r`.
 */
export const recordCounts = (today: string): SQL => sql`(
  not exists (select from training_record_voids x where x.record_id = r.id)
  and (r.expires_on is null or r.expires_on >= ${today}::date)
  and not exists (
    select from training_course_versions later, training_course_versions own
    where own.id = r.version_id and later.course_id = r.course_id
      and later.version > own.version and later.retraining_needed and later.published_at is not null))`;

/** A person (a column or `u.id`) holds a record of a course (a column) that counts on `today`. */
export const holdsCountingRecord = (userId: SQL, courseId: SQL, today: string): SQL =>
  sql`exists (select from training_records r where r.user_id = ${userId} and r.course_id = ${courseId} and ${recordCounts(today)})`;

export type TrainingNotice = {
  kind: 'training_assigned' | 'training_due_soon' | 'training_overdue';
  userId: string;
  assignmentId: string;
  code: string;
  dueOn: string;
};

/**
 * The notifications of the module, about an assignment, to its person
 * (never to whoever caused it): the course's code and the due day only.
 */
export async function tellTraining(tx: Transaction, mail: MailQueue, tenantId: string, actorId: string | null, notices: TrainingNotice[]) {
  const rows = notices
    .filter((n) => n.userId !== actorId)
    .map((n) => ({
      id: randomUUID(),
      tenantId,
      userId: n.userId,
      kind: n.kind,
      trainingAssignmentId: n.assignmentId,
      data: { code: n.code, dueOn: n.dueOn, serious: false },
    }));
  for (const chunk of inChunks(rows)) await tx.insert(notifications).values(chunk);
  await mail.enqueue(tx, tenantId, rows);
  return rows.length;
}

/**
 * Notifications about a session (`training_session_id`): its reference,
 * the course's code and, for a change, whether it was moved or cancelled.
 * Never to whoever caused it; in the app and the digest.
 */
export async function tellSession(
  tx: Transaction,
  mail: MailQueue,
  tenantId: string,
  actorId: string,
  kind: 'training_session_invited' | 'training_session_changed',
  session: { id: string; reference: string; code: string },
  to: string[],
  change?: 'changed' | 'cancelled',
) {
  const rows = [...new Set(to)]
    .filter((userId) => userId !== actorId)
    .map((userId) => ({
      id: randomUUID(),
      tenantId,
      userId,
      kind,
      trainingSessionId: session.id,
      data: { reference: session.reference, code: session.code, ...(change && { change }), serious: false },
    }));
  for (const chunk of inChunks(rows)) await tx.insert(notifications).values(chunk);
  await mail.enqueue(tx, tenantId, rows);
  return rows.length;
}

/**
 * After a version published with "retraining needed": the course asked
 * again (`retraining`) of every active member of staff whose latest record
 * of it, not voided, is of an earlier version, due within the course's
 * `retrain_within_days`. One who has it open already gets the reason and
 * the earlier due day. Their old records stay. In the transaction that
 * publishes; answers what to tell.
 */
export async function retrainAfter(
  tx: Transaction,
  tenantId: string,
  actorId: string,
  course: { id: string; code: string; retrainWithinDays: number },
  versionId: string,
  today: string,
): Promise<{ asked: number; notices: TrainingNotice[] }> {
  const held = sql`
    holders as (
      select distinct on (r.user_id) r.user_id, r.version_id
      from training_records r
      join users u on u.id = r.user_id and u.status = 'active' and u.kind = 'staff'
      where r.course_id = ${course.id}::uuid
        and not exists (select from training_record_voids x where x.record_id = r.id)
      order by r.user_id, r.completed_on desc, r.created_at desc
    ),
    due as (
      select h.user_id from holders h where h.version_id <> ${versionId}::uuid
    )`;
  const dueOn = sql`${today}::date + ${course.retrainWithinDays}::int`;
  const { rows: added } = await tx.execute<{ id: string; user_id: string; due_on: string }>(sql`
    with ${held},
    added as (
      update training_assignments a
      set reasons = case when 'retraining' = any (a.reasons) then a.reasons else a.reasons || array['retraining'] end,
        due_on = least(a.due_on, ${dueOn}), revision = a.revision + 1
      from due d
      where a.user_id = d.user_id and a.course_id = ${course.id}::uuid and a.status = 'open'
      returning a.id, a.user_id, a.due_on
    ),
    events as (
      insert into training_assignment_events (tenant_id, assignment_id, kind, to_value, actor_id)
      select ${tenantId}::uuid, x.id, 'reason_added', x.due_on::text, ${actorId}::uuid from added x
    )
    select id, user_id, due_on::text as due_on from added`);
  const { rows: made } = await tx.execute<{ id: string; user_id: string; due_on: string }>(sql`
    with ${held},
    made as (
      insert into training_assignments (tenant_id, user_id, course_id, reasons, due_on, original_due_on, assigned_by)
      select ${tenantId}::uuid, d.user_id, ${course.id}::uuid, array['retraining'], ${dueOn}, ${dueOn}, ${actorId}::uuid
      from due d
      where not exists (select from training_assignments a where a.user_id = d.user_id and a.course_id = ${course.id}::uuid and a.status = 'open')
      on conflict do nothing
      returning id, user_id, due_on
    ),
    events as (
      insert into training_assignment_events (tenant_id, assignment_id, kind, to_value, actor_id)
      select ${tenantId}::uuid, m.id, 'assigned', m.due_on::text, ${actorId}::uuid from made m
    )
    select id, user_id, due_on::text as due_on from made`);
  // Those who had it open already were told when it was asked.
  return {
    asked: made.length + added.length,
    notices: made.map((r) => ({ kind: 'training_assigned' as const, userId: r.user_id, assignmentId: r.id, code: course.code, dueOn: r.due_on })),
  };
}
