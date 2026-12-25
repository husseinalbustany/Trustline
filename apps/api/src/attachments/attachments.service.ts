import { createHash, randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import { and, asc, count, desc, eq, isNull, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { Transaction } from '../database/client.js';
import { attachments, users } from '../database/schema.js';
import { TenantDb } from '../database/tenant-db.service.js';
import type { AuthContext } from '../identity/auth.service.js';
import { profileValues } from '../identity/industry-profiles.js';
import { ProvisioningService } from '../identity/provisioning.service.js';
import { containsCardNumber } from '../security/card-numbers.js';
import { allows } from '../subscriptions/entitlements.service.js';
import { MAX_FILES_EVER_PER_RECORD, MAX_FILES_PER_RECORD, cleanName, detect } from './file-type.js';
import { AttachmentRegistry, type AttachmentAccess, type AttachmentPurpose, type AttachmentRecordType } from './registry.js';
import { storeFromEnvironment, type AttachmentStore } from './store.js';

export const SCAN_VARIABLE = 'ATTACHMENT_SCAN';
export type ScanMode = 'none' | 'azure-defender' | 'required';
/** How long a file may wait for its malware verdict before it is taken for a failed scan. */
const SCAN_WAIT_MS = 24 * 3_600_000;
/** How often the verdict is asked for one file, at most. */
const SCAN_ASK_EVERY_MS = 60_000;

const remover = alias(users, 'remover');
const uploader = alias(users, 'uploader');

/** What the API returns for an attachment: never its storage key. */
const fields = {
  id: attachments.id,
  recordType: attachments.recordType,
  recordId: attachments.recordId,
  purpose: attachments.purpose,
  fileName: attachments.fileName,
  contentType: attachments.contentType,
  sizeBytes: attachments.sizeBytes,
  sha256: attachments.sha256,
  scanStatus: attachments.scanStatus,
  uploadedAt: attachments.uploadedAt,
  uploadedBy: { id: uploader.id, name: uploader.name },
  byReporter: attachments.byReporter,
  removedAt: attachments.removedAt,
  removedBy: { id: remover.id, name: remover.name },
  removeReason: attachments.removeReason,
};

/**
 * Evidence file attachments (docs/specs/attachments.md): added to, listed
 * on, downloaded from and removed from a record of a module, by that
 * module's own rules (AttachmentRegistry). Every change, and every download,
 * is audited with the file's SHA-256 in the same transaction.
 */
@Injectable()
export class AttachmentsService {
  private readonly logger = new Logger(AttachmentsService.name);
  readonly store: AttachmentStore;
  readonly problem: string | null;
  readonly scanMode: ScanMode;

  constructor(
    private readonly tenantDb: TenantDb,
    private readonly provisioning: ProvisioningService,
    private readonly registry: AttachmentRegistry,
  ) {
    const { store, problem } = storeFromEnvironment();
    this.store = store;
    const mode = (process.env[SCAN_VARIABLE]?.trim() || 'none') as ScanMode;
    this.scanMode = (['none', 'azure-defender', 'required'] as const).includes(mode) ? mode : 'none';
    this.problem =
      problem ??
      (!['none', 'azure-defender', 'required'].includes(mode)
        ? `${SCAN_VARIABLE} must be none, azure-defender or required`
        : this.scanMode !== 'none' && store.kind !== 'azure-blob'
          ? `${SCAN_VARIABLE}=${this.scanMode} needs ATTACHMENT_STORE=azure-blob`
          : null);
  }

  /** Lets a test put another store in place. */
  useStore(store: AttachmentStore) {
    (this as { store: AttachmentStore }).store = store;
  }

  /**
   * The files still kept on a record (not removed), by id, inside the
   * caller's transaction: for a module that signs over its evidence
   * (security review 38, item 1). The caller has checked access.
   */
  kept(tx: Transaction, type: AttachmentRecordType, recordId: string) {
    return tx
      .select({ id: attachments.id, sha256: attachments.sha256 })
      .from(attachments)
      .where(and(eq(attachments.recordType, type), eq(attachments.recordId, recordId), isNull(attachments.removedAt)))
      .orderBy(asc(attachments.id));
  }

  /** The record as its module answers for this caller; 404 for what they may not see. */
  private async access(tx: Transaction, auth: AuthContext, type: AttachmentRecordType, recordId: string, adding = false): Promise<AttachmentAccess> {
    const resolver = this.registry.resolverOf(type);
    if (!resolver) throw new NotFoundException();
    const found = await resolver(tx, auth, recordId);
    if (!found || !(found.canSee || (adding && found.addsUnseen))) throw new NotFoundException();
    const { modules, subscription } = auth.tenant;
    if (!allows({ modules, status: subscription.status }, found.module)) throw new NotFoundException();
    return found;
  }

  private guardsCards(auth: AuthContext) {
    return profileValues(auth.tenant.industryProfile).cardNumberGuard;
  }

  /** `POST /attachments`: a file added to a record. */
  async upload(
    auth: AuthContext,
    input: { recordType: AttachmentRecordType; recordId: string; purpose: AttachmentPurpose; rawName: string },
    bytes: Buffer,
    ip: string | null,
  ) {
    const fileName = cleanName(input.rawName);
    if (!fileName) throw new BadRequestException({ code: 'invalid_file_name' });
    const kind = detect(bytes, fileName);
    if (!kind) throw new UnsupportedMediaTypeException({ code: 'file_type_not_allowed' });
    // No cardholder data (industry profiles, decision 10): the name, and a
    // text file's whole content. Nothing of either is said back or logged.
    if (this.guardsCards(auth) && (containsCardNumber(fileName) || (kind.text && containsCardNumber(bytes.toString('utf8'))))) {
      throw new BadRequestException({ code: 'card_number_detected' });
    }
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    const id = randomUUID();
    const storageKey = `${auth.tenant.id}/${id}`;
    let stored = false;
    try {
      return await this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
        const record = await this.access(tx, auth, input.recordType, input.recordId, true);
        if (!record.canAdd) throw new ForbiddenException({ code: 'missing_permission' });
        if (!record.purposes.includes(input.purpose)) throw new BadRequestException({ code: 'purpose_not_allowed' });
        if (!record.open) throw new ConflictException({ code: 'record_closed' });
        // One addition to a record at a time, so the counts hold.
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext('attachments:' || ${input.recordId}))`);
        const [counts] = await tx
          .select({ all: count(), kept: sql<number>`count(*) filter (where ${attachments.removedAt} is null)`.mapWith(Number) })
          .from(attachments)
          .where(and(eq(attachments.recordType, input.recordType), eq(attachments.recordId, input.recordId)));
        if (counts.kept >= MAX_FILES_PER_RECORD || counts.all >= MAX_FILES_EVER_PER_RECORD) {
          throw new ConflictException({ code: 'too_many_files', max: counts.kept >= MAX_FILES_PER_RECORD ? MAX_FILES_PER_RECORD : MAX_FILES_EVER_PER_RECORD });
        }
        await tx.insert(attachments).values({
          id,
          tenantId: auth.tenant.id,
          recordType: input.recordType,
          recordId: input.recordId,
          purpose: input.purpose,
          fileName,
          contentType: kind.contentType,
          sizeBytes: bytes.length,
          sha256,
          storageKey,
          scanStatus: this.scanMode === 'none' ? 'not_scanned' : 'pending',
          uploadedBy: auth.user.id,
          byReporter: record.addsUnseen === true,
        });
        await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'attachment_added', record.auditEntity.type, record.auditEntity.id, {
          recordType: input.recordType,
          recordId: input.recordId,
          purpose: input.purpose,
          fileName,
          contentType: kind.contentType,
          sizeBytes: bytes.length,
          sha256,
          ...(record.addsUnseen && { byReporter: true }),
        }, ip);
        // The bytes last: a refusal above stores nothing.
        await this.store.put(storageKey, bytes);
        stored = true;
        return this.one(tx, id, record);
      });
    } catch (error) {
      if (stored) await this.store.delete(storageKey).catch(() => undefined);
      throw error;
    }
  }

  private async one(tx: Transaction, id: string, record: AttachmentAccess) {
    const [row] = await tx
      .select(fields)
      .from(attachments)
      .innerJoin(uploader, eq(uploader.id, attachments.uploadedBy))
      .leftJoin(remover, eq(remover.id, attachments.removedBy))
      .where(eq(attachments.id, id));
    return shape(row, record);
  }

  /** `GET /attachments`: a record's files, removed ones marked, newest first. */
  list(auth: AuthContext, recordType: AttachmentRecordType, recordId: string) {
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const record = await this.access(tx, auth, recordType, recordId);
      const rows = await tx
        .select({ ...fields, uploadedById: attachments.uploadedBy })
        .from(attachments)
        .innerJoin(uploader, eq(uploader.id, attachments.uploadedBy))
        .leftJoin(remover, eq(remover.id, attachments.removedBy))
        .where(and(eq(attachments.recordType, recordType), eq(attachments.recordId, recordId)))
        .orderBy(desc(attachments.uploadedAt), desc(attachments.id));
      return {
        canAdd: record.canAdd && record.open,
        purposes: record.purposes,
        items: rows.map(({ uploadedById, ...row }) => ({
          ...shape(row, record),
          canRemove: record.open && row.removedAt === null && (uploadedById === auth.user.id || record.canRemoveAny),
        })),
      };
    });
  }

  /** The row of an attachment this client has, locked if asked; 404 otherwise. */
  private async row(tx: Transaction, id: string, lock = false) {
    const query = tx.select().from(attachments).where(eq(attachments.id, id));
    const [row] = lock ? await query.for('update') : await query;
    if (!row) throw new NotFoundException();
    return row;
  }

  /**
   * The malware verdict of a file still waiting for one, asked of the store
   * at most once a minute; an infected file loses its bytes. Audited.
   */
  private async settleScan(tx: Transaction, auth: AuthContext, row: typeof attachments.$inferSelect, record: AttachmentAccess) {
    if (row.scanStatus !== 'pending') return row.scanStatus;
    const now = Date.now();
    if (row.scanCheckedAt && now - row.scanCheckedAt.getTime() < SCAN_ASK_EVERY_MS) return 'pending';
    let verdict: 'clean' | 'infected' | null = null;
    try {
      verdict = (await this.store.scanVerdict?.(row.storageKey)) ?? null;
    } catch (error) {
      this.logger.warn(`Malware verdict not read: ${(error as Error).message}`);
    }
    const status = verdict ?? (now - row.uploadedAt.getTime() > SCAN_WAIT_MS ? 'scan_failed' : 'pending');
    await tx.update(attachments).set({ scanStatus: status, scanCheckedAt: new Date() }).where(eq(attachments.id, row.id));
    if (status !== 'pending') {
      await this.provisioning.audit(tx, auth.tenant.id, null, 'attachment_scanned', record.auditEntity.type, record.auditEntity.id, {
        recordType: row.recordType,
        recordId: row.recordId,
        sha256: row.sha256,
        result: status,
      });
    }
    if (status === 'infected') await this.store.delete(row.storageKey).catch(() => undefined);
    return status;
  }

  /** `GET /attachments/:id/download`: the bytes, checked against their hash. Audited. */
  async download(auth: AuthContext, id: string, ip: string | null) {
    const outcome = await this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const row = await this.row(tx, id, true);
      const record = await this.access(tx, auth, row.recordType, row.recordId);
      if (row.removedAt) return { refused: 'file_removed' as const };
      const status = await this.settleScan(tx, auth, row, record);
      if (status === 'pending') return { refused: 'scan_pending' as const };
      if (status === 'infected') return { refused: 'file_infected' as const };
      if (status === 'scan_failed') return { refused: 'scan_failed' as const };
      const bytes = await this.store.get(row.storageKey);
      if (createHash('sha256').update(bytes).digest('hex') !== row.sha256) {
        this.logger.error(`Attachment ${row.id} does not match its hash`);
        throw new InternalServerErrorException({ code: 'attachment_corrupt' });
      }
      await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'attachment_downloaded', record.auditEntity.type, record.auditEntity.id, {
        recordType: row.recordType,
        recordId: row.recordId,
        sha256: row.sha256,
      }, ip);
      return { bytes, fileName: row.fileName, sha256: row.sha256 };
    });
    // The scan's verdict is kept even when the download is refused.
    if ('refused' in outcome) throw new ConflictException({ code: outcome.refused });
    return outcome;
  }

  /** `POST /attachments/:id/remove`: its bytes deleted, the row marked, while the record is open. */
  async remove(auth: AuthContext, id: string, reason: string, ip: string | null) {
    const result = await this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const row = await this.row(tx, id, true);
      const record = await this.access(tx, auth, row.recordType, row.recordId);
      if (row.removedAt) throw new ConflictException({ code: 'already_removed' });
      if (row.uploadedBy !== auth.user.id && !record.canRemoveAny) throw new ForbiddenException({ code: 'missing_permission' });
      if (!record.open) throw new ConflictException({ code: 'record_closed' });
      await tx
        .update(attachments)
        .set({ removedAt: new Date(), removedBy: auth.user.id, removeReason: reason })
        .where(and(eq(attachments.id, id), isNull(attachments.removedAt)));
      await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'attachment_removed', record.auditEntity.type, record.auditEntity.id, {
        recordType: row.recordType,
        recordId: row.recordId,
        sha256: row.sha256,
        reason,
      }, ip);
      return { key: row.storageKey, shown: await this.one(tx, id, record) };
    });
    // After the commit: a removal that did not commit keeps its bytes.
    await this.store.delete(result.key).catch((error: Error) => this.logger.error(`Removed attachment's bytes not deleted: ${error.message}`));
    return result.shown;
  }
}

type Row = {
  uploadedBy: { id: string; name: unknown } | null;
  byReporter: boolean;
  removedAt: Date | null;
  removedBy: { id: string; name: unknown } | null;
  removeReason: string | null;
} & Record<string, unknown>;

/**
 * Removed: who, when and why together; null otherwise. Who added it is
 * null where that would name an incident's reporter to someone not told it.
 */
function shape<T extends Row>(row: T, record: AttachmentAccess) {
  const { removedAt, removedBy, removeReason, byReporter, uploadedBy, ...rest } = row;
  const hidden = byReporter && record.toldReporter === false;
  return { ...rest, uploadedBy: hidden ? null : uploadedBy, removed: removedAt ? { at: removedAt, by: removedBy, reason: removeReason } : null };
}
