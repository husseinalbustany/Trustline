import { ActionsService } from '../actions/actions.service.js';
import { ClosureGuards, IncidentInvestigations, type InvestigationOfIncident } from './closure-guards.js';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  and,
  asc,
  count,
  desc,
  eq,
  gt,
  gte,
  inArray,
  isNull,
  lt,
  or,
  sql,
  type SQL,
  type SQLWrapper,
} from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { Transaction } from '../database/client.js';
import {
  auditLog,
  incidentCategories,
  incidentComments,
  incidentEvents,
  incidents,
  orgUnits,
  users,
} from '../database/schema.js';
import { incidentFigures, incidentMeasures, ORGANIZATION_KEY } from '../reports/measures.js';
import { TenantDb } from '../database/tenant-db.service.js';
import { AccessService } from '../identity/access.service.js';
import type { AuthContext } from '../identity/auth.service.js';
import type { Localized } from '../i18n/locales.js';
import { lastDays } from '../i18n/time-zones.js';
import { ProvisioningService } from '../identity/provisioning.service.js';
import { covers } from '../identity/scope.js';
import { OrgUnitsService } from '../organization/org-units.service.js';
import {
  hashFollowUpCode,
  matchesFollowUpCode,
  newFollowUpCode,
} from './follow-up-code.js';
import {
  Notifier,
  type Announcement,
  type Draft,
  type Subject,
  type Who,
} from './notifier.js';
import {
  BUSY_RETRY_SECONDS,
  FOLLOW_UP_COMMENTS_PER_INCIDENT_PER_DAY,
  PUBLIC_REPORTS_PER_HOSPITAL_PER_HOUR,
  wholeSeconds,
} from './public-limits.js';
import { nextReference } from './reference.js';
import { closeDueAt, triageDueAt } from './response-rules.js';
import { ResponseRulesService } from './response-rules.service.js';
import {
  callsForSignOff,
  chooseMove,
  DEADLINE_LIVE_IN,
  gradedByStaff,
  hasSay,
  movesFor,
  needsSignOff,
  OPEN_STATUSES,
  overdueOf,
  SERIOUS_HARM,
  takesCommentsByCode,
  TRIAGE_FROM,
  type Caller,
  type EventKind,
  type HarmLevel,
  type IncidentStatus,
  type MoveKind,
} from './status.js';
import { reporterToldTo, seenInFull, visibleTo } from './visibility.js';
import { IncidentNotices } from './notices.service.js';

export type { HarmLevel, IncidentStatus } from './status.js';
export type IncidentType = (typeof incidents.type.enumValues)[number];
export type IncidentChannel = (typeof incidents.channel.enumValues)[number];
export type CommentVisibility =
  (typeof incidentComments.visibility.enumValues)[number];

/** How far ahead of the server a reporter's clock may be. */
export const CLOCK_TOLERANCE_MINUTES = 5;
/** Nothing is reported as having happened before this. */
export const EARLIEST_OCCURRED_AT = new Date('1900-01-01T00:00:00Z');
/** A form opened longer ago than this was not being filled in all that time. */
export const LONGEST_REPORT_HOURS = 24;
export const EXCERPT_LENGTH = 140;
/** How far apart in time two reports may be and still be offered as possible duplicates. */
export const POSSIBLE_DUPLICATE_HOURS = 48;

/** How severe a report is, as stored: for duplicates (security review 33, H2). */
type Severity = {
  harmLevel: HarmLevel;
  isSentinel: boolean;
  sentinelFlagged: boolean;
  signOffNeeded: boolean;
  /** See `gradedByStaff()`: a public sender's choice counts once a triager has graded it. */
  graded: boolean;
};
const HARM_RANK: Record<HarmLevel, number> = { none: 0, mild: 1, moderate: 2, severe: 3, death: 4 };

/**
 * A report's weight. `asClaimed`: everything it says counts, the sender's
 * choice too (the duplicate: never weighed lighter than it says). Otherwise
 * only what staff graded, and what it has been (the incident kept: never
 * weighed heavier than staff made it).
 */
const weightOf = (r: Severity, asClaimed = true) => {
  const graded = asClaimed || r.graded;
  return {
    harm: graded ? HARM_RANK[r.harmLevel] : 0,
    sentinel: (graded && r.isSentinel) || r.sentinelFlagged,
    signOff: needsSignOff({ ...r, graded }) || (asClaimed && r.sentinelFlagged),
  };
};

/** Whether the incident kept is at least as severe as the report joined to it, on every count. */
const atLeastAsSevere = (kept: Severity, duplicate: Severity) => {
  const k = weightOf(kept, false);
  const d = weightOf(duplicate);
  return k.harm >= d.harm && (k.sentinel || !d.sentinel) && (k.signOff || !d.signOff);
};

export type ReportInput = {
  type: IncidentType;
  categoryId: string;
  orgUnitId: string;
  occurredAt: Date;
  description: string;
  immediateAction: string | null;
  harmLevel: HarmLevel;
  anonymous: boolean;
  /** When the reporter opened the form, by their own clock. */
  startedAt?: Date;
  /** The number the sender's phone gave it, to know it again if it is sent twice. */
  submissionId?: string;
};

/** A report through the public link: always anonymous, so it does not say. */
export type PublicReportInput = Omit<ReportInput, 'anonymous' | 'submissionId'>;

/**
 * What one reader is to one incident: what they may do to it, how much of it
 * they see, and whether they are told who reported it.
 */
type Reader = Caller & {
  /** Who is reading, if they are signed in. */
  userId: string | null;
  /** Sees the internal parts too, not only what its reporter sees. */
  full: boolean;
  /** Reported it, or holds the right to see who did. */
  seesReporter: boolean;
  /**
   * Signed in, and so told which member of staff did what. Someone reading
   * with a follow-up code is not: they may be anyone who was handed the
   * code, and get no name or id of anyone working at the hospital.
   */
  seesStaff: boolean;
};

/**
 * Someone who proved with the follow-up code that an anonymous report is
 * theirs. They see what a reporter sees, without the names of staff and
 * without the incident's number, and may do nothing but comment.
 */
const ANONYMOUS_REPORTER: Reader = {
  userId: null,
  full: false,
  canTriage: false,
  canSignOff: false,
  isRequester: false,
  seesReporter: true,
  seesStaff: false,
};

/** The hospital a request acts for, as far as storing a report needs it. */
export type Hospital = { id: string; timeZone: string };

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

/**
 * What the audit log calls the moment a hospital's public form stopped
 * taking reports because it had had its hour's worth.
 */
export const PUBLIC_LIMIT_REACHED = 'public_reporting_limit_reached';

/**
 * Stands in for the hospital when there is none to act for. A transaction
 * scoped to it sees no rows, so a request for an unknown hospital can be put
 * through the same steps as any other and fail the same way.
 */
const NO_TENANT = '00000000-0000-0000-0000-000000000000';

// What the summary counts and the list filters by, written once so that a
// count on the dashboard and the list it links to are the same incidents.
/** Not yet ended. Awaiting sign-off is still open: it is not closed yet. */
const isOpen = inArray(incidents.status, OPEN_STATUSES);
/** Severe harm, a death, or a sentinel event: `isSerious()` for a query. */
const isSeriousOne = or(
  inArray(incidents.harmLevel, SERIOUS_HARM),
  eq(incidents.isSentinel, true),
)!;

/**
 * The deadline an incident is working towards: to be triaged by while it is
 * new, to be closed by while it is being handled, none once it has ended.
 * `liveDueAt()` of status.ts, for a query.
 */
const liveDueAt = sql<Date | null>`case
  when ${inArray(incidents.status, DEADLINE_LIVE_IN.triage)} then ${incidents.triageDueAt}
  when ${inArray(incidents.status, DEADLINE_LIVE_IN.closure)} then ${incidents.closeDueAt}
end`;
/**
 * Which deadline an incident has missed at this moment, `overdueOf()` of
 * status.ts for a query. Worked out here each time; nothing stores it.
 */
const overdueAt = (now: Date) =>
  sql<'triage' | 'closure' | null>`case
    when ${inArray(incidents.status, DEADLINE_LIVE_IN.triage)} and ${lt(incidents.triageDueAt, now)} then 'triage'
    when ${inArray(incidents.status, DEADLINE_LIVE_IN.closure)} and ${lt(incidents.closeDueAt, now)} then 'closure'
  end`;

export type ListSort = 'newest' | 'oldest' | 'harm' | 'due';

export type ListInput = {
  status?: IncidentStatus;
  type?: IncidentType;
  harmLevel?: HarmLevel;
  sentinel?: boolean;
  categoryId?: string;
  /**
   * How it arrived. Applied only to incidents whose reporter the caller is
   * told of: any other matches neither value, so the filter cannot tell an
   * anonymous report from a named one to someone not told who reported.
   */
  channel?: IncidentChannel;
  /** Where it happened or who owns it. */
  orgUnitId?: string;
  /** Reported at or after this moment, and before that one. */
  reportedFrom?: Date;
  reportedBefore?: Date;
  /**
   * The start of a reference, in any letter case; or, when it is digits
   * only, also the end of one: "42" finds INC-2026-00042.
   */
  reference?: string;
  /** Only what is not yet ended, as the summary counts "open". */
  open: boolean;
  /** Only severe harm, a death or a sentinel event, as the summary counts. */
  serious: boolean;
  /** Only what has missed its deadline, as the summary counts "overdue". */
  overdue: boolean;
  assignedToMe: boolean;
  mine: boolean;
  sort: ListSort;
  page: number;
  pageSize: number;
};

export type TriageInput = {
  harmLevel: HarmLevel;
  isSentinel: boolean;
  categoryId?: string;
  ownerUnitId: string;
  assignedTo: string | null;
  /** The revision the triager was looking at, if they say. */
  revision?: number;
};

/** What a timeline entry's details may point at, and where its name is. */
const REFERENCES = {
  assignedTo: 'people',
  ownerUnitId: 'units',
  categoryId: 'categories',
} as const;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// An incident points at org units twice and at users several times.
const place = alias(orgUnits, 'place');
const ownerUnit = alias(orgUnits, 'owner_unit');
const reporter = alias(users, 'reporter');
const assignee = alias(users, 'assignee');
const actor = alias(users, 'actor');
const author = alias(users, 'author');
const requester = alias(users, 'requester');

/** The rules of incident reporting: who sees what, and what may change. */
@Injectable()
export class IncidentsService {
  private readonly logger = new Logger(IncidentsService.name);

  constructor(
    private readonly tenantDb: TenantDb,
    private readonly provisioning: ProvisioningService,
    private readonly orgUnits: OrgUnitsService,
    private readonly rules: ResponseRulesService,
    private readonly notifier: Notifier,
    private readonly access: AccessService,
    private readonly closureGuards: ClosureGuards,
    private readonly investigations: IncidentInvestigations,
    private readonly engine: ActionsService,
    private readonly notices: IncidentNotices,
  ) {}

  /**
   * Whether a user sees all of an incident, internal parts included: through
   * view or triage rights over it, or because it is assigned to them. Anyone
   * else who sees it does so only as its reporter.
   */
  private seesAll(
    auth: AuthContext,
    incident: {
      orgUnitId: string;
      ownerUnitId: string | null;
      assignedTo: string | null;
    },
  ) {
    return (
      incident.assignedTo === auth.user.id ||
      this.holds(auth, 'incidents.view', incident) ||
      this.holds(auth, 'incidents.triage', incident)
    );
  }

  /** Whether a permission covers where the incident happened or who owns it. */
  private holds(
    auth: AuthContext,
    permission:
      | 'incidents.view'
      | 'incidents.triage'
      | 'incidents.see_reporter'
      | 'incidents.sign_off',
    incident: { orgUnitId: string; ownerUnitId: string | null },
  ) {
    return (
      covers(auth, permission, incident.orgUnitId) ||
      (incident.ownerUnitId !== null &&
        covers(auth, permission, incident.ownerUnitId))
    );
  }

  /**
   * What a signed-in user is to an incident they can see.
   *
   * Who reported it is told to the reporter and to those holding the right
   * to see it for the incident's unit or its handling department. Handling
   * the incident, even being assigned to it, does not tell.
   */
  private readerOf(
    auth: AuthContext,
    incident: {
      orgUnitId: string;
      ownerUnitId: string | null;
      assignedTo: string | null;
      reportedBy: string | null;
      status: IncidentStatus;
      closureRequestedBy: string | null;
    },
  ): Reader {
    return {
      userId: auth.user.id,
      full: this.seesAll(auth, incident),
      canTriage: this.holds(auth, 'incidents.triage', incident),
      canSignOff: this.holds(auth, 'incidents.sign_off', incident),
      // Read from the stored request, never from anything the caller sends.
      isRequester:
        incident.status === 'awaiting_sign_off' &&
        incident.closureRequestedBy === auth.user.id,
      seesReporter:
        incident.reportedBy === auth.user.id ||
        this.holds(auth, 'incidents.see_reporter', incident),
      seesStaff: true,
    };
  }

  private async assertCategory(tx: Transaction, categoryId: string) {
    const [category] = await tx
      .select({ id: incidentCategories.id })
      .from(incidentCategories)
      .where(
        and(
          eq(incidentCategories.id, categoryId),
          eq(incidentCategories.active, true),
        ),
      );
    if (!category) throw new BadRequestException({ code: 'unknown_category' });
  }

  /**
   * Type and harm must agree: a near miss reached nobody and a hazard has not
   * happened yet, so neither can have harmed anyone or be a sentinel event.
   */
  private assertHarmFits(
    type: IncidentType,
    harmLevel: HarmLevel,
    isSentinel: boolean,
  ) {
    if (type === 'incident') return;
    if (harmLevel !== 'none') {
      throw new BadRequestException({ code: 'harm_not_applicable' });
    }
    if (isSentinel) {
      throw new BadRequestException({ code: 'sentinel_not_applicable' });
    }
  }

  /**
   * Refuses a decision made on an out-of-date screen: the incident was
   * triaged or moved since the caller read it. Not checked when the caller
   * does not say which revision they read.
   */
  private assertFresh(incident: { revision: number }, revision?: number) {
    if (revision !== undefined && revision !== incident.revision) {
      throw new ConflictException({ code: 'stale_incident' });
    }
  }

  /**
   * Adds a timeline entry. The time is the clock's, not the transaction's
   * start, so two entries written by one request keep their order.
   */
  private async addEvent(
    tx: Transaction,
    tenantId: string,
    incidentId: string,
    event: {
      kind: EventKind;
      actorId: string | null;
      visibleToReporter: boolean;
      fromStatus?: IncidentStatus;
      toStatus?: IncidentStatus;
      details?: Record<string, unknown>;
    },
  ) {
    await tx.insert(incidentEvents).values({
      tenantId,
      incidentId,
      occurredAt: sql`clock_timestamp()`,
      ...event,
    });
  }

  /** The categories a report can be filed under, in display order. */
  private activeCategories(tx: Transaction) {
    return tx
      .select({
        id: incidentCategories.id,
        code: incidentCategories.code,
        name: incidentCategories.name,
      })
      .from(incidentCategories)
      .where(eq(incidentCategories.active, true))
      .orderBy(asc(incidentCategories.position), asc(incidentCategories.code));
  }

  categories(auth: AuthContext) {
    return this.tenantDb.withTenant(auth.tenant.id, (tx) =>
      this.activeCategories(tx),
    );
  }

  /**
   * What the public report form offers: where it can have happened and what
   * kind of thing it was. Nothing else about the hospital.
   *
   * And whether the hospital's hourly ceiling is reached (`paused`), so that
   * nobody writes a whole report to be refused at the end: then
   * `retryAfterSeconds` is how long until a place frees, from the same
   * count as the report itself is refused by, in the same whole seconds as
   * the `Retry-After` of that refusal. Nothing more than that refusal says:
   * not how many reports came, not how close a hospital that is not paused
   * is to its ceiling, and not, as only the report's own turn can, that
   * another report is being stored at that moment (the turn is not asked
   * for here). Reading it writes nothing: the audit entry and the
   * notification of a pause come from a report turned away, as before.
   */
  publicForm(tenantId: string) {
    return this.tenantDb.withTenant(tenantId, async (tx) => {
      const now = Date.now();
      const filling = await this.fillingThisHour(tx, now);
      return {
        orgUnits: await this.orgUnits.choosable(tx),
        categories: await this.activeCategories(tx),
        paused: filling !== null,
        retryAfterSeconds:
          filling && wholeSeconds((filling.getTime() + HOUR_MS - now) / 1000),
      };
    });
  }

  /**
   * When the public report that fills this hospital's hour was made, if the
   * hour is full: the newest but fifty-nine of the last hour. When it is an
   * hour old there is room again. Null while there is room.
   */
  private async fillingThisHour(tx: Transaction, now: number) {
    const [filling] = await tx
      .select({ at: incidents.reportedAt })
      .from(incidents)
      .where(
        and(
          eq(incidents.channel, 'public'),
          gt(incidents.reportedAt, new Date(now - HOUR_MS)),
        ),
      )
      .orderBy(desc(incidents.reportedAt))
      .offset(PUBLIC_REPORTS_PER_HOSPITAL_PER_HOUR - 1)
      .limit(1);
    return filling?.at ?? null;
  }

  /**
   * The people an incident can be assigned to: active users only, and only
   * what a triager needs to pick one. No contact details.
   */
  assignableUsers(auth: AuthContext) {
    return this.tenantDb.withTenant(auth.tenant.id, (tx) =>
      tx
        .select({
          id: users.id,
          name: users.name,
          orgUnitId: users.orgUnitId,
        })
        .from(users)
        .where(eq(users.status, 'active'))
        .orderBy(asc(users.email)),
    );
  }

  /**
   * A report by a signed-in member of staff. Reported anonymously, it is
   * stored with no trace of who made it and answered with the follow-up code
   * that is the only way back to it.
   *
   * A phone that lost the answer sends the report again, with the number it
   * gave it (`submissionId`). A named report already stored under that number
   * for this person is answered as the first time, and nothing is stored or
   * told again. The number of an anonymous report is dropped unread: it would
   * tie the report to the phone that kept it.
   */
  report(auth: AuthContext, input: ReportInput) {
    const { tenant, user } = auth;
    const { anonymous, submissionId, ...report } = input;
    return this.tenantDb.withTenant(tenant.id, async (tx) => {
      const known = anonymous ? undefined : submissionId;
      if (known) {
        // Two sendings at the same moment: the second waits, then finds it.
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext('trustline.submission'), hashtext(${known}))`);
        const [before] = await tx
          .select({ id: incidents.id, reference: incidents.reference })
          .from(incidents)
          .where(and(eq(incidents.reportedBy, user.id), eq(incidents.submissionId, known)));
        if (before) return before;
      }
      await this.assertReportable(tx, report);
      const { id, reference, followUpCode } = await this.store(
        tx,
        tenant,
        report,
        anonymous ? null : user.id,
        'app',
        known,
      );
      return followUpCode ? { id, reference, followUpCode } : { id, reference };
    });
  }

  /**
   * A report sent on WhatsApp, as a reviewer confirmed it
   * (docs/specs/whatsapp-reporting.md): in the reviewer's transaction, so
   * that the incident and the report's decision are one. Checked as any
   * report is. With no reporter it is anonymous and gets a follow-up code.
   * The harm level is the reviewer's, a member of staff, so a death calls
   * for sign-off from the start as one reported in the app does.
   */
  async reportFromWhatsApp(
    tx: Transaction,
    tenant: Hospital,
    input: PublicReportInput,
    reporterId: string | null,
  ) {
    await this.assertReportable(tx, input);
    return this.store(tx, tenant, input, reporterId, 'whatsapp');
  }

  /**
   * Refuses a report for what it says: harm that does not fit its type, a
   * category or a unit that is not one of this hospital's in use. 400 with a
   * `code`. Reads only; nothing is locked or stored.
   */
  private async assertReportable(tx: Transaction, input: PublicReportInput) {
    this.assertHarmFits(input.type, input.harmLevel, false);
    await this.assertCategory(tx, input.categoryId);
    // Where it happened: a unit of this hospital that is still in use.
    await this.orgUnits.assertActive(tx, [input.orgUnitId]);
  }

  /**
   * A report through the hospital's public link. Nobody is signed in and
   * nothing about the sender is passed in here, so nothing about them can be
   * stored: not on the incident, its timeline or the audit log.
   *
   * Answered with the follow-up code and nothing else. The incident gets its
   * number like any other, but the sender is not told it: the numbers run in
   * one series, and one of them would tell anyone how many incidents the
   * hospital has had.
   *
   * A hospital takes only so many of these an hour, whoever sends them and
   * from wherever. Past that the answer is `retryAfter`, in seconds, and
   * nothing is stored. Counted here, in the database, by whoever holds the
   * hospital's lock, so the ceiling is the same for every API process and
   * cannot be overrun by sending at once.
   *
   * Nobody waits for that lock. A report that arrives while another to the
   * same hospital is being stored is told to try again in a moment
   * (`retryAfter`, the same answer as the ceiling's): waiting would hold a
   * database connection for as long as the queue is, and a flood on one
   * hospital's form would then use up the connections every hospital
   * shares. For the same reason a report that will be refused for what it
   * says is refused before the lock is asked for, so sending such reports
   * keeps nobody out.
   *
   * The first refusal of an hour is written to the hospital's audit log, and
   * to the server's log with the hospital's id, so that its quality office
   * and whoever runs the server can see the form is being held shut; and it
   * is told, as `public_form_paused`, to those who hold `settings.manage` or
   * `incidents.triage` for the whole hospital. Once an hour, however many
   * are refused. Nothing about any sender is in any of these.
   */
  async reportPublicly(
    tenant: Hospital,
    input: PublicReportInput,
  ): Promise<{ followUpCode: string } | { retryAfter: number }> {
    type Outcome =
      | { followUpCode: string }
      | { retryAfter: number; firstThisHour?: boolean };
    const result = await this.tenantDb.withTenant<Outcome>(
      tenant.id,
      async (tx) => {
        await this.assertReportable(tx, input);
        const turn = await tx.execute<{ mine: boolean }>(
          sql`select pg_try_advisory_xact_lock(hashtext('trustline.public_reports'), hashtext(${tenant.id})) as mine`,
        );
        if (!turn.rows[0].mine) return { retryAfter: BUSY_RETRY_SECONDS };
        const now = Date.now();
        const anHourAgo = new Date(now - HOUR_MS);
        const filling = await this.fillingThisHour(tx, now);
        if (filling) {
          // Said once an hour. Under the lock, so two refusals at the same
          // moment do not both say it.
          const [said] = await tx
            .select({ id: auditLog.id })
            .from(auditLog)
            .where(
              and(
                eq(auditLog.entityType, 'tenant'),
                eq(auditLog.entityId, tenant.id),
                eq(auditLog.action, PUBLIC_LIMIT_REACHED),
                gt(auditLog.occurredAt, anHourAgo),
              ),
            )
            .limit(1);
          if (!said) {
            // No actor: nobody is signed in. And nothing of the sender: not
            // their address, not what they wrote.
            await this.provisioning.audit(
              tx,
              tenant.id,
              null,
              PUBLIC_LIMIT_REACHED,
              'tenant',
              tenant.id,
              { limit: PUBLIC_REPORTS_PER_HOSPITAL_PER_HOUR, perMinutes: 60 },
            );
            // And to the people who can do something about it: whoever may
            // switch the form off or on, and whoever triages for the whole
            // hospital. Once an hour with the entry above, however many are
            // refused; nothing about any sender.
            await this.notifier.tellHospital(
              tx,
              tenant.id,
              'public_form_paused',
              { limit: PUBLIC_REPORTS_PER_HOSPITAL_PER_HOUR },
              ['settings.manage', 'incidents.triage'],
            );
          }
          return {
            retryAfter: (filling.getTime() + HOUR_MS - now) / 1000,
            firstThisHour: !said,
          };
        }
        const { followUpCode } = await this.store(
          tx,
          tenant,
          input,
          null,
          'public',
        );
        return { followUpCode: followUpCode! };
      },
    );
    // After the transaction, so the line is written only if the audit entry
    // was. The hospital's id and the limit; never a word of the report.
    if ('firstThisHour' in result && result.firstThisHour) {
      this.logger.warn(
        `Public reporting limit reached for hospital ${tenant.id}: ${PUBLIC_REPORTS_PER_HOSPITAL_PER_HOUR} reports in the last hour, further ones are answered 429 until the hour moves on`,
      );
    }
    return 'retryAfter' in result ? { retryAfter: result.retryAfter } : result;
  }

  /**
   * Stores a report, its first timeline entry and its audit entry, and tells
   * those who may triage it. With no reporter it is anonymous: nothing
   * records who made it, and it gets a follow-up code, of which only the
   * hash is kept. What the report says has been checked by the caller, with
   * `assertReportable()`.
   */
  private async store(
    tx: Transaction,
    tenant: Hospital,
    input: PublicReportInput,
    reporterId: string | null,
    channel: IncidentChannel,
    submissionId?: string,
  ) {
    const tenantId = tenant.id;
    const { startedAt, ...fields } = input;
    const now = new Date();
    // Kept only when believable. A device with a wrong clock sends a time
    // that is not; the report is taken all the same, without the measure.
    const believable =
      startedAt !== undefined &&
      startedAt.getTime() >= now.getTime() - LONGEST_REPORT_HOURS * HOUR_MS &&
      startedAt.getTime() <= now.getTime() + CLOCK_TOLERANCE_MINUTES * 60_000;
    const reference = await nextReference(
      tx,
      tenantId,
      'INC',
      now.getUTCFullYear(),
    );
    const followUpCode = reporterId === null ? newFollowUpCode() : null;
    // Its two deadlines, from the harm level the reporter gave and the
    // hospital's rules as they are now. A report is not yet sentinel.
    const gravity = { harmLevel: input.harmLevel, isSentinel: false };
    const rules = await this.rules.inForce(tx);
    const [incident] = await tx
      .insert(incidents)
      .values({
        ...fields,
        tenantId,
        reference,
        channel,
        reportedBy: reporterId,
        followUpCodeHash: followUpCode && hashFollowUpCode(followUpCode),
        reportedAt: now,
        reportStartedAt: believable ? startedAt : null,
        submissionId: submissionId ?? null,
        // A death reported by a member of staff, or graded by the reviewer
        // of a WhatsApp report, needs a second person to close it from the
        // start, whatever triage makes of it later. One sent through the
        // public link does not until a triager confirms it: anyone with
        // the link can choose "Death".
        signOffNeeded: channel !== 'public' && callsForSignOff(gravity),
        triageDueAt: triageDueAt(now, gravity, rules),
        closeDueAt: closeDueAt(now, gravity, rules, tenant.timeZone),
      })
      .returning({ id: incidents.id, reference: incidents.reference });
    await this.addEvent(tx, tenantId, incident.id, {
      kind: 'reported',
      actorId: reporterId,
      toStatus: 'new',
      visibleToReporter: true,
    });
    // For a public report the entry says that one was received, and nothing
    // more: no address, no device, nothing of what was written.
    await this.provisioning.audit(
      tx,
      tenantId,
      reporterId,
      'incident_reported',
      'incident',
      incident.id,
      {
        reference,
        type: input.type,
        anonymous: reporterId === null,
        ...(channel !== 'app' && { channel }),
      },
    );
    // Everyone who may triage the unit where it happened. A named reporter
    // who is one of them is not told of their own report. An anonymous one
    // is told like the rest: leaving one triager out would record, in who
    // was not notified, exactly who reported.
    await this.notifier.send(tx, tenantId, {
      incident: {
        ...incident,
        ...gravity,
        orgUnitId: input.orgUnitId,
        ownerUnitId: null,
        assignedTo: null,
        reportedBy: reporterId,
      },
      actorId: reporterId,
      drafts: (who) => [
        {
          kind: 'incident_reported',
          to: who.mayTriage([input.orgUnitId]),
          internal: true,
        },
      ],
    });
    return { ...incident, followUpCode };
  }

  list(auth: AuthContext, input: ListInput) {
    const now = new Date();
    // Deadlines are for those handling an incident. Someone who sees one
    // only because they reported it is not told them: not as fields, and
    // not by what a filter finds or the order a sort puts it in.
    const inFull = seenInFull(auth);
    const overdue = sql<
      'triage' | 'closure' | null
    >`case when ${inFull} then ${overdueAt(now)} end`;
    const dueAt = sql<Date | null>`case when ${inFull} then ${liveDueAt} end`;
    // How a report arrived is told only with who made it: a report through
    // the public link is always anonymous.
    const toldReporter = reporterToldTo(auth);
    // Every filter narrows what the caller may see, never widens it: an org
    // unit or a reference outside their view simply matches nothing.
    const where = and(
      visibleTo(auth),
      input.status && eq(incidents.status, input.status),
      input.type && eq(incidents.type, input.type),
      input.harmLevel && eq(incidents.harmLevel, input.harmLevel),
      input.sentinel === undefined
        ? undefined
        : eq(incidents.isSentinel, input.sentinel),
      input.categoryId ? eq(incidents.categoryId, input.categoryId) : undefined,
      input.channel
        ? and(toldReporter, eq(incidents.channel, input.channel))
        : undefined,
      input.orgUnitId
        ? or(
            eq(incidents.orgUnitId, input.orgUnitId),
            eq(incidents.ownerUnitId, input.orgUnitId),
          )
        : undefined,
      input.reportedFrom && gte(incidents.reportedAt, input.reportedFrom),
      input.reportedBefore && lt(incidents.reportedAt, input.reportedBefore),
      this.referenceLike(input.reference),
      input.open ? isOpen : undefined,
      input.serious ? isSeriousOne : undefined,
      input.overdue ? sql`${overdue} is not null` : undefined,
      input.assignedToMe ? eq(incidents.assignedTo, auth.user.id) : undefined,
      input.mine ? eq(incidents.reportedBy, auth.user.id) : undefined,
    );
    const order: Record<ListSort, SQL[]> = {
      newest: [desc(incidents.reportedAt), desc(incidents.reference)],
      oldest: [asc(incidents.reportedAt), asc(incidents.reference)],
      // The harm levels are stored in order of severity: death comes first.
      // Within a level, the one that has waited longest.
      harm: [
        desc(incidents.harmLevel),
        asc(incidents.reportedAt),
        asc(incidents.reference),
      ],
      // The nearest deadline first, which puts what is overdue at the top,
      // longest overdue first. Then what has no deadline to meet any more,
      // or none the caller is told: newest first.
      due: [
        sql`${dueAt} asc nulls last`,
        desc(incidents.reportedAt),
        desc(incidents.reference),
      ],
    };
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const [{ total }] = await tx
        .select({ total: count() })
        .from(incidents)
        .where(where);
      const items = await tx
        .select({
          id: incidents.id,
          reference: incidents.reference,
          type: incidents.type,
          category: {
            id: incidentCategories.id,
            name: incidentCategories.name,
          },
          orgUnit: { id: place.id, name: place.name },
          ownerUnit: { id: ownerUnit.id, name: ownerUnit.name },
          occurredAt: incidents.occurredAt,
          reportedAt: incidents.reportedAt,
          harmLevel: incidents.harmLevel,
          isSentinel: incidents.isSentinel,
          status: incidents.status,
          assignedToMe: sql<boolean>`coalesce(${incidents.assignedTo} = ${auth.user.id}, false)`,
          // As the detail says it: all of it, or what its reporter sees.
          access: sql<
            'full' | 'reporter'
          >`case when ${inFull} then 'full' else 'reporter' end`,
          // Null where the caller is not told who reported, as in the detail.
          channel: sql<IncidentChannel | null>`case when ${toldReporter} then ${incidents.channel} end`,
          // Null for an incident the caller sees only as its reporter.
          // None for a duplicate either: it has no deadline to meet.
          triageDueAt:
            sql<Date | null>`case when ${inFull} and ${incidents.status}::text <> 'duplicate' then ${incidents.triageDueAt} end`.mapWith(
              incidents.triageDueAt,
            ),
          closeDueAt:
            sql<Date | null>`case when ${inFull} and ${incidents.status}::text <> 'duplicate' then ${incidents.closeDueAt} end`.mapWith(
              incidents.closeDueAt,
            ),
          overdue,
          // A duplicate's incident kept, by its number (incident-duplicates.md).
          duplicateOf: sql<string | null>`(select k.reference from incidents k where k.tenant_id = ${incidents.tenantId} and k.id = ${incidents.duplicateOf})`,
          // Cut in the database, so the full text never leaves it for a list.
          descriptionExcerpt: sql<string>`case when char_length(${incidents.description}) > ${EXCERPT_LENGTH} then left(${incidents.description}, ${EXCERPT_LENGTH - 1}) || '…' else ${incidents.description} end`,
        })
        .from(incidents)
        .innerJoin(
          incidentCategories,
          eq(incidentCategories.id, incidents.categoryId),
        )
        .innerJoin(place, eq(place.id, incidents.orgUnitId))
        .leftJoin(ownerUnit, eq(ownerUnit.id, incidents.ownerUnitId))
        .where(where)
        .orderBy(...order[input.sort])
        .limit(input.pageSize)
        .offset((input.page - 1) * input.pageSize);
      return { items, total };
    });
  }

  /**
   * Matches references that start with the text, in any letter case. Someone
   * who types only digits means a number, not a prefix, so those also match
   * references that end with them: "42" finds INC-2026-00042.
   *
   * The controller lets through letters, digits and hyphens only, so there
   * is nothing here for LIKE to read as a wildcard.
   */
  private referenceLike(text?: string): SQL | undefined {
    if (!text) return undefined;
    const reference = sql`upper(${incidents.reference})`;
    const starts = sql`${reference} like ${`${text.toUpperCase()}%`}`;
    if (!/^\d+$/.test(text)) return starts;
    return or(starts, sql`${reference} like ${`%${text}`}`);
  }

  summary(auth: AuthContext) {
    const now = new Date();
    const number = (condition: SQL) =>
      sql<number>`count(*) filter (where ${condition})`.mapWith(Number);
    // "The last 30 days" are days on the hospital's own calendar: today
    // there and the 29 days before it.
    const { from, to, since } = lastDays(30, auth.tenant.timeZone, now);
    // Deadlines are counted only over what the caller sees in full, as the
    // list shows them: someone's own reports say nothing here.
    const inFull = seenInFull(auth);
    // The two measures, as every report works them out (reports/measures.ts).
    const period = { units: null, from: since, until: new Date(now.getTime() + 60_000), at: now };
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const [counts] = await tx
        .select({
          open: number(isOpen),
          awaitingTriage: number(sql`${incidents.status} = 'new'`),
          closedLast30Days: number(
            sql`${incidents.status} = 'closed' and ${gte(incidents.closedAt, since)}`,
          ),
          assignedToMe: number(
            and(isOpen, eq(incidents.assignedTo, auth.user.id))!,
          ),
          serious: number(and(isOpen, isSeriousOne)!),
          // What the list gives for `overdue=true`.
          overdue: number(sql`${inFull} and ${overdueAt(now)} is not null`),
        })
        .from(incidents)
        .where(visibleTo(auth));
      // Triaged on time: of the reports of the last 30 days the caller sees
      // in full that have had their first decision, or are still undecided
      // past their deadline, the share decided by it. How long reporting
      // took: the median, over the reports of the last 30 days the caller
      // sees that carry a start time.
      const triage = (await incidentFigures(tx, { ...period, where: inFull })).get(ORGANIZATION_KEY)!;
      const timing = (await incidentFigures(tx, { ...period, where: visibleTo(auth) })).get(ORGANIZATION_KEY)!;
      return {
        ...counts,
        triagedOnTime: incidentMeasures(triage)['incidents.triaged_on_time'].value,
        medianSecondsToReport: incidentMeasures(timing)['incidents.time_to_report'].value,
        // The days those 30 are, as the list's `from` and `to` take them.
        last30Days: { from, to },
      };
    });
  }

  get(auth: AuthContext, id: string) {
    return this.tenantDb.withTenant(auth.tenant.id, (tx) =>
      this.detail(tx, auth, id),
    );
  }

  /** One incident as this user may see it. 404 if they may not see it. */
  private async detail(tx: Transaction, auth: AuthContext, id: string) {
    const found = await this.find(tx, auth, id);
    if (!found) throw new NotFoundException();
    // For those who see all of it (docs/specs/investigations.md, decisions
    // 5 and 6): the investigation covering it, whether one is required
    // (judged by the memory of the sentinel flag, security review 28, M1),
    // whether they may open one now, and whether the flag's memory waits
    // for a release. Nothing of it to anyone else, nor without the module.
    if (found.access !== 'full' || !found.id) {
      return found;
    }
    const [memory] = await tx.select({ flagged: incidents.sentinelFlagged }).from(incidents).where(eq(incidents.id, found.id));
    const flagged = memory?.flagged ?? found.isSentinel;
    const of = await this.investigations.of(tx, auth, { id: found.id, isSentinel: flagged, orgUnitId: found.orgUnit.id });
    // Duplicates (docs/specs/incident-duplicates.md): the reports joined to
    // this one, and whether this reader may mark it, or undo its marking.
    const duplicates = await this.alsoReportedAs(tx, auth, found.id, found);
    let canUndoDuplicate = false;
    if (found.status === 'duplicate' && found.duplicateOf?.id) {
      const [kept] = await tx
        .select({ orgUnitId: incidents.orgUnitId, ownerUnitId: incidents.ownerUnitId, status: incidents.status })
        .from(incidents)
        .where(eq(incidents.id, found.duplicateOf.id));
      canUndoDuplicate = !!kept && kept.status !== 'closed' && (found.canTriage || this.holds(auth, 'incidents.triage', kept));
    }
    // The joins and separations on this record (quality review 9, B1): the
    // why only to one told the joined report's reporter, as `duplicates`.
    const joinedIds = [
      ...new Set(
        found.events
          .filter((e) => e.kind === 'duplicate_joined' || e.kind === 'duplicate_separated')
          .map((e) => (e.details as { duplicateId?: string } | null)?.duplicateId)
          .filter((v): v is string => typeof v === 'string'),
      ),
    ];
    const told = new Set<string>();
    if (joinedIds.length > 0) {
      const rows = await tx
        .select({ id: incidents.id, orgUnitId: incidents.orgUnitId, ownerUnitId: incidents.ownerUnitId, reportedBy: incidents.reportedBy })
        .from(incidents)
        .where(inArray(incidents.id, joinedIds));
      for (const d of rows) if (d.reportedBy === auth.user.id || this.holds(auth, 'incidents.see_reporter', d)) told.add(d.id);
    }
    const events = found.events.map((e) => {
      if (e.kind !== 'duplicate_joined' && e.kind !== 'duplicate_separated') return e;
      const d = e.details as { duplicateId?: string } | null;
      return d && !told.has(d.duplicateId ?? '') ? { ...e, details: { ...d, note: null } } : e;
    });
    return {
      ...found,
      events,
      duplicates,
      // Its own triage reach: the kept one is chosen afterwards, and checked then.
      canMarkDuplicate: found.canTriage && (['new', 'triaged', 'in_progress'] as IncidentStatus[]).includes(found.status) && duplicates.length === 0,
      canUndoDuplicate,
      investigation: of?.investigation ?? null,
      investigationRequired: of?.required ?? false,
      canOpenInvestigation: of?.canStart ?? false,
      // Taken off at triage, still remembered: a second person may release it.
      sentinelReleasable: of !== null && !found.isSentinel && flagged,
      // A sentinel event where the client has no investigations module: no
      // RCA is tracked here (quality review 6, decision Q6).
      investigationNotTracked: of === null && flagged,
    };
  }

  /** One incident as this user may see it, or null if they may not. */
  private find(tx: Transaction, auth: AuthContext, id: string) {
    return this.view(
      tx,
      and(eq(incidents.id, id), visibleTo(auth))!,
      (incident) => this.readerOf(auth, incident),
    );
  }

  /**
   * One incident as one reader may see it, or null if `where` finds none.
   * Every response that shows an incident is built here, so what is hidden
   * from a reader is hidden in one place:
   *
   * - Without full access: no internal comment, no internal timeline entry,
   *   not the person it is assigned to, not who asked for its closure, and
   *   not the note it was sent back with.
   *   Nor its deadlines, which are for those handling it, nor the note a
   *   closure request was withdrawn with.
   * - Without the right to see the reporter: nobody is named as reporter, as
   *   author of a comment written as the reporter, or as the one behind the
   *   timeline entries of the report and of those comments. They are marked
   *   `byReporter` instead. Nor is the reader told how the report arrived,
   *   because a report through the public link is always anonymous: to this
   *   reader a named report and an anonymous one look the same.
   * - Reading with a follow-up code: no member of staff is named either.
   *   Whatever staff did or wrote is marked `byStaff` and carries no person,
   *   the `people` map is empty, and the incident's id and number are left
   *   out: the code is all that reader has, and all they are given.
   *
   * Whether a comment was written as the reporter was decided when it was
   * written (see `comment()`), not here from who its author is: a handler
   * who also reported the incident comments under their own name, so a name
   * on a comment tells nobody who did or did not report.
   *
   * The reporter's id is read only to decide this and is never returned.
   */
  private async view(
    tx: Transaction,
    where: SQL,
    readerOf: (incident: {
      orgUnitId: string;
      ownerUnitId: string | null;
      assignedTo: string | null;
      reportedBy: string | null;
      status: IncidentStatus;
      closureRequestedBy: string | null;
    }) => Reader,
  ) {
    const [row] = await tx
      .select({
        id: incidents.id,
        reference: incidents.reference,
        type: incidents.type,
        category: { id: incidentCategories.id, name: incidentCategories.name },
        // Named here even when switched off since, and marked as such.
        orgUnit: { id: place.id, name: place.name, active: place.active },
        ownerUnit: {
          id: ownerUnit.id,
          name: ownerUnit.name,
          active: ownerUnit.active,
        },
        occurredAt: incidents.occurredAt,
        reportedAt: incidents.reportedAt,
        description: incidents.description,
        immediateAction: incidents.immediateAction,
        harmLevel: incidents.harmLevel,
        isSentinel: incidents.isSentinel,
        signOffNeeded: incidents.signOffNeeded,
        status: incidents.status,
        revision: incidents.revision,
        triageDueAt: incidents.triageDueAt,
        closeDueAt: incidents.closeDueAt,
        channel: incidents.channel,
        firstTriagedAt: incidents.firstTriagedAt,
        reportedBy: incidents.reportedBy,
        reporter: { id: reporter.id, name: reporter.name },
        assignedTo: { id: assignee.id, name: assignee.name },
        triagedAt: incidents.triagedAt,
        closedAt: incidents.closedAt,
        closureSummary: incidents.closureSummary,
        rejectionReason: incidents.rejectionReason,
        duplicateOf: incidents.duplicateOf,
        closureRequestedBy: { id: requester.id, name: requester.name },
        closureRequestedAt: incidents.closureRequestedAt,
      })
      .from(incidents)
      .innerJoin(
        incidentCategories,
        eq(incidentCategories.id, incidents.categoryId),
      )
      .innerJoin(place, eq(place.id, incidents.orgUnitId))
      .leftJoin(ownerUnit, eq(ownerUnit.id, incidents.ownerUnitId))
      .leftJoin(reporter, eq(reporter.id, incidents.reportedBy))
      .leftJoin(assignee, eq(assignee.id, incidents.assignedTo))
      .leftJoin(requester, eq(requester.id, incidents.closureRequestedBy))
      .where(where);
    if (!row) return null;

    // Taken apart here so that nothing below can pass the reporter on by
    // spreading the row.
    const {
      id: incidentId,
      reference,
      reportedBy,
      reporter: namedReporter,
      channel,
      firstTriagedAt,
      assignedTo,
      closureRequestedBy,
      closureRequestedAt,
      signOffNeeded,
      triageDueAt: triageDue,
      closeDueAt: closeDue,
      duplicateOf: keptId,
      ...incident
    } = row;
    // Whether it takes two people to close, as status.ts weighs it.
    const weighed = {
      ...incident,
      signOffNeeded,
      graded: gradedByStaff({ channel, firstTriagedAt }),
    };
    const reader = readerOf({
      orgUnitId: row.orgUnit.id,
      ownerUnitId: row.ownerUnit?.id ?? null,
      assignedTo: assignedTo?.id ?? null,
      reportedBy,
      status: row.status,
      closureRequestedBy: closureRequestedBy?.id ?? null,
    });
    const { full, canTriage, seesReporter, seesStaff } = reader;

    // Which comments were written as the reporter. Read for all of them,
    // also those this reader is not shown, and only this much of them.
    const asReporter = new Set(
      (
        await tx
          .select({
            id: incidentComments.id,
            authorId: incidentComments.authorId,
            byReporter: incidentComments.byReporter,
            asHandler: incidentComments.asHandler,
            visibility: incidentComments.visibility,
          })
          .from(incidentComments)
          .where(eq(incidentComments.incidentId, row.id))
      )
        .filter((c) => this.writtenAsReporter(c, reportedBy))
        .map((c) => c.id),
    );

    const eventRows = await tx
      .select({
        id: incidentEvents.id,
        kind: incidentEvents.kind,
        occurredAt: incidentEvents.occurredAt,
        actor: { id: actor.id, name: actor.name },
        fromStatus: incidentEvents.fromStatus,
        toStatus: incidentEvents.toStatus,
        details: incidentEvents.details,
      })
      .from(incidentEvents)
      .leftJoin(actor, eq(actor.id, incidentEvents.actorId))
      .where(
        and(
          eq(incidentEvents.incidentId, row.id),
          full ? undefined : eq(incidentEvents.visibleToReporter, true),
        ),
      )
      .orderBy(asc(incidentEvents.occurredAt), asc(incidentEvents.id));
    const events = eventRows.map(({ actor: person, ...event }) => {
      // The report itself, and each comment written as the reporter.
      // Whatever else the same person did on the incident (triaging it, say,
      // or commenting as one of its handlers) is shown under their name like
      // anyone else's.
      const commentId = (event.details as { commentId?: unknown } | null)
        ?.commentId;
      const byReporter =
        event.kind === 'reported' ||
        (event.kind === 'commented' &&
          typeof commentId === 'string' &&
          asReporter.has(commentId));
      return {
        ...event,
        actor: (byReporter ? seesReporter : seesStaff) ? person : null,
        byReporter,
        // Done by a member of staff as such. Always the case when it is not
        // the reporter's doing; said outright because a reader with a
        // follow-up code gets no person to tell it by.
        byStaff: !byReporter,
        details: full
          ? seesReporter || (event.kind !== 'marked_duplicate' && event.kind !== 'duplicate_undone')
            ? event.details
            : // Why it was marked may name a reporter (security review 33, L3).
              { ...(event.details as Record<string, unknown>), note: null }
          : this.forReporter(event, seesStaff),
      };
    });

    const commentRows = await tx
      .select({
        id: incidentComments.id,
        author: { id: author.id, name: author.name },
        body: incidentComments.body,
        visibility: incidentComments.visibility,
        createdAt: incidentComments.createdAt,
      })
      .from(incidentComments)
      .leftJoin(author, eq(author.id, incidentComments.authorId))
      .where(
        and(
          eq(incidentComments.incidentId, row.id),
          full ? undefined : eq(incidentComments.visibility, 'everyone'),
        ),
      )
      .orderBy(asc(incidentComments.createdAt), asc(incidentComments.id));
    // The comments the AI assistant drafted, as their timeline entries say.
    const drafted = new Set(
      eventRows
        .filter((e) => e.kind === 'commented' && (e.details as { draftedWithAssistant?: unknown } | null)?.draftedWithAssistant === true)
        .map((e) => (e.details as { commentId?: string }).commentId),
    );
    const comments = commentRows.map(({ author: person, ...c }) => {
      const byReporter = asReporter.has(c.id);
      return {
        id: c.id,
        author: (byReporter ? seesReporter : seesStaff) ? person : null,
        byReporter,
        byStaff: !byReporter,
        body: c.body,
        visibility: c.visibility,
        createdAt: c.createdAt,
        // "Drafted with the AI assistant" (quality review 4, A1); only
        // when it was, so a comment's shape is otherwise as before.
        ...(drafted.has(c.id) && { draftedWithAssistant: true as const }),
      };
    });

    const names = await this.namesIn(tx, events);
    const twoPeople = needsSignOff(weighed);
    // A duplicate: the incident kept, as far as every reader of this one is
    // told it (docs/specs/incident-duplicates.md, 4): its status, and what
    // it says to reporters when closed. Its id and number to those signed
    // in; to a reader with a follow-up code neither, as for this one.
    // Nothing of who reported either.
    let duplicateOf: { id?: string; reference?: string; status: IncidentStatus; closureSummary: string | null } | null = null;
    if (keptId) {
      const [kept] = await tx
        .select({ id: incidents.id, reference: incidents.reference, status: incidents.status, closureSummary: incidents.closureSummary })
        .from(incidents)
        .where(eq(incidents.id, keptId));
      duplicateOf = {
        ...(seesStaff && { id: kept.id, reference: kept.reference }),
        status: kept.status,
        closureSummary: kept.status === 'closed' ? kept.closureSummary : null,
      };
    }
    return {
      // The incident's id and number, for everyone who is signed in.
      ...(seesStaff && { id: incidentId, reference }),
      ...incident,
      // Null to a reader who is not told who reported: knowing it came
      // through the public link would tell them it was anonymous.
      channel: seesReporter ? channel : null,
      // With `reporterShown`, null means it was reported anonymously.
      // Without, it means nothing either way.
      reporter: seesReporter ? namedReporter : null,
      reporterShown: seesReporter,
      // The reporter learns which department has it, not which person.
      assignedTo: full ? assignedTo : null,
      // Its two deadlines and which of them it has missed, for those
      // handling it. Worked out now, from the status it is in.
      // None while it is a duplicate: it has no deadline to meet then.
      triageDueAt: full && row.status !== 'duplicate' ? triageDue : null,
      closeDueAt: full && row.status !== 'duplicate' ? closeDue : null,
      overdue: full && row.status !== 'duplicate' ? overdueOf(row, new Date()) : null,
      needsSignOff: twoPeople,
      // How many others could give the second signature, for those
      // handling it; null where none is needed.
      signOff:
        full && twoPeople
          ? {
              others: await this.otherSigners(tx, {
                orgUnitId: row.orgUnit.id,
                ownerUnitId: row.ownerUnit?.id ?? null,
                assignedTo: assignedTo?.id ?? null,
                // Whoever asked for the closure it waits on, or would ask:
                // the one reading, while nobody has asked yet.
                asker:
                  row.status === 'awaiting_sign_off'
                    ? (closureRequestedBy?.id ?? null)
                    : reader.userId,
              }),
            }
          : null,
      // While it awaits sign-off, `closureSummary` is the one proposed.
      closureRequestedBy: full ? closureRequestedBy : null,
      closureRequestedAt: full ? closureRequestedAt : null,
      access: full ? ('full' as const) : ('reporter' as const),
      duplicateOf,
      // Filled in by `detail` for those who see it in full.
      duplicates: [] as Awaited<ReturnType<IncidentsService['alsoReportedAs']>>,
      canMarkDuplicate: false,
      canUndoDuplicate: false,
      canTriage,
      // What this reader may do next, so no screen has to know the rules.
      canRetriage: canTriage && TRIAGE_FROM.includes(row.status),
      moves: movesFor({ ...weighed, status: row.status }, reader).map((m) => ({
        to: m.to,
        noteRequired: m.note === 'required',
        revisionRequired: m.revision === 'required',
        kind: m.kind,
      })),
      // The investigation of it (docs/specs/investigations.md): filled in
      // by `detail` for those who see all of it; none otherwise.
      investigation: null as InvestigationOfIncident['investigation'],
      investigationRequired: false,
      canOpenInvestigation: false,
      sentinelReleasable: false,
      investigationNotTracked: false,
      events,
      comments,
      // People are named here only where a timeline entry points at them as
      // the one an incident was assigned to, never as its reporter; and not
      // at all to a reader with a follow-up code.
      ...names,
      people: seesStaff ? names.people : {},
    };
  }

  /**
   * Whether a stored comment was written as the incident's reporter. Decided
   * when it was written and kept in `by_reporter`. A comment that carries
   * neither that nor `as_handler` was stored before the capacity was
   * recorded, or by a release that does not record it; it is then read the
   * way all comments were before: the reporter's if its author reported the
   * incident. That errs towards hiding a name, never towards showing one.
   *
   * Except for an internal comment, which is never the reporter's whatever
   * is stored with it: only someone who saw all of the incident could write
   * one, so it was written as a handler. Read as "by the reporter", it
   * would tell a handler that the report was a named one, made by somebody
   * with full access to it.
   */
  private writtenAsReporter(
    comment: {
      authorId: string | null;
      byReporter: boolean;
      asHandler: boolean;
      visibility: CommentVisibility;
    },
    reportedBy: string | null,
  ) {
    if (comment.visibility === 'internal') return false;
    return (
      comment.byReporter ||
      (!comment.asHandler &&
        comment.authorId !== null &&
        comment.authorId === reportedBy)
    );
  }

  /**
   * What a timeline entry's details hold for a reader who sees the incident
   * only as its reporter. Why a closure request was sent back, or taken
   * back, is between the people handling it: the reporter learns that it
   * happened and not what was said.
   */
  private forReporter(event: { kind: EventKind; details: unknown }, seesStaff = true): unknown {
    if (event.kind === 'sent_back') return null;
    // Joined to another report, or undone: which one, never why (the reason
    // may name the other reporter).
    if (event.kind === 'marked_duplicate' || event.kind === 'duplicate_undone') {
      const d = event.details as { keptReference?: unknown } | null;
      // To one reading by a follow-up code, not even which (security review 33, L1).
      return event.kind === 'marked_duplicate' && seesStaff ? { keptReference: d?.keptReference ?? null } : null;
    }
    const details = event.details as Record<string, unknown> | null;
    if (details?.withdrawn === true) return { withdrawn: true };
    // The actions left open at closing are the handlers' business.
    if (details && 'openActions' in details) {
      const { openActions: _open, ...rest } = details;
      return this.forReporter({ kind: event.kind, details: rest }, seesStaff);
    }
    // Deadlines are for those handling it: a reopening says it happened,
    // and why, but not by when it is now to be triaged or closed.
    if (details && ('closeDueAt' in details || 'triageDueAt' in details)) {
      const { closeDueAt: _closing, triageDueAt: _triage, ...rest } = details;
      return rest;
    }
    return event.details;
  }

  /**
   * How many active people other than `asker` could give an incident its
   * second signature: they hold `incidents.sign_off` covering it, and see
   * all of it, which that right alone does not let them do. The same people
   * `sign_off_requested` is sent to.
   */
  private async otherSigners(
    tx: Transaction,
    incident: {
      orgUnitId: string;
      ownerUnitId: string | null;
      assignedTo: string | null;
      asker: string | null;
    },
  ) {
    const units = [incident.orgUnitId, incident.ownerUnitId];
    const holders = await this.access.holders(
      tx,
      ['incidents.view', 'incidents.triage', 'incidents.sign_off'],
      units,
    );
    const seeAll = new Set([
      ...holders.of('incidents.view', units),
      ...holders.of('incidents.triage', units),
    ]);
    if (incident.assignedTo) seeAll.add(incident.assignedTo);
    return [...holders.of('incidents.sign_off', units)].filter(
      (id) => seeAll.has(id) && id !== incident.asker,
    ).length;
  }

  /**
   * The names of the people, org units and categories that the given timeline
   * entries point at by id, so a screen can show "from Ward 3 to Laboratory"
   * without looking anything up. Includes users who have left, and units and
   * categories switched off since: that is the point. Only what these entries
   * mention, so a reporter-only view names nothing from the entries hidden
   * from it.
   */
  private async namesIn(tx: Transaction, events: { details: unknown }[]) {
    const ids = {
      people: new Set<string>(),
      units: new Set<string>(),
      categories: new Set<string>(),
    };
    for (const { details } of events) {
      if (!details || typeof details !== 'object') continue;
      for (const [key, kind] of Object.entries(REFERENCES)) {
        const value = (details as Record<string, unknown>)[key];
        // Either the id itself, or a change `{ from, to }`.
        const mentioned =
          value && typeof value === 'object'
            ? Object.values(value as Record<string, unknown>)
            : [value];
        for (const id of mentioned) {
          if (typeof id === 'string' && UUID.test(id)) ids[kind].add(id);
        }
      }
    }
    const named = async (
      wanted: Set<string>,
      table: typeof users | typeof orgUnits | typeof incidentCategories,
    ) => {
      if (wanted.size === 0) return {};
      const rows: { id: string; name: Localized }[] = await tx
        .select({ id: table.id, name: table.name })
        .from(table)
        .where(inArray(table.id, [...wanted]));
      return Object.fromEntries(rows.map((r) => [r.id, r.name]));
    };
    return {
      people: await named(ids.people, users),
      units: await named(ids.units, orgUnits),
      categories: await named(ids.categories, incidentCategories),
    };
  }

  /**
   * Locks an incident the caller can see, for a decision on it. 404 if they
   * may not see it. Whether they may make the decision is for the caller of
   * this to check, on what is read here under the lock.
   */
  private async lock(tx: Transaction, auth: AuthContext, id: string) {
    const [incident] = await tx
      .select({
        id: incidents.id,
        reference: incidents.reference,
        type: incidents.type,
        status: incidents.status,
        revision: incidents.revision,
        harmLevel: incidents.harmLevel,
        isSentinel: incidents.isSentinel,
        sentinelFlagged: incidents.sentinelFlagged,
        sentinelClearedBy: incidents.sentinelClearedBy,
        signOffNeeded: incidents.signOffNeeded,
        categoryId: incidents.categoryId,
        orgUnitId: incidents.orgUnitId,
        ownerUnitId: incidents.ownerUnitId,
        assignedTo: incidents.assignedTo,
        reportedBy: incidents.reportedBy,
        reportedAt: incidents.reportedAt,
        channel: incidents.channel,
        firstTriagedAt: incidents.firstTriagedAt,
        triagedBy: incidents.triagedBy,
        triagedAt: incidents.triagedAt,
        triageDueAt: incidents.triageDueAt,
        firstTriageDueAt: incidents.firstTriageDueAt,
        closeDueAt: incidents.closeDueAt,
        closeDueFrom: incidents.closeDueFrom,
        closureRequestedBy: incidents.closureRequestedBy,
      })
      .from(incidents)
      .where(and(eq(incidents.id, id), visibleTo(auth)))
      .for('update');
    if (!incident) throw new NotFoundException();
    return { ...incident, graded: gradedByStaff(incident) };
  }

  // ---------------------------------------------------------------------
  // Duplicate reports (docs/specs/incident-duplicates.md). A report of an
  // event already reported is closed with the status `duplicate`, linked
  // to the incident kept: never folded into it, never deleted, and both
  // stay whole and readable.
  // ---------------------------------------------------------------------

  /**
   * Who may mark: whoever may triage both incidents. Who may undo: whoever
   * may triage either; the duplicate's own triagers always can (security
   * review 33, H1). 403 `outside_scope` or `missing_permission` otherwise.
   */
  private assertTriages(auth: AuthContext, incident: { orgUnitId: string; ownerUnitId: string | null }) {
    if (!this.holds(auth, 'incidents.triage', incident)) {
      throw new ForbiddenException(
        auth.permissions.includes('incidents.triage')
          ? { code: 'outside_scope' }
          : { code: 'missing_permission', permission: 'incidents.triage' },
      );
    }
  }

  /**
   * Why `duplicate` may not be marked as a duplicate of `kept`, or null.
   * The same reasons the marking is refused with (409) and the candidates
   * list shows (`blocked`):
   * - `duplicate_is_severe`: the kept one is less severe than it
   *   (security review 33, H2 and M1). The kept one must be at least as
   *   severe on harm level, sentinel flag and the need for a second
   *   signature, judged from its stored weight: what a public sender chose
   *   counts for nothing until a triager has graded it (`graded`), and what
   *   it has been (`signOffNeeded`, `sentinelFlagged`) counts as what it is.
   *   The duplicate is weighed by all it says and has been, never less;
   * - `has_open_actions` (with `count`), `has_investigation`: its own work,
   *   moved or closed first.
   */
  private async duplicateBlock(
    tx: Transaction,
    duplicate: Severity & { id: string },
    kept: Severity & { status: IncidentStatus },
  ): Promise<{ code: string; count?: number } | null> {
    if (!atLeastAsSevere(kept, duplicate)) return { code: 'duplicate_is_severe' };
    const { rows } = await tx.execute<{ actions: number; investigations: number }>(sql`
      select
        (select count(*)::int from actions a where a.incident_id = ${duplicate.id}::uuid and a.status in ('open', 'in_progress')) as actions,
        (select count(*)::int from investigation_incidents l where l.incident_id = ${duplicate.id}::uuid and l.unlinked_at is null) as investigations`);
    if (rows[0].actions > 0) return { code: 'has_open_actions', count: rows[0].actions };
    if (rows[0].investigations > 0) return { code: 'has_investigation' };
    return null;
  }

  /**
   * An incident kept for other reports is never made less severe than the
   * most severe of them (security review 33, H2): not triaged lower, and
   * its sentinel memory not released while a sentinel report is joined to
   * it. 409 `duplicates_more_severe`. `after` is the incident as it would be.
   */
  private async assertKeepsDuplicates(tx: Transaction, id: string, after: Severity) {
    const joined = await tx
      .select({
        harmLevel: incidents.harmLevel,
        isSentinel: incidents.isSentinel,
        sentinelFlagged: incidents.sentinelFlagged,
        signOffNeeded: incidents.signOffNeeded,
        channel: incidents.channel,
        firstTriagedAt: incidents.firstTriagedAt,
      })
      .from(incidents)
      .where(eq(incidents.duplicateOf, id));
    if (joined.some((d) => !atLeastAsSevere(after, { ...d, graded: gradedByStaff(d) }))) {
      throw new ConflictException({ code: 'duplicates_more_severe' });
    }
  }

  /** Both incidents, locked in a fixed order so that two markings cannot deadlock. */
  private async lockPair(tx: Transaction, auth: AuthContext, a: string, b: string) {
    const [first, second] = a < b ? [a, b] : [b, a];
    const one = await this.lock(tx, auth, first);
    const two = await this.lock(tx, auth, second);
    return a < b ? [one, two] : [two, one];
  }

  /**
   * Marks `id` as a duplicate of `keptId`, with a reason (audited with it).
   * Refused (409) while the duplicate cannot be set aside this way:
   * - it is not open, or awaits sign-off (`not_markable`);
   * - the kept one is a duplicate or was not taken forward (`kept_not_usable`);
   * - others are marked as duplicates of it (`has_duplicates`);
   * - it is more severe than the kept one (`duplicate_is_severe`): see
   *   `duplicateBlock`; the severe one always wins;
   * - it has open actions (`has_open_actions`, with `count`) or an
   *   investigation (`has_investigation`): moved or closed first, so nothing
   *   gets lost.
   */
  markDuplicate(auth: AuthContext, id: string, input: { keptId: string; reason: string; revision?: number }) {
    const { tenant, user } = auth;
    if (input.keptId === id) throw new BadRequestException({ code: 'same_incident' });
    return this.tenantDb.withTenant(tenant.id, async (tx) => {
      const [duplicate, kept] = await this.lockPair(tx, auth, id, input.keptId);
      // Triage over both (security review 33, H1): closing a report this
      // way is closing it, which takes the right to triage it.
      this.assertTriages(auth, duplicate);
      this.assertTriages(auth, kept);
      this.assertFresh(duplicate, input.revision);
      if (!(['new', 'triaged', 'in_progress'] as IncidentStatus[]).includes(duplicate.status)) {
        throw new ConflictException({ code: 'not_markable' });
      }
      if (kept.status === 'duplicate' || kept.status === 'rejected') throw new ConflictException({ code: 'kept_not_usable' });
      // A late report of an event already closed may be joined to it
      // (quality review 9, decision 3); only the undo stops at closure.
      const [{ n: keptFor }] = await tx.select({ n: count() }).from(incidents).where(eq(incidents.duplicateOf, id));
      if (keptFor > 0) throw new ConflictException({ code: 'has_duplicates' });
      const blocked = await this.duplicateBlock(tx, duplicate, kept);
      if (blocked) throw new ConflictException(blocked);

      const now = new Date();
      // A report that takes two people to close leaves that need on the
      // incident kept, for good (security review 33, H2): the event cannot
      // then be closed by one person through the report kept. A change to
      // the kept record: audited there, naming its cause (quality review 9, B1).
      const carried = weightOf(duplicate).signOff && !kept.signOffNeeded;
      await tx
        .update(incidents)
        .set({ ...(carried && { signOffNeeded: true }), revision: kept.revision + 1, updatedAt: now })
        .where(eq(incidents.id, kept.id));
      if (carried) {
        await this.provisioning.audit(tx, tenant.id, user.id, 'incident_sign_off_carried_over', 'incident', kept.id, {
          duplicateId: duplicate.id,
          duplicateReference: duplicate.reference,
        });
      }
      // Marking is the report's triage decision (quality review 9, B2): its
      // first decision, if it had none, for "triaged within deadline".
      await tx
        .update(incidents)
        .set({
          status: 'duplicate',
          duplicateOf: kept.id,
          duplicateMarkedBy: user.id,
          duplicateMarkedAt: now,
          ...(duplicate.firstTriagedAt === null && { firstTriagedAt: now }),
          revision: duplicate.revision + 1,
          updatedAt: now,
        })
        .where(eq(incidents.id, id));
      // On the kept record too: which report was joined, by whom, when and
      // why (quality review 9, B1). Handlers only; the why only to those
      // told the joined report's reporter (see `detail`).
      await this.addEvent(tx, tenant.id, kept.id, {
        kind: 'duplicate_joined',
        actorId: user.id,
        details: { note: input.reason, duplicateId: duplicate.id, duplicateReference: duplicate.reference, ...(carried && { signOffCarriedOver: true }) },
        visibleToReporter: false,
      });
      await this.provisioning.audit(tx, tenant.id, user.id, 'incident_duplicate_joined', 'incident', kept.id, {
        duplicateId: duplicate.id,
        duplicateReference: duplicate.reference,
        reason: input.reason,
      });
      await this.addEvent(tx, tenant.id, id, {
        kind: 'marked_duplicate',
        actorId: user.id,
        fromStatus: duplicate.status,
        toStatus: 'duplicate',
        details: { note: input.reason, keptId: kept.id, keptReference: kept.reference },
        // The reporter learns it was joined, and to which, not why.
        visibleToReporter: true,
      });
      await this.provisioning.audit(tx, tenant.id, user.id, 'incident_marked_duplicate', 'incident', id, {
        from: duplicate.status,
        keptId: kept.id,
        keptReference: kept.reference,
        reason: input.reason,
      });
      await this.notifier.send(tx, tenant.id, {
        incident: duplicate,
        actorId: user.id,
        drafts: () => [
          {
            kind: 'status_changed',
            data: { change: 'duplicate', keptReference: kept.reference },
            to: [duplicate.reportedBy, duplicate.assignedTo],
          },
        ],
      });
      // Its handler learns another report of the event was joined to it,
      // which may hold new facts (quality review 9, finding 6): in-app, for
      // those who see all of it; not which report, nor who reported it.
      await this.notifier.send(tx, tenant.id, {
        incident: kept,
        actorId: user.id,
        drafts: () => [{ kind: 'status_changed', data: { change: 'report_joined' }, to: [kept.assignedTo], internal: true }],
      });
      return this.detail(tx, auth, id);
    });
  }

  /**
   * Undoes a marking, with a reason (audited with it), by the same people,
   * until the kept incident is closed (409 `kept_closed`). The report goes
   * back to the status it was marked from. 409 `not_duplicate` for one that
   * is not marked.
   */
  undoDuplicate(auth: AuthContext, id: string, input: { reason: string; revision?: number }) {
    const { tenant, user } = auth;
    return this.tenantDb.withTenant(tenant.id, async (tx) => {
      // Which it points to, read first without a lock; then both locked in
      // the same order as a marking takes them (security review 33, L5),
      // and the link read again under the lock.
      const [seen] = await tx
        .select({ keptId: incidents.duplicateOf })
        .from(incidents)
        .where(and(eq(incidents.id, id), visibleTo(auth)));
      if (!seen) throw new NotFoundException();
      if (!seen.keptId) throw new ConflictException({ code: 'not_duplicate' });
      const lockKept = () =>
        tx
          .select({ id: incidents.id, reference: incidents.reference, status: incidents.status, revision: incidents.revision, orgUnitId: incidents.orgUnitId, ownerUnitId: incidents.ownerUnitId })
          .from(incidents)
          .where(eq(incidents.id, seen.keptId!))
          .for('update');
      let duplicate: Awaited<ReturnType<IncidentsService['lock']>>;
      let kept: Awaited<ReturnType<typeof lockKept>>[number];
      if (id < seen.keptId) {
        duplicate = await this.lock(tx, auth, id);
        [kept] = await lockKept();
      } else {
        [kept] = await lockKept();
        duplicate = await this.lock(tx, auth, id);
      }
      const [link] = await tx.select({ keptId: incidents.duplicateOf }).from(incidents).where(eq(incidents.id, id));
      if (duplicate.status !== 'duplicate' || link?.keptId !== kept.id) throw new ConflictException({ code: 'not_duplicate' });
      // Triage over either: the duplicate's own triagers always may.
      if (!this.holds(auth, 'incidents.triage', duplicate)) this.assertTriages(auth, kept);
      this.assertFresh(duplicate, input.revision);
      if (kept.status === 'closed') throw new ConflictException({ code: 'kept_closed' });
      const [marked] = await tx
        .select({ from: incidentEvents.fromStatus })
        .from(incidentEvents)
        .where(and(eq(incidentEvents.incidentId, id), eq(incidentEvents.kind, 'marked_duplicate')))
        .orderBy(desc(incidentEvents.occurredAt), desc(incidentEvents.id))
        .limit(1);
      const back: IncidentStatus = marked?.from ?? (duplicate.triagedAt ? 'triaged' : 'new');
      const now = new Date();
      await tx
        .update(incidents)
        .set({ status: back, duplicateOf: null, duplicateMarkedBy: null, duplicateMarkedAt: null, revision: duplicate.revision + 1, updatedAt: now })
        .where(eq(incidents.id, id));
      await this.addEvent(tx, tenant.id, id, {
        kind: 'duplicate_undone',
        actorId: user.id,
        fromStatus: 'duplicate',
        toStatus: back,
        details: { note: input.reason, keptId: kept.id, keptReference: kept.reference },
        visibleToReporter: true,
      });
      // And on the kept record: separated again (quality review 9, B1).
      await tx.update(incidents).set({ revision: kept.revision + 1, updatedAt: now }).where(eq(incidents.id, kept.id));
      await this.addEvent(tx, tenant.id, kept.id, {
        kind: 'duplicate_separated',
        actorId: user.id,
        details: { note: input.reason, duplicateId: duplicate.id, duplicateReference: duplicate.reference },
        visibleToReporter: false,
      });
      await this.provisioning.audit(tx, tenant.id, user.id, 'incident_duplicate_separated', 'incident', kept.id, {
        duplicateId: duplicate.id,
        duplicateReference: duplicate.reference,
        reason: input.reason,
      });
      await this.provisioning.audit(tx, tenant.id, user.id, 'incident_duplicate_undone', 'incident', id, {
        to: back,
        keptId: kept.id,
        keptReference: kept.reference,
        reason: input.reason,
      });
      await this.notifier.send(tx, tenant.id, {
        incident: duplicate,
        actorId: user.id,
        drafts: () => [
          {
            kind: 'status_changed',
            data: { change: 'duplicate_undone' },
            to: [duplicate.reportedBy, duplicate.assignedTo],
          },
        ],
      });
      return this.detail(tx, auth, id);
    });
  }

  /**
   * "Possible duplicates", for whoever may triage this incident: open or
   * closed reports of the same category in the same unit that happened
   * within 48 hours of it, that the caller sees, not duplicates
   * themselves, nearest in time first. At most 20.
   */
  possibleDuplicates(auth: AuthContext, id: string) {
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const [incident] = await tx
        .select({
          id: incidents.id,
          orgUnitId: incidents.orgUnitId,
          ownerUnitId: incidents.ownerUnitId,
          categoryId: incidents.categoryId,
          occurredAt: incidents.occurredAt,
          harmLevel: incidents.harmLevel,
          isSentinel: incidents.isSentinel,
          sentinelFlagged: incidents.sentinelFlagged,
          signOffNeeded: incidents.signOffNeeded,
          channel: incidents.channel,
          firstTriagedAt: incidents.firstTriagedAt,
        })
        .from(incidents)
        .where(and(eq(incidents.id, id), visibleTo(auth)));
      if (!incident) throw new NotFoundException();
      if (!this.holds(auth, 'incidents.triage', incident)) {
        throw new ForbiddenException(
          auth.permissions.includes('incidents.triage') ? { code: 'outside_scope' } : { code: 'missing_permission', permission: 'incidents.triage' },
        );
      }
      const window = POSSIBLE_DUPLICATE_HOURS * 3_600_000;
      const found = await tx
        .select({
          id: incidents.id,
          reference: incidents.reference,
          type: incidents.type,
          status: incidents.status,
          category: { id: incidentCategories.id, name: incidentCategories.name },
          orgUnit: { id: place.id, name: place.name },
          harmLevel: incidents.harmLevel,
          isSentinel: incidents.isSentinel,
          occurredAt: incidents.occurredAt,
          reportedAt: incidents.reportedAt,
          // Read to weigh it and to check the caller's reach; not returned.
          weight: {
            ownerUnitId: incidents.ownerUnitId,
            sentinelFlagged: incidents.sentinelFlagged,
            signOffNeeded: incidents.signOffNeeded,
            channel: incidents.channel,
            firstTriagedAt: incidents.firstTriagedAt,
          },
          descriptionExcerpt: sql<string>`case when char_length(${incidents.description}) > ${EXCERPT_LENGTH} then left(${incidents.description}, ${EXCERPT_LENGTH - 1}) || '…' else ${incidents.description} end`,
        })
        .from(incidents)
        .innerJoin(incidentCategories, eq(incidentCategories.id, incidents.categoryId))
        .innerJoin(place, eq(place.id, incidents.orgUnitId))
        .where(
          and(
            visibleTo(auth),
            sql`${incidents.id} <> ${id}::uuid`,
            eq(incidents.orgUnitId, incident.orgUnitId),
            eq(incidents.categoryId, incident.categoryId),
            sql`${incidents.status}::text not in ('duplicate', 'rejected')`,
            gte(incidents.occurredAt, new Date(incident.occurredAt.getTime() - window)),
            lt(incidents.occurredAt, new Date(incident.occurredAt.getTime() + window)),
          ),
        )
        .orderBy(sql`abs(extract(epoch from ${incidents.occurredAt} - ${incident.occurredAt.toISOString()}::timestamptz))`, asc(incidents.reference))
        .limit(20);
      // Why each is offered (all three, by how they are found), and why this
      // incident could not be marked a duplicate of it, if it could not.
      const items = [];
      const self = { ...incident, graded: gradedByStaff(incident) };
      for (const { weight, ...c } of found) {
        // Marking takes triage over both (security review 33, H1).
        const reach = this.holds(auth, 'incidents.triage', { orgUnitId: c.orgUnit.id, ownerUnitId: weight.ownerUnitId });
        const blocked = reach
          ? await this.duplicateBlock(tx, self, { ...c, ...weight, graded: gradedByStaff(weight) })
          : { code: 'outside_scope' };
        items.push({ ...c, why: ['same_unit', 'same_category', 'within_48h'] as const, blocked: blocked?.code ?? null });
      }
      return { items, withinHours: POSSIBLE_DUPLICATE_HOURS };
    });
  }

  /**
   * The reports marked as duplicates of this one, for a reader who sees it
   * in full ("Also reported as"): each with its own description and times,
   * and its reporter only where this reader is told that report's reporter
   * (its own units' `see_reporter`, or their own report). Only those the
   * reader can see.
   */
  private async alsoReportedAs(
    tx: Transaction,
    auth: AuthContext,
    keptId: string,
    kept: { status: IncidentStatus; orgUnit: { id: string }; ownerUnit: { id: string | null } | null },
  ) {
    // Who may triage the kept one, or the duplicate itself, while the kept one is open.
    const open = kept.status !== 'closed';
    const triagesKept = this.holds(auth, 'incidents.triage', { orgUnitId: kept.orgUnit.id, ownerUnitId: kept.ownerUnit?.id ?? null });
    const rows = await tx
      .select({
        id: incidents.id,
        reference: incidents.reference,
        occurredAt: incidents.occurredAt,
        reportedAt: incidents.reportedAt,
        description: incidents.description,
        orgUnitId: incidents.orgUnitId,
        ownerUnitId: incidents.ownerUnitId,
        reportedBy: incidents.reportedBy,
        reporter: { id: reporter.id, name: reporter.name },
        markedAt: incidents.duplicateMarkedAt,
        markedBy: { id: actor.id, name: actor.name },
        // Why it was marked: the latest marking's reason, for those handling the kept one.
        reason: sql<string | null>`(select e.details ->> 'note' from incident_events e where e.incident_id = ${incidents.id} and e.kind = 'marked_duplicate' order by e.occurred_at desc, e.id desc limit 1)`,
      })
      .from(incidents)
      .leftJoin(reporter, eq(reporter.id, incidents.reportedBy))
      .leftJoin(actor, eq(actor.id, incidents.duplicateMarkedBy))
      .where(and(eq(incidents.duplicateOf, keptId), visibleTo(auth)))
      .orderBy(asc(incidents.reportedAt), asc(incidents.reference));
    return rows.map(({ reportedBy, reporter: named, orgUnitId, ownerUnitId, ...r }) => {
      const told = reportedBy === auth.user.id || this.holds(auth, 'incidents.see_reporter', { orgUnitId, ownerUnitId });
      const canUndo = open && (triagesKept || this.holds(auth, 'incidents.triage', { orgUnitId, ownerUnitId }));
      // The reason may name its reporter: only to one told who that is
      // (security review 33, L3).
      return { ...r, reason: told ? r.reason : null, reporter: told ? named : null, reporterShown: told, canUndo };
    });
  }

  /**
   * Releases the memory of a sentinel flag taken off at triage (security
   * review 28, M1): a separate step, by a second person who may sign off
   * the incident's closure and did not take the flag off, with a reason.
   * Until then, the investigation rule holds as if it were still flagged.
   * 409 `still_flagged` while it is flagged, `not_flagged` when there is
   * nothing to release. Audited.
   */
  releaseSentinel(auth: AuthContext, id: string, input: { reason: string; revision: number }) {
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const incident = await this.lock(tx, auth, id);
      if (!this.holds(auth, 'incidents.sign_off', incident)) {
        throw new ForbiddenException({ code: 'missing_permission', permission: 'incidents.sign_off' });
      }
      this.assertFresh(incident, input.revision);
      if (incident.isSentinel) throw new ConflictException({ code: 'still_flagged' });
      if (!incident.sentinelFlagged) throw new ConflictException({ code: 'not_flagged' });
      if (incident.sentinelClearedBy === auth.user.id) throw new ForbiddenException({ code: 'same_person' });
      // Not while a sentinel report is joined to it as a duplicate.
      await this.assertKeepsDuplicates(tx, id, { ...incident, sentinelFlagged: false });
      await tx
        .update(incidents)
        .set({
          sentinelFlagged: false,
          sentinelReleasedAt: new Date(),
          sentinelReleasedBy: auth.user.id,
          sentinelReleaseReason: input.reason,
          revision: sql`${incidents.revision} + 1`,
          updatedAt: new Date(),
        })
        .where(eq(incidents.id, id));
      await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'incident_sentinel_released', 'incident', id, {
        clearedBy: incident.sentinelClearedBy,
        reasonGiven: true,
      });
      return this.detail(tx, auth, id);
    });
  }

  triage(auth: AuthContext, id: string, input: TriageInput) {
    const { tenant, user } = auth;
    return this.tenantDb.withTenant(tenant.id, async (tx) => {
      const incident = await this.lock(tx, auth, id);
      // They see it, but their right to triage is for somewhere else.
      if (!this.holds(auth, 'incidents.triage', incident)) {
        throw new ForbiddenException({ code: 'outside_scope' });
      }
      this.assertFresh(incident, input.revision);
      // Not once it has ended, and not while its closure awaits sign-off.
      if (!TRIAGE_FROM.includes(incident.status)) {
        throw new ConflictException({ code: 'invalid_transition' });
      }
      this.assertHarmFits(incident.type, input.harmLevel, input.isSentinel);
      await this.assertKeepsDuplicates(tx, id, { ...incident, harmLevel: input.harmLevel, isSentinel: input.isSentinel, graded: true });

      // What it has may stay, even if switched off since. What is newly
      // chosen must be in use.
      const categoryId = input.categoryId ?? incident.categoryId;
      if (categoryId !== incident.categoryId) {
        await this.assertCategory(tx, categoryId);
      }
      if (input.ownerUnitId !== incident.ownerUnitId) {
        await this.orgUnits.assertActive(tx, [input.ownerUnitId]);
      }
      if (input.assignedTo) {
        const [person] = await tx
          .select({ id: users.id, kind: users.kind })
          .from(users)
          .where(
            and(eq(users.id, input.assignedTo), eq(users.status, 'active')),
          );
        if (!person) {
          throw new BadRequestException({ code: 'unknown_assignee' });
        }
        // An external reviewer reads only, and is never assigned anything.
        if (person.kind !== 'staff') {
          throw new BadRequestException({ code: 'external_reviewer_not_assignable' });
        }
      }

      // Every value that changes, with what it was: nothing is corrected
      // without a trace. On first triage "what it was" is the reporter's.
      const next = {
        harmLevel: input.harmLevel,
        isSentinel: input.isSentinel,
        categoryId,
        ownerUnitId: input.ownerUnitId,
      };
      const changes: Record<string, { from: unknown; to: unknown }> = {};
      for (const key of Object.keys(next) as (keyof typeof next)[]) {
        if (incident[key] !== next[key]) {
          changes[key] = { from: incident[key], to: next[key] };
        }
      }
      const personChanged = incident.assignedTo !== input.assignedTo;
      const reassigned = 'ownerUnitId' in changes || personChanged;
      // A triage decision: the first one, or a correction of an earlier one.
      const decided =
        incident.status === 'new' || Object.keys(changes).length > 0;
      // The same values it already has: no write, no trace, no new revision.
      if (!decided && !reassigned) return this.detail(tx, auth, id);

      // Work that has started stays started.
      const to = incident.status === 'in_progress' ? 'in_progress' : 'triaged';
      const now = new Date();
      // A new gravity brings a new deadline for closing, counted as ever
      // from when the time to close it started (the report, or the
      // reopening), under the rules as they are now. The deadline for
      // triage is not moved: this triage is the one it was set for, and
      // moving it now would change whether it was met.
      //
      // What was announced about the old deadline is kept, with the
      // deadline it was announced for. The deadline check announces a
      // deadline only if it is later than the last one announced at that
      // stage: a later one still to come is another deadline, announced in
      // its turn, and changing the harm level back and forth repeats
      // nothing. One moved to a moment already past is not announced again
      // either, where the old one was: it counts as announced, so whoever
      // was told the incident is overdue is not told again each time its
      // harm level is changed. (If nobody was told yet, the next check says
      // it once.)
      const regraded = 'harmLevel' in changes || 'isSentinel' in changes;
      const closeDue = regraded
        ? closeDueAt(
            incident.closeDueFrom ?? incident.reportedAt,
            next,
            await this.rules.inForce(tx),
            tenant.timeZone,
          )
        : incident.closeDueAt;
      const moved = closeDue?.getTime() !== incident.closeDueAt?.getTime();
      const past = closeDue !== null && closeDue.getTime() <= now.getTime();
      const sentFor = (at: SQLWrapper, about: SQLWrapper) =>
        sql<Date | null>`case when ${at} is not null then greatest(${about}, ${closeDue!.toISOString()}::timestamptz) end`;
      await tx
        .update(incidents)
        .set({
          ...next,
          assignedTo: input.assignedTo,
          status: to,
          // Never cleared: what has once called for a second person to
          // close it goes on needing one, whatever it is called later. What
          // it was until this triage counts too, in case it was stored by a
          // release that did not keep this; but not a grade the sender of a
          // public report gave, which this triage is the first to confirm or
          // correct. What it decides now always counts.
          signOffNeeded:
            incident.signOffNeeded ||
            (incident.graded && callsForSignOff(incident)) ||
            callsForSignOff(next),
          ...(decided && { triagedBy: user.id, triagedAt: now }),
          // Who takes the sentinel flag off: never the one who releases its
          // memory (security review 28, M1).
          ...(incident.isSentinel && !next.isSentinel && { sentinelClearedBy: user.id }),
          // The first decision on it only. A report set aside and reopened
          // was decided on once already, when it was set aside.
          ...(incident.status === 'new' &&
            incident.firstTriagedAt === null && { firstTriagedAt: now }),
          ...(moved && { closeDueAt: closeDue }),
          ...(moved &&
            past && {
              closeDueSoonFor: sentFor(
                incidents.closeDueSoonAt,
                incidents.closeDueSoonFor,
              ),
              closeOverdueFor: sentFor(
                incidents.closeOverdueAt,
                incidents.closeOverdueFor,
              ),
            }),
          revision: incident.revision + 1,
          updatedAt: now,
        })
        .where(eq(incidents.id, id));

      if (decided) {
        await this.addEvent(tx, tenant.id, id, {
          kind: 'triaged',
          actorId: user.id,
          fromStatus: incident.status,
          toStatus: to,
          // Shown to the reporter, so it names the department, not the person.
          details: changes,
          visibleToReporter: true,
        });
      }
      if (reassigned) {
        await this.addEvent(tx, tenant.id, id, {
          kind: 'assigned',
          actorId: user.id,
          details: {
            ownerUnitId: input.ownerUnitId,
            assignedTo: input.assignedTo,
          },
          visibleToReporter: false,
        });
      }
      // Ids, levels and flags only.
      await this.provisioning.audit(
        tx,
        tenant.id,
        user.id,
        'incident_triaged',
        'incident',
        id,
        {
          from: incident.status,
          to,
          ...changes,
          ...(personChanged && {
            assignedTo: { from: incident.assignedTo, to: input.assignedTo },
          }),
        },
      );

      // The person it is now assigned to, and everyone the handover brings
      // to it: who may triage it now that this department handles it, and
      // could not before; and who may view it now, the department's
      // managers, and could neither view nor triage it before. Whoever could
      // already, through the unit where it happened, the department that
      // handled it until now or the whole organization, was told of it when
      // it was reported or handed to them, or could open it all along, and
      // is not told again. Someone who is both assigned and brought to it is
      // told once, of the assignment.
      //
      // Made a sentinel event: told, separately, to everyone who may give
      // the second signature its closure now needs, and to everyone who
      // triages for the whole organization.
      const handedOver = 'ownerUnitId' in changes;
      const flagged = next.isSentinel && !incident.isSentinel;
      // The investigations covering it become a sentinel event's, their
      // deadline set (quality review 6, I1).
      if (flagged) await this.investigations.flagged(tx, auth, incident.id);
      // Its open actions now need their effectiveness checked (quality review 7).
      if (flagged) await this.engine.requireCheck(tx, auth.tenant.id, auth.user.id, { type: 'incident', id: incident.id }, 'incident_sentinel');
      // Critical or a Major incident for an infosec client: its external notifications suggested (incident-notifications.md, decision 3).
      await this.notices.suggest(tx, auth, incident, { ...incident, ...next });
      const subject: Subject = {
        ...incident,
        ...next,
        ownerUnitId: input.ownerUnitId,
        assignedTo: input.assignedTo,
      };
      const announcements: Announcement[] = [];
      if (flagged) {
        announcements.push({
          incident: subject,
          actorId: user.id,
          drafts: (who) => [
            {
              kind: 'sentinel_flagged',
              // And leadership: who views incidents for the whole organization (quality review 8, decision 4).
              to: [...who.maySignOff(), ...who.mayTriageEverywhere(), ...who.mayViewEverywhere()],
              internal: true,
            },
          ],
        });
      }
      if ((personChanged && input.assignedTo) || handedOver) {
        announcements.push({
          incident: subject,
          ...(handedOver && { handedOverFrom: incident.ownerUnitId }),
          actorId: user.id,
          drafts: (who) => [
            ...(personChanged
              ? [
                  {
                    kind: 'incident_assigned',
                    to: [input.assignedTo],
                    internal: true,
                  } satisfies Draft,
                ]
              : []),
            ...(handedOver
              ? [
                  {
                    kind: 'incident_handed_over',
                    to: who.newlyCovering(),
                    internal: true,
                  } satisfies Draft,
                ]
              : []),
          ],
        });
      }
      await this.notifier.sendAll(tx, tenant.id, announcements);

      // Handed to a department outside the caller's own view: the change
      // stands, and they are told so instead of being shown what they may no
      // longer see.
      const view = await this.find(tx, auth, id);
      return (
        view ?? {
          id,
          reference: incident.reference,
          handedOff: true as const,
        }
      );
    });
  }

  /**
   * Moves an incident to another status. Who may make which move, and what
   * each needs, is decided in status.ts; this applies the decision.
   *
   * Closing a sentinel event or a death takes two people: one asks, with the
   * closure summary they propose, and another signs it off or sends it back.
   * "Another" is checked against who is stored as having asked, read under
   * the same lock as the change.
   */
  changeStatus(
    auth: AuthContext,
    id: string,
    to: IncidentStatus,
    note: string | null,
    revision?: number,
    kind?: MoveKind,
  ) {
    const { tenant, user } = auth;
    // Told to someone who sees the incident and may not triage it.
    const noTriage = () =>
      new ForbiddenException(
        auth.permissions.includes('incidents.triage')
          ? { code: 'outside_scope' }
          : { code: 'missing_permission', permission: 'incidents.triage' },
      );
    return this.tenantDb.withTenant(tenant.id, async (tx) => {
      const incident = await this.lock(tx, auth, id);
      const caller = this.readerOf(auth, incident);
      // First of all: someone with no say over it is told only that.
      if (!hasSay(incident, caller)) {
        if (incident.status === 'awaiting_sign_off') {
          throw new ForbiddenException({
            code: 'missing_permission',
            permission: 'incidents.sign_off',
          });
        }
        throw noTriage();
      }
      this.assertFresh(incident, revision);
      const from = incident.status;
      const move = chooseMove(incident, to, caller, kind);
      // Two moves lead there from here, and the caller did not say which.
      if (move === 'kind_required') {
        throw new BadRequestException({ code: 'kind_required' });
      }
      if (move === 'missing_triage_permission') throw noTriage();
      if (move === 'missing_sign_off_permission') {
        throw new ForbiddenException({
          code: 'missing_permission',
          permission: 'incidents.sign_off',
        });
      }
      if (move === 'same_person') {
        throw new ForbiddenException({ code: 'same_person' });
      }
      if (typeof move === 'string') throw new ConflictException({ code: move });
      // An incident kept for other reports is the event's record: not set
      // aside while they point to it (incident-duplicates.md).
      if (move.kind === 'reject') {
        const [{ n }] = await tx.select({ n: count() }).from(incidents).where(eq(incidents.duplicateOf, id));
        if (n > 0) throw new ConflictException({ code: 'has_duplicates' });
      }
      // Closing (outright or by the sign-off): what other modules require
      // first (a sentinel event's approved investigation). Asking for the
      // sign-off is only a proposal, and stays open.
      if (move.to === 'closed') {
        // By the memory of the flag, not the flag: taking it off at triage
        // does not lift the requirement (security review 28, M1).
        const refusal = await this.closureGuards.refusal(tx, tenant.id, { id: incident.id, isSentinel: incident.sentinelFlagged });
        if (refusal) throw new ConflictException({ code: refusal });
      }
      if (move.note === 'required' && !note) {
        throw new BadRequestException({ code: 'note_required' });
      }
      // A signature is on what the signer read. Without the revision there
      // is no telling whether that is still what is stored.
      if (move.revision === 'required' && revision === undefined) {
        throw new BadRequestException({ code: 'revision_required' });
      }

      const now = new Date();
      const noRequest = { closureRequestedBy: null, closureRequestedAt: null };
      // Reopened, it has a new deadline to close by, counted from now under
      // the rules as they are now, as a new report would be. Back in `new`
      // (set aside before anyone triaged it), it has a new deadline to be
      // triaged by too, counted the same way. The ones it had stay on the
      // timeline, in the entry written below. Nothing was announced about
      // the new ones yet.
      const rules =
        move.kind === 'reopen' ? await this.rules.inForce(tx) : null;
      const reopenedDue =
        rules && closeDueAt(now, incident, rules, tenant.timeZone);
      const retriageDue =
        rules && move.to === 'new' ? triageDueAt(now, incident, rules) : null;
      const fields: Record<MoveKind, Partial<typeof incidents.$inferInsert>> = {
        start: {},
        close: { closedBy: user.id, closedAt: now, closureSummary: note },
        // Not closed yet: the summary is the one proposed, and nobody has
        // closed it until the second person signs.
        request_sign_off: {
          closureSummary: note,
          closureRequestedBy: user.id,
          closureRequestedAt: now,
        },
        // Who asked stays on the record next to who signed.
        sign_off: { closedBy: user.id, closedAt: now },
        // The proposal falls; it stays on the timeline only.
        send_back: { closureSummary: null, ...noRequest },
        withdraw: { closureSummary: null, ...noRequest },
        // Set aside before triage, it was decided on as much as by a
        // triage, and counts as triaged at this moment for "triaged on time";
        // unless it was decided on before (set aside, then reopened).
        reject: {
          rejectionReason: note,
          ...(incident.status === 'new' &&
            incident.firstTriagedAt === null && { firstTriagedAt: now }),
        },
        // Open again: the earlier ending stays on the timeline only.
        reopen: {
          closedBy: null,
          closedAt: null,
          closureSummary: null,
          rejectionReason: null,
          ...noRequest,
          closeDueAt: reopenedDue,
          closeDueFrom: now,
          closeDueSoonAt: null,
          closeDueSoonFor: null,
          closeOverdueAt: null,
          closeOverdueFor: null,
          // To be triaged again by a new deadline. Its first decision, the
          // setting aside, keeps the deadline it was made under for
          // "triaged on time" (the first one, if it was reopened before).
          ...(retriageDue && {
            triageDueAt: retriageDue,
            triageDueFrom: now,
            firstTriageDueAt: incident.firstTriageDueAt ?? incident.triageDueAt,
            triageDueSoonAt: null,
            triageOverdueAt: null,
          }),
        },
      };
      await tx
        .update(incidents)
        .set({
          status: to,
          revision: incident.revision + 1,
          updatedAt: now,
          ...fields[move.kind],
        })
        .where(eq(incidents.id, id));
      // A reopening keeps the deadlines it had next to the ones it now has.
      // None is shown to someone who sees it only as its reporter.
      const newDeadline = reopenedDue && {
        ...(retriageDue && {
          triageDueAt: { from: incident.triageDueAt, to: retriageDue },
        }),
        closeDueAt: { from: incident.closeDueAt, to: reopenedDue },
      };
      // Closing with actions still open is allowed (they often outlive the
      // incident): the closure says how many (actions.md, "Incidents").
      const closing = move.kind === 'close' || move.kind === 'sign_off' || move.kind === 'request_sign_off';
      const openActions = closing
        ? Number(
            (
              await tx.execute<{ n: number }>(
                sql`select count(*)::int as n from actions a where a.incident_id = ${id}::uuid and a.status in ('open', 'in_progress')`,
              )
            ).rows[0]?.n ?? 0,
          )
        : 0;
      const details = {
        ...(note && { note }),
        ...(move.kind === 'withdraw' && { withdrawn: true }),
        ...(closing && openActions > 0 && { openActions }),
        ...newDeadline,
      };
      await this.addEvent(tx, tenant.id, id, {
        kind: move.event,
        actorId: user.id,
        fromStatus: from,
        toStatus: to,
        ...(Object.keys(details).length > 0 && { details }),
        // The reporter is told of every step. What a `sent_back` note says
        // is kept from them when the incident is read, in view().
        visibleToReporter: true,
      });
      // The note may hold sensitive detail, so the audit log gets none of it.
      await this.provisioning.audit(
        tx,
        tenant.id,
        user.id,
        'incident_status_changed',
        'incident',
        id,
        { from, to, kind: move.kind, ...newDeadline },
      );

      const subject: Subject = incident;
      const outcome: Partial<Record<MoveKind, string>> = {
        close: 'closed',
        sign_off: 'closed',
        reject: 'rejected',
        reopen: 'reopened',
      };
      const decision: Partial<Record<MoveKind, string>> = {
        sign_off: 'signed_off',
        send_back: 'sent_back',
        withdraw: 'withdrawn',
      };
      const drafts = (who: Who): Draft[] => [
        // Whoever asked for the closure learns what became of the request:
        // signed off, sent back, or withdrawn by someone else who may triage
        // the incident. Withdrawing it oneself is one's own action.
        ...(decision[move.kind]
          ? [
              {
                kind: 'sign_off_decided',
                data: { decision: decision[move.kind]! },
                to: [incident.closureRequestedBy],
                internal: true,
              } satisfies Draft,
            ]
          : []),
        // Everyone who could give the second signature, except who asked.
        ...(move.kind === 'request_sign_off'
          ? [
              {
                kind: 'sign_off_requested',
                to: who.maySignOff(),
                internal: true,
              } satisfies Draft,
            ]
          : []),
        // The reporter, if named, and the person it is assigned to learn
        // that it has ended, or is open again.
        ...(outcome[move.kind]
          ? [
              {
                kind: 'status_changed',
                data: { change: outcome[move.kind]! },
                to: [incident.reportedBy, incident.assignedTo],
              } satisfies Draft,
            ]
          : []),
      ];
      await this.notifier.send(tx, tenant.id, {
        incident: subject,
        actorId: user.id,
        drafts,
      });
      // The named reporters of the reports joined to it learn it too, as
      // its own reporter does (quality review 9, finding 4), each through
      // their own report: the event they reported is closed, or open again.
      const told = move.kind === 'close' || move.kind === 'sign_off' ? 'kept_closed' : move.kind === 'reopen' ? 'kept_reopened' : null;
      if (told) {
        const joined = await tx.select().from(incidents).where(eq(incidents.duplicateOf, id));
        await this.notifier.sendAll(
          tx,
          tenant.id,
          joined.map((d) => ({
            incident: d,
            actorId: user.id,
            drafts: () => [{ kind: 'status_changed' as const, data: { change: told, keptReference: incident.reference }, to: [d.reportedBy] }],
          })),
        );
      }
      return this.detail(tx, auth, id);
    });
  }

  /**
   * A comment by someone signed in. In what capacity it is written is
   * decided here, at this moment, and stored with it: as one of the people
   * handling the incident if the writer sees all of it, as its reporter if
   * they see it only because they reported it. It is never worked out later
   * from who the author is. So a handler who also reported the incident
   * comments under their own name like any other handler, and neither a
   * name on a comment nor "the reporter" on one tells a reader who reported.
   */
  comment(
    auth: AuthContext,
    id: string,
    input: { body: string; visibility: CommentVisibility; draftedWithAssistant?: boolean },
  ) {
    const { tenant, user } = auth;
    return this.tenantDb.withTenant(tenant.id, async (tx) => {
      const [incident] = await tx
        .select({
          id: incidents.id,
          reference: incidents.reference,
          orgUnitId: incidents.orgUnitId,
          ownerUnitId: incidents.ownerUnitId,
          assignedTo: incidents.assignedTo,
          reportedBy: incidents.reportedBy,
          triagedBy: incidents.triagedBy,
          harmLevel: incidents.harmLevel,
          isSentinel: incidents.isSentinel,
        })
        .from(incidents)
        .where(and(eq(incidents.id, id), visibleTo(auth)))
        // Held, so the access checked here is the access at the moment the
        // comment is stored: nobody is taken off the incident in between.
        .for('update');
      if (!incident) throw new NotFoundException();
      const full = this.seesAll(auth, incident);
      // Someone who could not read an internal comment may not write one.
      if (!full && input.visibility === 'internal') {
        throw new ForbiddenException({ code: 'internal_not_allowed' });
      }
      return this.addComment(
        tx,
        tenant.id,
        incident,
        full
          ? { as: 'handler', authorId: user.id }
          : { as: 'reporter', authorId: user.id },
        input,
      );
    });
  }

  /**
   * Stores a comment with its timeline and audit entries, and tells the
   * people following the incident. Written as the reporter with no author,
   * it is the anonymous reporter's, written with their follow-up code:
   * nothing names anyone, anywhere.
   */
  private async addComment(
    tx: Transaction,
    tenantId: string,
    incident: Subject & { triagedBy: string | null },
    writer:
      | { as: 'handler'; authorId: string }
      | { as: 'reporter'; authorId: string | null },
    input: { body: string; visibility: CommentVisibility; draftedWithAssistant?: boolean },
  ) {
    const { authorId } = writer;
    const byReporter = writer.as === 'reporter';
    const [created] = await tx
      .insert(incidentComments)
      .values({
        tenantId,
        incidentId: incident.id,
        authorId,
        byReporter,
        asHandler: !byReporter,
        body: input.body,
        visibility: input.visibility,
        createdAt: sql`clock_timestamp()`,
      })
      .returning({
        id: incidentComments.id,
        visibility: incidentComments.visibility,
        createdAt: incidentComments.createdAt,
      });
    await this.addEvent(tx, tenantId, incident.id, {
      kind: 'commented',
      actorId: authorId,
      // A text that began with the AI assistant says so in the timeline
      // (ai-insights.md, decision 7; quality review 4, A1).
      details: { commentId: created.id, visibility: input.visibility, ...(input.draftedWithAssistant && { draftedWithAssistant: true }) },
      visibleToReporter: input.visibility === 'everyone',
    });
    await tx
      .update(incidents)
      .set({ updatedAt: new Date() })
      .where(eq(incidents.id, incident.id));
    await this.provisioning.audit(
      tx,
      tenantId,
      authorId,
      'incident_commented',
      'incident',
      incident.id,
      {
        commentId: created.id,
        visibility: input.visibility,
        ...(byReporter && { byReporter }),
        ...(input.draftedWithAssistant && { draftedWithAssistant: true }),
      },
    );
    // The person it is assigned to and whoever triaged it; and the reporter,
    // if named, when the comment is one they may read. Not the writer. The
    // notification says that there is a comment, never whose: "the reporter
    // commented" would be as good as a name to whoever knows the rest.
    //
    // While it is assigned to nobody and nobody has triaged it, there is no
    // handler to tell, and a reporter's question on a new report would go
    // unseen: then everyone who may triage it is told. All of them, whoever
    // reported it: an anonymous reporter who writes with their code is told
    // of it with the rest if they are one of them, since leaving one out
    // would record who that was.
    const unattended = !incident.assignedTo && !incident.triagedBy;
    await this.notifier.send(tx, tenantId, {
      incident,
      actorId: authorId,
      drafts: (who) => [
        {
          kind: 'comment_added',
          to: [
            incident.assignedTo,
            incident.triagedBy,
            ...(unattended
              ? who.mayTriage([incident.orgUnitId, incident.ownerUnitId])
              : []),
            input.visibility === 'everyone' ? incident.reportedBy : null,
          ],
          internal: input.visibility === 'internal',
        },
      ],
    });
    return created;
  }

  /**
   * Finds the anonymous report a follow-up code belongs to, or null.
   *
   * The code is all there is to give: no reference goes with it. A wrong
   * code must be indistinguishable from any other wrong code, in what is
   * answered and in how long it takes, whether or not the hospital exists.
   * So every attempt takes the same steps: hash what was typed, one lookup
   * by that hash, then one comparison of hashes in constant time, against a
   * stand-in when nothing was found.
   */
  private async byFollowUpCode(tx: Transaction, code: string) {
    const [found] = await tx
      .select({
        id: incidents.id,
        hash: incidents.followUpCodeHash,
        reference: incidents.reference,
        orgUnitId: incidents.orgUnitId,
        ownerUnitId: incidents.ownerUnitId,
        assignedTo: incidents.assignedTo,
        reportedBy: incidents.reportedBy,
        triagedBy: incidents.triagedBy,
        harmLevel: incidents.harmLevel,
        isSentinel: incidents.isSentinel,
      })
      .from(incidents)
      .where(eq(incidents.followUpCodeHash, hashFollowUpCode(code)));
    const matches = matchesFollowUpCode(code, found?.hash ?? null);
    return found && matches ? found : null;
  }

  /**
   * An anonymous report as its reporter sees it, opened with the follow-up
   * code. `tenantId` is null when there is no hospital to ask (unknown or
   * suspended): the same steps are taken and the same 404 answered, so the
   * cases cannot be told apart. Whether the hospital takes reports without
   * sign-in does not matter here: a code given to a member of staff who
   * reported anonymously works in a hospital that never opened that form.
   *
   * No session is involved even if the caller has one: nothing here knows,
   * and so nothing can record, who is holding the code.
   */
  followUp(tenantId: string | null, code: string) {
    return this.tenantDb.withTenant(tenantId ?? NO_TENANT, async (tx) => {
      const found = await this.byFollowUpCode(tx, code);
      const view =
        found &&
        (await this.view(
          tx,
          eq(incidents.id, found.id),
          () => ANONYMOUS_REPORTER,
        ));
      if (!view) throw new NotFoundException();
      return view;
    });
  }

  /**
   * A comment by the anonymous reporter, for everyone on the incident.
   * Answered with the report as it now reads, their comment included, so
   * that writing one costs one attempt at the code and not two.
   *
   * A wrong code is refused exactly as when reading (404). Two more things
   * are refused, and only once the code has proved right, so they tell
   * nothing to anyone who does not hold it:
   *
   * - 409 `incident_ended` when the incident is closed or was not taken
   *   forward. Nobody is working on it any more, and a code cannot be taken
   *   back. Reading with the code still works, and if the incident is
   *   reopened it takes comments again.
   * - `retryAfter`, in seconds, when the incident has had as many comments
   *   by code in the last 24 hours as it takes. Counted in the database with
   *   the incident's row held, so it is the same for every API process and
   *   from every address, and cannot be overrun by sending at once.
   */
  followUpComment(tenantId: string | null, code: string, body: string) {
    const scope = tenantId ?? NO_TENANT;
    return this.tenantDb.withTenant(scope, async (tx) => {
      const found = await this.byFollowUpCode(tx, code);
      if (!found) throw new NotFoundException();
      // Held from here to the end: comments written with this code take
      // their turn, and the status read is the status the comment is
      // stored under.
      const [{ status }] = await tx
        .select({ status: incidents.status })
        .from(incidents)
        .where(eq(incidents.id, found.id))
        .for('update');
      if (!takesCommentsByCode(status)) {
        throw new ConflictException({ code: 'incident_ended' });
      }
      const now = Date.now();
      // The comment that fills the day, if the day is full: the newest but
      // nine of those written with the code. When it is a day old there is
      // room again.
      const [filling] = await tx
        .select({ at: incidentComments.createdAt })
        .from(incidentComments)
        .where(
          and(
            eq(incidentComments.incidentId, found.id),
            isNull(incidentComments.authorId),
            gt(incidentComments.createdAt, new Date(now - DAY_MS)),
          ),
        )
        .orderBy(desc(incidentComments.createdAt))
        .offset(FOLLOW_UP_COMMENTS_PER_INCIDENT_PER_DAY - 1)
        .limit(1);
      if (filling) {
        return { retryAfter: (filling.at.getTime() + DAY_MS - now) / 1000 };
      }
      await this.addComment(
        tx,
        scope,
        found,
        { as: 'reporter', authorId: null },
        { body, visibility: 'everyone' },
      );
      const view = await this.view(
        tx,
        eq(incidents.id, found.id),
        () => ANONYMOUS_REPORTER,
      );
      if (!view) throw new NotFoundException();
      return view;
    });
  }
}
