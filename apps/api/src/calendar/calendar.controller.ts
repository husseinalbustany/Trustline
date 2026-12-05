import { BadRequestException, Controller, ForbiddenException, Get, Query, Req, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { SUPPORTED_LOCALES, type Locale } from '../i18n/locales.js';
import { SessionGuard, type AuthedRequest } from '../identity/session.guard.js';
import { ForModule } from '../subscriptions/module.decorator.js';
import { CALENDAR_KINDS, CALENDAR_MAX_DAYS, CalendarService, daysBetween, type CalendarKind } from './calendar.service.js';

const day = z.iso.date().refine((d) => {
  const year = Number(d.slice(0, 4));
  return year >= 1900 && year <= 2200;
});
const calendarQuery = z.strictObject({
  from: day,
  to: day,
  scope: z.enum(['mine', 'all']).default('mine'),
  // A comma list of kinds; an unknown one is refused.
  types: z
    .string()
    .max(500)
    .transform((s) => s.split(',').map((t) => t.trim()).filter(Boolean))
    .pipe(z.array(z.enum(CALENDAR_KINDS)).min(1))
    .optional(),
  locale: z.enum(SUPPORTED_LOCALES).optional(),
});

/**
 * The calendar (calendar contract): `GET /calendar`, for any signed-in
 * member of staff; an external reviewer, 403. What each item is, and who
 * sees it, is each module's own rule (CalendarService).
 */
@Controller('calendar')
@UseGuards(SessionGuard)
@ForModule('core')
export class CalendarController {
  constructor(private readonly calendar: CalendarService) {}

  @Get()
  list(@Query() query: unknown, @Req() req: AuthedRequest) {
    if (req.auth.user.kind !== 'staff') throw new ForbiddenException({ code: 'staff_only' });
    const parsed = calendarQuery.safeParse(query);
    if (!parsed.success) throw new BadRequestException();
    const q = parsed.data;
    if (q.from > q.to) throw new BadRequestException();
    if (daysBetween(q.from, q.to) > CALENDAR_MAX_DAYS) throw new BadRequestException({ code: 'range_too_long' });
    return this.calendar.list(req.auth, {
      from: q.from,
      to: q.to,
      scope: q.scope,
      types: (q.types as CalendarKind[] | undefined) ?? null,
      locale: q.locale ?? (req.auth.tenant.defaultLocale as Locale),
    });
  }
}
