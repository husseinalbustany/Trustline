import { BadRequestException, Controller, Get, NotFoundException, Param, Query, Req, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { line } from '../i18n/text.js';
import { requireEverywhere, SessionGuard, type AuthedRequest } from '../identity/session.guard.js';
import { ForModule } from '../subscriptions/module.decorator.js';
import { LOG_KINDS, LOG_RETENTION_DAYS, LOG_ROUTES, LOG_STATUSES, MailLog, readLogCursor } from './mail-log.js';

/** Empty values in a query are left out, as if not given. */
const blankAsUnset = (query: unknown) =>
  query && typeof query === 'object' ? Object.fromEntries(Object.entries(query).filter(([, v]) => v !== '')) : query;

const KINDS = LOG_KINDS.map((k) => k.kind) as [string, ...string[]];

/** The most entries a page holds. */
export const LOG_PAGE_MAX = 100;

export const sentQuery = z.preprocess(
  blankAsUnset,
  z
    .strictObject({
      // A person of the organization, by id.
      userId: z.uuid().optional(),
      // Part of the address it was sent to, any case.
      address: line(1, 254).optional(),
      kind: z.enum(KINDS).optional(),
      status: z.enum(LOG_STATUSES).optional(),
      // Days on the organization's calendar, of when it was queued, both included.
      from: z.iso.date().optional(),
      to: z.iso.date().optional(),
      // The `next` of the page before.
      before: z.string().min(1).max(200).optional(),
      pageSize: z.coerce.number().int().min(1).max(LOG_PAGE_MAX).default(50),
    })
    .refine((q) => !q.from || !q.to || q.from <= q.to),
);

const noQuery = z.strictObject({});

/**
 * The sent-email log (docs/specs/email.md, "The sent-email log"): every
 * email Trustline sent, or tried to send, to the organization's people in
 * the last 30 days, newest first, with its recipient's address, its subject
 * as sent, where it stands and how it went out. For holders of
 * `email.log.view` for the whole organization: the log is everyone's. A
 * read, not audited (as the audit trail and the list of who switched email
 * off are not); open while the subscription is suspended.
 */
@Controller('settings/email/sent')
@UseGuards(SessionGuard)
@ForModule('core')
export class EmailLogController {
  constructor(private readonly log: MailLog) {}

  /**
   * A page of entries, filtered by person, part of the address, kind,
   * status and days; `next` names the page after, null on the last.
   */
  @Get()
  list(@Query() query: unknown, @Req() req: AuthedRequest) {
    requireEverywhere(req, 'email.log.view');
    const parsed = sentQuery.safeParse(query);
    if (!parsed.success) throw new BadRequestException();
    const { before, ...filters } = parsed.data;
    const cursor = before ? readLogCursor(before) : null;
    if (before && !cursor) throw new BadRequestException();
    return this.log.list(req.auth, { ...filters, before: cursor ?? undefined });
  }

  /** What the screen's filters offer: every kind with its category, the statuses and the routes. */
  @Get('kinds')
  kinds(@Query() query: unknown, @Req() req: AuthedRequest) {
    requireEverywhere(req, 'email.log.view');
    if (!noQuery.safeParse(query).success) throw new BadRequestException();
    return { kinds: LOG_KINDS, statuses: LOG_STATUSES, routes: LOG_ROUTES, retentionDays: LOG_RETENTION_DAYS };
  }

  /** One entry; 404 for one that is not the organization's. */
  @Get(':id')
  one(@Param('id') id: string, @Req() req: AuthedRequest) {
    requireEverywhere(req, 'email.log.view');
    const parsed = z.uuid().safeParse(id);
    if (!parsed.success) throw new NotFoundException();
    return this.log.one(req.auth, parsed.data);
  }
}
