import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { Observable } from 'rxjs';
import { profileValues } from '../identity/industry-profiles.js';
import type { AuthedRequest } from '../identity/session.guard.js';
import { withCardGuard } from './card-guard.js';

/**
 * Sets the card-number guard for every signed-in request (industry
 * profiles, decision 10; security review 34, decision 1): on for a client
 * whose profile refuses card numbers. The check itself is made where free
 * text is read, by the shared text schemas after parsing (security/
 * card-guard.ts), so it covers every route, whatever its path or the case
 * it was written in (review 34, L2), and never an identifier (M3). Routes
 * without sign-in set it themselves once their client is known (L3).
 */
@Injectable()
export class CardNumberGuard implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const req = context.switchToHttp().getRequest<Partial<AuthedRequest>>();
    const refuseCards = !!req.auth && profileValues(req.auth.tenant.industryProfile).cardNumberGuard;
    // The handler and everything it awaits run inside the context.
    return new Observable((subscriber) => withCardGuard(refuseCards, () => next.handle().subscribe(subscriber)));
  }
}
