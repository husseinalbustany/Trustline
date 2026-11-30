import '../src/env.js';
import { randomBytes, randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { fakeAi } from '../src/ai/fake-provider.js';
import type { ProviderRequest } from '../src/ai/provider.js';
import { aiAgreements, aiSuggestions, auditLog, platformAuditLog } from '../src/database/schema.js';
import { MEDICAL_AGREEMENT } from '../src/insights/agreement.js';
import { InsightsCheck } from '../src/insights/check.service.js';
import { holdGate, TEST_REFERENCE, withGateOff } from './support/ai-gate.js';
import { testBench, type Hospital, type Staff, type TestBench } from './support/hospital.js';

const NO_LIMITS = { users: null, sites: null, storageMb: null, aiCreditsPerMonth: null };
const words = (en: string) => ({ en, ar: `${en} (ar)`, fr: `${en} (fr)` });

type Suggestion = {
  id: string;
  kind: string;
  status: string;
  trigger: string;
  medical: boolean;
  content: Record<string, unknown> | null;
  evidence: ({ kind: 'passage'; text: string } | { kind: 'incident'; incidentId: string; reference: string })[];
  notice: string;
  medicalNotice: string | null;
  requestedBy: { id: string } | null;
  specialist: { id: string } | null;
};

/**
 * AI insights on incidents (docs/specs/ai-insights.md): the gate that keeps
 * them from every client until cleared, the client's settings, the
 * suggestions on an incident and what a person does with them, the
 * medical option with its signed agreement, and the runs on arrival and
 * daily. Every answer of the assistant is scripted on the fake provider.
 */
describe('AI insights on incidents', () => {
  const run = randomBytes(4).toString('hex');
  const password = `hospital-pass-${run}`;
  const credentialEnv = `AI_CREDENTIAL_ANTHROPIC_INSIGHTS_${run.toUpperCase()}`;
  let bench: TestBench;
  let a: Hospital;
  let b: Hospital;
  let ops: string;
  let med: string;
  let triager: Staff;
  let medTriager: Staff;
  let reporter: Staff;
  let signer: Staff;
  let bTriager: Staff;
  let named: { id: string; reference: string };
  let anonymous: { id: string; reference: string };
  let clinical: { id: string; reference: string };
  let theirs: { id: string; reference: string };
  let ownReport: { id: string; reference: string };

  const http = () => bench.http();
  const as = (who: { cookie: string }) => ({
    get: (path: string) => http().get(path).set('Cookie', who.cookie),
    post: (path: string, body: unknown = {}) => http().post(path).set('Cookie', who.cookie).send(body as object),
    put: (path: string, body: unknown) => http().put(path).set('Cookie', who.cookie).send(body as object),
  });
  const portal = (method: 'get' | 'post' | 'patch' | 'put', path: string) => http()[method](path).set('Cookie', bench.platform);

  // What the assistant answers, per kind of request, as the test sets it.
  const replies: Record<'triage' | 'duplicates' | 'closure' | 'causes', unknown> = {
    triage: null,
    duplicates: null,
    closure: null,
    causes: null,
  };
  const kindOf = (r: ProviderRequest) =>
    /Suggest a category/.test(r.system ?? '')
      ? 'triage'
      : /look like the same event/.test(r.system ?? '')
        ? 'duplicates'
        : /Draft a closure summary/.test(r.system ?? '')
          ? 'closure'
          : 'causes';
  const script = (r: ProviderRequest) => JSON.stringify(replies[kindOf(r)]);
  const calls = () => fakeAi.calls.map((c) => c.request);

  const report = async (who: Staff, extra: Record<string, unknown>) =>
    (
      await as(who)
        .post('/incidents', {
          type: 'incident',
          categoryId: a.categories.facility,
          orgUnitId: ops,
          occurredAt: new Date(Date.now() - 3_600_000).toISOString(),
          harmLevel: 'mild',
          anonymous: false,
          ...extra,
        })
        .expect(201)
    ).body as { id: string; reference: string };

  const settingsOf = async (h: Hospital) => (await as(h).get('/ai/insights/settings').expect(200)).body;
  const allOn = async (h: Hospital, extra: Record<string, unknown> = {}) => {
    const current = await settingsOf(h);
    return await as(h).put('/ai/insights/settings', {
      kinds: { triage: true, duplicates: true, closureSummary: true, causeHypotheses: true },
      runs: 'on_request',
      clinicalCategoryIds: current.categories.filter((c: { clinical: boolean }) => c.clinical).map((c: { id: string }) => c.id),
      medicalOption: current.medicalOption?.switchedOn ?? false,
      revision: current.revision,
      ...extra,
    }).expect(200);
  };
  const ask = (who: Staff, incidentId: string, body: Record<string, unknown>) =>
    as(who).post(`/ai/insights/incidents/${incidentId}/suggestions`, body);

  // The agreement is a draft until a lawyer has reviewed it, and nothing of
  // the option works meanwhile: made final for the run, as it will be.
  const draft = { version: MEDICAL_AGREEMENT.version, draft: MEDICAL_AGREEMENT.draft };
  let gate: Awaited<ReturnType<typeof holdGate>> | undefined;

  beforeAll(async () => {
    MEDICAL_AGREEMENT.version = '2026-11-test-final';
    MEDICAL_AGREEMENT.draft = false;
    bench = await testBench('aiin', run);
    process.env[credentialEnv] = 'never-sent';
    // Held cleared while this file runs (test/support/ai-gate.ts).
    gate = await holdGate();
    const plan = await portal('post', '/platform/plans')
      .send({
        code: `${bench.prefix}-ai`,
        name: words('Insights plan'),
        modules: ['incidents', 'ai_assistant'],
        limits: NO_LIMITS,
        extras: { sso: false, publicReporting: false, clinicalAiSuggestions: true },
        aiAllowances: { drafting: 0, insights: null, assistant: 0 },
      })
      .expect(201);
    const connection = await portal('post', '/platform/ai/connections')
      .send({
        name: `${bench.prefix} Anthropic`,
        kind: 'anthropic',
        region: 'global',
        inferenceType: 'global',
        credentialEnv,
        models: [{ id: 'claude-sonnet-5-5', label: 'Sonnet', inputUsdPerMTok: 3, outputUsdPerMTok: 15 }],
      })
      .expect(201);
    a = await bench.createHospital('a', { locales: ['en', 'ar'] });
    b = await bench.createHospital('b');
    for (const h of [a, b]) {
      await portal('patch', `/platform/tenants/${h.id}/subscription`).send({ planId: plan.body.id }).expect(200);
      await portal('patch', `/platform/tenants/${h.id}/ai`)
        .send({
          offered: true,
          features: { insights: { connectionId: connection.body.id, model: 'claude-sonnet-5-5' } },
          // Only a may be offered the medical option.
          medicalOptionAllowed: h === a,
        })
        .expect(200);
    }
    const facility = await bench.createUnit(a, 'facility', 'F', null);
    ops = await bench.createUnit(a, 'department', 'OPS', facility);
    med = await bench.createUnit(a, 'department', 'MED', facility);
    await bench.createRole(a, 'triager', ['incidents.report', 'incidents.view', 'incidents.triage']);
    await bench.createRole(a, 'signer', ['ai.medical_agreement']);
    triager = await bench.createStaff(a, 'triager', { role: 'triager', orgUnitId: ops });
    medTriager = await bench.createStaff(a, 'medtriager', { role: 'triager', orgUnitId: med });
    reporter = await bench.createStaff(a, 'reporter', { role: 'reporter', orgUnitId: null });
    signer = await bench.createStaff(a, 'signer', { role: 'signer', orgUnitId: null });
    await bench.createRole(b, 'triager', ['incidents.report', 'incidents.view', 'incidents.triage']);
    bTriager = await bench.createStaff(b, 'btriager', { role: 'triager', orgUnitId: null });

    named = await report(reporter, {
      description: 'A wet floor near the lift on level 2 caused a slip. The floor sign was missing.',
    });
    anonymous = await report(reporter, {
      anonymous: true,
      description: 'Water on the floor near the lift on level 2 again, and no warning sign.',
    });
    clinical = await report(reporter, {
      categoryId: a.categories.medication,
      description: 'A wrong dose of insulin was given at 08:00.',
    });
    ownReport = await report(medTriager, { description: 'A door in the stores does not close properly.' });
    const bUnit = await bench.createUnit(b, 'department', 'BX', null);
    theirs = (
      await as(bTriager)
        .post('/incidents', {
          type: 'incident',
          categoryId: b.categories.facility,
          orgUnitId: bUnit,
          occurredAt: new Date(Date.now() - 3_600_000).toISOString(),
          harmLevel: 'mild',
          anonymous: false,
          description: 'A wet floor near the lift on level 2 in hospital b.',
        })
        .expect(201)
    ).body;
    // Long enough to wait while a test elsewhere has the gate off.
  }, 600_000);

  beforeEach(() => fakeAi.respondWith(script));
  afterEach(() => fakeAi.reset());

  afterAll(async () => {
    Object.assign(MEDICAL_AGREEMENT, draft);
    delete process.env[credentialEnv];
    await bench.app.get(InsightsCheck, { strict: false }).stop();
    await gate?.release();
    await bench.close();
  });

  describe('the gate', () => {
    it('clears insights for every client only on the written acceptance of the legal review, in the platform log', async () => {
      const body = { cleared: true, basis: 'legal_review', reference: `Legal opinion ${run}, accepted in writing` };
      await http().put('/platform/ai/insights-clearance').send(body).expect(401);
      await portal('put', '/platform/ai/insights-clearance').send({ cleared: true, basis: 'legal_review' }).expect(400);
      await portal('put', '/platform/ai/insights-clearance').send({ ...body, extra: 1 }).expect(400);
      expect((await portal('put', '/platform/ai/insights-clearance').send({ ...body, basis: 'entity_recognition' }).expect(400)).body).toEqual({
        code: 'entity_recognition_not_built',
      });
      try {
        const set = await portal('put', '/platform/ai/insights-clearance').send(body).expect(200);
        expect(set.body.insights).toMatchObject({ cleared: true, basis: 'legal_review', reference: body.reference });
      } finally {
        // Back to the tests' own clearance: this run's member of staff is
        // removed at its end, and who cleared it is never erased.
        await gate!.reclaim();
      }
      const shown = (await portal('get', '/platform/ai/settings').expect(200)).body.insights;
      expect(shown).toMatchObject({ cleared: true, reference: TEST_REFERENCE, clearedBy: expect.any(String) });
      const [entry] = await bench.owner.db
        .select({ details: platformAuditLog.details })
        .from(platformAuditLog)
        .where(eq(platformAuditLog.action, 'ai_insights_clearance_changed'))
        .orderBy(platformAuditLog.createdAt);
      expect(entry).toBeDefined();
      // Now offered, the clients can switch AI on.
      for (const h of [a, b]) await as(h).put('/ai/settings', { enabled: true }).expect(200);
      const seen = await as(a).get('/ai/settings').expect(200);
      expect(seen.body.features.find((f: { feature: string }) => f.feature === 'insights')).toMatchObject({ offered: true, active: true });
    });
  });

  describe('the client’s settings', () => {
    it('are for those who manage the whole organization’s settings', async () => {
      await http().get('/ai/insights/settings').expect(401);
      await http().put('/ai/insights/settings').send({}).expect(401);
      await as(triager).get('/ai/insights/settings').expect(403);
      await as(triager).put('/ai/insights/settings', {}).expect(403);
    });

    it('start with everything off, and the categories of a patient’s care needing a medical decision', async () => {
      const s = await settingsOf(a);
      expect(s).toMatchObject({
        offered: true,
        active: true,
        kinds: { triage: false, duplicates: false, closureSummary: false, causeHypotheses: false },
        runs: 'on_request',
        revision: 0,
        medicalOption: { switchedOn: false, effective: false, agreement: { draft: false, signed: null } },
      });
      const clinicalCodes = s.categories.filter((c: { clinical: boolean }) => c.clinical).map((c: { code: string }) => c.code);
      expect(clinicalCodes).toEqual(expect.arrayContaining(['medication', 'clinical_care', 'equipment']));
      expect(clinicalCodes).not.toContain('facility');
      // b may not be offered the medical option: it is not shown at all.
      expect((await settingsOf(b)).medicalOption).toBeNull();
    });

    it('refuse what is malformed, out of date, another client’s category, or the medical option where not offered', async () => {
      const s = await settingsOf(a);
      const body = {
        kinds: { triage: true, duplicates: false, closureSummary: false, causeHypotheses: false },
        runs: 'on_request',
        clinicalCategoryIds: [],
        medicalOption: false,
        revision: s.revision,
      };
      await as(a).put('/ai/insights/settings', { ...body, runs: 'hourly' }).expect(400);
      await as(a).put('/ai/insights/settings', { ...body, kinds: { triage: true } }).expect(400);
      await as(a).put('/ai/insights/settings', { ...body, extra: true }).expect(400);
      expect((await as(a).put('/ai/insights/settings', { ...body, clinicalCategoryIds: [b.categories.facility] }).expect(400)).body).toEqual({
        code: 'unknown_category',
      });
      expect((await as(a).put('/ai/insights/settings', { ...body, revision: s.revision + 5 }).expect(409)).body).toMatchObject({
        code: 'revision_mismatch',
      });
      const bs = await settingsOf(b);
      expect((await as(b).put('/ai/insights/settings', { ...body, medicalOption: true, revision: bs.revision }).expect(409)).body).toEqual({
        code: 'medical_option_not_offered',
      });
    });

    it('switch the suggestions on, audited with what changed', async () => {
      const res = await allOn(a);
      expect(res.body).toMatchObject({ kinds: { triage: true, duplicates: true, closureSummary: true, causeHypotheses: true }, revision: 1 });
      const [entry] = await bench.owner.db
        .select({ changes: auditLog.changes, actorId: auditLog.actorId })
        .from(auditLog)
        .where(and(eq(auditLog.tenantId, a.id), eq(auditLog.action, 'ai_insight_settings_changed')));
      expect(entry).toMatchObject({
        actorId: a.adminId,
        changes: { kinds: { from: [], to: ['triage', 'duplicates', 'closure_summary', 'cause_hypotheses'] } },
      });
      await allOn(b);
    });
  });

  describe('suggestions on an incident', () => {
    it('are for whoever may triage the incident, of their own client only', async () => {
      const path = `/ai/insights/incidents/${named.id}/suggestions`;
      await http().get(path).expect(401);
      await http().post(path).send({ kind: 'triage' }).expect(401);
      await http().post(`/ai/insights/suggestions/${randomUUID()}/use`).send({}).expect(401);
      await http().post(`/ai/insights/suggestions/${randomUUID()}/dismiss`).send({}).expect(401);
      // Without the right to triage.
      expect((await as(reporter).get(path).expect(403)).body).toMatchObject({ code: 'missing_permission' });
      // With it for elsewhere: an incident they cannot see is not found, one
      // they see as its reporter is outside their scope.
      await as(medTriager).get(path).expect(404);
      expect((await as(medTriager).get(`/ai/insights/incidents/${ownReport.id}/suggestions`).expect(403)).body).toEqual({ code: 'outside_scope' });
      // Another client's.
      await as(bTriager).get(path).expect(404);
      await ask(bTriager, named.id, { kind: 'triage' }).expect(404);
      await as(triager).get(`/ai/insights/incidents/${theirs.id}/suggestions`).expect(404);
      await as(triager).get('/ai/insights/incidents/not-an-id/suggestions').expect(404);
      expect(calls()).toEqual([]);
    });

    it('refuse what is malformed', async () => {
      await ask(triager, named.id, { kind: 'everything' }).expect(400);
      await ask(triager, named.id, { kind: 'triage', extra: 1 }).expect(400);
      expect((await ask(triager, named.id, { kind: 'triage', ownView: 'Mine.' }).expect(400)).body).toEqual({ code: 'own_view_not_asked' });
      expect((await ask(triager, named.id, { kind: 'cause_hypotheses' }).expect(400)).body).toEqual({ code: 'own_view_required' });
      await as(triager).get(`/ai/insights/incidents/${named.id}/suggestions?causes=all`).expect(400);
      expect(calls()).toEqual([]);
    });

    it('suggest a category and a harm level, with only the passages really in the report, marked as a suggestion', async () => {
      replies.triage = {
        category: 'facility',
        harmLevel: 'mild',
        reason: 'A slip on a wet floor.',
        passages: ['wet floor near the lift', 'words that are not in the report'],
        confidence: 'some_signal',
      };
      const res = await ask(triager, named.id, { kind: 'triage' }).expect(201);
      expect(res.body).toMatchObject({ used: true, reason: null, medical: false, medicalNotice: null });
      expect(res.body.notice).toMatch(/^This is a suggestion from the AI assistant/);
      const s = res.body.suggestion as Suggestion;
      expect(s).toMatchObject({
        kind: 'triage',
        status: 'open',
        trigger: 'request',
        content: { categoryId: a.categories.facility, categoryCode: 'facility', harmLevel: 'mild', reason: 'A slip on a wet floor.' },
        evidence: [{ kind: 'passage', text: 'wet floor near the lift' }],
        requestedBy: { id: triager.id },
      });
      expect(s.notice).toBe(res.body.notice);
      // What was sent: the incident as data, and the instructions ours.
      const [sent] = calls();
      expect(sent.system).toContain('Write in English.');
      expect(sent.system).toContain('never name, blame or single out an individual');
      expect(sent.messages[0].content).toContain('<record label="incident">');
      expect(sent.messages[0].content).toContain('<record label="categories">');
      // In its history.
      const [made] = await bench.owner.db
        .select({ changes: auditLog.changes, actorId: auditLog.actorId })
        .from(auditLog)
        .where(and(eq(auditLog.entityId, named.id), eq(auditLog.action, 'ai_suggestion_made')));
      expect(made).toMatchObject({ actorId: triager.id, changes: { suggestionId: s.id, kind: 'triage', trigger: 'request', outcome: 'open' } });
    });

    it('answer in the reader’s language: the notices, and what the assistant writes', async () => {
      const path = `/ai/insights/incidents/${named.id}/suggestions`;
      const arabic = (await as(triager).get(`${path}?locale=ar`).expect(200)).body;
      expect(arabic.notice).toMatch(/^هذا اقتراح من المساعد الذكي/);
      // A language the organization does not work in is refused.
      expect((await as(triager).get(`${path}?locale=fr`).expect(400)).body).toEqual({ code: 'language_mismatch' });
      replies.triage = { category: 'facility', harmLevel: 'mild', reason: 'سبب.', passages: ['wet floor near the lift'], confidence: 'weak_signal' };
      const asked = (await ask(triager, named.id, { kind: 'triage', locale: 'ar' }).expect(201)).body;
      expect(asked.notice).toMatch(/^هذا اقتراح/);
      expect(asked.suggestion.notice).toBe(asked.notice);
      expect(calls()[0].system).toContain('Write in Arabic.');
      // Used and dismissed alike.
      const used = (await as(triager).post(`/ai/insights/suggestions/${asked.suggestion.id}/use`, { locale: 'ar' }).expect(200)).body;
      expect(used.suggestion.notice).toBe(asked.notice);
      // Without one: the person's own language, else the organization's.
      expect((await as(triager).get(path).expect(200)).body.notice).toMatch(/^This is a suggestion/);
    });

    it('send the reporter to the assistant never, and an anonymous report exactly as a named one', async () => {
      replies.triage = { category: 'facility', harmLevel: 'mild', reason: 'Water on the floor.', passages: ['near the lift on level 2'], confidence: 'weak_signal' };
      await ask(triager, named.id, { kind: 'triage' }).expect(201);
      await ask(triager, anonymous.id, { kind: 'triage' }).expect(201);
      const [first, second] = calls();
      for (const sent of [first, second]) {
        const all = `${sent.system}\n${sent.messages.map((m) => m.content).join('\n')}`;
        expect(all).not.toContain(reporter.name);
        expect(all).not.toContain(reporter.email);
        expect(all.toLowerCase()).not.toMatch(/anonym|channel|follow-up code|reported by/);
      }
      const labels = (text: string) => [...text.matchAll(/^([A-Z][A-Za-z ]+):/gm)].map((m) => m[1]);
      expect(labels(second.messages[0].content)).toEqual(labels(first.messages[0].content));
      expect(second.system).toBe(first.system);
    });

    it('are used once, as a draft the person saves, or dismissed with a reason, each in the incident’s history', async () => {
      replies.triage = { category: 'facility', harmLevel: 'moderate', reason: 'Someone slipped.', passages: ['caused a slip'], confidence: 'some_signal' };
      const older = (await ask(triager, named.id, { kind: 'triage' }).expect(201)).body.suggestion as Suggestion;
      // Asked again: the newer replaces the older, which is no longer shown
      // nor decided (quality review 4, A3).
      const one = (await ask(triager, named.id, { kind: 'triage' }).expect(201)).body.suggestion as Suggestion;
      const listed = (await as(triager).get(`/ai/insights/incidents/${named.id}/suggestions`).expect(200)).body.suggestions as Suggestion[];
      expect(listed.map((x) => x.id)).toContain(one.id);
      expect(listed.map((x) => x.id)).not.toContain(older.id);
      expect((await as(triager).post(`/ai/insights/suggestions/${older.id}/use`, {}).expect(409)).body).toEqual({ code: 'suggestion_replaced', by: one.id });
      // Malformed, and another client's.
      await as(triager).post(`/ai/insights/suggestions/${one.id}/use`, { specialistId: 'nobody' }).expect(400);
      await as(triager).post(`/ai/insights/suggestions/${one.id}/dismiss`, { reason: 'x'.repeat(501) }).expect(400);
      await as(bTriager).post(`/ai/insights/suggestions/${one.id}/use`, {}).expect(404);
      await as(reporter).post(`/ai/insights/suggestions/${one.id}/use`, {}).expect(403);
      // A specialist is asked only where a medical decision is needed.
      expect((await as(triager).post(`/ai/insights/suggestions/${one.id}/use`, { specialistId: signer.id }).expect(400)).body).toEqual({
        code: 'specialist_not_asked',
      });

      const used = await as(triager).post(`/ai/insights/suggestions/${one.id}/use`, {}).expect(200);
      expect(used.body.suggestion).toMatchObject({ id: one.id, status: 'used', decidedBy: { id: triager.id } });
      expect(used.body.draft).toMatchObject({ categoryCode: 'facility', harmLevel: 'moderate' });
      expect((await as(triager).post(`/ai/insights/suggestions/${one.id}/use`, {}).expect(409)).body).toMatchObject({ code: 'suggestion_decided' });

      const two = (await ask(triager, named.id, { kind: 'triage' }).expect(201)).body.suggestion as Suggestion;
      const dismissed = await as(triager).post(`/ai/insights/suggestions/${two.id}/dismiss`, { reason: 'Already triaged.' }).expect(200);
      expect(dismissed.body.suggestion).toMatchObject({ status: 'dismissed', dismissReason: 'Already triaged.' });
      expect(dismissed.body.draft).toBeNull();
      // Nothing of the incident changed: a person decides.
      const incident = (await as(triager).get(`/incidents/${named.id}`).expect(200)).body;
      expect(incident.status).toBe('new');
      const history = await bench.owner.db
        .select({ action: auditLog.action, changes: auditLog.changes })
        .from(auditLog)
        .where(and(eq(auditLog.entityId, named.id), eq(auditLog.entityType, 'incident')));
      expect(history).toEqual(
        expect.arrayContaining([
          { action: 'ai_suggestion_used', changes: { suggestionId: one.id, kind: 'triage' } },
          { action: 'ai_suggestion_dismissed', changes: { suggestionId: two.id, kind: 'triage', hasReason: true } },
        ]),
      );
      // The panel lists both, as they now are.
      const panel = (await as(triager).get(`/ai/insights/incidents/${named.id}/suggestions`).expect(200)).body;
      expect(panel.suggestions.map((x: Suggestion) => [x.id, x.status])).toEqual(expect.arrayContaining([[one.id, 'used'], [two.id, 'dismissed']]));
      // The row itself cannot be changed back, by any role.
      await expect(
        bench.owner.db.update(aiSuggestions).set({ status: 'open', decidedBy: null, decidedAt: null }).where(eq(aiSuggestions.id, one.id)),
      ).rejects.toMatchObject({ cause: { code: '23514' } });
    });

    it('find duplicates only among the open reports the person sees, never another client’s nor a clinical one', async () => {
      replies.duplicates = {
        matches: [
          { reference: anonymous.reference, reason: 'The same place and hazard.', passages: ['near the lift on level 2'] },
          { reference: 'INC-1999-00001', reason: 'Made up.', passages: [] },
        ],
        confidence: 'several_cases',
      };
      const s = (await ask(triager, named.id, { kind: 'duplicates' }).expect(201)).body.suggestion as Suggestion;
      expect(s.content).toEqual({
        matches: [{ incidentId: anonymous.id, reference: anonymous.reference, reason: 'The same place and hazard.', passages: ['near the lift on level 2'] }],
      });
      expect(s.evidence).toEqual(
        expect.arrayContaining([{ kind: 'incident', incidentId: anonymous.id, reference: anonymous.reference }]),
      );
      const [sent] = calls();
      expect(sent.messages[0].content).toContain(anonymous.reference);
      // References repeat from one client to the next: what they say does not.
      expect(sent.messages[0].content).not.toContain('insulin');
      expect(sent.messages[0].content).not.toContain('in hospital b');
      expect(sent.messages[0].content).toContain('<record label="open report">');
    });

    it('show duplicates only to a viewer who sees every report they were made from (security review 21, H1)', async () => {
      const wide = await bench.createStaff(a, 'wide', { role: 'triager', orgUnitId: null });
      const hidden = await report(reporter, { orgUnitId: med, description: 'A ceiling leak in MED near the lift on level 2.' });
      replies.duplicates = {
        matches: [{ reference: anonymous.reference, reason: 'The same place, as the MED leak says too.', passages: ['near the lift on level 2'] }],
        confidence: 'some_signal',
      };
      const s = (await ask(wide, named.id, { kind: 'duplicates' }).expect(201)).body.suggestion as Suggestion;
      expect(calls()[0].messages[0].content).toContain('ceiling leak in MED');
      // The wide triager sees it; the OPS triager, who cannot open the MED report, never does.
      const theirs = (await as(wide).get(`/ai/insights/incidents/${named.id}/suggestions`).expect(200)).body.suggestions as Suggestion[];
      expect(theirs.map((x) => x.id)).toContain(s.id);
      expect(theirs.find((x) => x.id === s.id)!.content).not.toHaveProperty('sent');
      const ops = (await as(triager).get(`/ai/insights/incidents/${named.id}/suggestions`).expect(200)).body.suggestions as Suggestion[];
      expect(ops.map((x) => x.id)).not.toContain(s.id);
      expect(JSON.stringify(ops)).not.toContain('MED leak');
      await as(triager).post(`/ai/insights/suggestions/${s.id}/use`, {}).expect(404);
      const noted = (await as(wide).post(`/ai/insights/suggestions/${s.id}/use`, {}).expect(200)).body;
      expect(noted.draft).not.toHaveProperty('sent');
      // Similar reports save nothing on the incident: "Noted", and kept out
      // of the share used (quality review 4, A3).
      expect(noted.suggestion.status).toBe('noted');
      const outcomes = (await settingsOf(a)).outcomes.byKind.duplicates;
      expect(outcomes.used).toBe(0);
      expect(outcomes.noted).toBeGreaterThanOrEqual(1);
      // Trustline's portal counts as the client's screen does (migration 0100):
      // noted apart, replaced suggestions not at all.
      const portalOutcomes = (await portal('get', `/platform/tenants/${a.id}/ai`).expect(200)).body.insightOutcomes;
      expect(portalOutcomes).toEqual((await settingsOf(a)).outcomes.byKind);
      await as(triager).get(`/incidents/${hidden.id}`).expect(404);
    });

    it('withhold what would single out a person, and say when there is too little to go on', async () => {
      // A closure summary only once the incident is being worked on (quality review 4, A3).
      expect((await ask(triager, named.id, { kind: 'closure_summary' }).expect(409)).body).toEqual({ code: 'ai_not_yet', kind: 'closure_summary' });
      await bench.owner.db.execute(sql`update incidents set status = 'in_progress' where id = ${named.id}`);
      // A closure summary naming a person is never shown.
      replies.closure = { summary: 'The floor was dried after [PERSON_1] left it wet.', passages: [], confidence: 'some_signal' };
      const withheld = (await ask(triager, named.id, { kind: 'closure_summary' }).expect(201)).body;
      expect(withheld.suggestion).toBeNull();
      const [row] = await bench.owner.db
        .select({ status: aiSuggestions.status })
        .from(aiSuggestions)
        .where(and(eq(aiSuggestions.incidentId, named.id), eq(aiSuggestions.kind, 'closure_summary')));
      expect(row.status).toBe('withheld');
      // One in plain words is, with the record it rests on.
      replies.closure = { summary: 'The floor was dried and a sign was put up.', passages: ['The floor sign was missing.'], confidence: 'some_signal' };
      const shown = (await ask(triager, named.id, { kind: 'closure_summary' }).expect(201)).body.suggestion as Suggestion;
      expect(shown).toMatchObject({ status: 'open', content: { summary: 'The floor was dried and a sign was put up.' } });
      expect(shown.evidence).toEqual([
        { kind: 'incident', incidentId: named.id, reference: named.reference },
        { kind: 'passage', text: 'The floor sign was missing.' },
      ]);
      // A category not among the client's, and no passage: too little.
      replies.triage = { category: 'nonsense', harmLevel: null, reason: 'Unsure.', passages: [], confidence: 'weak_signal' };
      expect((await ask(triager, named.id, { kind: 'triage' }).expect(201)).body.suggestion).toMatchObject({ status: 'empty', content: null });
      // New again, as the tests after this one expect it.
      await bench.owner.db.execute(sql`update incidents set status = 'new' where id = ${named.id}`);
    });

    it('offer possible causes as hypotheses only once the team recorded its view, never one alone, and hidden until asked', async () => {
      const ownView = 'We think the cleaning schedule leaves the floor wet at visiting time.';
      replies.causes = {
        hypotheses: [
          { cause: 'Cleaning at a busy time.', factor: 'process', confirmIf: 'The rota shows cleaning then.', ruleOutIf: 'No cleaning was due.', passages: ['wet floor near the lift'] },
          { cause: 'A missing warning sign.', factor: 'equipment', confirmIf: 'No sign was in stock.', ruleOutIf: 'Signs were available.', passages: ['The floor sign was missing.'] },
          { cause: '[PERSON_2] did not put the sign out.', factor: 'task', confirmIf: 'x', ruleOutIf: 'y', passages: ['The floor sign was missing.'] },
          { cause: 'Bad luck.', factor: 'environment', confirmIf: 'x', ruleOutIf: 'y', passages: ['not in the record'] },
        ],
        confidence: 'some_signal',
      };
      const s = (await ask(triager, named.id, { kind: 'cause_hypotheses', ownView }).expect(201)).body.suggestion as Suggestion;
      expect((s.content as { hypotheses: { cause: string }[] }).hypotheses.map((h) => h.cause)).toEqual([
        'Cleaning at a busy time.',
        'A missing warning sign.',
      ]);
      expect(calls()[0].messages[0].content).toContain('<record label="team first view">');
      // Hidden from the panel until asked to be shown.
      const hidden = (await as(triager).get(`/ai/insights/incidents/${named.id}/suggestions`).expect(200)).body;
      expect(hidden.suggestions.some((x: Suggestion) => x.kind === 'cause_hypotheses')).toBe(false);
      expect(hidden.hiddenCauses).toBe(1);
      const shown = (await as(triager).get(`/ai/insights/incidents/${named.id}/suggestions?causes=shown`).expect(200)).body;
      expect(shown.suggestions.find((x: Suggestion) => x.kind === 'cause_hypotheses')).toMatchObject({ id: s.id, ownView });
      // One alone is not offered.
      replies.causes = { hypotheses: [(replies.causes as { hypotheses: unknown[] }).hypotheses[0]], confidence: 'weak_signal' };
      expect((await ask(triager, named.id, { kind: 'cause_hypotheses', ownView }).expect(201)).body.suggestion).toMatchObject({ status: 'empty' });
    });
  });

  describe('incidents that need a medical decision', () => {
    it('are marked so by whoever triages them, audited', async () => {
      const path = `/incidents/${named.id}/medical-decision`;
      await http().post(path).send({ needed: true }).expect(401);
      await as(reporter).post(path, { needed: true }).expect(403);
      await as(bTriager).post(path, { needed: true }).expect(404);
      await as(triager).post(path, { needed: 'yes' }).expect(400);
      expect((await as(triager).post(path, { needed: true }).expect(200)).body).toEqual({ needsMedicalDecision: true, clinicalCategory: false });
      const [entry] = await bench.owner.db
        .select({ changes: auditLog.changes })
        .from(auditLog)
        .where(and(eq(auditLog.entityId, named.id), eq(auditLog.action, 'incident_medical_decision_marked')));
      expect(entry.changes).toEqual({ needsMedicalDecision: { from: false, to: true } });
      // Then the assistant is not used on it: nothing shown, nothing asked.
      const panel = (await as(triager).get(`/ai/insights/incidents/${named.id}/suggestions`).expect(200)).body;
      expect(panel).toMatchObject({ used: false, reason: 'medical_decision', suggestions: [] });
      expect((await ask(triager, named.id, { kind: 'triage' }).expect(409)).body).toEqual({ code: 'ai_medical_decision' });
      await as(triager).post(path, { needed: false }).expect(200);
      expect((await as(triager).get(`/ai/insights/incidents/${named.id}/suggestions`).expect(200)).body.used).toBe(true);
    });

    it('get no suggestion in a clinical category without the medical option', async () => {
      expect((await as(triager).get(`/ai/insights/incidents/${clinical.id}/suggestions`).expect(200)).body).toMatchObject({
        used: false,
        reason: 'medical_decision',
      });
      expect((await ask(triager, clinical.id, { kind: 'triage' }).expect(409)).body).toEqual({ code: 'ai_medical_decision' });
      expect(calls()).toEqual([]);
    });
  });

  describe('the medical option', () => {
    let shown: { version: string; locale: string; text: string; textSha256: string };
    let agreementId: string;

    it('is not shown, signed or confirmed while its agreement is a draft (security review 21, M3)', async () => {
      Object.assign(MEDICAL_AGREEMENT, draft);
      try {
        expect((await settingsOf(a)).medicalOption).toBeNull();
        expect((await as(signer).get('/ai/insights/medical-agreement').expect(409)).body).toEqual({ code: 'medical_option_not_offered' });
        const body = { version: draft.version, locale: 'en', textSha256: 'a'.repeat(64), password };
        expect((await as(signer).post('/ai/insights/medical-agreement', body).expect(409)).body).toEqual({ code: 'agreement_draft' });
      } finally {
        MEDICAL_AGREEMENT.version = '2026-11-test-final';
        MEDICAL_AGREEMENT.draft = false;
      }
    });

    it('shows its agreement to whoever may sign it for the whole organization', async () => {
      await http().get('/ai/insights/medical-agreement').expect(401);
      // Nobody holds the right until it is granted: not the Administrator.
      await as(a).get('/ai/insights/medical-agreement').expect(403);
      await as(triager).get('/ai/insights/medical-agreement').expect(403);
      await as(signer).get('/ai/insights/medical-agreement?locale=de').expect(400);
      const res = await as(signer).get('/ai/insights/medical-agreement?locale=ar').expect(200);
      expect(res.body).toMatchObject({ draft: false, locale: 'ar', signed: null });
      expect(res.body.text).toContain('مسودة للمراجعة القانونية');
      shown = (await as(signer).get('/ai/insights/medical-agreement').expect(200)).body;
      expect(shown.version).toBe('2026-11-test-final');
    });

    it('is signed with the person’s password, the very text kept, and audited', async () => {
      const body = { version: shown.version, locale: shown.locale, textSha256: shown.textSha256, password };
      await http().post('/ai/insights/medical-agreement').send(body).expect(401);
      await as(a).post('/ai/insights/medical-agreement', body).expect(403);
      await as(signer).post('/ai/insights/medical-agreement', { ...body, password: undefined }).expect(400);
      expect((await as(signer).post('/ai/insights/medical-agreement', { ...body, version: 'older' }).expect(409)).body).toMatchObject({
        code: 'agreement_version_changed',
      });
      expect((await as(signer).post('/ai/insights/medical-agreement', { ...body, password: 'wrong' }).expect(401)).body).toEqual({
        code: 'wrong_password',
      });
      const signed = await as(signer).post('/ai/insights/medical-agreement', body).expect(201);
      agreementId = signed.body.id;
      expect(signed.body).toMatchObject({ version: shown.version, confirmedByTrustline: false });
      const [row] = await bench.owner.db.select().from(aiAgreements).where(eq(aiAgreements.id, agreementId));
      expect(row).toMatchObject({ text: shown.text, textSha256: shown.textSha256, signedBy: signer.id, method: 'password', confirmedAt: null });
      const [entry] = await bench.owner.db
        .select({ changes: auditLog.changes, actorId: auditLog.actorId })
        .from(auditLog)
        .where(and(eq(auditLog.tenantId, a.id), eq(auditLog.action, 'ai_medical_agreement_signed')));
      expect(entry).toEqual({
        actorId: signer.id,
        changes: { agreementId, version: shown.version, locale: 'en', textSha256: shown.textSha256, method: 'password' },
      });
      expect((await as(signer).post('/ai/insights/medical-agreement', body).expect(409)).body).toEqual({ code: 'agreement_already_signed' });
      // Signed but not confirmed by Trustline, the switch does nothing.
      await allOn(a, { medicalOption: true });
      expect((await settingsOf(a)).medicalOption).toMatchObject({ switchedOn: true, effective: false });
      await ask(triager, clinical.id, { kind: 'triage' }).expect(409);
    });

    it('is confirmed by Trustline’s staff once, in both logs, and then suggestions come on clinical incidents with the second notice', async () => {
      const path = `/platform/tenants/${a.id}/ai/medical-agreement/confirm`;
      const body = { agreementId, confirmationReference: `Addendum ${run} on file` };
      await http().post(path).send(body).expect(401);
      await portal('post', path).send({ agreementId }).expect(400);
      await portal('post', path).send({ ...body, agreementId: randomUUID() }).expect(404);
      await portal('post', `/platform/tenants/${b.id}/ai/medical-agreement/confirm`).send(body).expect(404);
      const confirmed = await portal('post', path).send(body).expect(200);
      expect(confirmed.body.medicalAgreement).toMatchObject({
        id: agreementId,
        current: true,
        confirmationReference: body.confirmationReference,
        // Who signed in the product, to check against the addendum (security review 23, L4).
        signer: { email: signer.email },
      });
      expect((await portal('post', path).send(body).expect(409)).body).toEqual({ code: 'agreement_already_confirmed' });
      const [client] = await bench.owner.db
        .select({ changes: auditLog.changes, actorId: auditLog.actorId })
        .from(auditLog)
        .where(and(eq(auditLog.tenantId, a.id), eq(auditLog.action, 'ai_medical_agreement_confirmed')));
      expect(client).toMatchObject({ actorId: null, changes: { agreementId, confirmationReference: body.confirmationReference, platformAdminName: 'Staff' } });
      await expect(
        bench.owner.db.update(aiAgreements).set({ text: 'Changed.' }).where(eq(aiAgreements.id, agreementId)),
      ).rejects.toMatchObject({ cause: { code: '23514' } });

      // Nor written confirmed, nor a suggestion written decided, by any role (security review 21, M2).
      await expect(
        bench.owner.db.insert(aiAgreements).values({
          tenantId: a.id,
          version: 'x',
          locale: 'en',
          text: 'x',
          textSha256: 'a'.repeat(64),
          signedBy: signer.id,
          method: 'password',
          confirmedAt: new Date(),
          confirmationReference: 'forged',
        }),
      ).rejects.toMatchObject({ cause: { code: '23514' } });
      await expect(
        bench.owner.db
          .insert(aiSuggestions)
          .values({ tenantId: a.id, incidentId: named.id, kind: 'triage', trigger: 'request', status: 'used', locale: 'en', requestedBy: triager.id, decidedBy: triager.id, decidedAt: new Date() }),
      ).rejects.toMatchObject({ cause: { code: '23514' } });

      expect((await settingsOf(a)).medicalOption).toMatchObject({ switchedOn: true, effective: true });
      replies.triage = { category: 'medication', harmLevel: 'moderate', reason: 'A dose error.', passages: ['wrong dose of insulin'], confidence: 'some_signal' };
      const res = (await ask(triager, clinical.id, { kind: 'triage' }).expect(201)).body;
      expect(res).toMatchObject({ used: true, medical: true });
      expect(res.medicalNotice).toMatch(/^This incident needs a medical decision/);
      const s = res.suggestion as Suggestion;
      expect(s).toMatchObject({ medical: true, medicalNotice: res.medicalNotice });
      // Using it names the specialist who reviewed it.
      expect((await as(triager).post(`/ai/insights/suggestions/${s.id}/use`, {}).expect(400)).body).toEqual({ code: 'specialist_required' });
      expect((await as(triager).post(`/ai/insights/suggestions/${s.id}/use`, { specialistId: bTriager.id }).expect(400)).body).toEqual({
        code: 'unknown_specialist',
      });
      // Someone who may triage the incident, never anyone at all (security review 21, L4).
      expect((await as(triager).post(`/ai/insights/suggestions/${s.id}/use`, { specialistId: signer.id }).expect(400)).body).toEqual({
        code: 'specialist_not_entitled',
      });
      expect((await as(triager).post(`/ai/insights/suggestions/${s.id}/use`, { specialistId: medTriager.id }).expect(400)).body).toEqual({
        code: 'specialist_not_entitled',
      });
      const specialist = await bench.createStaff(a, 'specialist', { role: 'triager', orgUnitId: ops });
      const used = (await as(triager).post(`/ai/insights/suggestions/${s.id}/use`, { specialistId: specialist.id }).expect(200)).body;
      expect(used.suggestion).toMatchObject({ status: 'used', specialist: { id: specialist.id } });
      // And told they were named.
      const told = (await as(specialist).get('/notifications').expect(200)).body;
      expect(JSON.stringify(told)).toContain('ai_specialist_named');

      // Switched off by the client: at once.
      await allOn(a, { medicalOption: false });
      expect((await as(triager).get(`/ai/insights/incidents/${clinical.id}/suggestions`).expect(200)).body.reason).toBe('medical_decision');
      // And on again only with a new signature (security review 21, L5).
      const current = await settingsOf(a);
      const again = await as(a).put('/ai/insights/settings', {
        kinds: { triage: true, duplicates: true, closureSummary: true, causeHypotheses: true },
        runs: 'on_request',
        clinicalCategoryIds: current.categories.filter((x: { clinical: boolean }) => x.clinical).map((x: { id: string }) => x.id),
        medicalOption: true,
        revision: current.revision,
      });
      expect(again.status).toBe(409);
      expect(again.body).toEqual({ code: 'agreement_signature_required' });
      // Signed again, in the same version, and confirmed again: it comes back (security review 22, L7).
      const resigned = await as(signer)
        .post('/ai/insights/medical-agreement', { version: shown.version, locale: shown.locale, textSha256: shown.textSha256, password })
        .expect(201);
      await allOn(a, { medicalOption: true });
      expect((await settingsOf(a)).medicalOption).toMatchObject({ switchedOn: true, effective: false });
      await portal('post', `/platform/tenants/${a.id}/ai/medical-agreement/confirm`)
        .send({ agreementId: resigned.body.id, confirmationReference: `Addendum ${run} renewed` })
        .expect(200);
      expect((await settingsOf(a)).medicalOption).toMatchObject({ switchedOn: true, effective: true });
      await allOn(a, { medicalOption: false });
      // Trustline sees how suggestions fare, as counts.
      const portalView = (await portal('get', `/platform/tenants/${a.id}/ai`).expect(200)).body;
      expect(portalView.insightOutcomes.triage.used).toBeGreaterThanOrEqual(2);
      expect(portalView.insightOutcomes.triage.dismissed).toBeGreaterThanOrEqual(1);
      expect(JSON.stringify(portalView)).not.toContain('wet floor');
    });
  });

  describe('runs on their own', () => {
    const check = () => bench.app.get(InsightsCheck, { strict: false });

    it('take up each report that arrives once, quietly, by nobody, and never one that needs a medical decision', async () => {
      replies.triage = { category: 'facility', harmLevel: 'mild', reason: 'A hazard.', passages: ['A loose cable across the corridor'], confidence: 'weak_signal' };
      replies.duplicates = { matches: [], confidence: 'weak_signal' };
      await allOn(a, { runs: 'on_arrival' });
      const arrived = await report(reporter, { anonymous: true, description: 'A loose cable across the corridor by the stores.' });
      const clinicalNow = await report(reporter, { categoryId: a.categories.medication, description: 'A loose cable on a pump.' });
      const first = await check().run(new Date(), [a.id]);
      expect(first.made).toBeGreaterThanOrEqual(1);
      const rows = await bench.owner.db
        .select({ incidentId: aiSuggestions.incidentId, kind: aiSuggestions.kind, trigger: aiSuggestions.trigger, requestedBy: aiSuggestions.requestedBy })
        .from(aiSuggestions)
        .where(eq(aiSuggestions.tenantId, a.id));
      const automatic = rows.filter((r) => r.trigger === 'arrival');
      expect(automatic.filter((r) => r.incidentId === arrived.id).map((r) => r.kind).sort()).toEqual(['duplicates', 'triage']);
      expect(automatic.every((r) => r.requestedBy === null)).toBe(true);
      // Reports from before it was switched on, and clinical ones, are not taken up.
      expect(automatic.some((r) => [named.id, anonymous.id, clinicalNow.id].includes(r.incidentId))).toBe(false);
      // Once.
      fakeAi.reset();
      fakeAi.respondWith(script);
      const again = await check().run(new Date(), [a.id]);
      expect(again.made).toBe(0);
      expect(calls()).toEqual([]);
      const [made] = await bench.owner.db
        .select({ actorId: auditLog.actorId, changes: auditLog.changes })
        .from(auditLog)
        .where(and(eq(auditLog.entityId, arrived.id), eq(auditLog.action, 'ai_suggestion_made')));
      expect(made).toMatchObject({ actorId: null, changes: { trigger: 'arrival' } });
    });

    it('run daily once a day, and stop first when the allowance is nearly used', async () => {
      replies.triage = { category: 'facility', harmLevel: 'mild', reason: 'A hazard.', passages: ['A broken tile at the entrance'], confidence: 'weak_signal' };
      replies.duplicates = { matches: [], confidence: 'weak_signal' };
      await allOn(a, { runs: 'daily' });
      const waiting = await report(reporter, { description: 'A broken tile at the entrance.' });
      expect((await check().run(new Date(), [a.id])).made).toBeGreaterThanOrEqual(1);
      const daily = await bench.owner.db
        .select({ kind: aiSuggestions.kind })
        .from(aiSuggestions)
        .where(and(eq(aiSuggestions.incidentId, waiting.id), eq(aiSuggestions.trigger, 'daily')));
      expect(daily.map((d) => d.kind).sort()).toEqual(['duplicates', 'triage']);
      await report(reporter, { description: 'Another broken tile at the entrance.' });
      expect((await check().run(new Date(), [a.id])).made).toBe(0);

      // Nearly used up: what runs on its own stops; what a person asks for goes on.
      const used = (await as(a).get('/ai/settings').expect(200)).body.features.find((f: { feature: string }) => f.feature === 'insights').used;
      await portal('patch', `/platform/tenants/${a.id}/ai`).send({ allowanceOverrides: { insights: used + 1 } }).expect(200);
      await allOn(a, { runs: 'on_arrival' });
      await report(reporter, { description: 'A third broken tile at the entrance.' });
      fakeAi.reset();
      fakeAi.respondWith(script);
      expect((await check().run(new Date(), [a.id])).made).toBe(0);
      expect(calls()).toEqual([]);
      await ask(triager, waiting.id, { kind: 'triage' }).expect(201);
      await portal('patch', `/platform/tenants/${a.id}/ai`).send({ allowanceOverrides: { insights: null } }).expect(200);
    });
  });

  describe('while the gate is off (security review 21, M1)', () => {
    it('refuses a client fully configured for insights, asked or on their own, and sends nothing', async () => {
      await allOn(a, { runs: 'on_arrival' });
      const waiting = await report(reporter, { description: 'A trolley left across the fire exit on level 3.' });
      await gate!.release();
      try {
        await withGateOff(async () => {
          const refused = (await ask(triager, waiting.id, { kind: 'triage' }).expect(409)).body;
          expect(refused).toEqual({ code: 'ai_not_offered', feature: 'insights', reason: 'not_cleared' });
          expect((await as(triager).get(`/ai/insights/incidents/${waiting.id}/suggestions`).expect(200)).body).toMatchObject({
            used: false,
            reason: 'not_offered',
          });
          expect((await bench.app.get(InsightsCheck, { strict: false }).run(new Date(), [a.id])).made).toBe(0);
          await allOn(a, { runs: 'daily' });
          expect((await bench.app.get(InsightsCheck, { strict: false }).run(new Date(), [a.id])).made).toBe(0);
          expect((await settingsOf(a)).reason).toBe('not_cleared');
          expect(calls()).toEqual([]);
        });
      } finally {
        gate = await holdGate();
      }
      const rows = await bench.owner.db.select({ id: aiSuggestions.id }).from(aiSuggestions).where(eq(aiSuggestions.incidentId, waiting.id));
      expect(rows).toEqual([]);
    }, 600_000);
  });
});
