import { Injectable } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import { ApprovalEngine } from '../approvals/approval-engine.service.js';
import type { Transaction } from '../database/client.js';
import { documents, incidents } from '../database/schema.js';
import { TenantDb } from '../database/tenant-db.service.js';
import { pickText, type Locale, type Localized } from '../i18n/locales.js';
import { profileOf } from '../i18n/profiles.js';
import { dayOf, momentIn, shiftDay, startOfDay } from '../i18n/time-zones.js';
import type { AuthContext } from '../identity/auth.service.js';
import { ProvisioningService } from '../identity/provisioning.service.js';
import { covers } from '../identity/scope.js';
import { reporterToldTo, visibleTo } from '../incidents/visibility.js';
import { csv, csvFileName, type Cell } from '../policies/csv.js';
import { viewerOf, visible as documentVisible } from '../policies/visibility.js';
import {
  AUDIT_ACTIONS,
  moduleOfAction,
  type AuditAction,
  type AuditActor,
  type AuditArea,
  type AuditEntityType,
} from './actions.js';
import { AuditKeys } from './audit-keys.js';
import { bodyOf } from './chain.js';
import { detailLines, idsIn, type DetailContext } from './details.js';
import { AUDIT_WORDING, auditWording } from './wording/index.js';

/** What the trail is filtered by, on screen and exported. */
export type TrailFilters = {
  from?: string;
  to?: string;
  actorId?: string;
  actions?: AuditAction[];
  area?: AuditArea;
  entityType?: AuditEntityType;
  entityId?: string;
  reference?: string;
};

/** No count runs over more than this: "more than 10,000". */
export const TOTAL_CAP = 10_000;
/** The most rows a CSV of the trail holds, as every other export. */
export const EXPORT_CAP = 50_000;
/** Entries read per statement, for the chain file. */
const CHAIN_BATCH = 5_000;
/** Entries worded per statement, for a full data export's CSV. */
const WORDED_PAGE = 2_000;

const ACTIONS = Object.keys(AUDIT_ACTIONS) as AuditAction[];
/** The actions whose actor may be an incident's reporter (spec, "Masking"). */
const MASKABLE = ACTIONS.filter((a) => 'maskActor' in AUDIT_ACTIONS[a]);
const BY_PLATFORM = ACTIONS.filter((a) => AUDIT_ACTIONS[a].by === 'platform');

const list = (values: string[]) =>
  values.length > 0
    ? sql`array[${sql.join(values.map((v) => sql`${v}`), sql`, `)}]::text[]`
    : sql`'{}'::text[]`;

export type Actor =
  | { kind: 'person'; id: string; name: Localized | null; external: boolean }
  | { kind: Exclude<AuditActor, 'trustline_staff'> }
  | { kind: 'trustline_staff'; name: string | null };

type Row = {
  id: string;
  at: string;
  at_sort: string;
  occurred_at: string;
  actor_id: string | null;
  actor_name: Localized | null;
  actor_kind: 'staff' | 'external_reviewer' | null;
  unit_type: 'facility' | 'department' | 'unit' | null;
  action: AuditAction;
  entity_type: AuditEntityType | null;
  entity_id: string | null;
  changes: Record<string, unknown> | null;
  ip_address: string | null;
  seq: string | null;
  sealed_late: boolean | null;
  masked: boolean;
  told: boolean;
  label_text: string | null;
  label_name: Localized | null;
  can_open: boolean;
};

/**
 * When the client's trail was sealed, and how many entries were there
 * before: from the first sealed `audit_chain_started` entry, which the
 * chain itself covers (security review 12, L1), not from a seal's own
 * column. A client made since was sealed from its start.
 */
export async function sealedBeforeIn(tx: Transaction) {
  const { rows } = await tx.execute<{ changes: { sealedOn?: string; sealedBefore?: number } | null }>(sql`
    select a.changes from audit_log a
    join audit_chain c on c.tenant_id = a.tenant_id and c.entry_id = a.id
    where a.action = 'audit_chain_started'
    order by c.seq
    limit 1`);
  const changes = rows[0]?.changes ?? null;
  return {
    sealedOn: typeof changes?.sealedOn === 'string' ? changes.sealedOn : null,
    sealedBefore: typeof changes?.sealedBefore === 'number' ? changes.sealedBefore : 0,
  };
}

/** A cursor: the time and id of the last entry of a page. */
const cursorOf = (row: { at_sort: string; id: string }) =>
  Buffer.from(`${row.at_sort}|${row.id}`, 'utf8').toString('base64url');
const CURSOR = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z)\|([0-9a-f-]{36})$/;
export const readCursor = (cursor: string) => {
  const m = CURSOR.exec(Buffer.from(cursor, 'base64url').toString('utf8'));
  return m ? { at: m[1], id: m[2] } : null;
};

/**
 * The client's audit trail as the viewer and its files show it
 * (docs/specs/audit-trail.md, "The viewer" and "How anyone can check it
 * themselves"). Read-only. For holders of `audit.view` for the whole
 * organization (the routes check it), within the client's transaction.
 *
 * - **Modules:** an entry of a module the client does not have is not
 *   shown, nor counted; it stays in the chain file as a seal only.
 * - **Masking:** whoever reported an incident, and whether the report was
 *   anonymous, is shown only to those told the reporter
 *   (`reporterToldTo`, the rule of the incident screens). Everyone else
 *   sees "The reporter", and a person filter does not match those entries.
 * - **Details:** every entry's, as recorded (`audit.view` is a deliberate
 *   permission for auditors), less what masking hides. Links open only
 *   what the caller may open (`canOpen`).
 */
@Injectable()
export class TrailService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly engine: ApprovalEngine,
    private readonly provisioning: ProvisioningService,
    private readonly keys: AuditKeys,
  ) {}

  /** The actions shown to this client: those of the modules it has. */
  private shownActions(auth: AuthContext) {
    return ACTIONS.filter((a) => {
      const module = moduleOfAction(a);
      return module === 'core' || (auth.tenant.modules as string[]).includes(module);
    });
  }

  /** Whether an entry is masked for the caller, as SQL over the row. */
  private maskedSql(auth: AuthContext): SQL {
    // What was decided when the entry was written, as the incident screens
    // decide it (security review 14, H2): the report, and the comments
    // written as the reporter, its prints made as the reporter
    // (security review 31, H1), and the photos they sent with it. Whatever else the reporter did, as one of
    // the incident's handlers, is theirs by name, as on the timeline.
    return sql`(a.action = any(${list(MASKABLE)}) and a.entity_type = 'incident' and not coalesce(${reporterToldTo(auth)}, false) and (
      a.action = 'incident_reported'
      or (a.action in ('incident_commented', 'incident_printed', 'attachment_added') and coalesce((a.changes ->> 'byReporter')::boolean, false))))`;
  }

  /** The filters, as SQL over `audit_log a`; null when nothing can match. */
  private async whereOf(tx: Transaction, auth: AuthContext, filters: TrailFilters): Promise<SQL | null> {
    const shown = this.shownActions(auth);
    let actions = shown;
    if (filters.area) actions = actions.filter((a) => AUDIT_ACTIONS[a].area === filters.area);
    if (filters.actions) actions = actions.filter((a) => filters.actions!.includes(a));
    if (actions.length === 0) return null;
    const parts: SQL[] = [sql`a.action = any(${list(actions)})`];
    const zone = auth.tenant.timeZone;
    if (filters.from) parts.push(sql`a.occurred_at >= ${startOfDay(filters.from, zone)}`);
    if (filters.to) parts.push(sql`a.occurred_at < ${startOfDay(shiftDay(filters.to, 1), zone)}`);
    if (filters.actorId) {
      // Never an entry whose actor the caller may not see.
      parts.push(sql`a.actor_id = ${filters.actorId}::uuid and not ${this.maskedSql(auth)}`);
    }
    if (filters.reference) {
      // An incident's reference or a document's number, as written; an
      // investigation's, a risk's, an action's, a committee meeting's or a
      // third-party provider's reference (INV-, RSK-, ACT-, CMT-, TPP-), in
      // any case (quality review 8; security review 35, I2).
      const upper = filters.reference.toUpperCase();
      const { rows } = await tx.execute<{ type: string; id: string }>(sql`
        select 'incident' as type, id from incidents where reference = ${filters.reference}
        union all
        select 'document', id from documents where number = ${filters.reference}
        union all
        select 'investigation', id from investigations where reference = ${upper}
        union all
        select 'risk', id from risks where reference = ${upper}
        union all
        select 'action', id from actions where reference = ${upper}
        union all
        select 'committee_meeting', id from committee_meetings where reference = ${upper}
        union all
        select 'provider', id from providers where reference = ${upper}`);
      if (rows.length === 0) return null;
      parts.push(
        sql`(${sql.join(rows.map((r) => sql`(a.entity_type = ${r.type} and a.entity_id = ${r.id}::uuid)`), sql` or `)})`,
      );
    } else if (filters.entityType) {
      parts.push(sql`a.entity_type = ${filters.entityType}`);
      if (filters.entityId) parts.push(sql`a.entity_id = ${filters.entityId}::uuid`);
    }
    return sql.join(parts, sql` and `);
  }

  /** The entries' rows: with their seal, their actor, their record. */
  private async rows(
    tx: Transaction,
    auth: AuthContext,
    where: SQL,
    page: { before?: { at: string; id: string }; limit: number },
  ) {
    const has = (m: string) => (auth.tenant.modules as string[]).includes(m);
    const seesIncident = has('incidents') ? sql`coalesce(${visibleTo(auth)}, false)` : sql`false`;
    const seesDocument = has('policies')
      ? sql`coalesce(${documentVisible(await viewerOf(tx, auth, this.engine), this.engine)}, false)`
      : sql`false`;
    const may = (p: Parameters<typeof covers>[1]) => (covers(auth, p, null) ? sql`true` : sql`false`);
    const { rows } = await tx.execute<Row>(sql`
      select a.id,
             to_char(a.occurred_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as at,
             to_char(a.occurred_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as at_sort,
             a.occurred_at::text as occurred_at,
             a.actor_id, u.name as actor_name, u.kind as actor_kind, ou.type as unit_type, a.action, a.entity_type, a.entity_id, a.changes,
             a.ip_address, c.seq::text as seq, c.sealed_late,
             ${this.maskedSql(auth)} as masked,
             coalesce(${reporterToldTo(auth)}, false) as told,
             case a.entity_type
               when 'incident' then ${incidents.reference}
               when 'document' then ${documents.number}
               when 'investigation' then inv.reference
               when 'risk' then rk.reference
               when 'action' then act.reference
               when 'committee_meeting' then cm.reference
               when 'provider' then tpp.reference
             end as label_text,
             case a.entity_type
               when 'user' then eu.name
               when 'role' then r.name
               when 'org_unit' then ou.name
               when 'document_type' then dt.name
               when 'document_category' then dc.name
               when 'approval_route' then to_jsonb(ar.name)
             end as label_name,
             case a.entity_type
               when 'incident' then ${incidents.id} is not null and ${seesIncident}
               when 'document' then ${documents.id} is not null and ${seesDocument}
               when 'user' then eu.id is not null and ${may('users.manage')}
               when 'role' then r.id is not null and ${may('roles.manage')}
               when 'org_unit' then ou.id is not null and ${may('organization.manage')}
               else false
             end as can_open
      from audit_log a
      left join audit_chain c on c.tenant_id = a.tenant_id and c.entry_id = a.id
      left join users u on u.id = a.actor_id
      left join ${incidents} on a.entity_type = 'incident' and ${incidents.id} = a.entity_id
      left join ${documents} on a.entity_type = 'document' and ${documents.id} = a.entity_id
      left join users eu on a.entity_type = 'user' and eu.id = a.entity_id
      left join roles r on a.entity_type = 'role' and r.id = a.entity_id
      left join org_units ou on a.entity_type = 'org_unit' and ou.id = a.entity_id
      left join document_types dt on a.entity_type = 'document_type' and dt.id = a.entity_id
      left join document_categories dc on a.entity_type = 'document_category' and dc.id = a.entity_id
      left join approval_routes ar on a.entity_type = 'approval_route' and ar.id = a.entity_id
      left join investigations inv on a.entity_type = 'investigation' and inv.id = a.entity_id
      left join risks rk on a.entity_type = 'risk' and rk.id = a.entity_id
      left join actions act on a.entity_type = 'action' and act.id = a.entity_id
      left join committee_meetings cm on a.entity_type = 'committee_meeting' and cm.id = a.entity_id
      left join providers tpp on a.entity_type = 'provider' and tpp.id = a.entity_id
      where ${where}
        ${page.before ? sql`and (a.occurred_at, a.id) < (${page.before.at}::timestamptz, ${page.before.id}::uuid)` : sql``}
      order by a.occurred_at desc, a.id desc
      limit ${page.limit}`);
    return rows;
  }

  /**
   * What the ids of these entries' details stand for, for their sentences:
   * people, roles and units by name, documents by number, incidents by
   * reference, in one statement.
   */
  private async namesFor(tx: Transaction, rows: Row[]) {
    const ids = new Set<string>();
    for (const r of rows) idsIn(r.changes, ids);
    const names = new Map<string, string | Localized>();
    if (ids.size === 0) return names;
    const list = sql`array[${sql.join([...ids].map((id) => sql`${id}`), sql`, `)}]::uuid[]`;
    const { rows: found } = await tx.execute<{ id: string; label: string | Localized }>(sql`
      select id::text as id, to_jsonb(name) as label from users where id = any(${list})
      union all select id::text, to_jsonb(name) from roles where id = any(${list})
      union all select id::text, to_jsonb(name) from org_units where id = any(${list})
      union all select id::text, to_jsonb(name) from document_types where id = any(${list})
      union all select id::text, to_jsonb(name) from document_categories where id = any(${list})
      union all select id::text, to_jsonb(name) from approval_routes where id = any(${list})
      union all select id::text, to_jsonb(number) from documents where id = any(${list})
      union all select id::text, to_jsonb(reference) from incidents where id = any(${list})`);
    for (const f of found) names.set(f.id, f.label);
    return names;
  }

  /**
   * One entry as the viewer shows it. `sealedBefore`: see
   * `sealedBeforeIn`. `ctx`: the language its sentences are in.
   */
  private shown(row: Row, sealedBefore: number, ctx: DetailContext, auth: AuthContext) {
    const info = AUDIT_ACTIONS[row.action];
    const details = row.changes ? { ...row.changes } : null;
    if (details) {
      // Keys entries written before held, which nothing shows: Trustline
      // staff's email (security review 14, info).
      for (const key of (info as { legacy?: readonly string[] }).legacy ?? []) delete details[key];
    }
    if (row.masked && details) {
      // Nothing that tells who reported, nor that a report was anonymous:
      // through the public link, a report always is (review 14, M1).
      delete details.anonymous;
      delete details.byReporter;
      delete details.channel;
    }
    let actor: Actor;
    if (row.masked) actor = { kind: 'reporter' };
    else if (row.actor_id) {
      actor = { kind: 'person', id: row.actor_id, name: row.actor_name, external: row.actor_kind === 'external_reviewer' };
    }
    else if ((BY_PLATFORM as string[]).includes(row.action)) {
      const name = row.changes?.platformAdminName;
      actor = { kind: 'trustline_staff', name: typeof name === 'string' ? name : null };
    } else if (
      row.entity_type === 'incident' &&
      row.told &&
      (row.action === 'incident_reported' || row.changes?.byReporter === true)
    ) {
      actor = { kind: 'anonymous' };
    } else actor = { kind: 'system' };
    return {
      id: row.id,
      seq: row.seq === null ? null : Number(row.seq),
      at: row.at,
      actor,
      action: row.action,
      area: info.area,
      entity: row.entity_type
        ? {
            type: row.entity_type,
            id: row.entity_id,
            label: row.label_text ?? row.label_name,
            canOpen: row.can_open,
          }
        : null,
      details,
      detailLines: detailLines(row.action, details, ctx),
      // The address, for sign-in entries only, while it is kept; never to
      // an external reviewer (security review 14, info).
      ip: info.area === 'sign_in' && !row.masked && auth.user.kind !== 'external_reviewer' ? row.ip_address : null,
      // Recorded before the trail was sealed: by its number, which the
      // chain covers, never by the seal's own column.
      sealedLate: row.seq !== null && Number(row.seq) <= sealedBefore,
    };
  }

  /** A page of entries, newest first, by key, with a total capped at 10,000. */
  entries(auth: AuthContext, input: TrailFilters & { before?: string; pageSize: number; locale: Locale }) {
    const { before, pageSize, locale, ...filters } = input;
    const cursor = before ? readCursor(before) : null;
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const where = await this.whereOf(tx, auth, filters);
      if (!where) return { items: [], more: false, next: null, total: 0, totalCapped: false };
      const rows = await this.rows(tx, auth, where, { before: cursor ?? undefined, limit: pageSize + 1 });
      const { rows: counted } = await tx.execute<{ n: number }>(sql`
        select count(*)::int as n from (
          select 1 from audit_log a
          left join ${incidents} on a.entity_type = 'incident' and ${incidents.id} = a.entity_id
          where ${where} limit ${TOTAL_CAP + 1}) t`);
      const { sealedBefore } = await sealedBeforeIn(tx);
      const page = rows.slice(0, pageSize);
      const more = rows.length > pageSize;
      const ctx = { words: auditWording(locale, profileOf(auth.tenant)), locale, profile: profileOf(auth.tenant), defaultLocale: auth.tenant.defaultLocale, names: await this.namesFor(tx, page) };
      return {
        items: page.map((r) => this.shown(r, sealedBefore, ctx, auth)),
        more,
        next: more ? cursorOf(page.at(-1)!) : null,
        total: Math.min(counted[0].n, TOTAL_CAP),
        totalCapped: counted[0].n > TOTAL_CAP,
      };
    });
  }

  /**
   * The filtered trail as a CSV file, in the caller's language, at most
   * 50,000 rows, newest first. Audited, with its filters.
   */
  exportEntries(auth: AuthContext, filters: TrailFilters, locale: Locale) {
    const zone = auth.tenant.timeZone;
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const words = auditWording(locale, profileOf(auth.tenant));
      const where = await this.whereOf(tx, auth, filters);
      const rows = where ? await this.rows(tx, auth, where, { limit: EXPORT_CAP }) : [];
      const { sealedBefore } = await sealedBeforeIn(tx);
      const ctx = { words, locale, profile: profileOf(auth.tenant), defaultLocale: auth.tenant.defaultLocale, names: await this.namesFor(tx, rows) };
      const body = csv(
        this.csvHeadings(locale, zone),
        rows.map((row) => this.csvCells(row, this.shown(row, sealedBefore, ctx, auth), locale, auth)),
      );
      await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'audit_entries_exported', 'tenant', auth.tenant.id, {
        filters: { ...filters },
        locale,
        rows: rows.length,
      });
      return { body, fileName: csvFileName('audit-trail', dayOf(new Date(), zone)) };
    });
  }

  /** The CSV file's headings, in one language. */
  csvHeadings(locale: Locale, zone: string) {
    const words = AUDIT_WORDING[locale];
    return [
      words.csv.seq,
      // The organization's time zone, as the times are in it.
      words.csv.at.replace('{zone}', zone),
      words.csv.who,
      words.csv.area,
      words.csv.action,
      words.csv.recordType,
      words.csv.record,
      words.csv.details,
      words.csv.address,
      words.csv.sealedLate,
    ];
  }

  /** One entry as a line of the CSV file, in one language. */
  private csvCells(row: Row, e: ReturnType<TrailService['shown']>, locale: Locale, auth: AuthContext): Cell[] {
    const words = auditWording(locale, profileOf(auth.tenant));
    const zone = auth.tenant.timeZone;
    const name = (value: Localized | string | null | undefined) =>
      value == null ? null : typeof value === 'string' ? value : pickText(value, locale, auth.tenant.defaultLocale);
    const who = (actor: Actor) =>
      actor.kind === 'person'
        ? actor.name
          ? actor.external
            ? words.csv.externalReviewer.replace('{name}', name(actor.name)!)
            : name(actor.name)
          : words.csv.formerUser
        : actor.kind === 'trustline_staff'
          ? actor.name
            ? `${words.actors.trustline_staff} (${actor.name})`
            : words.actors.trustline_staff
          : words.actors[actor.kind];
    return [
      e.seq,
      momentIn(new Date(row.occurred_at), zone),
      who(e.actor),
      words.areas[e.area],
      words.actions[e.action],
      e.entity
        ? e.entity.type === 'org_unit' && row.unit_type
          ? words.unitTypes[row.unit_type]
          : words.entities[e.entity.type]
        : null,
      e.entity ? name(e.entity.label) : null,
      e.detailLines.length > 0 ? e.detailLines.join(words.details.separator) : null,
      e.ip,
      e.sealedLate ? words.csv.yes : words.csv.no,
    ];
  }

  /**
   * The whole trail as CSV lines, newest first, in one language, as `auth`
   * may see it, in the caller's transaction (a full data export's moment):
   * by pages, with no cap. Not audited here: the export is.
   */
  async writeWordedIn(tx: Transaction, auth: AuthContext, locale: Locale, write: (cells: Cell[]) => Promise<void>) {
    const where = await this.whereOf(tx, auth, {});
    if (!where) return 0;
    const { sealedBefore } = await sealedBeforeIn(tx);
    let before: { at: string; id: string } | undefined;
    let count = 0;
    for (;;) {
      const rows = await this.rows(tx, auth, where, { before, limit: WORDED_PAGE });
      if (rows.length === 0) break;
      const ctx = { words: auditWording(locale, profileOf(auth.tenant)), locale, profile: profileOf(auth.tenant), defaultLocale: auth.tenant.defaultLocale, names: await this.namesFor(tx, rows) };
      for (const row of rows) await write(this.csvCells(row, this.shown(row, sealedBefore, ctx, auth), locale, auth));
      count += rows.length;
      if (rows.length < WORDED_PAGE) break;
      const last = rows.at(-1)!;
      before = { at: last.at_sort, id: last.id };
    }
    return count;
  }

  /**
   * The chain file of a range of entries (docs/specs/audit-trail.md,
   * "The chain file format"), written line by line to `write` as it is
   * read, by number, with no cap. Audited.
   */
  chainFile(
    auth: AuthContext,
    range: { fromSeq?: number; toSeq?: number },
    write: (line: string) => Promise<void>,
  ) {
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const { first, last, entries, withheld } = await this.writeChainIn(tx, auth, range, write);
      await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'audit_chain_exported', 'tenant', auth.tenant.id, {
        fromSeq: first,
        toSeq: last,
        entries,
        withheld,
      });
      return { fileName: `audit-chain-${auth.tenant.slug.replace(/[^A-Za-z0-9-]/g, '-')}-${first}-${last}.jsonl` };
    });
  }

  /**
   * The chain file's lines, as `auth` may see them, in the caller's
   * transaction (the chain file route, and a full data export's moment).
   * Not audited here.
   */
  async writeChainIn(
    tx: Transaction,
    auth: AuthContext,
    range: { fromSeq?: number; toSeq?: number },
    write: (line: string) => Promise<void>,
  ) {
    const shown = this.shownActions(auth);
    {
      const { rows: heads } = await tx.execute<{ seq: string | null }>(sql`select seq::text as seq from audit_chain_heads`);
      const head = Number(heads[0]?.seq ?? 0);
      const first = Math.max(1, range.fromSeq ?? 1);
      const last = Math.min(head, range.toSeq ?? head);
      const { rows: before } = await tx.execute<{ hash: string }>(
        sql`select hash from audit_chain where seq = ${first - 1}`,
      );
      const { rows: checkpoints } = await tx.execute<{
        seq: string; hash: string; at: Date; key_id: string | null; signature: string | null;
      }>(sql`
        select seq::text as seq, hash, at, key_id, signature from audit_chain_checkpoints
        where seq <= ${last} and (seq >= ${first} or seq = (select max(seq) from audit_chain_checkpoints where seq <= ${first}))
        order by seq, at`);
      await write(
        JSON.stringify({
          type: 'header',
          format: 'trustline-audit-chain',
          version: 1,
          tenant: auth.tenant.id,
          organization: auth.tenant.slug,
          firstSeq: first,
          lastSeq: last,
          previousHash: first === 1 ? '0'.repeat(64) : (before[0]?.hash ?? null),
          madeAt: new Date().toISOString(),
          publicKeys: this.keys.published,
        }),
      );
      const { sealedBefore } = await sealedBeforeIn(tx);
      // The redaction register's rows of the range, as stored: what whoever
      // checks the file needs to read on past a masked entry, as the full
      // check does (the format, "The redaction lines"). Read under the
      // tenant policy; the words are the trail's own (who ordered it, why)
      // and the operator's name, which the client is shown.
      const { rows: registered } = await tx.execute<{
        id: string; seq: string; entry_id: string; field_path: string[]; marker: string | null; original_body_hash: string;
        redacted_body_hash: string; ordered_by: string; reason: string; operator: string | null; redacted_at: string;
        key_id: string | null; signature: string | null;
      }>(sql`
        select id::text as id, seq::text as seq, entry_id::text as entry_id, field_path, marker, original_body_hash, redacted_body_hash,
               ordered_by, reason, operator,
               to_char(redacted_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as redacted_at, key_id, signature
        from audit_redactions
        where tenant_id = ${auth.tenant.id}::uuid and seq between ${first} and ${last}
        order by seq, redacted_at, id`);
      const redactions = new Map<number, typeof registered>();
      for (const r of registered) redactions.set(Number(r.seq), [...(redactions.get(Number(r.seq)) ?? []), r]);
      let entries = 0;
      let withheld = 0;
      for (let from = first; from <= last; from += CHAIN_BATCH) {
        const { rows } = await tx.execute<{
          seq: string; entry_id: string; prev_hash: string; body_hash: string; hash: string;
          ip_commitment: string | null; sealed_late: boolean; id: string | null; tenant_id: string | null;
          occurred_at: string | null; actor_id: string | null; action: string | null;
          entity_type: string | null; entity_id: string | null; changes: string | null;
          ip_address: string | null; ip_salt: string | null; masked: boolean | null;
        }>(sql`
          select c.seq::text as seq, c.entry_id, c.prev_hash, c.body_hash, c.hash, c.ip_commitment, c.sealed_late,
                 a.id, a.tenant_id::text as tenant_id,
                 to_char(a.occurred_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as occurred_at,
                 a.actor_id::text as actor_id, a.action, a.entity_type, a.entity_id::text as entity_id,
                 a.changes::text as changes, a.ip_address, a.ip_salt,
                 ${this.maskedSql(auth)} as masked
          from audit_chain c
          left join audit_log a on a.id = c.entry_id and a.tenant_id = c.tenant_id
          left join ${incidents} on a.entity_type = 'incident' and ${incidents.id} = a.entity_id
          where c.seq between ${from} and ${Math.min(from + CHAIN_BATCH - 1, last)}
          order by c.seq`);
        for (const r of rows) {
          entries++;
          const line: Record<string, unknown> = {
            type: 'entry',
            seq: Number(r.seq),
            entryId: r.entry_id,
            prevHash: r.prev_hash,
            hash: r.hash,
            sealedLate: Number(r.seq) <= sealedBefore,
          };
          // In full only what the caller may see in full: not a masked
          // entry, nor one of a module that is off, nor one gone.
          const full = r.id !== null && !r.masked && (shown as string[]).includes(r.action!);
          if (full) {
            // The body and its hash, only where the caller may see it all:
            // a withheld entry's body hash would let its few unknown values
            // (who reported, whether anonymously) be found by trying them
            // (security review 14, H1). Its link still holds.
            line.bodyHash = r.body_hash;
            line.body = bodyOf(
              {
                id: r.id!,
                tenantId: r.tenant_id!,
                occurredAt: r.occurred_at!,
                actorId: r.actor_id,
                action: r.action!,
                entityType: r.entity_type,
                entityId: r.entity_id,
                changes: r.changes,
              },
              Number(r.seq),
              r.ip_commitment,
            );
            // While kept, the address and its salt, to check against the
            // commitment the body holds; never to an external reviewer.
            if (r.ip_address !== null && auth.user.kind !== 'external_reviewer') {
              line.ip = r.ip_address;
              line.ipSalt = r.ip_salt;
            }
          } else withheld++;
          await write(JSON.stringify(line));
          // Its redactions, only with an entry given in full: a row's
          // hashes are the body's, which a withheld entry keeps back.
          for (const x of full ? (redactions.get(Number(r.seq)) ?? []) : []) {
            await write(
              JSON.stringify({
                type: 'redaction',
                id: x.id,
                tenant: auth.tenant.id,
                seq: Number(x.seq),
                entryId: x.entry_id,
                fieldPath: x.field_path,
                marker: x.marker,
                originalBodyHash: x.original_body_hash,
                redactedBodyHash: x.redacted_body_hash,
                orderedBy: x.ordered_by,
                reason: x.reason,
                operator: x.operator,
                redactedAt: x.redacted_at,
                keyId: x.key_id,
                signature: x.signature,
              }),
            );
          }
        }
      }
      for (const cp of checkpoints) {
        await write(
          JSON.stringify({
            type: 'checkpoint',
            tenant: auth.tenant.id,
            seq: Number(cp.seq),
            hash: cp.hash,
            at: new Date(cp.at).toISOString(),
            keyId: cp.key_id,
            signature: cp.signature,
          }),
        );
      }
      return { first, last, entries, withheld };
    }
  }

  /** The signed checkpoints, between two days, as a JSON file. Audited. */
  checkpoints(auth: AuthContext, range: { from?: string; to?: string }) {
    const zone = auth.tenant.timeZone;
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const { rows } = await tx.execute<{
        seq: string; hash: string; at: Date; key_id: string | null; signature: string | null;
      }>(sql`
        select seq::text as seq, hash, at, key_id, signature from audit_chain_checkpoints
        where true
          ${range.from ? sql`and at >= ${startOfDay(range.from, zone)}` : sql``}
          ${range.to ? sql`and at < ${startOfDay(shiftDay(range.to, 1), zone)}` : sql``}
        order by seq, at`);
      await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'audit_checkpoints_exported', 'tenant', auth.tenant.id, {
        from: range.from ?? null,
        to: range.to ?? null,
        checkpoints: rows.length,
      });
      return {
        file: {
          format: 'trustline-audit-checkpoints',
          version: 1,
          tenant: auth.tenant.id,
          organization: auth.tenant.slug,
          madeAt: new Date().toISOString(),
          publicKeys: this.keys.published,
          checkpoints: rows.map((cp) => ({
            tenant: auth.tenant.id,
            seq: Number(cp.seq),
            hash: cp.hash,
            at: new Date(cp.at).toISOString(),
            keyId: cp.key_id,
            signature: cp.signature,
          })),
        },
        fileName: `audit-checkpoints-${auth.tenant.slug.replace(/[^A-Za-z0-9-]/g, '-')}-${dayOf(new Date(), zone)}.json`,
      };
    });
  }
}
