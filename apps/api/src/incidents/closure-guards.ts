import { Injectable } from '@nestjs/common';
import type { Transaction } from '../database/client.js';
import type { AuthContext } from '../identity/auth.service.js';

/**
 * Asked before an incident is closed (outright, or by its second
 * sign-off): the code of a 409 that stops it, or null. The incidents module imports
 * none of the modules that may stop a closure; each registers its own
 * guard (for a sentinel event, the investigations module:
 * docs/specs/investigations.md, decision 6).
 */
export type ClosureGuard = (tx: Transaction, tenantId: string, incident: { id: string; isSentinel: boolean }) => Promise<string | null>;

/** What an incident's page says of the investigation of it: see `IncidentInvestigations`. */
export type InvestigationOfIncident = {
  /** The investigation covering it (the latest not cancelled), as the reader may open it. */
  investigation: {
    id: string;
    reference: string;
    status: string;
    canOpen: boolean;
    /** Its due day, its sentinel deadline, and whether it is late (quality review 7): null and false to a reader who may not open it. */
    dueOn: string | null;
    sentinelDueOn: string | null;
    overdue: boolean;
  } | null;
  /** A sentinel event with no approved investigation yet: its closing waits for one. */
  required: boolean;
  /** Whether the reader may open one from it now. */
  canStart: boolean;
};

type InvestigationLookup = (tx: Transaction, auth: AuthContext, incident: { id: string; isSentinel: boolean; orgUnitId: string }) => Promise<InvestigationOfIncident | null>;

/**
 * Asked for an incident's page, by those who see all of it: the
 * investigation covering it, registered by the investigations module
 * (docs/specs/investigations.md, decisions 5 and 6). None registered, or
 * the module off: null.
 */
@Injectable()
export class IncidentInvestigations {
  private lookup: InvestigationLookup | null = null;

  register(lookup: InvestigationLookup) {
    this.lookup = lookup;
  }

  of(tx: Transaction, auth: AuthContext, incident: { id: string; isSentinel: boolean; orgUnitId: string }) {
    return this.lookup ? this.lookup(tx, auth, incident) : Promise.resolve(null);
  }

  private onFlagged: ((tx: Transaction, auth: AuthContext, incidentId: string) => Promise<void>) | null = null;

  /** Told when triage flags an incident sentinel, in its transaction (quality review 6, I1). */
  registerFlagged(fn: (tx: Transaction, auth: AuthContext, incidentId: string) => Promise<void>) {
    this.onFlagged = fn;
  }

  flagged(tx: Transaction, auth: AuthContext, incidentId: string) {
    return this.onFlagged ? this.onFlagged(tx, auth, incidentId) : Promise.resolve();
  }
}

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
