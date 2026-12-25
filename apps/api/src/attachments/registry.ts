import { Injectable } from '@nestjs/common';
import type { AuditEntityType } from '../audit/actions.js';
import type { Transaction } from '../database/client.js';
import type { attachmentPurpose, attachmentRecordType } from '../database/schema.js';
import type { AuthContext } from '../identity/auth.service.js';
import type { ModuleKey } from '../subscriptions/modules.js';

export type AttachmentRecordType = (typeof attachmentRecordType.enumValues)[number];
export type AttachmentPurpose = (typeof attachmentPurpose.enumValues)[number];

/**
 * What a module says of one of its records to the attachments area, for one
 * caller, by its own rules (docs/specs/attachments.md, "Who may do what").
 * The attachments area never reads the module's tables.
 */
export type AttachmentAccess = {
  /** The module the record is of: off for the client, its files are 404. */
  module: ModuleKey;
  /** May see and download its files. False: answered as if it did not exist. */
  canSee: boolean;
  /**
   * May add files here though it is not shown them: a reporter's own photos,
   * sent with the report. Every other request is answered by `canSee`.
   */
  addsUnseen?: boolean;
  /** False: files its reporter added as such are shown without who added them. */
  toldReporter?: boolean;
  /** May add files (while it is open). */
  canAdd: boolean;
  /** May remove files someone else added (while it is open). Whoever added a file may remove it. */
  canRemoveAny: boolean;
  /** Still open: files may be added and removed. */
  open: boolean;
  /** The purposes its files may have. */
  purposes: readonly AttachmentPurpose[];
  /** Where its audit entries are filed: the record itself, or its parent (a risk review's risk). */
  auditEntity: { type: AuditEntityType; id: string };
};

/** A module's answer for one record; null: no such record of this client the caller can see. */
export type AttachmentResolver = (tx: Transaction, auth: AuthContext, recordId: string) => Promise<AttachmentAccess | null>;

/**
 * The record types that take files, each registered by its own module at
 * start (`onModuleInit`), so that this area depends on none of them.
 */
@Injectable()
export class AttachmentRegistry {
  private readonly resolvers = new Map<AttachmentRecordType, AttachmentResolver>();

  register(type: AttachmentRecordType, resolver: AttachmentResolver) {
    this.resolvers.set(type, resolver);
  }

  resolverOf(type: AttachmentRecordType) {
    return this.resolvers.get(type) ?? null;
  }

  registered() {
    return [...this.resolvers.keys()];
  }
}
