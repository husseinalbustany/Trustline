import {
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { aiRefusalException, AiService } from '../ai/ai.service.js';
import { monthOf, offerOf, readClientAi } from '../ai/client-ai.js';
import type { Transaction } from '../database/client.js';
import {
  assistantActions,
  assistantConversations,
  assistantMessages,
  assistantSettings,
  assistantUsage,
  users,
} from '../database/schema.js';
import { TenantDb } from '../database/tenant-db.service.js';
import { DesignService } from '../drafting/design.service.js';
import { DraftingService } from '../drafting/drafting.service.js';
import type { AuthContext } from '../identity/auth.service.js';
import { ProvisioningService } from '../identity/provisioning.service.js';
import type { Locale } from '../i18n/locales.js';
import { addMonths, dayOf, startOfDay } from '../i18n/time-zones.js';
import { IncidentAiSources } from '../incidents/ai-sources.service.js';
import { RiskAiSources } from '../risks/ai-sources.js';
import { IncidentsService } from '../incidents/incidents.service.js';
import { SUGGESTION_NOTICE } from '../insights/notices.js';
import { InsightSettingsService } from '../insights/settings.service.js';
import { allows, EntitlementsService } from '../subscriptions/entitlements.service.js';
import type { AssistantSettingsInput } from './input.js';
import type { AssistantActionStatus } from './kinds.js';
import {
  ASSISTANT_NOTICE,
  assistantAnswer,
  contextText,
  figureLines,
  figureValues,
  referencesIn,
  systemText,
  type AssistantAnswer,
  type FigureKey,
  type FigureValues,
} from './prompts.js';

/** Messages a person may send in a clock hour (the spec, "A rate limit per user applies"). */
export const MESSAGES_PER_HOUR = 30;
/** How long a proposal waits for the person's confirmation. */
export const PROPOSAL_MINUTES = 15;
/** The earlier messages sent back with a new one. */
const HISTORY = 10;
const MAX_INCIDENTS = 15;
const MAX_DOCUMENTS = 5;

type Source =
  | { kind: 'incident'; incidentId: string; reference: string }
  | { kind: 'document'; documentId: string; number: string }
  | { [K in FigureKey]: { kind: 'figure'; key: K; values: FigureValues[K] } }[FigureKey];

type Conversation = typeof assistantConversations.$inferSelect;

/**
 * The chat assistant (docs/specs/ai-conversational-assistant.md, decisions
 * 1 to 7): for managers (`assistant.use`), by chat.
 *
 * - **It answers** questions about the person's own environment, from
 *   what they may see and nothing else: figures counted by the database
 *   on the incidents they see in full, those incidents, and the documents
 *   they may read. Each answer has its sources, and the notice.
 * - **It helps with a problem**: questions first, then options. A
 *   policy, procedure or work instruction becomes a draft through the
 *   drafting assistant, once the person confirms.
 * - **It proposes everyday actions only** (decision 1): a comment on an
 *   incident, starting a draft. Each one is rendered by the system from
 *   the action itself, confirmed by the person on screen, and done through
 *   the same service and checks as its screen, under their name. A refusal
 *   is final. Anything else, every signature included, is never done
 *   through it (decision 2).
 *
 * **A person's conversations are theirs alone** (decision 4): nobody
 * else reads them, an administrator included. Only the actions done
 * through the assistant are in the audit trail.
 *
 * **Anonymity (security review 13, L6).** The assistant never reads who
 * reported an incident or how, and never helps write a report. Its
 * requests are recorded with no person (`ai_requests.user_id` null), so
 * that no record of Trustline's ties a moment to a person. Only the
 * person's own conversation does, which no one else reads.
 */
@Injectable()
export class AssistantService {
  constructor(
    private readonly tenantDb: TenantDb,
    private readonly ai: AiService,
    private readonly provisioning: ProvisioningService,
    private readonly entitlements: EntitlementsService,
    private readonly sources: IncidentAiSources,
    private readonly incidents: IncidentsService,
    private readonly drafting: DraftingService,
    private readonly designs: DesignService,
    private readonly insights: InsightSettingsService,
    private readonly risks: RiskAiSources,
  ) {}

  // -------------------------------------------------------------------------
  // Settings: `settings.manage` for the whole organization.
  // -------------------------------------------------------------------------

  settings(auth: AuthContext) {
    return this.tenantDb.withTenant(auth.tenant.id, (tx) => this.settingsView(tx, auth.tenant.id));
  }

  /**
   * What is on: answers, and everyday actions apart (actions only with
   * answers: 400 `actions_need_answers`); how long a conversation is kept.
   * 409 `revision_mismatch`. Audited (`assistant_settings_changed`).
   */
  updateSettings(auth: AuthContext, input: AssistantSettingsInput) {
    if (input.actions && !input.answers) throw new BadRequestException({ code: 'actions_need_answers' });
    const tenantId = auth.tenant.id;
    return this.tenantDb.withTenant(tenantId, async (tx) => {
      await tx.insert(assistantSettings).values({ tenantId }).onConflictDoNothing();
      const [row] = await tx.select().from(assistantSettings).where(eq(assistantSettings.tenantId, tenantId)).for('update');
      if (row.revision !== input.revision) throw new ConflictException({ code: 'revision_mismatch', revision: row.revision });
      const changes: Record<string, unknown> = {};
      for (const key of ['answers', 'actions', 'retentionDays'] as const) {
        if (row[key] !== input[key]) changes[key] = { from: row[key], to: input[key] };
      }
      if (Object.keys(changes).length > 0) {
        await tx
          .update(assistantSettings)
          .set({ answers: input.answers, actions: input.actions, retentionDays: input.retentionDays, revision: row.revision + 1, updatedBy: auth.user.id, updatedAt: new Date() })
          .where(eq(assistantSettings.tenantId, tenantId));
        await this.provisioning.audit(tx, tenantId, auth.user.id, 'assistant_settings_changed', 'tenant', tenantId, changes);
      }
      return this.settingsView(tx, tenantId);
    });
  }

  private async settingsView(tx: Transaction, tenantId: string) {
    const entitled = await this.entitlements.of(tx, tenantId);
    const modules = entitled && allows(entitled, 'ai_assistant') ? entitled.modules : [];
    const offer = offerOf(await readClientAi(tx, tenantId), modules, 'assistant');
    const row = await this.settingsOf(tx, tenantId);
    return {
      offered: offer.offered,
      reason: offer.offered ? null : offer.reason,
      answers: row.answers,
      actions: row.actions,
      retentionDays: row.retentionDays,
      revision: row.revision,
    };
  }

  private async settingsOf(tx: Transaction, tenantId: string) {
    const [row] = await tx.select().from(assistantSettings).where(eq(assistantSettings.tenantId, tenantId));
    return row ?? { answers: false, actions: false, retentionDays: 90, revision: 0 };
  }

  // -------------------------------------------------------------------------
  // Conversations: `assistant.use`, each person their own.
  // -------------------------------------------------------------------------

  /** The person's own conversations, newest first. */
  list(auth: AuthContext) {
    return this.mine(auth, async (tx) => {
      const rows = await tx
        .select({
          id: assistantConversations.id,
          locale: assistantConversations.locale,
          createdAt: assistantConversations.createdAt,
          lastActivityAt: assistantConversations.lastActivityAt,
        })
        .from(assistantConversations)
        .where(eq(assistantConversations.userId, auth.user.id))
        .orderBy(desc(assistantConversations.lastActivityAt))
        .limit(100);
      // Each with its opening message, read on its own: the correlated
      // subquery this replaces came back empty.
      const firsts =
        rows.length === 0
          ? []
          : await tx
              .select({ conversationId: assistantMessages.conversationId, text: assistantMessages.text })
              .from(assistantMessages)
              .where(
                and(
                  inArray(
                    assistantMessages.conversationId,
                    rows.map((r) => r.id),
                  ),
                  eq(assistantMessages.seq, 1),
                ),
              );
      const first = new Map(firsts.map((m) => [m.conversationId, m.text]));
      return rows.map((r) => ({ ...r, first: (first.get(r.id) ?? '').slice(0, 120) }));
    });
  }

  /** One of the person's own: 404 for anyone else's, an administrator's asking included. */
  get(auth: AuthContext, id: string) {
    return this.mine(auth, async (tx) => this.view(tx, auth, await this.own(tx, auth, id)));
  }

  /** Removes one of the person's own, with its messages and proposals. Audited, without its content. */
  remove(auth: AuthContext, id: string) {
    return this.mine(auth, async (tx) => {
      const conversation = await this.own(tx, auth, id);
      await tx.delete(assistantConversations).where(eq(assistantConversations.id, conversation.id));
      // Nothing of it, not even how much was said (security review 23, L3).
      await this.provisioning.audit(tx, auth.tenant.id, auth.user.id, 'assistant_conversation_deleted', null, null, null);
    });
  }

  /**
   * A message of the person's, and the assistant's answer: a new
   * conversation when `conversationId` is null. 409 `assistant_off` while
   * the client has not switched answers on; 429 `assistant_rate_limited`;
   * and the foundation's refusals (`ai_not_offered` with `not_cleared`
   * until Trustline clears the assistant, `ai_allowance_reached`, …), with
   * nothing kept.
   */
  async say(auth: AuthContext, conversationId: string | null, message: string, locale?: Locale) {
    const tenantId = auth.tenant.id;
    const now = new Date();
    const prepared = await this.mine(auth, async (tx) => {
      const settings = await this.settingsOf(tx, tenantId);
      if (!settings.answers) throw new ConflictException({ code: 'assistant_off' });
      await this.assertRate(tx, auth, now);
      const conversation = conversationId ? await this.own(tx, auth, conversationId) : null;
      const language = conversation?.locale ?? (await this.languageOf(tx, auth, locale));
      const history = conversation ? await this.historyOf(tx, conversation.id) : [];
      const said = [...history.filter((h) => h.role === 'user').map((h) => h.text), message].join('\n');
      const months = this.monthsOf(now, auth.tenant.timeZone);
      const counted = await this.sources.figuresFor(tx, auth, now, months);
      // The risk register within the person's reach (quality review 4, A4).
      const risks = await this.risks.summaryFor(tx, auth, dayOf(now, auth.tenant.timeZone));
      const period = { thisMonthFrom: months.thisMonthDay, lastMonth: months.lastMonthName, sixMonthsFrom: months.sixMonthsFrom };
      // Words for the model; values for the screen to word in the reader's language.
      const figures = figureLines({ ...counted, risks }, period, language, auth.tenant.defaultLocale);
      const values = figureValues({ ...counted, risks }, period);
      const incidents = await this.sources.seenFor(tx, auth, referencesIn(said), MAX_INCIDENTS);
      const documents = auth.tenant.modules.includes('policies') ? await this.drafting.readableMatching(tx, auth, said, MAX_DOCUMENTS) : [];
      const medical = (await this.insights.state(tx, tenantId)).medical?.effective ?? false;
      return { settings, conversation, language, history, figures, values, incidents, documents, medical };
    });

    const { settings, history, figures, incidents, documents, language } = prepared;
    const context = contextText({ figures, incidents, documents, locale: language, defaultLocale: auth.tenant.defaultLocale, medical: prepared.medical });
    const result = await this.ai.run(
      // No person (L6): the request names nobody in Trustline's records.
      { tenant: { id: tenantId, timeZone: auth.tenant.timeZone }, user: null },
      'assistant',
      {
        system: systemText(language, settings.actions),
        messages: [
          ...history.map((h) => ({ role: h.role, content: h.text })),
          { role: 'user' as const, content: `${context}\n\nThe person writes:\n${message}` },
        ],
        maxTokens: 1_500,
        output: assistantAnswer,
        people: incidents.flatMap((i) => (i.handler ? Object.values(i.handler).filter((n): n is string => typeof n === 'string') : [])),
      },
    );
    if (!result.ok) throw aiRefusalException(result);
    const answer = result.data!;

    const known = {
      incidents: new Map(incidents.map((i) => [i.reference, i])),
      documents: new Map(documents.map((d) => [d.number.toUpperCase(), d])),
    };
    const sources: Source[] = [];
    for (const s of answer.sources) {
      const ref = s.trim();
      const incident = known.incidents.get(ref.toUpperCase());
      const document = known.documents.get(ref.toUpperCase());
      const figure = /^figure:([a-z_]+)$/.exec(ref)?.[1] as FigureKey | undefined;
      if (incident) sources.push({ kind: 'incident', incidentId: incident.id, reference: incident.reference });
      else if (document) sources.push({ kind: 'document', documentId: document.documentId, number: document.number });
      else if (figure && Object.hasOwn(figures, figure)) sources.push({ kind: 'figure', key: figure, values: prepared.values[figure] } as Source);
    }
    const unique = sources.filter((s, i) => sources.findIndex((x) => JSON.stringify(x) === JSON.stringify(s)) === i);

    return this.mine(auth, async (tx) => {
      let conversation = prepared.conversation;
      if (!conversation) {
        [conversation] = await tx.insert(assistantConversations).values({ tenantId, userId: auth.user.id, locale: language }).returning();
      } else {
        // Locked, and still there and the person's: two messages at once
        // take their turns, and one removed meanwhile is not found
        // (security review 23, L5).
        const [still] = await tx
          .select({ id: assistantConversations.id })
          .from(assistantConversations)
          .where(and(eq(assistantConversations.id, conversation.id), eq(assistantConversations.userId, auth.user.id)))
          .for('update');
        if (!still) throw new NotFoundException();
        await tx.update(assistantConversations).set({ lastActivityAt: new Date() }).where(eq(assistantConversations.id, conversation.id));
      }
      const [{ last }] = await tx
        .select({ last: sql<number>`coalesce(max(${assistantMessages.seq}), 0)::int` })
        .from(assistantMessages)
        .where(eq(assistantMessages.conversationId, conversation.id));
      await tx.insert(assistantMessages).values({ tenantId, conversationId: conversation.id, seq: last + 1, role: 'user', text: message });
      const [reply] = await tx
        .insert(assistantMessages)
        .values({
          tenantId,
          conversationId: conversation.id,
          seq: last + 2,
          role: 'assistant',
          text: answer.answer,
          sources: unique,
          options: answer.options,
          // What it looked up to answer, so that an answer can be checked.
          lookedUp: { incidents: incidents.map((i) => i.id), documents: documents.map((d) => d.documentId), figures: Object.keys(figures) },
          aiRequestId: result.requestId,
        })
        .returning({ id: assistantMessages.id });
      if (answer.action) {
        // Only on what the person named in their own words (security review 22, M4).
        const own = referencesIn([...history.filter((h) => h.role === 'user').map((h) => h.text), message].join('\n'));
        await this.propose(tx, auth, conversation.id, reply.id, answer.action, settings.actions, own);
      }
      return this.view(tx, auth, conversation);
    });
  }

  /**
   * What the assistant proposed, checked and rendered by the system: an
   * action the person may confirm, or one refused at once (not through the
   * assistant, actions switched off, a record they may not see, a document
   * type the client does not have, no right to draft).
   */
  private async propose(
    tx: Transaction,
    auth: AuthContext,
    conversationId: string,
    messageId: string,
    action: NonNullable<AssistantAnswer['action']>,
    actionsOn: boolean,
    ownReferences: string[],
  ) {
    const base = { tenantId: auth.tenant.id, conversationId, messageId, userId: auth.user.id, kind: action.kind };
    const refuse = (params: Record<string, unknown>, summary: Record<string, unknown>, code: string) =>
      tx.insert(assistantActions).values({ ...base, params, summary, status: 'refused', result: { code }, decidedAt: new Date() });
    if (action.kind === 'other') return refuse({ what: action.what }, { what: action.what }, 'not_through_assistant');
    if (!actionsOn) return refuse({}, {}, 'actions_off');
    // Not again, in this conversation, once refused (security review 22, M4).
    const refusedBefore = async (key: 'incidentId' | 'documentTypeId', value: string) => {
      const [before] = await tx
        .select({ id: assistantActions.id })
        .from(assistantActions)
        .where(
          and(
            eq(assistantActions.conversationId, conversationId),
            eq(assistantActions.kind, action.kind),
            eq(assistantActions.status, 'refused'),
            sql`${assistantActions.params} ->> ${key} = ${value}`,
          ),
        )
        .limit(1);
      return !!before;
    };
    if (action.kind === 'comment_incident') {
      const reference = action.reference.trim().toUpperCase();
      // Only a record the person named themselves: never one the assistant
      // chose, nor one a record's text pointed it to.
      if (!ownReferences.includes(reference)) return refuse({ reference }, { reference }, 'not_asked');
      const incident = await this.sources.byReference(tx, auth, reference);
      // Said as not found, whether it does not exist or the person may not see it.
      if (!incident) return refuse({ reference }, { reference }, 'not_found');
      // Who may read it is the person's choice on the confirmation screen.
      const params = { incidentId: incident.id, body: action.text };
      const summary = { incident: { id: incident.id, reference: incident.reference }, comment: action.text };
      if (await refusedBefore('incidentId', incident.id)) return refuse(params, summary, 'already_refused');
      return tx.insert(assistantActions).values({ ...base, params, summary, status: 'proposed' });
    }
    if (!auth.tenant.modules.includes('policies')) return refuse({ documentType: action.documentType }, { documentType: action.documentType }, 'module_off');
    const type = await this.designs.typeByCode(tx, action.documentType);
    if (!type) return refuse({ documentType: action.documentType }, { documentType: action.documentType }, 'document_type_missing');
    const summary = { documentType: { id: type.id, code: type.code, name: type.name }, request: action.request };
    if (await refusedBefore('documentTypeId', type.id)) return refuse({ documentTypeId: type.id }, summary, 'already_refused');
    if (!auth.permissions.includes('policies.manage')) return refuse({ documentTypeId: type.id }, summary, 'missing_permission');
    return tx.insert(assistantActions).values({ ...base, params: { documentTypeId: type.id, request: action.request }, summary, status: 'proposed' });
  }

  /**
   * Confirms a proposal: done through the same service as its screen,
   * with the person's rights. For a comment, the person chooses on the
   * confirmation screen who may read it (`visibility`, internal unless they
   * say otherwise: security review 22, M4).
   *
   * - **Once** (security review 22, M1): the proposal is claimed
   *   (`confirming`) in the transaction that checks it, before anything is
   *   done; a second confirm, or a cancel, meanwhile is refused (409
   *   `action_decided`).
   * - **Only while it may be done** (L3, L4): the assistant offered, the
   *   client's AI and answers and actions on, drafting only with the
   *   policies module. Otherwise it is refused, finally, with the code.
   * - **A refusal of the system is final**: the proposal is `refused`, with
   *   the code, and is not tried another way.
   *
   * 409 `action_expired` after PROPOSAL_MINUTES. Audited as done through
   * the assistant (`assistant_comment_added`, `assistant_draft_started`).
   */
  async confirm(auth: AuthContext, id: string, input: { visibility?: 'everyone' | 'internal'; body?: string } = {}) {
    const claimed = await this.mine(auth, async (tx) => {
      const row = await this.ownAction(tx, auth, id);
      if (row.status !== 'proposed') throw new ConflictException({ code: 'action_decided', status: row.status });
      if ((input.visibility || input.body !== undefined) && row.kind !== 'comment_incident') {
        throw new BadRequestException({ code: 'visibility_not_asked' });
      }
      if (this.expired(row)) {
        // Kept as expired: in its own transaction, which the refusal does not undo.
        await this.decide(tx, row.id, 'expired', null);
        return { expired: true as const };
      }
      const visibility = input.visibility ?? 'internal';
      const refusal = await this.refusalNow(tx, auth, row);
      if (refusal) {
        const result = { code: refusal };
        await this.decide(tx, row.id, 'refused', result);
        await this.audited(tx, auth, row, 'refused', result, visibility);
        return { view: await this.viewOf(tx, row.id) };
      }
      await tx.update(assistantActions).set({ status: 'confirming' }).where(eq(assistantActions.id, row.id));
      return { row, visibility };
    });
    if ('expired' in claimed) throw new ConflictException({ code: 'action_expired' });
    if ('view' in claimed) return claimed.view;
    const { row, visibility } = claimed;
    let status: 'done' | 'refused' = 'done';
    let result: Record<string, unknown>;
    try {
      if (row.kind === 'comment_incident') {
        const p = row.params as { incidentId: string; body: string };
        // The text as the person left it: edited or not, it began with the
        // assistant, and says so on the comment and in the timeline.
        const body = input.body ?? p.body;
        const done = (await this.incidents.comment(auth, p.incidentId, { body, visibility, draftedWithAssistant: true })) as { id?: string };
        result = { commentId: done?.id ?? null, visibility, edited: body !== p.body };
      } else {
        const p = row.params as { documentTypeId: string; request: string };
        // Drafting is the policies module's: its right, as on its screen.
        if (!auth.permissions.includes('policies.manage')) {
          throw new HttpException({ code: 'missing_permission', permission: 'policies.manage' }, HttpStatus.FORBIDDEN);
        }
        const draft = (await this.drafting.start(auth, { documentTypeId: p.documentTypeId, request: p.request })) as { id: string };
        result = { draftId: draft.id };
      }
    } catch (error) {
      if (!(error instanceof HttpException)) {
        // Decided even so: never left claimed for ever, with no entry
        // (security review 23, L2). Whether the comment was written is for
        // the incident's own timeline to say.
        await this.mine(auth, async (tx) => {
          await this.decide(tx, row.id, 'refused', { code: 'failed' });
          await this.audited(tx, auth, row, 'refused', { code: 'failed' }, visibility);
        });
        throw error;
      }
      const body = error.getResponse();
      status = 'refused';
      result = { code: typeof body === 'object' && body && 'code' in body ? (body as { code: string }).code : 'refused', status: error.getStatus() };
    }
    return this.mine(auth, async (tx) => {
      await this.decide(tx, row.id, status, result);
      await this.audited(tx, auth, row, status, result, visibility);
      return this.viewOf(tx, row.id);
    });
  }

  /** Why a proposal may not be done now, if it may not: final. */
  private async refusalNow(tx: Transaction, auth: AuthContext, row: typeof assistantActions.$inferSelect) {
    const tenantId = auth.tenant.id;
    const entitled = await this.entitlements.of(tx, tenantId);
    const modules = entitled && allows(entitled, 'ai_assistant') ? entitled.modules : [];
    const client = await readClientAi(tx, tenantId);
    if (!offerOf(client, modules, 'assistant').offered) return 'ai_not_offered';
    if (!client.settings?.clientEnabled) return 'ai_switched_off';
    const settings = await this.settingsOf(tx, tenantId);
    if (!settings.answers || !settings.actions) return 'actions_off';
    if (row.kind === 'start_draft' && !modules.includes('policies')) return 'module_off';
    return null;
  }

  /** What was confirmed, in the audit trail, as done through the assistant. */
  private async audited(
    tx: Transaction,
    auth: AuthContext,
    row: typeof assistantActions.$inferSelect,
    status: 'done' | 'refused',
    result: Record<string, unknown>,
    visibility: string,
  ) {
    const tenantId = auth.tenant.id;
    if (row.kind === 'comment_incident') {
      const p = row.params as { incidentId: string };
      await this.provisioning.audit(tx, tenantId, auth.user.id, 'assistant_comment_added', 'incident', p.incidentId, {
        actionId: row.id,
        visibility,
        outcome: status,
        ...(status === 'done' && { edited: result.edited === true }),
        ...(status === 'refused' && { reason: result.code }),
      });
    } else {
      const p = row.params as { documentTypeId: string };
      await this.provisioning.audit(tx, tenantId, auth.user.id, 'assistant_draft_started', 'ai_draft', (result.draftId as string | undefined) ?? null, {
        actionId: row.id,
        typeId: p.documentTypeId,
        outcome: status,
        ...(status === 'refused' && { reason: result.code }),
      });
    }
  }

  private expired(row: typeof assistantActions.$inferSelect) {
    return row.status === 'proposed' && row.createdAt.getTime() < Date.now() - PROPOSAL_MINUTES * 60_000;
  }

  private async viewOf(tx: Transaction, id: string) {
    const [decided] = await tx.select().from(assistantActions).where(eq(assistantActions.id, id));
    return this.actionView(decided);
  }

  /** The person does not go on with a proposal; one past its time is recorded as expired (L6). */
  cancel(auth: AuthContext, id: string) {
    return this.mine(auth, async (tx) => {
      const row = await this.ownAction(tx, auth, id);
      if (row.status !== 'proposed') throw new ConflictException({ code: 'action_decided', status: row.status });
      await this.decide(tx, row.id, this.expired(row) ? 'expired' : 'cancelled', null);
      return this.viewOf(tx, row.id);
    });
  }

  /**
   * Removes the conversations past the client's retention period, after
   * their last message: for the daily check, client by client. Returns how
   * many were removed. Each client's removal is in its audit trail.
   */
  async removeOld(tenantId: string, _now: Date) {
    return this.tenantDb.withTenant(tenantId, async (tx) => {
      // Every person's: through the purge function, as no person's
      // transaction sees another's (security review 22, L2), which reads the
      // client's retention period itself (security review 23, L1).
      const { rows } = await tx.execute<{ removed: number }>(
        sql`select public.assistant_remove_old(${tenantId}::uuid) as removed`,
      );
      const removed = Number(rows[0].removed);
      if (removed > 0) {
        await this.provisioning.audit(tx, tenantId, null, 'assistant_conversations_removed_by_system', 'tenant', tenantId, {
          conversations: removed,
        });
      }
      return removed;
    });
  }

  // -------------------------------------------------------------------------

  /**
   * The last messages, the assistant's with what it proposed and what came
   * of it (security review 22, M4), so that it does not propose again what
   * was refused, nor take a proposal for done.
   */
  private async historyOf(tx: Transaction, conversationId: string) {
    const rows = (
      await tx
        .select({ id: assistantMessages.id, role: assistantMessages.role, text: assistantMessages.text })
        .from(assistantMessages)
        .where(eq(assistantMessages.conversationId, conversationId))
        .orderBy(desc(assistantMessages.seq))
        .limit(HISTORY)
    ).reverse();
    const ids = rows.filter((r) => r.role === 'assistant').map((r) => r.id);
    const actions = ids.length ? await tx.select().from(assistantActions).where(inArray(assistantActions.messageId, ids)) : [];
    return rows.map((r) => {
      const a = actions.find((x) => x.messageId === r.id);
      if (!a) return { role: r.role, text: r.text };
      const view = this.actionView(a);
      const code = (a.result as { code?: string } | null)?.code;
      const target = (a.summary as { incident?: { reference: string }; documentType?: { code: string } | string; reference?: string; what?: string });
      const on = target.incident?.reference ?? target.reference ?? (typeof target.documentType === 'object' ? target.documentType.code : target.documentType) ?? target.what ?? '';
      return { role: r.role, text: `${r.text}\n\n[Proposed action: ${a.kind} ${on}. Outcome: ${view.status}${code ? ` (${code})` : ''}.]` };
    });
  }

  /** A transaction of the person's: they see only their own conversations (security review 22, L2). */
  private mine<T>(auth: AuthContext, fn: (tx: Transaction) => Promise<T>) {
    return this.tenantDb.withTenant(auth.tenant.id, fn, { userId: auth.user.id });
  }

  private async own(tx: Transaction, auth: AuthContext, id: string): Promise<Conversation> {
    const [row] = await tx
      .select()
      .from(assistantConversations)
      .where(and(eq(assistantConversations.id, id), eq(assistantConversations.userId, auth.user.id)));
    if (!row) throw new NotFoundException();
    return row;
  }

  private async ownAction(tx: Transaction, auth: AuthContext, id: string) {
    const [row] = await tx
      .select()
      .from(assistantActions)
      .where(and(eq(assistantActions.id, id), eq(assistantActions.userId, auth.user.id)))
      .for('update');
    if (!row) throw new NotFoundException();
    return row;
  }

  private decide(tx: Transaction, id: string, status: Exclude<AssistantActionStatus, 'proposed' | 'confirming'>, result: Record<string, unknown> | null) {
    return tx.update(assistantActions).set({ status, result, decidedAt: new Date() }).where(eq(assistantActions.id, id));
  }

  /**
   * At most MESSAGES_PER_HOUR messages of the person's in an hour, counted
   * as they are sent (security review 22, L1): checked and counted under a
   * lock of the person's, so that messages sent at once are counted one by
   * one, and in a counter that removing a conversation does not touch.
   */
  private async assertRate(tx: Transaction, auth: AuthContext, now: Date) {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`trustline.assistant.rate.${auth.user.id}`}, 0))`);
    const hour = new Date(Math.floor(now.getTime() / 3_600_000) * 3_600_000);
    // In the clock hour: the counter keeps hours, not moments (L6 of review 13).
    const [{ sent }] = await tx
      .select({ sent: sql<number>`coalesce(sum(${assistantUsage.messages}), 0)::int` })
      .from(assistantUsage)
      .where(and(eq(assistantUsage.userId, auth.user.id), eq(assistantUsage.hour, hour)));
    if (sent >= MESSAGES_PER_HOUR) {
      throw new HttpException({ code: 'assistant_rate_limited', limit: MESSAGES_PER_HOUR }, HttpStatus.TOO_MANY_REQUESTS);
    }
    await tx
      .insert(assistantUsage)
      .values({ tenantId: auth.tenant.id, userId: auth.user.id, hour, messages: 1 })
      .onConflictDoUpdate({
        target: [assistantUsage.tenantId, assistantUsage.userId, assistantUsage.hour],
        set: { messages: sql`${assistantUsage.messages} + 1` },
      });
  }

  private async languageOf(tx: Transaction, auth: AuthContext, locale?: Locale) {
    if (locale) {
      if (!auth.tenant.locales.includes(locale)) throw new BadRequestException({ code: 'language_mismatch' });
      return locale;
    }
    const [me] = await tx.select({ locale: users.preferredLocale }).from(users).where(eq(users.id, auth.user.id));
    return me?.locale && auth.tenant.locales.includes(me.locale) ? me.locale : auth.tenant.defaultLocale;
  }

  private monthsOf(now: Date, timeZone: string) {
    const month = monthOf(now, timeZone);
    const last = addMonths(`${month}-01`, -1);
    const six = addMonths(`${month}-01`, -5);
    return {
      thisMonth: startOfDay(`${month}-01`, timeZone),
      lastMonth: startOfDay(last, timeZone),
      // This month and the five before it.
      sixMonths: startOfDay(six, timeZone),
      sixMonthsFrom: six.slice(0, 7),
      thisMonthDay: `${month}-01`,
      lastMonthName: last.slice(0, 7),
    };
  }

  private async view(tx: Transaction, auth: AuthContext, conversation: Conversation) {
    const messages = await tx
      .select()
      .from(assistantMessages)
      .where(eq(assistantMessages.conversationId, conversation.id))
      .orderBy(asc(assistantMessages.seq));
    const actions = messages.length
      ? await tx.select().from(assistantActions).where(inArray(assistantActions.messageId, messages.map((m) => m.id)))
      : [];
    const lang = conversation.locale as Locale;
    return {
      id: conversation.id,
      locale: conversation.locale,
      createdAt: conversation.createdAt,
      lastActivityAt: conversation.lastActivityAt,
      notice: ASSISTANT_NOTICE[lang] ?? ASSISTANT_NOTICE.en,
      optionsNotice: SUGGESTION_NOTICE[lang] ?? SUGGESTION_NOTICE.en,
      messages: messages.map((m) => {
        const action = actions.find((a) => a.messageId === m.id);
        return {
          id: m.id,
          seq: m.seq,
          role: m.role,
          text: m.text,
          sources: m.sources ?? [],
          options: m.options ?? [],
          createdAt: m.createdAt,
          action: action ? this.actionView(action) : null,
        };
      }),
    };
  }

  private actionView(a: typeof assistantActions.$inferSelect) {
    // Past its time, a proposal reads as expired before anyone clicks (L6);
    // one claimed and never decided (its process died) reads as failed
    // (security review 23, L2).
    const stuck = a.status === 'confirming' && a.createdAt.getTime() < Date.now() - 2 * PROPOSAL_MINUTES * 60_000;
    const status = this.expired(a) ? 'expired' : stuck ? 'refused' : a.status;
    const result = stuck ? { code: 'failed' } : a.result;
    return { id: a.id, kind: a.kind, status, summary: a.summary, result, createdAt: a.createdAt, decidedAt: a.decidedAt };
  }
}
