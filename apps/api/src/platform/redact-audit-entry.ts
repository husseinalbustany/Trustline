import { sql } from 'drizzle-orm';
import { RedactionKeys } from '../audit/redaction-keys.js';
import { bodyOf, sha256 } from '../audit/chain.js';
import { createDatabase, type Database } from '../database/client.js';
import { requireEnv } from '../env.js';
import { containsCardNumber } from '../security/card-numbers.js';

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
 * - The register keeps the body hash before and after, the marker, who at
 *   the client ordered it and why, and who at Trustline ran the job; never
 *   the value nor any hash of it alone (security review 39, M2). The row is
 *   signed with the register's own key (`AUDIT_REDACTION_KEY`, never the
 *   checkpoints' key; security review 41, M1): the check accepts no row whose signature does
 *   not hold (M1). Without the key, the job refuses.
 * - The client's own trail says it (`audit_entry_redacted`, sealed as any
 *   entry), and so does Trustline's log (`audit_redaction`), without the
 *   value.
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
  /** Who at Trustline ran it (security review 39, S3). */
  operator: string;
  /** The container group it ran in, from Azure's record (security review 41, C3). */
  containerGroup?: string;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** A key of the path: a JSON key or an array index, nothing that could be read as SQL or as a path of its own. */
// No leading '-': PostgreSQL reads `-1` as the last element, the check would not (security review 41, C2).
const KEY = /^[A-Za-z0-9_][A-Za-z0-9_-]{0,99}$/;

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
  if (input.operator.trim().length < 1 || input.operator.length > 300) throw new Error('Who at Trustline runs it must be given (up to 300 characters)');
  // A card number, however typed (security review 39, S2): never into the
  // register, Trustline's log or the client's export. The value is not named.
  for (const [name, text] of [['marker', input.marker], ['who ordered it', input.orderedBy], ['reason', input.reason], ['operator', input.operator]] as const) {
    if (containsCardNumber(text)) throw new Error(`The ${name} looks like it holds a card number: write it without`);
  }
}

/** The entry's number from text: digits only, no sign, exponent or base (security review 39, C2). */
export function parseSeq(text: string): number {
  if (!/^[1-9][0-9]{0,15}$/.test(text)) throw new Error('The entry must be given by its number in the chain, in digits');
  return Number(text);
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
export async function bodyHashNow(tx: Pick<Database, 'execute'>, tenantId: string, seq: number) {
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

export async function redactAuditEntry(db: Database, input: Redaction, keys: RedactionKeys = new RedactionKeys()) {
  checkRedaction(input);
  // The register's own key, never the checkpoints' (security review 41, M1).
  if (!keys.signer) throw new Error('AUDIT_REDACTION_KEY is not set: a redaction is signed with it, or not made');
  if (keys.retired.has(keys.signer.keyId)) throw new Error('AUDIT_REDACTION_KEY is a retired key: a redaction is signed with the current key, or not made');
  return db.transaction(async (tx) => {
    // The chain check's lock for this client: no check reads the entry halfway.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`trustline.audit-chain.${input.tenantId}`}, 0))`);
    const before = await bodyHashNow(tx, input.tenantId, input.seq);
    // As sealed, or as the last redaction left it, every earlier row of the
    // entry checked with the redaction keys (security review 41, C2).
    const { rows: earlier } = await tx.execute<{
      entry_id: string; field_path: string[]; marker: string | null; original_body_hash: string; redacted_body_hash: string;
      ordered_by: string; reason: string; operator: string | null; redacted_at: string; key_id: string | null; signature: string | null;
    }>(sql`
      select entry_id::text as entry_id, field_path, marker, original_body_hash, redacted_body_hash, ordered_by, reason, operator,
             to_char(redacted_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as redacted_at, key_id, signature
      from audit_redactions where tenant_id = ${input.tenantId}::uuid and seq = ${input.seq}`);
    const next = new Map<string, string>();
    for (const r of earlier) {
      const holds =
        r.marker !== null && r.operator !== null && r.redacted_at.endsWith('000Z') &&
        keys.check({
          tenantId: input.tenantId, seq: input.seq, entryId: r.entry_id, fieldPath: r.field_path, marker: r.marker,
          originalBodyHash: r.original_body_hash, redactedBodyHash: r.redacted_body_hash, orderedBy: r.ordered_by,
          reason: r.reason, operator: r.operator, redactedAt: new Date(`${r.redacted_at.slice(0, 23)}Z`),
          keyId: r.key_id, signature: r.signature,
        }) === 'valid';
      if (!holds || next.has(r.original_body_hash)) {
        throw new Error(`Entry ${input.seq} has a register row Trustline did not sign. Nothing was masked; report it as tampering.`);
      }
      next.set(r.original_body_hash, r.redacted_body_hash);
    }
    let expected = before.sealed;
    for (let i = 0; i < earlier.length && next.has(expected); i++) expected = next.get(expected)!;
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
    // The moment, to the millisecond, so that it signs as it is stored.
    const { rows: clock } = await tx.execute<{ at: string }>(sql`
      select to_char(date_trunc('milliseconds', now()) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as at`);
    const record = {
      tenantId: input.tenantId,
      seq: input.seq,
      entryId: before.entryId,
      fieldPath: input.fieldPath,
      marker: input.marker,
      originalBodyHash: before.now,
      redactedBodyHash: after.now,
      orderedBy: input.orderedBy,
      reason: input.reason,
      operator: input.operator,
      redactedAt: new Date(clock[0].at),
    };
    const signed = keys.sign(record);
    if (!signed) throw new Error('AUDIT_REDACTION_KEY cannot sign');
    const { keyId, signature } = signed;
    const { rows: made } = await tx.execute<{ id: string }>(sql`
      insert into audit_redactions (tenant_id, seq, entry_id, field_path, marker, original_body_hash, redacted_body_hash,
                                    ordered_by, reason, operator, redacted_at, key_id, signature)
      values (${record.tenantId}::uuid, ${record.seq}, ${record.entryId}::uuid, ${path}::text[], ${record.marker},
              ${record.originalBodyHash}, ${record.redactedBodyHash}, ${record.orderedBy}, ${record.reason}, ${record.operator},
              ${clock[0].at}::timestamptz, ${keyId}, ${signature})
      returning id::text as id`);
    const id = made[0].id;
    // The client's own trail (security review 39, M1): sealed at commit as
    // any entry, shown in the trail viewer. Where, never what.
    await tx.execute(sql`
      insert into audit_log (tenant_id, actor_id, action, entity_type, entity_id, changes)
      values (${record.tenantId}::uuid, null, 'audit_entry_redacted', 'tenant', ${record.tenantId}::uuid,
              ${JSON.stringify({ redactionId: id, seq: record.seq, fieldPath: record.fieldPath.join('.'), orderedBy: record.orderedBy, reason: record.reason })}::jsonb)`);
    // Trustline's own log: what was masked, on whose order and by whom, never the value.
    const details = {
      redactionId: id,
      tenantId: record.tenantId,
      seq: record.seq,
      entryId: record.entryId,
      fieldPath: record.fieldPath,
      originalBodyHash: record.originalBodyHash,
      redactedBodyHash: record.redactedBodyHash,
      orderedBy: record.orderedBy,
      reason: record.reason,
      operator: record.operator,
      containerGroup: input.containerGroup ?? null,
      keyId,
    };
    await tx.execute(sql`
      insert into platform_audit_log (admin_id, action, target_tenant_id, details)
      values (null, 'audit_redaction', ${record.tenantId}::uuid, ${JSON.stringify(details)}::jsonb)`);
    return { id, ...record, keyId };
  });
}

if (import.meta.main) {
  const input: Redaction = {
    tenantId: requireEnv('REDACT_TENANT_ID'),
    seq: parseSeq(requireEnv('REDACT_SEQ')),
    fieldPath: requireEnv('REDACT_FIELD').split('.'),
    marker: requireEnv('REDACT_MARKER'),
    orderedBy: requireEnv('REDACT_ORDERED_BY'),
    reason: requireEnv('REDACT_REASON'),
    operator: requireEnv('REDACT_OPERATOR'),
    containerGroup: process.env.REDACT_CONTAINER_GROUP,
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
