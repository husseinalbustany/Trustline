#!/usr/bin/env node
// Checks a Trustline audit chain file (docs/specs/audit-trail.md, "The chain
// file format") on this machine alone: nothing is sent anywhere, and nothing
// in the file is trusted, its keys included.
//
//   node verify-audit-chain.mjs <chain.jsonl> <keys.json> [--allow-unanchored-tail]
//
// keys.json: the answer of /api/v1/audit/keys ({ "keys": [...],
// "redactionKeys": [...] }), taken from Trustline's site, not from whoever
// hands over the file. Exit code 0: every check held, and a signed checkpoint
// covers the last entry (or, with the flag, some entry of the file: the
// entries after it are then unanchored).
//
// An entry with a field masked on the organization's order ("redaction"
// lines) is held to the redaction register as Trustline's own full check
// holds it, and reported; any other difference from the seal fails.
import { createHash, createPublicKey, verify } from 'node:crypto';
import { readFileSync } from 'node:fs';

const [file, keysFile, flag] = process.argv.slice(2);
if (!file || !keysFile) {
  console.error('usage: node verify-audit-chain.mjs <chain.jsonl> <keys.json> [--allow-unanchored-tail]');
  console.error('The published keys are required: keys inside the file prove nothing.');
  process.exit(2);
}
const sha256 = (text) => createHash('sha256').update(text, 'utf8').digest('hex');
const lines = readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
const problems = [];
const fail = (message) => problems.push(message);

const header = lines[0];
if (header?.type !== 'header' || header.format !== 'trustline-audit-chain' || header.version !== 1) {
  console.error('Not a Trustline audit chain file, version 1.');
  process.exit(1);
}
const published = JSON.parse(readFileSync(keysFile, 'utf8'));
const publicKey = (k) => createPublicKey({ key: Buffer.from(k.publicKey, 'base64'), format: 'der', type: 'spki' });
const keys = new Map();
for (const k of published.keys) keys.set(k.keyId, publicKey(k));
// The redaction register's keys: a list apart, which checks no checkpoint.
// A retired key's cut-off (`retiredAt`) limits the rows it still checks.
const redactionKeys = new Map();
for (const k of published.redactionKeys ?? []) {
  if (k.publicKey) redactionKeys.set(k.keyId, { key: publicKey(k), retiredAt: k.retiredAt ? Date.parse(k.retiredAt) : null });
}

// 1. Every entry: the number, the link, and, where the body is given, its
// hash, the link hash, and that it names this entry of this organization.
// A withheld entry (no body, no body hash) is checked by its links only.
const entries = lines.filter((l) => l.type === 'entry');
if (entries.length !== header.lastSeq - header.firstSeq + 1) {
  fail(`the file holds ${entries.length} entries, not ${header.lastSeq - header.firstSeq + 1}`);
}
const bySeq = new Map();
// The entries whose body is given, by number: its hash as it is now, its sealed hash, and the body.
const bodies = new Map();
let prev = header.previousHash;
let expected = header.firstSeq;
let withheld = 0;
for (const e of entries) {
  if (e.seq !== expected) fail(`entry ${expected}: missing (found ${e.seq})`);
  if (e.prevHash !== prev) fail(`entry ${e.seq}: does not link to the entry before`);
  if (e.bodyHash === undefined) withheld++;
  else {
    if (sha256(`trustline-audit-v1\n${e.seq}\n${e.prevHash}\n${e.bodyHash}`) !== e.hash) fail(`entry ${e.seq}: its hash does not recompute`);
    // Whether the body is what was sealed is decided in step 3, with the redaction register.
    if (typeof e.body !== 'string') fail(`entry ${e.seq}: its body is not what was sealed`);
    else bodies.set(e.seq, { now: sha256(e.body), sealed: e.bodyHash, entryId: e.entryId, body: e.body });
    const field = (name) => new RegExp(`\\n${name}: ([^\\n]*)`).exec(e.body ?? '')?.[1];
    if (field('id') !== e.entryId) fail(`entry ${e.seq}: its body is of another entry`);
    if (field('tenant') !== header.tenant) fail(`entry ${e.seq}: its body is of another organization`);
    if (field('seq') !== String(e.seq)) fail(`entry ${e.seq}: its body names another number`);
    if (e.ip !== undefined && sha256(`${e.ipSalt ?? ''}${e.ip}`) !== field('ip')) fail(`entry ${e.seq}: its address is not the one sealed`);
  }
  bySeq.set(e.seq, e.hash);
  prev = e.hash;
  expected = e.seq + 1;
}

// 2. The checkpoints: each signed under a published key, of this
// organization, and naming the same hash as the entry at its number.
let anchored = 0;
const signed = [];
for (const cp of lines.filter((l) => l.type === 'checkpoint')) {
  const key = keys.get(cp.keyId);
  const message = `trustline-audit-checkpoint-v1\n${cp.tenant}\n${cp.seq}\n${cp.hash}\n${cp.at}`;
  if (cp.tenant !== header.tenant) fail(`checkpoint at entry ${cp.seq}: of another organization`);
  else if (!cp.signature || !key) fail(`checkpoint at entry ${cp.seq}: not signed with a published key`);
  else if (!verify(null, Buffer.from(message, 'utf8'), key, Buffer.from(cp.signature, 'base64'))) {
    fail(`checkpoint at entry ${cp.seq}: its signature does not hold`);
  } else if (bySeq.has(cp.seq)) {
    if (bySeq.get(cp.seq) !== cp.hash) fail(`entry ${cp.seq}: not the one its checkpoint signed`);
    else {
      anchored = Math.max(anchored, cp.seq);
      signed.push({ seq: cp.seq, at: Date.parse(cp.at) });
    }
  }
}
if (anchored === 0) fail('no signed checkpoint covers any entry of the file');
else if (anchored < header.lastSeq) {
  const note = `entries ${anchored + 1} to ${header.lastSeq} come after the last signed checkpoint`;
  if (flag === '--allow-unanchored-tail') console.log(`NOTE: ${note}: not anchored.`);
  else fail(note);
}

// 3. The bodies against their seals, with the redaction register (the
// format, "The redaction lines"). A body that differs from its seal holds
// only as the register's signed rows say; an entry with rows must be as
// the last one left it; each row has its own entry in the trail, once; and
// a row under a retired key was anchored by the key's cut-off.
const PATH_KEY = /^[A-Za-z0-9_][A-Za-z0-9_-]{0,99}$/;
const MARKER = /^\[card data removed(?:, [A-Z]{2,10}-[0-9]{4}-[0-9]{1,5})?\]$/;
const changesOf = (body) => {
  const text = /\nchanges: ([^\n]*)/.exec(body)?.[1] ?? '';
  try {
    return text === '' ? null : JSON.parse(text);
  } catch {
    return undefined;
  }
};
const valueAt = (from, path) => {
  let at = from;
  for (const key of path) {
    if (at === null || typeof at !== 'object') return undefined;
    at = Array.isArray(at) ? (/^[0-9]+$/.test(key) ? at[Number(key)] : undefined) : Object.hasOwn(at, key) ? at[key] : undefined;
  }
  return at;
};
const rowHolds = (r) => {
  const key = redactionKeys.get(r.keyId)?.key;
  if (!key || typeof r.signature !== 'string' || r.tenant !== header.tenant) return false;
  if (typeof r.marker !== 'string' || !MARKER.test(r.marker) || typeof r.operator !== 'string') return false;
  if (!Array.isArray(r.fieldPath) || r.fieldPath.length < 1 || r.fieldPath.length > 10 || !r.fieldPath.every((k) => typeof k === 'string' && PATH_KEY.test(k))) return false;
  // Signed to the millisecond.
  if (typeof r.redactedAt !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}000Z$/.test(r.redactedAt)) return false;
  const message = [
    'trustline-audit-redaction-v1', r.tenant, String(r.seq), r.entryId, JSON.stringify(r.fieldPath), JSON.stringify(r.marker),
    r.originalBodyHash, r.redactedBodyHash, JSON.stringify(r.orderedBy), JSON.stringify(r.reason), JSON.stringify(r.operator),
    `${r.redactedAt.slice(0, 23)}Z`,
  ].join('\n');
  try {
    return verify(null, Buffer.from(message, 'utf8'), key, Buffer.from(r.signature, 'base64'));
  } catch {
    return false;
  }
};
const rowsBySeq = new Map();
const validRows = new Map();
for (const r of lines.filter((l) => l.type === 'redaction')) {
  rowsBySeq.set(r.seq, [...(rowsBySeq.get(r.seq) ?? []), r]);
}
const redacted = [];
for (const [seq, b] of bodies) {
  const rows = rowsBySeq.get(seq);
  if (!rows) {
    if (b.now !== b.sealed) fail(`entry ${seq}: its body is not what was sealed`);
    continue;
  }
  // The rows lead, by their hashes, from the sealed body to the one found, each of this entry, each signed.
  const next = new Map();
  let holds = true;
  for (const r of rows) {
    if (!rowHolds(r) || r.entryId !== b.entryId || next.has(r.originalBodyHash)) holds = false;
    else next.set(r.originalBodyHash, r);
  }
  let from = b.sealed;
  const changes = changesOf(b.body);
  for (let i = 0; holds && i < rows.length; i++) {
    const r = next.get(from);
    if (!r) holds = false;
    else from = r.redactedBodyHash;
  }
  // As the last row left it, and each masked field holds its marker.
  if (holds) holds = from === b.now && changes !== undefined && rows.every((r) => valueAt(changes, r.fieldPath) === r.marker);
  if (!holds) {
    fail(`entry ${seq}: its body is not what was sealed, nor as the redaction register says`);
    continue;
  }
  redacted.push(seq);
  for (const r of rows) validRows.set(r.id, r);
}
for (const seq of rowsBySeq.keys()) {
  if (!bodies.has(seq)) fail(`entry ${seq}: a redaction line for an entry the file does not give in full`);
}
// The trail's own entries of a redaction (`audit_entry_redacted`), by the redaction they name.
const told = new Map();
for (const [seq, b] of bodies) {
  if (/\naction: ([^\n]*)/.exec(b.body)?.[1] !== 'audit_entry_redacted') continue;
  const said = changesOf(b.body) ?? {};
  const row = validRows.get(said.redactionId);
  if (row) {
    if (seq <= row.seq || said.seq !== row.seq || said.fieldPath !== row.fieldPath.join('.')) fail(`entry ${seq}: does not say the redaction it names`);
    told.set(row.id, [...(told.get(row.id) ?? []), seq]);
  } else if (bodies.has(said.seq)) {
    // The entry it speaks of is in the file, in full, with no such row.
    fail(`entry ${seq}: names a redaction that is not in the register`);
  }
}
const now = Date.now();
for (const row of validRows.values()) {
  const at = told.get(row.id) ?? [];
  if (at.length !== 1) {
    fail(
      at.length === 0
        ? `entry ${row.seq}: the trail's own entry of its redaction is not in the file (take a file that runs on to it)`
        : `entry ${row.seq}: its redaction is said ${at.length} times in the trail`,
    );
    continue;
  }
  const cutOff = redactionKeys.get(row.keyId).retiredAt;
  if (cutOff !== null && !(now <= cutOff || signed.some((cp) => cp.seq >= at[0] && cp.at <= cutOff))) {
    fail(`entry ${row.seq}: its redaction is signed with a key retired before a checkpoint covered it`);
  }
}
if (redacted.length > 0) {
  console.log(`NOTE: ${redacted.length} ${redacted.length === 1 ? 'entry has' : 'entries have'} a field masked as the redaction register records: ${redacted.join(', ')}.`);
}

console.log(`Entries ${header.firstSeq} to ${header.lastSeq} of ${header.organization}: ${entries.length} read, ${withheld} by their links only, anchored up to ${anchored}.`);
if (problems.length > 0) {
  for (const p of problems) console.log(`FAILED: ${p}`);
  process.exit(1);
}
console.log('Every check held.');
