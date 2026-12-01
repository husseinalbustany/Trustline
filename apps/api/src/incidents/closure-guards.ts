import { Injectable } from '@nestjs/common';
import type { Transaction } from '../database/client.js';

/**
 * Asked before an incident is closed (outright, or by its second
 * sign-off): the code of a 409 that stops it, or null. The incidents module imports
 * none of the modules that may stop a closure; each registers its own
 * guard (for a sentinel event, the investigations module:
 * docs/specs/investigations.md, decision 6).
 */
export type ClosureGuard = (tx: Transaction, tenantId: string, incident: { id: string; isSentinel: boolean }) => Promise<string | null>;

@Injectable()
export class ClosureGuards {
  private readonly guards: ClosureGuard[] = [];

  /** Called once by the module the guard belongs to. */
  register(guard: ClosureGuard) {
    this.guards.push(guard);
  }

  /** The first guard's refusal, or null. */
  async refusal(tx: Transaction, tenantId: string, incident: { id: string; isSentinel: boolean }) {
    for (const guard of this.guards) {
      const code = await guard(tx, tenantId, incident);
      if (code) return code;
    }
    return null;
  }
}
