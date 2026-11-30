import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { Transaction } from '../database/client.js';
import { notifications } from '../database/schema.js';
import type { MailQueue } from '../email/mail-queue.service.js';
import type { AccessService } from '../identity/access.service.js';
import { shiftDay } from '../i18n/time-zones.js';
import { inChunks } from '../incidents/notifier.js';

/** A session not signed off this many days after it ended is told to its trainers and the course's managers. */
export const NOT_SIGNED_OFF_AFTER_DAYS = 2;
/** Sessions claimed in one transaction. */
const BATCH = 100;

/**
 * Closes signing 2 hours after a session's end (quality review 5, T13):
 * nobody signs after it, and the trainer still signs off.
 */
export async function closeSigning(tx: Transaction, now: Date) {
  await tx.execute(sql`
    update training_sessions set signing_closed_at = ${now}
    where status = 'signing' and signing_closed_at is null and ends_at < ${new Date(+now - 2 * 60 * 60_000)}`);
}

/**
 * The training check's reminders about sessions (docs/specs/training.md,
 * "Expiry, renewal and reminders"), in the caller's transaction, one
 * batch: the day before a session, to its list and trainers
 * (`training_session_tomorrow`); two days after one that ended and is
 * still not signed off, to its trainers and the course's owner and
 * managers (`training_session_not_signed_off`). Each claimed once per
 * session, kind and day in `training_session_reminders`, so a session
 * moved to another day is reminded again; rows another process holds are
 * passed over. Answers how many sessions were claimed.
 */
export async function remindSessions(
  tx: Transaction,
  mail: MailQueue,
  access: AccessService,
  tenantId: string,
  timeZone: string,
  today: string,
  kind: 'tomorrow' | 'not_signed_off',
) {
  const dayOfStart = sql`(s.starts_at at time zone ${timeZone})::date`;
  const dayOfEnd = sql`(s.ends_at at time zone ${timeZone})::date`;
  const when =
    kind === 'tomorrow'
      ? sql`s.status in ('planned', 'signing') and ${dayOfStart} = ${shiftDay(today, 1)}::date`
      : sql`s.status in ('planned', 'signing') and ${dayOfEnd} <= ${shiftDay(today, -NOT_SIGNED_OFF_AFTER_DAYS)}::date`;
  const day = kind === 'tomorrow' ? dayOfStart : dayOfEnd;
  const { rows } = await tx.execute<{ id: string; reference: string; code: string; owner_id: string; owner_unit_id: string | null }>(sql`
    with due as (
      select s.id, ${day} as day from training_sessions s
      where ${when}
        and not exists (select from training_session_reminders r where r.session_id = s.id and r.kind = ${kind} and r.day = ${day})
      order by s.starts_at, s.id
      limit ${BATCH}
      for update of s skip locked
    ),
    claimed as (
      insert into training_session_reminders (tenant_id, session_id, kind, day)
      select ${tenantId}::uuid, d.id, ${kind}, d.day from due d
      on conflict do nothing
      returning session_id
    )
    select s.id, s.reference, c.code, c.owner_id, c.owner_unit_id
    from claimed k join training_sessions s on s.id = k.session_id join training_courses c on c.id = s.course_id`);
  const notices: (typeof notifications.$inferInsert & { id: string })[] = [];
  for (const s of rows) {
    const { rows: trainers } = await tx.execute<{ user_id: string }>(sql`select user_id from training_session_trainers where session_id = ${s.id}::uuid`);
    let to = trainers.map((t) => t.user_id);
    if (kind === 'tomorrow') {
      const { rows: people } = await tx.execute<{ user_id: string }>(
        sql`select user_id from training_session_people where session_id = ${s.id}::uuid and state not in ('absent', 'excused')`,
      );
      to = [...to, ...people.map((p) => p.user_id)];
    } else {
      const holders = await access.holders(tx, ['training.manage'], [s.owner_unit_id]);
      to = [...to, s.owner_id, ...holders.of('training.manage', [s.owner_unit_id])];
    }
    const { rows: active } = await tx.execute<{ id: string }>(
      sql`select id from users where id = any(${sql`array[${sql.join([...new Set(to)].map((u) => sql`${u}::uuid`), sql`, `)}]::uuid[]`}) and status = 'active'`,
    );
    for (const u of active) {
      notices.push({
        id: randomUUID(),
        tenantId,
        userId: u.id,
        kind: kind === 'tomorrow' ? 'training_session_tomorrow' : 'training_session_not_signed_off',
        trainingSessionId: s.id,
        data: { reference: s.reference, code: s.code, serious: false },
      });
    }
  }
  for (const chunk of inChunks(notices)) await tx.insert(notifications).values(chunk);
  await mail.enqueue(tx, tenantId, notices);
  return rows.length;
}
