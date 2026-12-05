import type { Transaction } from '../database/client.js';
import type { ModuleKey } from '../subscriptions/modules.js';

/**
 * What can call for an action (docs/specs/actions.md), each with its column
 * on `actions` (`sourceColumns`): a risk, an assessment (and its row), an
 * incident, an investigation, a committee meeting (and its minute item);
 * and `standalone`, an improvement idea of the actions module, tied to no
 * record.
 */
export type ActionSourceType = 'risk' | 'assessment' | 'incident' | 'investigation' | 'committee' | 'standalone' | 'control_check';

/**
 * The record a standalone action is created against: no source record, its
 * unit the one asked for, no owner to tell.
 */
export const standaloneRecord = (orgUnitId: string | null): SourceRecord => ({
  id: '',
  reference: '',
  orgUnitId,
  ownerId: null,
  serious: false,
});

/** A source record as the engine needs it. */
export type SourceRecord = {
  id: string;
  /** Its reference, said in notifications (`RSK-2026-00012`). */
  reference: string;
  /** Its unit; null: the whole organization. */
  orgUnitId: string | null;
  /** Whoever owns it: told when an action is overdue or completed. */
  ownerId: string | null;
  /** Whether notifications about its actions are marked serious. */
  serious: boolean;
  /**
   * Its page in the web app, without the language, when the source's type
   * and id do not say it: a control check occurrence opens its check
   * (`/compliance/checks/<check id>`). Given to the screens as `source.path`.
   */
  path?: string;
};

/**
 * What a source tells the engine of its records, registered by the module
 * the source belongs to (`ActionsService.register`). The engine imports no
 * module; modules import it, and keep their rules to themselves.
 */
export type ActionSourceRules = {
  /** The module whose actions these are (`core`: always on): off, they are left alone. */
  module: ModuleKey;
  /** The record, in the caller's transaction, or null. */
  record(tx: Transaction, id: string): Promise<SourceRecord | null>;
  /** The active people who manage actions of this record. */
  managersOf(tx: Transaction, record: SourceRecord): Promise<string[]>;
  /**
   * Whether this record's actions need their effectiveness checked when the
   * client's settings ask it of serious records (a sentinel incident, a High
   * or Extreme risk). Left out: never.
   */
  checkRequired?(tx: Transaction, record: SourceRecord): Promise<boolean>;
  /**
   * Whether the record's owner manages its actions, wherever they are served
   * (security review 28, H1). Left out: they do (a risk's owner, an
   * incident's assignee, the chair who signed the minutes). `false`: the
   * owner is told of its actions, and manages them only as `managersOf`
   * says (an investigation's lead).
   */
  ownerManages?: boolean;
  /**
   * Whether its actions may be put in any unit by whoever manages them
   * (a committee's: its managers are the whole organization's). Left out: an
   * action goes to its source's unit, or a unit the caller holds
   * `actions.manage` over.
   */
  anyUnit?: boolean;
};
