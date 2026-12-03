import { BadRequestException, CallHandler, ExecutionContext, Inject, Injectable, NestInterceptor } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { from, mergeMap, type Observable } from 'rxjs';
import type { Database } from '../database/client.js';
import { DATABASE } from '../database/database.constants.js';
import { tenants } from '../database/schema.js';
import { profileValues } from '../identity/industry-profiles.js';
import type { AuthedRequest } from '../identity/session.guard.js';
import { holdsCardNumber } from './card-numbers.js';

const WRITES = new Set(['POST', 'PUT', 'PATCH']);

/** Incidents (reports, comments, triage, closure) and actions, signed in. */
const SIGNED_IN = /^(?:\/api\/v1)?\/(incidents|actions)(\/|$)/;
/** A report without sign-in, and a comment with a follow-up code: by the client's slug. */
const PUBLIC = /^(?:\/api\/v1)?\/public\/(?:reporting\/([^/]+)|follow-up\/([^/]+)\/comments)\/?$/;

/**
 * No cardholder data in Trustline (docs/specs/industry-profiles.md, decision
 * 10): for a client whose profile asks for it (information security), a
 * write to incidents, their comments or actions whose text holds what looks
 * like a full card number is refused, 400 `card_number_detected`, before
 * anything is stored. The answer and the logs never hold the number: the
 * error names no field and no value.
 */
@Injectable()
export class CardNumberGuard implements NestInterceptor {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const req = context.switchToHttp().getRequest<Partial<AuthedRequest> & { originalUrl?: string; body?: unknown }>();
    if (!WRITES.has(req.method ?? '')) return next.handle();
    const path = (req.originalUrl ?? '').split('?')[0];
    if (req.auth && SIGNED_IN.test(path)) {
      if (profileValues(req.auth.tenant.industryProfile).cardNumberGuard && holdsCardNumber(req.body)) throw refusal();
      return next.handle();
    }
    const open = PUBLIC.exec(path);
    if (!open) return next.handle();
    const slug = decodeURIComponent(open[1] ?? open[2] ?? '');
    return from(this.guarded(slug, req.body)).pipe(mergeMap(() => next.handle()));
  }

  private async guarded(slug: string, body: unknown) {
    if (!holdsCardNumber(body)) return;
    const [tenant] = await this.db.select({ profile: tenants.industryProfile }).from(tenants).where(eq(tenants.slug, slug.slice(0, 64)));
    if (tenant && profileValues(tenant.profile).cardNumberGuard) throw refusal();
  }
}

const refusal = () => new BadRequestException({ code: 'card_number_detected' });
