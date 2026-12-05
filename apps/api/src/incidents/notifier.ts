import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { and, eq, inArray } from 'drizzle-orm';
import type { Transaction } from '../database/client.js';
import {
  notifications,
  users,
  type NotificationData,
} from '../database/schema.js';
import { MailQueue } from '../email/mail-queue.service.js';
import { AccessService } from '../identity/access.service.js';
import type { Permission } from '../identity/permissions.js';
import type { ActionSourceType } from '../actions/sources.js';
import type { ModuleCode, ModuleKey } from '../subscriptions/modules.js';
import { isSerious, type HarmLevel } from './status.js';

export type NotificationKind = (typeof notifications.kind.enumValues)[number];

/**
 * The module each kind of notification belongs to. A client without the
 * module is never sent one (its routes and checks do not run), and is not
 * shown the ones it was sent before: they are back when the module is. A
 * new kind must say here where it belongs.
 */
export const NOTIFICATION_MODULE: Record<NotificationKind, ModuleKey> = {
  incident_reported: 'incidents',
  incident_assigned: 'incidents',
  incident_handed_over: 'incidents',
  comment_added: 'incidents',
  status_changed: 'incidents',
  sign_off_requested: 'incidents',
  sign_off_decided: 'incidents',
  due_soon: 'incidents',
  overdue: 'incidents',
  sentinel_flagged: 'incidents',
  public_form_paused: 'incidents',
  document_step_assigned: 'policies',
  document_returned: 'policies',
  document_approved: 'policies',
  document_published: 'policies',
  acknowledgement_assigned: 'policies',
  acknowledgement_due: 'policies',
  acknowledgement_overdue: 'policies',
  review_due: 'policies',
  review_overdue: 'policies',
  document_step_overdue: 'policies',
  document_publish_failed: 'policies',
  acknowledgements_overdue_digest: 'policies',
  document_owner_assigned: 'policies',
  // About the person's own email (an unsubscribe link was used): core.
  email_turned_off: 'core',
  import_confirmation_due: 'policies',
  review_approval_requested: 'policies',
  review_returned: 'policies',
  // About the person's own signing PIN: core.
  signing_pin_changed: 'core',
  signing_pin_locked: 'core',
  password_changed: 'core',
  two_factor_reset: 'core',
  review_approval_turned_off: 'policies',
  audit_chain_broken: 'core',
  audit_entry_redacted: 'core',
  policies_import_granted: 'policies',
  external_access_changed: 'core',
  audit_chain_head: 'core',
  // A full data export (docs/specs/data-export.md): core.
  data_export_changed: 'core',
  // About the organization's contract and who may export its data: core.
  contract_ending: 'core',
  data_export_granted: 'core',
  // About how the organization uses AI: the AI module's.
  ai_provider_changed: 'ai_assistant',
  ai_allowance_warning: 'ai_assistant',
  ai_allowance_reached: 'ai_assistant',
  // Training and awareness (docs/specs/training.md).
  training_assigned: 'training',
  training_due_soon: 'training',
  training_overdue: 'training',
  training_session_invited: 'training',
  training_session_changed: 'training',
  training_attempts_used: 'training',
  training_session_tomorrow: 'training',
  training_session_not_signed_off: 'training',
  training_expiring: 'training',
  training_expired: 'training',
  training_overdue_digest: 'training',
  ai_specialist_named: 'ai_assistant',
  risk_owner_assigned: 'risks',
  risk_review_due: 'risks',
  risk_review_overdue: 'risks',
  risk_above_tolerance: 'risks',
  risk_escalated: 'risks',
  risk_de_escalated: 'risks',
  risks_overdue_digest: 'risks',
  // About an action: of the module of the action's source
  // (docs/specs/actions.md, decision 3), checked per notification
  // (`ACTION_SOURCE_MODULE`); core here, so that the kind itself is never
  // what hides one.
  action_assigned: 'core',
  action_due_soon: 'core',
  action_overdue: 'core',
  action_escalated: 'core',
  action_completed: 'core',
  action_check_due_soon: 'core',
  action_check_overdue: 'core',
  action_check_escalated: 'core',
  action_not_effective: 'core',
  risk_step_assigned: 'risks',
  risk_step_overdue: 'risks',
  risk_acceptance_decided: 'risks',
  risk_acceptance_ending: 'risks',
  risk_acceptance_lapsed: 'risks',
  risk_closed: 'risks',
  risk_proposed: 'risks',
  risk_proposal_waiting: 'risks',
  risk_incident_linked: 'risks',
  risk_control_document_retired: 'risks',
  // Committee packs: the Reports page's, core.
  report_pack_to_sign: 'core',
  report_pack_drafted: 'core',
  report_pack_unsent: 'core',
  // Committees (docs/specs/committees.md): core.
  committee_meeting_scheduled: 'core',
  committee_meeting_tomorrow: 'core',
  committee_minutes_to_sign: 'core',
  committee_minutes_signed: 'core',
  committee_minutes_not_sent: 'core',
  committee_minutes_signature_due: 'core',
  committee_minutes_returned: 'core',
  committee_not_met: 'core',
  // The weekly count of overdue actions, to their units' managers: core, as actions are every module's.
  actions_overdue_digest: 'core',
  // Investigations (docs/specs/investigations.md).
  investigation_team_added: 'investigations',
  investigation_due_soon: 'investigations',
  investigation_overdue: 'investigations',
  investigation_step_assigned: 'investigations',
  investigation_decided: 'investigations',
  investigations_overdue_digest: 'investigations',
  sentinel_without_investigation: 'investigations',
  sentinel_untracked_past_deadline: 'investigations',
  provider_aoc_expiring: 'providers',
  provider_aoc_expired: 'providers',
  provider_review_due: 'providers',
  provider_review_overdue: 'providers',
  control_check_due: 'compliance',
  control_check_overdue: 'compliance',
  control_check_review_due: 'compliance',
  control_check_review_overdue: 'compliance',
  inventory_crypto_expiring: 'inventory',
  inventory_crypto_expired: 'inventory',
  incident_notice_overdue: 'incidents',
};

/** The kinds of notification about an action, which follow the action's source. */
export const ACTION_NOTIFICATION_KINDS: NotificationKind[] = [
  'action_assigned',
  'action_due_soon',
  'action_overdue',
  'action_escalated',
  'action_completed',
  'action_check_due_soon',
  'action_check_overdue',
  'action_check_escalated',
  'action_not_effective',
];

/**
 * The module of an action's source, which its notifications belong to
 * (docs/specs/actions.md, decision 3): a risk's or an assessment's, risk
 * management; an incident's, incidents; an investigation's, investigations;
 * a committee's and a standalone one, core.
 */
export const ACTION_SOURCE_MODULE: Record<ActionSourceType, ModuleKey> = {
  risk: 'risks',
  assessment: 'risks',
  incident: 'incidents',
  investigation: 'investigations',
  committee: 'core',
  control_check: 'compliance',
  standalone: 'core',
};

/** The action sources whose notifications a client with these modules is shown. */
export const actionSourcesInUse = (modules: readonly ModuleCode[]) =>
  (Object.keys(ACTION_SOURCE_MODULE) as ActionSourceType[]).filter((type) => {
    const module = ACTION_SOURCE_MODULE[type];
    return module === 'core' || modules.includes(module);
  });

/** The module a notification belongs to: its kind's, or for one about an action, its source's. */
export const moduleOfNotification = (kind: NotificationKind, actionSource?: ActionSourceType | null): ModuleKey =>
  ACTION_NOTIFICATION_KINDS.includes(kind) && actionSource ? ACTION_SOURCE_MODULE[actionSource] : NOTIFICATION_MODULE[kind];

/** The kinds a client with these modules is shown. */
export const kindsInUse = (modules: readonly ModuleCode[]) =>
  (Object.keys(NOTIFICATION_MODULE) as NotificationKind[]).filter((kind) => {
    const module = NOTIFICATION_MODULE[kind];
    return module === 'core' || modules.includes(module);
  });

/**
 * How many values one statement is sent with at most. The driver numbers a
 * statement's parameters with 16 bits, so one carrying more than 65,535 of
 * them cannot be sent at all; a notification takes five. A batch of the
 * deadline check can name far more people than that, so what is written or
 * asked about a list of people goes in pieces of this size.
 */
export const ROWS_PER_STATEMENT = 1000;

/** A list cut into pieces of at most `size`, in order. */
export function inChunks<T>(list: T[], size = ROWS_PER_STATEMENT): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < list.length; i += size) {
    chunks.push(list.slice(i, i + size));
  }
  return chunks;
}

/**
 * What the notifier needs to know of an incident, as it stands once the
 * change being announced has been made.
 */
export type Subject = {
  id: string;
  reference: string;
  orgUnitId: string;
  ownerUnitId: string | null;
  assignedTo: string | null;
  reportedBy: string | null;
  /** What makes it serious or not, which every notification says. */
  harmLevel: HarmLevel;
  isSentinel: boolean;
};

/** One kind of notification about an incident, and who it is meant for. */
export type Draft = {
  kind: NotificationKind;
  /**
   * What the notification carries besides the incident's reference: which
   * deadline, which outcome. Never a name, never free text.
   */
  data?: Record<string, string>;
  /** The people it is meant for. Empty places (null) are skipped. */
  to: Iterable<string | null>;
  /**
   * Who gets it instead when none of those can be told: for a deadline, the
   * people who may triage the incident when nobody is assigned to it or the
   * person assigned has left.
   */
  orElse?: Iterable<string | null>;
  /**
   * About something internal to those handling the incident, so only for
   * people who see all of it. Otherwise for anyone who sees it at all.
   */
  internal?: boolean;
};

/** The groups of people a notification can be addressed to. */
export type Who = {
  /** Everyone who may triage any of these units of the incident. */
  mayTriage(unitIds: (string | null)[]): Set<string>;
  /** Everyone who may triage for the whole organization. */
  mayTriageEverywhere(): Set<string>;
  /**
   * The hospital's own staff who view incidents for the whole organization:
   * leadership, for a sentinel event (quality review 8, decision 4). Never
   * an external reviewer (security review 31, L3).
   */
  mayViewEverywhere(): Set<string>;
  /**
   * Everyone a handover brings to the incident, through the department it
   * has been handed to:
   *
   * - whose right to triage covers it now and did not cover it before,
   *   through the unit where it happened or the department that handled it
   *   until then;
   * - whose right to view covers it now, and who before could neither view
   *   nor triage it through either of those: the department's managers,
   *   whom nothing told of the incident until now.
   *
   * Those it covered before were told of the incident when it was reported
   * or handed to them, or could already open it. Nobody, when the change
   * being announced is not a handover.
   */
  newlyCovering(): Set<string>;
  /** Everyone who may sign off the closure of this incident. */
  maySignOff(): Set<string>;
};

export type Announcement = {
  incident: Subject;
  /**
   * For a handover only: the department that handled the incident until this
   * change, null when none did yet. Left out for any other change.
   */
  handedOverFrom?: string | null;
  /** The person whose action this is, who is not told of it. */
  actorId: string | null;
  /**
   * The notifications to send, most specific first: a person named in two
   * of them gets the first only.
   */
  drafts: (who: Who) => Draft[];
};

/**
 * Writes notifications. The one place that does, so that the rules about who
 * may be told hold for every kind:
 *
 * - Nobody is told of their own action.
 * - Nobody is told twice of one event.
 * - Nobody is told who could not open the incident: only active users who
 *   reported it, are assigned to it, or whose right to view or triage covers
 *   the unit where it happened or the department handling it. For something
 *   internal, the reporter's own sight of it is not enough.
 * - A notification holds the incident's reference and no name of anyone, so
 *   it cannot tell a handler who reported or who acted.
 *
 * Call it in the transaction that makes the change, with the incident as the
 * change leaves it.
 */
@Injectable()
export class Notifier {
  constructor(
    private readonly access: AccessService,
    private readonly mail: MailQueue,
  ) {}

  /** Announces one event on one incident. Returns how many were told. */
  send(tx: Transaction, tenantId: string, announcement: Announcement) {
    return this.sendAll(tx, tenantId, [announcement]);
  }

  /**
   * Announces one event on each of several incidents, with two queries for
   * all of them however many people are involved: who holds which right over
   * which unit, and which of the people named are active.
   */
  async sendAll(tx: Transaction, tenantId: string, events: Announcement[]) {
    if (events.length === 0) return 0;
    const holders = await this.access.holders(
      tx,
      ['incidents.view', 'incidents.triage', 'incidents.sign_off'],
      events.flatMap((e) => [
        e.incident.orgUnitId,
        e.incident.ownerUnitId,
        e.handedOverFrom ?? null,
      ]),
    );
    const planned = events.map((event) => {
      const { incident } = event;
      const units = [incident.orgUnitId, incident.ownerUnitId];
      const fullAccess = new Set([
        ...holders.of('incidents.view', units),
        ...holders.of('incidents.triage', units),
      ]);
      if (incident.assignedTo) fullAccess.add(incident.assignedTo);
      const who: Who = {
        // Only ever about this incident's own units: a unit that is not one
        // of them is covered from the whole organization alone.
        mayTriage: (ids) => holders.of('incidents.triage', ids),
        mayTriageEverywhere: () => holders.everywhere('incidents.triage'),
        // The hospital's own leadership: never an external reviewer, even
        // in their window (security review 31, L3).
        mayViewEverywhere: () => holders.everywhere('incidents.view', { staffOnly: true }),
        newlyCovering: () => {
          if (event.handedOverFrom === undefined) return new Set();
          const before = [incident.orgUnitId, event.handedOverFrom];
          const triagedBefore = holders.of('incidents.triage', before);
          const sawBefore = new Set([
            ...triagedBefore,
            ...holders.of('incidents.view', before),
          ]);
          return new Set([
            ...[...holders.of('incidents.triage', units)].filter(
              (id) => !triagedBefore.has(id),
            ),
            ...[...holders.of('incidents.view', units)].filter(
              (id) => !sawBefore.has(id),
            ),
          ]);
        },
        // The right to sign off does not by itself let anyone see the
        // incident; the check below drops those who cannot.
        maySignOff: () => holders.of('incidents.sign_off', units),
      };
      return { ...event, fullAccess, drafts: event.drafts(who) };
    });

    const named = new Set<string>();
    for (const { drafts } of planned) {
      for (const draft of drafts) {
        for (const id of [...draft.to, ...(draft.orElse ?? [])]) {
          if (id) named.add(id);
        }
      }
    }
    if (named.size === 0) return 0;
    const active = new Set<string>();
    for (const ids of inChunks([...named])) {
      const found = await tx
        .select({ id: users.id })
        .from(users)
        .where(and(inArray(users.id, ids), eq(users.status, 'active')));
      for (const user of found) active.add(user.id);
    }

    const rows: (typeof notifications.$inferInsert & { id: string })[] = [];
    for (const { incident, actorId, fullAccess, drafts } of planned) {
      const told = new Set<string>();
      const mayBeTold = (id: string | null, draft: Draft): id is string =>
        id !== null &&
        id !== actorId &&
        active.has(id) &&
        (fullAccess.has(id) || (!draft.internal && id === incident.reportedBy));
      for (const draft of drafts) {
        let recipients = [...new Set(draft.to)].filter((id) =>
          mayBeTold(id, draft),
        );
        if (recipients.length === 0 && draft.orElse) {
          recipients = [...new Set(draft.orElse)].filter((id) =>
            mayBeTold(id, draft),
          );
        }
        for (const userId of recipients) {
          if (userId === null || told.has(userId)) continue;
          told.add(userId);
          rows.push({
            // Given here, so that the email of the notification can be
            // queued with it (MailQueue).
            id: randomUUID(),
            tenantId,
            userId,
            kind: draft.kind,
            incidentId: incident.id,
            // Whether it is serious as it stands now, so that a death does
            // not read like a wet floor in a list of notifications.
            data: {
              ...draft.data,
              reference: incident.reference,
              serious: isSerious(incident),
            },
          });
        }
      }
    }
    // In the caller's transaction all the same: every piece is written or
    // none is.
    for (const chunk of inChunks(rows)) {
      await tx.insert(notifications).values(chunk);
    }
    // And their emails, for the kinds that are emailed. Never fails this.
    await this.mail.enqueue(tx, tenantId, rows);
    return rows.length;
  }

  /**
   * Tells something about the hospital itself, not one of its incidents,
   * to everyone who holds one of these rights for the whole organization.
   * Active users only. The notification carries no incident, and `data`
   * says whether it is serious like every other.
   */
  async tellHospital(
    tx: Transaction,
    tenantId: string,
    kind: NotificationKind,
    data: Record<string, string | number>,
    everywhere: Permission[],
  ) {
    const holders = await this.access.holders(tx, everywhere, []);
    const to = new Set(everywhere.flatMap((p) => [...holders.everywhere(p)]));
    if (to.size === 0) return 0;
    const rows = [...to].map((userId) => ({
      id: randomUUID(),
      tenantId,
      userId,
      kind,
      incidentId: null,
      data: { ...data, serious: false } satisfies NotificationData,
    }));
    for (const chunk of inChunks(rows)) {
      await tx.insert(notifications).values(chunk);
    }
    await this.mail.enqueue(tx, tenantId, rows);
    return rows.length;
  }
}
