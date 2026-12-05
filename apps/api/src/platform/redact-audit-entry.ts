import { sql } from 'drizzle-orm';
import { bodyOf, sha256 } from '../audit/chain.js';
import { createDatabase, type Database } from '../database/client.js';
import { requireEnv } from '../env.js';

/**
 * Masks one field of one audit entry and records it in the redaction
 * register (security review 38, item 2; docs/deployments/card-data-purge.md,
 * 5.3), in one transaction, as the owner role: the running API cannot.
 *
 * - The entry is found by its client and its number in the chain, and must
 *   be as sealed, or as the register's last redaction of it left it:
 *   tampering is never laundered into a redaction.
 * - The field is a path into the entry's `changes` (`note.en`,
 *   `changed.description.from`), must exist, and is replaced by the marker
 *   text. Only that key is rewritten (`jsonb_set`).
 * - The register keeps the hash of the value as it was (never the value),
 *   the body hash before and after, who at the client ordered it and why.
 *   Trustline's own log says it (`audit_redaction`), without the value.
 * - The chain check then reports the entry as redacted and reads on past it;
 *   its seal, the links and the checkpoints are not touched.
 *
 * Held under the chain check's own lock for the client, so that no check
 * reads the entry halfway.
 */
export type Redaction = {
  tenantId: string;
  seq: number;
  /** The path into `changes`, key by key. */
  fieldPath: string[];
  /** What the value becomes: `[card data removed, INC-2026-00042]`. */
  marker: string;
  orderedBy: string;
  reason: string;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** A key of the path: a JSON key or an array index, nothing that could be read as SQL or as a path of its own. */
const KEY = /^[A-Za-z0-9_-]{1,100}$/;

export function checkRedaction(input: Redaction) {
  if (!UUID.test(input.tenantId)) throw new Error('The client must be given by its id');
  if (!Number.isSafeInteger(input.seq) || input.seq < 1) throw new Error('The entry must be given by its number in the chain (1 or more)');
  if (input.fieldPath.length < 1 || input.fieldPath.length > 10 || !input.fieldPath.every((k) => KEY.test(k))) {
    throw new Error('The field must be a path of 1 to 10 keys (letters, digits, _ or -), separated by dots');
  }
  if (input.marker.length < 1 || input.marker.length > 200 || /[0-9]{6,}/.test(input.marker)) {
    throw new Error('The marker must be 1 to 200 characters, with no run of six digits or more');
  }
  if (input.orderedBy.trim().length < 1 || input.orderedBy.length > 300) throw new Error('Who ordered it must be given (up to 300 characters)');
  if (input.reason.trim().length < 1 || input.reason.length > 2000) throw new Error('The reason must be given (up to 2000 characters)');
}

type EntryRow = {
  entry_id: string;
  body_hash: string;
  ip_commitment: string | null;
  id: string | null;
  occurred_at: string | null;
  actor_id: string | null;
  action: string | null;
  entity_type: string | null;
  entity_id: string | null;
  changes: string | null;
};

/** The entry's body hash as it is now, rebuilt as the chain check rebuilds it. */
async function bodyHashNow(tx: Pick<Database, 'execute'>, tenantId: string, seq: number) {
  const { rows } = await tx.execute<EntryRow>(sql`
    select c.entry_id, c.body_hash, c.ip_commitment, e.id,
           to_char(e.occurred_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as occurred_at,
           e.actor_id::text as actor_id, e.action, e.entity_type, e.entity_id::text as entity_id,
           e.changes::text as changes
    from audit_chain c
    left join audit_log e on e.id = c.entry_id and e.tenant_id = c.tenant_id
    where c.tenant_id = ${tenantId}::uuid and c.seq = ${seq}`);
  const row = rows[0];
  if (!row) throw new Error(`The client has no entry ${seq} in its chain`);
  if (row.id === null) throw new Error(`Entry ${seq} is missing from the trail: nothing to mask`);
  const body = bodyOf(
    {
      id: row.id,
      tenantId,
      occurredAt: row.occurred_at!,
      actorId: row.actor_id,
      action: row.action!,
      entityType: row.entity_type,
      entityId: row.entity_id,
      changes: row.changes,
    },
    seq,
    row.ip_commitment,
  );
  return { entryId: row.entry_id, sealed: row.body_hash, now: sha256(body) };
}

export async function redactAuditEntry(db: Database, input: Redaction) {
  checkRedaction(input);
  return db.transaction(async (tx) => {
    // The chain check's lock for this client: no check reads the entry halfway.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`trustline.audit-chain.${input.tenantId}`}, 0))`);
    const before = await bodyHashNow(tx, input.tenantId, input.seq);
    // As sealed, or as the last recorded redaction left it: nothing else.
    const { rows: last } = await tx.execute<{ redacted_body_hash: string }>(sql`
      select redacted_body_hash from audit_redactions
      where tenant_id = ${input.tenantId}::uuid and seq = ${input.seq}
      order by redacted_at desc, id desc limit 1`);
    const expected = last[0]?.redacted_body_hash ?? before.sealed;
    if (before.now !== expected) {
      throw new Error(`Entry ${input.seq} is not as sealed or as last redacted: it was changed otherwise. Nothing was masked; report it as tampering.`);
    }
    const path = `{${input.fieldPath.join(',')}}`;
    const { rows: found } = await tx.execute<{ value: string | null }>(sql`
      select (changes #> ${path}::text[])::text as value from audit_log
      where tenant_id = ${input.tenantId}::uuid and id = ${before.entryId}::uuid`);
    const original = found[0]?.value ?? null;
    if (original === null) throw new Error(`Entry ${input.seq} has no field ${input.fieldPath.join('.')}: nothing was masked`);
    if (original === JSON.stringify(input.marker)) throw new Error(`Field ${input.fieldPath.join('.')} of entry ${input.seq} is masked already`);
    await tx.execute(sql`
      update audit_log set changes = jsonb_set(changes, ${path}::text[], to_jsonb(${input.marker}::text), false)
      where tenant_id = ${input.tenantId}::uuid and id = ${before.entryId}::uuid`);
    const after = await bodyHashNow(tx, input.tenantId, input.seq);
    const record = {
      tenantId: input.tenantId,
      seq: input.seq,
      entryId: before.entryId,
      fieldPath: input.fieldPath,
      originalValueHash: sha256(original),
      originalBodyHash: before.now,
      redactedBodyHash: after.now,
    };
    const { rows: made } = await tx.execute<{ id: string; redacted_at: string }>(sql`
      insert into audit_redactions (tenant_id, seq, entry_id, field_path, original_value_hash, original_body_hash, redacted_body_hash, ordered_by, reason)
      values (${record.tenantId}::uuid, ${record.seq}, ${record.entryId}::uuid, ${path}::text[], ${record.originalValueHash},
              ${record.originalBodyHash}, ${record.redactedBodyHash}, ${input.orderedBy}, ${input.reason})
      returning id::text as id, redacted_at::text as redacted_at`);
    // Trustline's own log: what was masked and on whose order, never the value.
    await tx.execute(sql`
      insert into platform_audit_log (admin_id, action, target_tenant_id, details)
      values (null, 'audit_redaction', ${record.tenantId}::uuid, ${JSON.stringify({ redactionId: made[0].id, ...record, orderedBy: input.orderedBy, reason: input.reason })}::jsonb)`);
    return { id: made[0].id, ...record };
  });
}

if (import.meta.main) {
  const input: Redaction = {
    tenantId: requireEnv('REDACT_TENANT_ID'),
    seq: Number(requireEnv('REDACT_SEQ')),
    fieldPath: requireEnv('REDACT_FIELD').split('.'),
    marker: requireEnv('REDACT_MARKER'),
    orderedBy: requireEnv('REDACT_ORDERED_BY'),
    reason: requireEnv('REDACT_REASON'),
  };
  const { pool, db } = createDatabase(requireEnv('DATABASE_URL'));
  try {
    const done = await redactAuditEntry(db, input);
    console.log(
      `Redacted: client ${done.tenantId}, entry ${done.seq} (${done.entryId}), field ${done.fieldPath.join('.')}; ` +
        `register row ${done.id}; body ${done.originalBodyHash} -> ${done.redactedBodyHash}`,
    );
  } finally {
    await pool.end();
  }
}
