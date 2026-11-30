import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { aiRefusalException, AiService, type AiCaller, type AiRefusal } from '../ai/ai.service.js';
import type { Transaction } from '../database/client.js';
import { aiSuggestions, notifications, users, type SuggestionEvidence } from '../database/schema.js';
import { AccessService } from '../identity/access.service.js';
import { TenantDb } from '../database/tenant-db.service.js';
import type { AuthContext } from '../identity/auth.service.js';
import { ProvisioningService } from '../identity/provisioning.service.js';
import type { Locale, Localized } from '../i18n/locales.js';
import { IncidentAiSources, type IncidentForAi } from '../incidents/ai-sources.service.js';
import { isNoted, type SuggestionKind, type SuggestionStatus, type SuggestionTrigger } from './kinds.js';
import { MEDICAL_NOTICE, SUGGESTION_NOTICE } from './notices.js';
import {
  ANSWERS,
  categoriesText,
  foundPassages,
  incidentText,
  namesPerson,
  ownViewText,
  systemText,
  timelineText,
  type causesAnswer,
  type closureAnswer,
  type duplicatesAnswer,
  type triageAnswer,
} from './prompts.js';
import { InsightSettingsService, type InsightState } from './settings.service.js';
import type { z } from 'zod';

/** At most this many open reports are read for duplicates. */
export const MAX_CANDIDATES = 8;

/** What a run came to, before it is stored. */
type Made = {
  status: Extract<SuggestionStatus, 'open' | 'empty' | 'withheld'>;
  content: Record<string, unknown> | null;
  evidence: SuggestionEvidence[];
  confidence: string | null;
  /** Null when nothing was asked: duplicates among no open report. */
  requestId: string | null;
  model: string | null;
};

type Row = typeof aiSuggestions.$inferSelect;

/** What the person sees of the panel on an incident, and why nothing may show. */
export type PanelReason = 'not_offered' | 'switched_off' | 'medical_decision';

/**
 * Suggestions of the AI assistant on an incident (docs/specs/ai-insights.md,
 * decisions 1 to 5): triage help, possible duplicates, a draft closure
 * summary, and, on request only, possible causes as hypotheses. The
 * assistant suggests and a named person decides: a suggestion changes no
 * record; using it hands its content to the person, who saves it under
 * their own name through the incident's own routes.
 *
 * Every suggestion is asked through `AiService.run('insights')`, with every
 * person of the incident's record in `people` and every text of a record
 * through `asData()`. The reporter is never read, and nothing tells the
 * assistant whether a report was anonymous. On an incident that needs a
 * medical decision, nothing is suggested unless the client has the medical
 * option in force; such incidents are also left out of what the assistant
 * reads for duplicates.
 */
@Injectable()
export class SuggestionsService {
  private readonly logger = new Logger('Insights');

  constructor(
    private readonly tenantDb: TenantDb,
    private readonly ai: AiService,
    private readonly settings: InsightSettingsService,
    private readonly incidents: IncidentAiSources,
    private readonly provisioning: ProvisioningService,
    private readonly access: AccessService,
  ) {}

  /**
   * The panel on an incident: whether the assistant is used on it, the
   * fixed notices, and its suggestions newest first, each with its
   * evidence as far as the person may open it. Possible causes stay hidden
   * unless asked to be shown (`causes: 'shown'`); only how many there are
   * is said. Whoever may triage the incident.
   */
  list(auth: AuthContext, incidentId: string, causes: 'hidden' | 'shown', asked?: Locale) {
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const { incident, state, locale } = await this.open(tx, auth, incidentId, asked);
      const base = this.panel(state, incident, locale);
      if (base.reason) return { ...base, suggestions: [], hiddenCauses: 0 };
      const rows = await tx
        .select()
        .from(aiSuggestions)
        .where(and(eq(aiSuggestions.incidentId, incidentId), inArray(aiSuggestions.status, ['open', 'empty', 'used', 'dismissed'])))
        .orderBy(desc(aiSuggestions.createdAt))
        .limit(50);
      // A newer suggestion of a kind replaces an older open one (quality
      // review 4, A3): one card per kind to act on, never two alike.
      const current = rows.filter((r) => !(r.status === 'open' && rows.some((n) => n.kind === r.kind && n.createdAt > r.createdAt)));
      const shown = causes === 'shown' ? current : current.filter((r) => r.kind !== 'cause_hypotheses');
      const views = await this.views(tx, auth, shown, locale);
      return {
        ...base,
        suggestions: views,
        hiddenCauses: causes === 'shown' ? 0 : current.length - shown.length,
      };
    });
  }

  /**
   * Asks the assistant for one suggestion on the incident, now. 409
   * `ai_kind_off` for a kind the client has not switched on,
   * `ai_medical_decision` for an incident that needs a medical decision
   * without the medical option, and the foundation's refusals
   * (`ai_not_offered`, `ai_switched_off`, `ai_allowance_reached`, …). 400
   * `own_view_required` for possible causes without the team's first
   * view, `own_view_not_asked` with one for anything else.
   */
  async ask(auth: AuthContext, incidentId: string, input: { kind: SuggestionKind; ownView?: string; locale?: Locale }) {
    if (input.kind === 'cause_hypotheses' && !input.ownView) throw new BadRequestException({ code: 'own_view_required' });
    if (input.kind !== 'cause_hypotheses' && input.ownView) throw new BadRequestException({ code: 'own_view_not_asked' });
    const tenantId = auth.tenant.id;
    const prepared = await this.tenantDb.withTenant(tenantId, async (tx) => {
      const { incident, state, locale } = await this.open(tx, auth, incidentId, input.locale);
      const refusal = this.refusalOf(state, incident, input.kind);
      if (refusal) throw new ConflictException(refusal);
      return { incident, state, locale, request: await this.requestFor(tx, input.kind, incident, auth, state, locale, input.ownView ?? null) };
    });
    const caller: AiCaller = { tenant: { id: tenantId, timeZone: auth.tenant.timeZone }, user: { id: auth.user.id } };
    const made = await this.made(caller, input.kind, prepared.request);
    if ('ok' in made) throw aiRefusalException(made);
    const medical = prepared.incident.needsMedicalDecision;
    return this.tenantDb.withTenant(tenantId, async (tx) => {
      const [row] = await tx
        .insert(aiSuggestions)
        .values({
          tenantId,
          incidentId,
          kind: input.kind,
          trigger: 'request',
          status: made.status,
          locale: prepared.locale,
          medical,
          ownView: input.ownView ?? null,
          content: made.content,
          evidence: made.evidence,
          confidence: made.confidence,
          aiRequestId: made.requestId,
          model: made.model,
          requestedBy: auth.user.id,
        })
        .returning();
      await this.audited(tx, tenantId, auth.user.id, row);
      const [view] = await this.views(tx, auth, [row], prepared.locale);
      return {
        ...this.panel(prepared.state, prepared.incident, prepared.locale),
        // Withheld, or nothing left the person may open: said as nothing to suggest.
        suggestion: view ?? null,
      };
    });
  }

  /**
   * Uses a suggestion: it becomes the person's draft, which they edit and
   * save under their own name through the incident's own routes; the
   * suggestion is marked used, and the incident's history says so. On an
   * incident that needs a medical decision, the specialist who reviewed it
   * is named (400 `specialist_required`, `unknown_specialist`). 409
   * `suggestion_decided` once used or dismissed.
   */
  use(auth: AuthContext, id: string, input: { specialistId?: string; locale?: Locale }) {
    return this.decide(auth, id, input.locale, async (tx, row, incident) => {
      const medical = row.medical || incident.needsMedicalDecision;
      if (medical && !input.specialistId) throw new BadRequestException({ code: 'specialist_required' });
      if (input.specialistId) {
        if (!medical) throw new BadRequestException({ code: 'specialist_not_asked' });
        const [specialist] = await tx
          .select({ id: users.id })
          .from(users)
          .where(and(eq(users.id, input.specialistId), eq(users.status, 'active')));
        if (!specialist) throw new BadRequestException({ code: 'unknown_specialist' });
        // Someone who may triage this incident, never anyone at all
        // (security review 21, L4).
        const holders = await this.access.holders(tx, ['incidents.triage'], [incident.orgUnitId, incident.ownerUnitId]);
        if (!holders.of('incidents.triage', [incident.orgUnitId, incident.ownerUnitId]).has(input.specialistId)) {
          throw new BadRequestException({ code: 'specialist_not_entitled' });
        }
      }
      const [updated] = await tx
        .update(aiSuggestions)
        .set({ status: 'used', decidedBy: auth.user.id, decidedAt: new Date(), specialistId: input.specialistId ?? null })
        .where(eq(aiSuggestions.id, id))
        .returning();
      if (input.specialistId && input.specialistId !== auth.user.id) {
        // Told they were named, in the app.
        await tx.insert(notifications).values({
          tenantId: auth.tenant.id,
          userId: input.specialistId,
          kind: 'ai_specialist_named',
          incidentId: row.incidentId,
          data: { suggestionId: id, serious: false },
        });
      }
      await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'ai_suggestion_used', 'incident', row.incidentId, {
        suggestionId: id,
        kind: row.kind,
        ...(input.specialistId && { specialistId: input.specialistId }),
      });
      return updated;
    });
  }

  /** Dismisses a suggestion, with a reason if the person gives one: the feedback on the kind. */
  dismiss(auth: AuthContext, id: string, input: { reason?: string; locale?: Locale }) {
    return this.decide(auth, id, input.locale, async (tx, row) => {
      const [updated] = await tx
        .update(aiSuggestions)
        .set({ status: 'dismissed', decidedBy: auth.user.id, decidedAt: new Date(), dismissReason: input.reason ?? null })
        .where(eq(aiSuggestions.id, id))
        .returning();
      await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'ai_suggestion_dismissed', 'incident', row.incidentId, {
        suggestionId: id,
        kind: row.kind,
        // That one was given, never its words (security review 21, L1).
        ...(input.reason && { hasReason: true }),
      });
      return updated;
    });
  }

  /**
   * One automatic run (insights/check.service.ts): the triage suggestions
   * of a report still waiting for triage, once per report and kind, by
   * nobody. Claimed by its row before the assistant is asked, so that two
   * processes never both ask. Returns what came of it.
   */
  async runAutomatic(
    tenant: { id: string; timeZone: string; defaultLocale: string },
    incidentId: string,
    kind: 'triage' | 'duplicates',
    trigger: Exclude<SuggestionTrigger, 'request'>,
  ): Promise<'made' | 'skipped' | 'failed'> {
    const locale = tenant.defaultLocale;
    const prepared = await this.tenantDb.withTenant(tenant.id, async (tx) => {
      const state = await this.settings.state(tx, tenant.id);
      if (!state.active || !state.kinds[kind]) return null;
      const incident = await this.incidents.forCheck(tx, incidentId);
      if (!incident || incident.status !== 'new') return null;
      if (incident.needsMedicalDecision && !state.medical?.effective) return null;
      const [claim] = await tx
        .insert(aiSuggestions)
        .values({ tenantId: tenant.id, incidentId, kind, trigger, status: 'pending', locale, medical: incident.needsMedicalDecision })
        .onConflictDoNothing()
        .returning({ id: aiSuggestions.id });
      if (!claim) return null;
      return { claim: claim.id, incident, request: await this.requestFor(tx, kind, incident, null, state, locale, null) };
    });
    if (!prepared) return 'skipped';
    const made = await this.made({ tenant: { id: tenant.id, timeZone: tenant.timeZone }, user: null }, kind, prepared.request);
    await this.tenantDb.withTenant(tenant.id, async (tx) => {
      const [row] = await tx
        .update(aiSuggestions)
        .set(
          'ok' in made
            ? { status: 'failed' }
            : {
                status: made.status,
                content: made.content,
                evidence: made.evidence,
                confidence: made.confidence,
                aiRequestId: made.requestId,
                model: made.model,
              },
        )
        .where(eq(aiSuggestions.id, prepared.claim))
        .returning();
      await this.audited(tx, tenant.id, null, row);
    });
    return 'ok' in made ? 'failed' : 'made';
  }

  // -------------------------------------------------------------------------

  /** The incident, for a person who may triage it: 404 if they cannot see it, 403 if they may not triage it. */
  private async open(tx: Transaction, auth: AuthContext, incidentId: string, asked?: Locale) {
    const found = await this.incidents.forPerson(tx, auth, incidentId);
    if (!found) throw new NotFoundException();
    if (!found.mayTriage) throw new ForbiddenException({ code: 'outside_scope' });
    const state = await this.settings.state(tx, auth.tenant.id);
    return { incident: found.incident, state, locale: await this.readerLocale(tx, auth, asked) };
  }

  /**
   * The reader's language: the one the screen asks for, if the client works
   * in it (400 `language_mismatch` otherwise); else the person's own; else
   * the client's. As the audit trail's files are.
   */
  private async readerLocale(tx: Transaction, auth: AuthContext, asked?: Locale): Promise<string> {
    if (asked) {
      if (!auth.tenant.locales.includes(asked)) throw new BadRequestException({ code: 'language_mismatch' });
      return asked;
    }
    const [me] = await tx.select({ locale: users.preferredLocale }).from(users).where(eq(users.id, auth.user.id));
    return me?.locale && auth.tenant.locales.includes(me.locale) ? me.locale : auth.tenant.defaultLocale;
  }

  /** What the panel says before any suggestion: whether the assistant is used here, and the notices. */
  private panel(state: InsightState, incident: IncidentForAi, locale: string) {
    const lang = locale as Locale;
    const medical = incident.needsMedicalDecision;
    const reason: PanelReason | null = !state.offered
      ? 'not_offered'
      : !state.active
        ? 'switched_off'
        : medical && !state.medical?.effective
          ? 'medical_decision'
          : null;
    return {
      used: reason === null,
      reason,
      kinds: state.kinds,
      medical: reason === null && medical,
      notice: SUGGESTION_NOTICE[lang] ?? SUGGESTION_NOTICE.en,
      medicalNotice: reason === null && medical ? (MEDICAL_NOTICE[lang] ?? MEDICAL_NOTICE.en) : null,
    };
  }

  /** Why a person may not ask for this now, before anything is sent. */
  private refusalOf(state: InsightState, incident: IncidentForAi, kind: SuggestionKind) {
    if (incident.needsMedicalDecision && !state.medical?.effective) return { code: 'ai_medical_decision' };
    if (state.offered && state.active && !state.kinds[kind]) return { code: 'ai_kind_off', kind };
    // A closure summary once the incident is being worked on, not before
    // (quality review 4, A3).
    if (kind === 'closure_summary' && (incident.status === 'new' || incident.status === 'triaged')) return { code: 'ai_not_yet', kind };
    // Not offered or switched off: said by the foundation, as for every feature.
    return null;
  }

  /** The request for one kind, in the person's language. */
  private async requestFor(
    tx: Transaction,
    kind: SuggestionKind,
    incident: IncidentForAi,
    viewer: AuthContext | null,
    state: InsightState,
    locale: string,
    ownView: string | null,
  ) {
    const defaultLocale = viewer?.tenant.defaultLocale ?? locale;
    const parts = [incidentText(incident, locale, defaultLocale)];
    let candidates: IncidentForAi[] = [];
    let categories: { id: string; code: string; name: Localized }[] = [];
    let records = [incident.description, incident.immediateAction ?? ''];
    if (kind === 'triage') {
      categories = (await this.incidents.categories(tx)).filter((c) => c.active);
      parts.push(categoriesText(categories, locale, defaultLocale));
    } else if (kind === 'duplicates') {
      candidates = await this.incidents.candidates(tx, incident, viewer, {
        medical: state.medical?.effective ?? false,
        limit: MAX_CANDIDATES,
      });
      parts.push(...candidates.map((c) => incidentText(c, locale, defaultLocale, 'open report', 1_500)));
    } else {
      const timeline = await this.incidents.timeline(tx, incident.id);
      parts.push(timelineText(timeline));
      records = [...records, ...timeline.comments.map((c) => c.body)];
      if (ownView) parts.push(ownViewText(ownView));
    }
    return {
      incident,
      candidates,
      categories,
      records,
      run: {
        system: systemText(kind, locale),
        messages: [{ role: 'user' as const, content: parts.join('\n\n') }],
        maxTokens: kind === 'closure_summary' || kind === 'cause_hypotheses' ? 2_000 : 1_000,
        people: incident.people,
      },
    };
  }

  /** Asks, and checks what came back against the records: what is kept, and why not. */
  private async made(caller: AiCaller, kind: SuggestionKind, request: Awaited<ReturnType<SuggestionsService['requestFor']>>): Promise<Made | AiRefusal> {
    // Duplicates among no open report: nothing to ask.
    if (kind === 'duplicates' && request.candidates.length === 0) {
      return { status: 'empty', content: null, evidence: [], confidence: null, requestId: null, model: null };
    }
    const result = await this.ai.run(caller, 'insights', { ...request.run, output: ANSWERS[kind] as z.ZodType<unknown> });
    if (!result.ok) return result;
    const raw = (result.unrestored ?? {}) as Record<string, unknown>;
    const base = { requestId: result.requestId, model: result.model };
    const self: SuggestionEvidence = { kind: 'incident', incidentId: request.incident.id, reference: request.incident.reference };
    switch (kind) {
      case 'triage': {
        const data = result.data as z.infer<typeof triageAnswer>;
        if (namesPerson(raw.reason)) return { ...base, status: 'withheld', content: null, evidence: [], confidence: data.confidence };
        const category = request.categories.find((c) => c.code === data.category) ?? null;
        const found = foundPassages(data.passages, request.records);
        const empty = (!category && !data.harmLevel) || found.length === 0;
        return {
          ...base,
          status: empty ? 'empty' : 'open',
          content: empty
            ? null
            : {
                categoryId: category?.id ?? null,
                categoryCode: category?.code ?? null,
                categoryName: category?.name ?? null,
                harmLevel: data.harmLevel,
                reason: data.reason,
              },
          evidence: empty ? [] : found.map((text) => ({ kind: 'passage' as const, text })),
          confidence: data.confidence,
        };
      }
      case 'duplicates': {
        const data = result.data as z.infer<typeof duplicatesAnswer>;
        const rawMatches = Array.isArray(raw.matches) ? (raw.matches as { reason?: unknown }[]) : [];
        let withheld = false;
        const matches: { incidentId: string; reference: string; reason: string; passages: string[] }[] = [];
        data.matches.forEach((m, i) => {
          if (namesPerson(rawMatches[i]?.reason)) {
            withheld = true;
            return;
          }
          const candidate = request.candidates.find((c) => c.reference === m.reference.trim());
          if (!candidate || matches.some((x) => x.incidentId === candidate.id)) return;
          const found = foundPassages(m.passages, [...request.records, candidate.description, candidate.immediateAction ?? '']);
          matches.push({ incidentId: candidate.id, reference: candidate.reference, reason: m.reason, passages: found });
        });
        if (matches.length === 0) return { ...base, status: withheld ? 'withheld' : 'empty', content: null, evidence: [], confidence: data.confidence };
        return {
          ...base,
          status: 'open',
          // Every report sent, so that only a viewer who sees them all in
          // full is shown it (security review 21, H1): a reason can repeat
          // what a report they cannot open says.
          content: { matches, sent: request.candidates.map((c) => c.id) },
          evidence: [
            ...matches.map((m) => ({ kind: 'incident' as const, incidentId: m.incidentId, reference: m.reference })),
            ...[...new Set(matches.flatMap((m) => m.passages))].map((text) => ({ kind: 'passage' as const, text })),
          ],
          confidence: data.confidence,
        };
      }
      case 'closure_summary': {
        const data = result.data as z.infer<typeof closureAnswer>;
        if (namesPerson(raw.summary)) return { ...base, status: 'withheld', content: null, evidence: [], confidence: data.confidence };
        const summary = data.summary.trim();
        if (!summary) return { ...base, status: 'empty', content: null, evidence: [], confidence: data.confidence };
        const found = foundPassages(data.passages, request.records);
        return {
          ...base,
          status: 'open',
          content: { summary },
          // It rests on the incident's own record, which the person opens.
          evidence: [self, ...found.map((text) => ({ kind: 'passage' as const, text }))],
          confidence: data.confidence,
        };
      }
      case 'cause_hypotheses': {
        const data = result.data as z.infer<typeof causesAnswer>;
        const rawHypotheses = Array.isArray(raw.hypotheses) ? (raw.hypotheses as Record<string, unknown>[]) : [];
        let withheld = false;
        const hypotheses: { cause: string; factor: string; confirmIf: string; ruleOutIf: string; passages: string[] }[] = [];
        data.hypotheses.forEach((h, i) => {
          const r = rawHypotheses[i] ?? {};
          if (namesPerson(r.cause, r.confirmIf, r.ruleOutIf)) {
            withheld = true;
            return;
          }
          const found = foundPassages(h.passages, request.records);
          // No hypothesis without evidence the person can check.
          if (found.length === 0) return;
          hypotheses.push({ cause: h.cause, factor: h.factor, confirmIf: h.confirmIf, ruleOutIf: h.ruleOutIf, passages: found });
        });
        // Never one answer (decision 2): two at least, or none.
        if (hypotheses.length < 2) {
          return { ...base, status: withheld ? 'withheld' : 'empty', content: null, evidence: [], confidence: data.confidence };
        }
        return {
          ...base,
          status: 'open',
          content: { hypotheses },
          evidence: [self, ...[...new Set(hypotheses.flatMap((h) => h.passages))].map((text) => ({ kind: 'passage' as const, text }))],
          confidence: data.confidence,
        };
      }
    }
  }

  /** The suggestion made, in the incident's history. */
  private async audited(tx: Transaction, tenantId: string, actorId: string | null, row: Row) {
    await this.provisioning.audit(tx, tenantId, actorId, 'ai_suggestion_made', 'incident', row.incidentId, {
      suggestionId: row.id,
      kind: row.kind,
      trigger: row.trigger,
      outcome: row.status,
      medical: row.medical,
      ...(row.model && { model: row.model }),
      ...(row.aiRequestId && { aiRequestId: row.aiRequestId }),
    });
  }

  /** Use or dismiss: the suggestion, open, on an incident the person may triage, and not held back. */
  private decide(
    auth: AuthContext,
    id: string,
    asked: Locale | undefined,
    act: (tx: Transaction, row: Row, incident: IncidentForAi) => Promise<Row>,
  ) {
    return this.tenantDb.withTenant(auth.tenant.id, async (tx) => {
      const [row] = await tx.select().from(aiSuggestions).where(eq(aiSuggestions.id, id)).for('update');
      if (!row || !['open', 'empty', 'used', 'dismissed'].includes(row.status)) throw new NotFoundException();
      const { incident, state, locale } = await this.open(tx, auth, row.incidentId, asked);
      // Not while the panel hides it (security review 21, L7).
      const panel = this.panel(state, incident, locale);
      if (panel.reason === 'medical_decision') throw new ConflictException({ code: 'ai_medical_decision' });
      if (panel.reason) throw new ConflictException({ code: panel.reason === 'not_offered' ? 'ai_not_offered' : 'ai_switched_off' });
      if (row.status !== 'open') throw new ConflictException({ code: 'suggestion_decided', status: row.status });
      // A suggestion the person could not see whole is not theirs to decide.
      const [visible] = await this.views(tx, auth, [row], locale);
      if (!visible) throw new NotFoundException();
      // Replaced by a newer one of its kind: that one is the one to decide.
      const [newer] = await tx
        .select({ id: aiSuggestions.id })
        .from(aiSuggestions)
        .where(
          and(
            eq(aiSuggestions.incidentId, row.incidentId),
            eq(aiSuggestions.kind, row.kind),
            inArray(aiSuggestions.status, ['open', 'empty', 'used', 'dismissed']),
            // Against the stored moment, to the microsecond: never the row itself.
            sql`${aiSuggestions.createdAt} > (select o.created_at from ai_suggestions o where o.id = ${row.id})`,
          ),
        )
        .limit(1);
      if (newer) throw new ConflictException({ code: 'suggestion_replaced', by: newer.id });
      const updated = await act(tx, row, incident);
      const [view] = await this.views(tx, auth, [updated], locale);
      // What the person was shown, never the row as stored.
      return { suggestion: view, draft: updated.status === 'used' ? view.content : null };
    });
  }

  /**
   * Suggestions as a person sees them: each with the fixed notices, its
   * evidence as far as they may open it, and who asked and decided. A
   * duplicate the person cannot open is left out; a suggestion with
   * nothing left is not shown.
   */
  private async views(tx: Transaction, auth: AuthContext, rows: Row[], locale: string) {
    const lang = locale as Locale;
    const linked = rows.flatMap((r) => [
      ...(r.evidence ?? []).flatMap((e) => (e.kind === 'incident' ? [e.incidentId] : [])),
      ...(((r.content as { sent?: string[] } | null)?.sent) ?? []),
    ]);
    const seen = await this.incidents.seenBy(tx, auth, [...new Set(linked)]);
    const people = [...new Set(rows.flatMap((r) => [r.requestedBy, r.decidedBy, r.specialistId]).filter((x): x is string => !!x))];
    const names = new Map(
      people.length === 0
        ? []
        : (await tx.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, people))).map((u) => [u.id, u]),
    );
    const out = [];
    for (const r of rows) {
      if (r.status === 'withheld' || r.status === 'pending' || r.status === 'failed') continue;
      let content = r.content as Record<string, unknown> | null;
      const evidence = (r.evidence ?? []).filter((e) => e.kind === 'passage' || seen.has(e.incidentId));
      if (r.kind === 'duplicates' && content) {
        // Only to a viewer who sees in full every report it was made from.
        const sent = (content.sent as string[] | undefined) ?? (content.matches as { incidentId: string }[]).map((m) => m.incidentId);
        if (!sent.every((id) => seen.has(id))) continue;
        const { sent: _sent, ...shown } = content;
        content = shown;
      }
      // No suggestion without evidence the person can open.
      if (r.status !== 'empty' && evidence.length === 0) continue;
      out.push({
        id: r.id,
        kind: r.kind,
        // "Noted", for a kind whose use saves nothing (quality review 4, A3).
        status: r.status === 'used' && isNoted(r.kind) ? ('noted' as const) : r.status,
        trigger: r.trigger,
        createdAt: r.createdAt,
        locale: r.locale,
        medical: r.medical,
        confidence: r.confidence,
        content,
        evidence,
        ownView: r.ownView,
        requestedBy: r.requestedBy ? (names.get(r.requestedBy) ?? null) : null,
        decidedBy: r.decidedBy ? (names.get(r.decidedBy) ?? null) : null,
        decidedAt: r.decidedAt,
        dismissReason: r.dismissReason,
        specialist: r.specialistId ? (names.get(r.specialistId) ?? null) : null,
        notice: SUGGESTION_NOTICE[lang] ?? SUGGESTION_NOTICE.en,
        medicalNotice: r.medical ? (MEDICAL_NOTICE[lang] ?? MEDICAL_NOTICE.en) : null,
      });
    }
    return out;
  }
}
