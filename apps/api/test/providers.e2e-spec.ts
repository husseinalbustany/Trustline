import '../src/env.js';
import { randomBytes, randomUUID } from 'node:crypto';
import { and, eq, inArray } from 'drizzle-orm';
import { createDatabase } from '../src/database/client.js';
import { auditLog, emailQueue, notifications, providerReminders, providerReviews, providers, roles, tenants } from '../src/database/schema.js';
import { TenantDb } from '../src/database/tenant-db.service.js';
import { requireEnv } from '../src/env.js';
import { dayOf, shiftDay } from '../src/i18n/time-zones.js';
import { sql } from 'drizzle-orm';
import { EmailWorker } from '../src/email/email-worker.service.js';
import { ProviderCheck } from '../src/providers/provider-check.service.js';
import { yearAfter } from '../src/providers/providers.service.js';
import { testBench, type Hospital, type Staff, type TestBench } from './support/hospital.js';

type Provider = {
  id: string;
  reference: string;
  status: string;
  compliance: string;
  aocDate: string | null;
  aocExpiresOn: string | null;
  nextReviewOn: string | null;
  responsibilities: { requirement: string; responsibility: string | null }[];
  reviews: { id: string; outcome: string }[];
  standing: { aoc: string | null; review: string | null };
  revision: number;
};

/** The third-party service provider register (docs/specs/third-party-providers.md, PCI DSS 12.8). */
describe('third-party service providers', () => {
  const run = randomBytes(4).toString('hex');
  let bench: TestBench;
  const http = () => bench.http();
  let h: Hospital;
  let other: Hospital;
  let isOfficer: Staff; // quality_officer: providers.view and .manage
  let owner: Staff; // reporter, named owner of a provider
  let reviewer: Staff; // external_reviewer of a hospital: not providers.view (security review 35, decision 3)
  let unitViewer: Staff; // providers.view over one unit only
  let viewer: Staff; // providers.view for the whole organization
  let keeper: Staff; // providers.manage for the whole organization, without providers.view
  let unitKeeper: Staff; // providers.manage over one unit only
  let otherOfficer: Staff;
  let sec: Hospital; // an information-security client (PCI DSS)
  let secOfficer: Staff;
  let secReviewer: Staff; // external_reviewer of an infosec client: providers.view
  let d1: string;
  const CARD = '4111 1111 1111 1111';
  let today: string;
  const as = (who: { cookie: string }) => ({
    get: (url: string) => http().get(url).set('Cookie', who.cookie),
    post: (url: string) => http().post(url).set('Cookie', who.cookie),
    put: (url: string) => http().put(url).set('Cookie', who.cookie),
    patch: (url: string) => http().patch(url).set('Cookie', who.cookie),
  });
  const body = (extra: Record<string, unknown> = {}) => ({
    name: { en: `Card processor ${run}` },
    services: { en: 'Authorises and settles card payments.' },
    accountData: 'handles',
    ownerId: owner.id,
    ...extra,
  });
  const create = async (extra: Record<string, unknown> = {}) => (await as(isOfficer).post('/providers').send(body(extra)).expect(201)).body as Provider;
  const audits = (action: string, id: string) =>
    bench.owner.db.select({ changes: auditLog.changes, actorId: auditLog.actorId }).from(auditLog).where(and(eq(auditLog.tenantId, h.id), eq(auditLog.action, action), eq(auditLog.entityId, id)));

  beforeAll(async () => {
    bench = await testBench('tpsp', run);
    h = await bench.createHospital('main');
    other = await bench.createHospital('other');
    const [tenant] = await bench.owner.db.select({ timeZone: tenants.timeZone }).from(tenants).where(eq(tenants.id, h.id));
    today = dayOf(new Date(), tenant.timeZone);
    d1 = await bench.createUnit(h, 'department', 'D1', null);
    await bench.createRole(h, `pview_${run}`, ['providers.view']);
    await bench.createRole(h, `pmanage_${run}`, ['providers.manage']);
    isOfficer = await bench.createStaff(h, 'iso', { role: 'quality_officer', orgUnitId: null });
    owner = await bench.createStaff(h, 'owner', { role: 'reporter', orgUnitId: null });
    reviewer = await bench.createStaff(h, 'reviewer', { role: 'external_reviewer', orgUnitId: null });
    unitViewer = await bench.createStaff(h, 'unitviewer', { role: `pview_${run}`, orgUnitId: d1 });
    viewer = await bench.createStaff(h, 'viewer', { role: `pview_${run}`, orgUnitId: null });
    keeper = await bench.createStaff(h, 'keeper', { role: `pmanage_${run}`, orgUnitId: null });
    unitKeeper = await bench.createStaff(h, 'unitkeeper', { role: `pmanage_${run}`, orgUnitId: d1 });
    sec = await bench.createHospital('sec', { industryProfile: 'infosec', accreditationStandard: 'PCI_DSS_4' });
    await bench.withoutModules(sec, []);
    secOfficer = await bench.createStaff(sec, 'iso', { role: 'quality_officer', orgUnitId: null });
    secReviewer = await bench.createStaff(sec, 'reviewer', { role: 'external_reviewer', orgUnitId: null });
    otherOfficer = await bench.createStaff(other, 'iso', { role: 'quality_officer', orgUnitId: null });
    // Without the module, the register is not there (decision 1).
    await bench.withoutModules(h, ['providers']);
    await as(isOfficer).get('/providers').expect(404);
    await as(isOfficer).post('/providers').send({ name: { en: 'x' } }).expect(404);
    // With it: a plan of every module.
    await bench.withoutModules(h, []);
  }, 180_000);

  afterAll(() => bench?.close());

  it('offers any active member of staff as a provider’s owner, to those who manage providers only', async () => {
    await http().get('/people?for=provider').expect(401);
    expect((await as(owner).get('/people?for=provider').expect(403)).body).toEqual({ code: 'missing_permission', permission: 'providers.manage' });
    expect((await as(reviewer).get('/people?for=provider').expect(403)).body.permission).toBe('providers.manage');
    // providers.manage over one unit counts for nothing: not the staff list either (security review 35, L1).
    expect((await as(unitKeeper).get('/people?for=provider').expect(403)).body).toEqual({ code: 'missing_permission', permission: 'providers.manage' });
    expect((await as(unitKeeper).get('/people/filters?for=provider').expect(403)).body.permission).toBe('providers.manage');
    // For the whole organization: the list.
    expect(((await as(keeper).get('/people?for=provider').expect(200)).body as { items: { id: string }[] }).items.length).toBeGreaterThan(0);
    const found = (await as(isOfficer).get(`/people?for=provider&q=${encodeURIComponent('Person owner')}`).expect(200)).body as { items: { id: string }[] };
    expect(found.items.map((p) => p.id)).toContain(owner.id);
    // Never another client's people.
    const all = (await as(isOfficer).get('/people?for=provider').expect(200)).body as { items: { id: string }[] };
    expect(all.items.map((p) => p.id)).not.toContain(otherOfficer.id);
    await as(isOfficer).get('/people?for=supplier').expect(400);
  });

  it('gives the built-in roles their permissions: the provider register to an external reviewer of an infosec client only', async () => {
    const heldBy = async (tenantId: string) => {
      const held = await bench.owner.db
        .select({ code: roles.code, permissions: roles.permissions })
        .from(roles)
        .where(and(eq(roles.tenantId, tenantId), inArray(roles.code, ['administrator', 'quality_officer', 'external_reviewer', 'reporter'])));
      return (code: string) => held.find((r) => r.code === code)!.permissions;
    };
    for (const tenantId of [h.id, sec.id]) {
      const of = await heldBy(tenantId);
      for (const code of ['administrator', 'quality_officer']) expect(of(code)).toEqual(expect.arrayContaining(['providers.view', 'providers.manage']));
      expect(of('external_reviewer')).not.toContain('providers.manage');
      expect(of('reporter')).not.toContain('providers.view');
    }
    // Security review 35, decision 3: a hospital's surveyor does not read
    // the register; an information-security client's assessor does.
    expect((await heldBy(h.id))('external_reviewer')).not.toContain('providers.view');
    expect((await heldBy(sec.id))('external_reviewer')).toContain('providers.view');
    await as(reviewer).get('/providers').expect(403);
    await as(secReviewer).get('/providers').expect(200);
  });

  it('lets a keeper of the register read it without providers.view, and only for the whole organization (security review 35, L2)', async () => {
    const p = await create();
    await http().get(`/providers/${p.id}`).expect(401);
    expect(((await as(keeper).get('/providers').expect(200)).body.items as { id: string }[]).map((i) => i.id)).toContain(p.id);
    expect((await as(keeper).get(`/providers/${p.id}`).expect(200)).body.reference).toBe(p.reference);
    expect(((await as(viewer).get('/providers').expect(200)).body.items as { id: string }[]).map((i) => i.id)).toContain(p.id);
    // Over one unit: neither.
    expect((await as(unitKeeper).get('/providers').expect(403)).body).toEqual({ code: 'missing_permission', permission: 'providers.view' });
    await as(unitKeeper).get(`/providers/${p.id}`).expect(403);
    // Another client's keeper: 404; bad input: 400.
    await as(otherOfficer).get(`/providers/${p.id}`).expect(404);
    await as(keeper).get('/providers?status=lost').expect(400);
  });

  it('refuses a card number in a provider’s text, for an information-security client (security review 35, L3)', async () => {
    const secBody = (extra: Record<string, unknown> = {}) => ({ ...body({ ownerId: secOfficer.id }), ...extra });
    expect((await as(secOfficer).post('/providers').send(secBody({ name: { en: `Processor ${CARD}` } })).expect(400)).body).toEqual({ code: 'card_number_detected' });
    expect((await as(secOfficer).post('/providers').send(secBody({ services: { en: `Settles ${CARD}.` } })).expect(400)).body.code).toBe('card_number_detected');
    expect((await as(secOfficer).post('/providers').send(secBody({ agreementReference: CARD })).expect(400)).body.code).toBe('card_number_detected');
    expect((await as(secOfficer).get(`/providers?q=${encodeURIComponent(CARD)}`).expect(400)).body.code).toBe('card_number_detected');
    const p = (await as(secOfficer).post('/providers').send(secBody()).expect(201)).body as Provider;
    expect((await as(secOfficer).post(`/providers/${p.id}/end`).send({ endedOn: today, reason: { en: `Card ${CARD} leaked.` }, revision: p.revision }).expect(400)).body.code).toBe('card_number_detected');
    // Nothing of it was stored.
    const stored = await bench.owner.db.select({ name: providers.name }).from(providers).where(eq(providers.tenantId, sec.id));
    expect(JSON.stringify(stored)).not.toContain('4111');
  });

  it('refuses a former owner once the owner changes', async () => {
    const formerOwner = await bench.createStaff(h, 'formerowner', { role: 'reporter', orgUnitId: null });
    const newOwner = await bench.createStaff(h, 'newowner', { role: 'reporter', orgUnitId: null });
    let p = await create({ ownerId: formerOwner.id });
    await as(formerOwner).get(`/providers/${p.id}`).expect(200);
    await as(newOwner).get(`/providers/${p.id}`).expect(403);
    p = (await as(isOfficer).patch(`/providers/${p.id}`).send({ ownerId: newOwner.id, revision: p.revision }).expect(200)).body;
    expect((await as(formerOwner).get(`/providers/${p.id}`).expect(403)).body).toEqual({ code: 'missing_permission', permission: 'providers.view' });
    await as(newOwner).get(`/providers/${p.id}`).expect(200);
  });

  it('never lets the application change or delete reviews and reminders, nor delete a provider', async () => {
    const p = await create();
    const app = createDatabase(requireEnv('APP_DATABASE_URL'));
    try {
      const tenantDb = new TenantDb(app.db);
      const refused = { cause: { code: '42501' } };
      await expect(tenantDb.withTenant(h.id, (tx) => tx.update(providerReviews).set({ outcome: 'not_compliant' }).where(eq(providerReviews.providerId, p.id)))).rejects.toMatchObject(refused);
      await expect(tenantDb.withTenant(h.id, (tx) => tx.delete(providerReviews).where(eq(providerReviews.providerId, p.id)))).rejects.toMatchObject(refused);
      await expect(tenantDb.withTenant(h.id, (tx) => tx.update(providerReminders).set({ about: today }).where(eq(providerReminders.providerId, p.id)))).rejects.toMatchObject(refused);
      await expect(tenantDb.withTenant(h.id, (tx) => tx.delete(providerReminders).where(eq(providerReminders.providerId, p.id)))).rejects.toMatchObject(refused);
      await expect(tenantDb.withTenant(h.id, (tx) => tx.delete(providers).where(eq(providers.id, p.id)))).rejects.toMatchObject(refused);
    } finally {
      await app.pool.end();
    }
  });

  it('refuses without a session, without the permission for the whole organization, another client’s, and bad input', async () => {
    const p = await create();
    await http().get('/providers').expect(401);
    await http().post('/providers').send(body()).expect(401);
    expect((await as(owner).get('/providers').expect(403)).body).toEqual({ code: 'missing_permission', permission: 'providers.view' });
    // Over one unit only: not the register, which is the organization's.
    await as(unitViewer).get('/providers').expect(403);
    await as(unitViewer).get(`/providers/${p.id}`).expect(403);
    // Its owner reads it, and nothing else of the register.
    await as(owner).get(`/providers/${p.id}`).expect(200);
    expect((await as(owner).patch(`/providers/${p.id}`).send({ accountData: 'could_affect', revision: p.revision }).expect(403)).body.permission).toBe('providers.manage');
    // A hospital's external reviewer: not the register (security review 35, decision 3).
    expect((await as(reviewer).post('/providers').send(body()).expect(403)).body.code).toMatch(/missing_permission|read_only_access/);
    await as(reviewer).get(`/providers/${p.id}`).expect(403);
    // Reading is not keeping.
    expect((await as(viewer).post('/providers').send(body()).expect(403)).body.permission).toBe('providers.manage');
    expect((await as(secReviewer).post('/providers').send({ ...body(), ownerId: secOfficer.id }).expect(403)).body.code).toMatch(/missing_permission|read_only_access/);
    // Another client's: 404 on every route.
    await as(otherOfficer).get(`/providers/${p.id}`).expect(404);
    await as(otherOfficer).patch(`/providers/${p.id}`).send({ revision: p.revision, accountData: 'could_affect' }).expect(404);
    await as(otherOfficer).put(`/providers/${p.id}/responsibilities`).send({ lines: [], revision: p.revision }).expect(404);
    await as(otherOfficer).post(`/providers/${p.id}/reviews`).send({ reviewedOn: today, outcome: 'compliant', revision: p.revision }).expect(404);
    await as(otherOfficer).post(`/providers/${p.id}/end`).send({ endedOn: today, reason: { en: 'x' }, revision: p.revision }).expect(404);
    expect((await as(otherOfficer).get('/providers').expect(200)).body.items.map((i: { id: string }) => i.id)).not.toContain(p.id);
    await as(isOfficer).get(`/providers/${randomUUID()}`).expect(404);
    await as(isOfficer).get('/providers/not-a-uuid').expect(404);
    // Bad input.
    await as(isOfficer).post('/providers').send({ ...body(), extra: 1 }).expect(400);
    await as(isOfficer).post('/providers').send({ ...body(), accountData: 'maybe' }).expect(400);
    await as(isOfficer).post('/providers').send({ ...body(), name: { en: '' } }).expect(400);
    expect((await as(isOfficer).post('/providers').send({ ...body(), name: { de: 'Karten' } }).expect(400)).body).toBeDefined();
    expect((await as(isOfficer).post('/providers').send(body({ ownerId: otherOfficer.id })).expect(400)).body.code).toBe('unknown_owner');
    expect((await as(isOfficer).post('/providers').send(body({ aocDate: '2026-01-01' })).expect(400)).body.code).toBe('aoc_without_attestation');
    expect((await as(isOfficer).post('/providers').send(body({ compliance: 'aoc', aocDate: '2026-06-01', aocExpiresOn: '2026-05-01' })).expect(400)).body.code).toBe('aoc_expires_before');
    await as(isOfficer).get('/providers?status=lost').expect(400);
  });

  it('keeps the register: added, changed, its matrix, a review, ended; each audited', async () => {
    let p = await create({ compliance: 'aoc', aocDate: '2026-03-01' });
    expect(p.reference).toMatch(/^TPP-\d{4}-\d{5}$/);
    expect(p).toMatchObject({ status: 'onboarding', compliance: 'aoc', aocDate: '2026-03-01', aocExpiresOn: '2027-03-01', nextReviewOn: null });
    expect(p.responsibilities).toHaveLength(12);
    const [created] = await audits('provider_created', p.id);
    expect(created).toMatchObject({ actorId: isOfficer.id, changes: { reference: p.reference, status: 'onboarding', accountData: 'handles', compliance: 'aoc' } });
    expect(JSON.stringify(created.changes)).not.toContain('Card processor');

    // Made active: its first review a year on.
    p = (await as(isOfficer).patch(`/providers/${p.id}`).send({ status: 'active', writtenAcknowledgement: true, agreementSignedOn: '2026-02-01', agreementReference: `MSA-${run}`, revision: p.revision }).expect(200)).body;
    expect(p).toMatchObject({ status: 'active', nextReviewOn: yearAfter(today) });
    const [updated] = await audits('provider_updated', p.id);
    expect((updated.changes as { changed: string[] }).changed).toEqual(['agreementReference', 'agreementSignedOn', 'nextReviewOn', 'status', 'writtenAcknowledgement']);
    expect(JSON.stringify(updated.changes)).not.toContain(`MSA-${run}`);
    expect((await as(isOfficer).patch(`/providers/${p.id}`).send({ status: 'onboarding', revision: p.revision }).expect(409)).body.code).toBe('already_active');
    expect((await as(isOfficer).patch(`/providers/${p.id}`).send({ accountData: 'could_affect', revision: p.revision - 1 }).expect(409)).body.code).toBe('stale_provider');
    // Leaving `aoc` clears its dates.
    const cleared = (await as(isOfficer).patch(`/providers/${p.id}`).send({ compliance: 'in_client_assessment', revision: p.revision }).expect(200)).body as Provider;
    expect(cleared).toMatchObject({ compliance: 'in_client_assessment', aocDate: null, aocExpiresOn: null });
    p = cleared;

    // The responsibility matrix, replaced whole.
    await as(isOfficer).put(`/providers/${p.id}/responsibilities`).send({ lines: [{ requirement: '13', responsibility: 'provider' }], revision: p.revision }).expect(400);
    expect(
      (await as(isOfficer).put(`/providers/${p.id}/responsibilities`).send({ lines: [{ requirement: '3', responsibility: 'provider' }, { requirement: '3', responsibility: 'shared' }], revision: p.revision }).expect(400)).body.code,
    ).toBe('duplicate_requirement');
    p = (
      await as(isOfficer)
        .put(`/providers/${p.id}/responsibilities`)
        .send({ lines: [{ requirement: '3', responsibility: 'provider', note: { en: 'Card data at rest in their vault.' } }, { requirement: '12', responsibility: 'shared' }], revision: p.revision })
        .expect(200)
    ).body;
    expect(p.responsibilities.find((l) => l.requirement === '3')!.responsibility).toBe('provider');
    expect(p.responsibilities.find((l) => l.requirement === '1')!.responsibility).toBeNull();
    expect((await audits('provider_responsibilities_set', p.id))[0].changes).toEqual({ responsibilities: ['3: provider', '12: shared'] });

    // A review with a new AOC: the next review a year after it.
    expect((await as(isOfficer).post(`/providers/${p.id}/reviews`).send({ reviewedOn: shiftDay(today, 1), outcome: 'compliant', revision: p.revision }).expect(400)).body.code).toBe('review_in_future');
    const reviewedOn = shiftDay(today, -2);
    p = (await as(isOfficer).post(`/providers/${p.id}/reviews`).send({ reviewedOn, outcome: 'compliant', aocDate: shiftDay(today, -10), note: { en: 'AOC seen.' }, revision: p.revision }).expect(201)).body;
    expect(p).toMatchObject({ compliance: 'aoc', aocDate: shiftDay(today, -10), aocExpiresOn: yearAfter(shiftDay(today, -10)), nextReviewOn: yearAfter(reviewedOn) });
    expect(p.reviews).toHaveLength(1);
    expect((await audits('provider_reviewed', p.id))[0].changes).toMatchObject({ reviewedOn, outcome: 'compliant', nextReviewOn: yearAfter(reviewedOn) });
    // Reviews are never changed nor providers deleted by the application, in the database too.
    const app = createDatabase(requireEnv('APP_DATABASE_URL'));
    try {
      const tenantDb = new TenantDb(app.db);
      await expect(tenantDb.withTenant(h.id, (tx) => tx.update(providerReviews).set({ outcome: 'not_compliant' }).where(eq(providerReviews.providerId, p.id)))).rejects.toMatchObject({ cause: { code: '42501' } });
      await expect(tenantDb.withTenant(h.id, (tx) => tx.delete(providers).where(eq(providers.id, p.id)))).rejects.toMatchObject({ cause: { code: '42501' } });
      // Under another client's setting, nothing of it is seen.
      expect(await tenantDb.withTenant(other.id, (tx) => tx.select().from(providers).where(eq(providers.id, p.id)))).toEqual([]);
    } finally {
      await app.pool.end();
    }

    // Ended: changed no more.
    p = (await as(isOfficer).post(`/providers/${p.id}/end`).send({ endedOn: today, reason: { en: 'Contract ended.' }, revision: p.revision }).expect(200)).body;
    expect(p.status).toBe('ended');
    expect(p.standing).toEqual({ aoc: null, review: null });
    expect((await as(isOfficer).patch(`/providers/${p.id}`).send({ accountData: 'could_affect', revision: p.revision }).expect(409)).body.code).toBe('provider_ended');
    expect((await audits('provider_ended', p.id))[0].changes).toEqual({ endedOn: today });
    // Listed by status and found by name.
    const ended = (await as(viewer).get(`/providers?status=ended&q=${encodeURIComponent(`processor ${run}`)}`).expect(200)).body.items as { id: string }[];
    expect(ended.map((i) => i.id)).toContain(p.id);
  });

  it('reminds once per provider and date: coming up in the digest, lapsed by email at once; none for an ended one', async () => {
    const check = bench.app.get(ProviderCheck, { strict: false });
    const expiring = await create({ status: 'active', compliance: 'aoc', aocDate: shiftDay(today, -350), aocExpiresOn: shiftDay(today, 10), nextReviewOn: shiftDay(today, 200) });
    const expired = await create({ status: 'active', compliance: 'aoc', aocDate: shiftDay(today, -400), aocExpiresOn: shiftDay(today, -1), nextReviewOn: shiftDay(today, 200) });
    const reviewDue = await create({ status: 'active', nextReviewOn: shiftDay(today, 20) });
    const reviewLate = await create({ status: 'active', nextReviewOn: shiftDay(today, -1) });
    let gone = await create({ status: 'active', nextReviewOn: shiftDay(today, -5) });
    gone = (await as(isOfficer).post(`/providers/${gone.id}/end`).send({ endedOn: today, reason: { en: 'Replaced.' }, revision: gone.revision }).expect(200)).body;

    await check.run(new Date(), [h.id]);
    const told = await bench.owner.db.select({ userId: notifications.userId, kind: notifications.kind, data: notifications.data }).from(notifications).where(eq(notifications.tenantId, h.id));
    const about = (id: string) => told.filter((n) => (n.data as { providerId?: string }).providerId === id);
    expect(about(expiring.id).map((n) => n.kind)).toEqual(expect.arrayContaining(['provider_aoc_expiring']));
    expect(about(expired.id).map((n) => n.kind)).toContain('provider_aoc_expired');
    expect(about(reviewDue.id).map((n) => n.kind)).toContain('provider_review_due');
    expect(about(reviewLate.id).map((n) => n.kind)).toContain('provider_review_overdue');
    expect(about(gone.id)).toEqual([]);
    // To the owner and those who manage providers; never the external reviewer.
    expect(new Set(about(expired.id).map((n) => n.userId))).toEqual(new Set([owner.id, isOfficer.id, h.adminId, keeper.id]));
    // Never someone holding providers.manage over one unit only.
    expect(told.some((n) => n.userId === unitKeeper.id)).toBe(false);
    expect(told.some((n) => n.userId === reviewer.id)).toBe(false);
    expect(about(expired.id)[0].data).toMatchObject({ reference: expired.reference, day: shiftDay(today, -1) });
    // Lapsed by email at once; coming up not.
    const mails = await bench.owner.db
      .select({ kind: notifications.kind })
      .from(emailQueue)
      .innerJoin(notifications, eq(notifications.id, emailQueue.notificationId))
      .where(eq(emailQueue.tenantId, h.id));
    const kinds = new Set(mails.map((m) => m.kind as string));
    expect(kinds.has('provider_aoc_expired')).toBe(true);
    expect(kinds.has('provider_review_overdue')).toBe(true);
    expect(kinds.has('provider_aoc_expiring')).toBe(false);
    expect(kinds.has('provider_review_due')).toBe(false);
    // Once: a second run tells nobody again.
    expect((await check.run(new Date(), [h.id])).notified).toBe(0);
    // Not for another client.
    expect(await bench.owner.db.select().from(notifications).where(and(eq(notifications.tenantId, other.id), eq(notifications.kind, 'provider_aoc_expired')))).toEqual([]);

    // Sent: the lapsed at once, to the owner; the coming-up in the owner's morning digest.
    const worker = bench.app.get(EmailWorker, { strict: false });
    const hour = worker.digestHour;
    worker.digestHour = 0;
    try {
      await worker.run(new Date(), [h.id]);
    } finally {
      worker.digestHour = hour;
    }
    const sent = async (category: string) =>
      (
        await bench.owner.db.execute<{ subject: string; text_body: string }>(sql`
          select o.subject, o.text_body from email_outbox o join email_queue q on q.id = o.queue_id
          where o.tenant_id = ${h.id} and q.user_id = ${owner.id} and q.category = ${category}`)
      ).rows;
    const immediate = await sent('immediate');
    expect(immediate.map((m) => m.subject)).toEqual(
      expect.arrayContaining([`Provider ${expired.reference}: its Attestation of Compliance has expired`, `Provider ${reviewLate.reference}: yearly review overdue`]),
    );
    expect(immediate.find((m) => m.subject.includes(expired.reference))!.text_body).toContain(`/en/providers/${expired.id}`);
    const [digest] = await sent('daily_digest');
    expect(digest.text_body).toContain('Providers whose AOC expires or whose yearly review is due within 30 days, or has passed: 4');
    for (const p of [expiring, expired, reviewDue, reviewLate]) expect(digest.text_body).toContain(p.reference);
    expect(digest.text_body).not.toContain(gone.reference);
    // References only, never a name.
    expect(digest.text_body).not.toContain(`Card processor ${run}`);
  }, 120_000);

  it('reminds nobody who has lost providers.manage for the whole organization, been disabled, or holds it over a unit only (security review 35, L3)', async () => {
    const check = bench.app.get(ProviderCheck, { strict: false });
    const demoted = await bench.createStaff(h, 'demoted', { role: 'quality_officer', orgUnitId: null });
    const disabled = await bench.createStaff(h, 'disabled', { role: 'quality_officer', orgUnitId: null });
    const narrowed = await bench.createStaff(h, 'narrowed', { role: `pmanage_${run}`, orgUnitId: null });
    const lapsed = () => create({ status: 'active', compliance: 'aoc', aocDate: shiftDay(today, -400), aocExpiresOn: shiftDay(today, -1), nextReviewOn: shiftDay(today, 200) });
    const toldOf = async (id: string) =>
      (await bench.owner.db.select({ userId: notifications.userId, data: notifications.data }).from(notifications).where(and(eq(notifications.tenantId, h.id), eq(notifications.kind, 'provider_aoc_expired'))))
        .filter((n) => (n.data as { providerId?: string }).providerId === id)
        .map((n) => n.userId);
    // While they hold it: reminded.
    const first = await lapsed();
    await check.run(new Date(), [h.id]);
    expect(await toldOf(first.id)).toEqual(expect.arrayContaining([demoted.id, disabled.id, narrowed.id]));
    // Then: one demoted, one disabled, one's grant narrowed to a unit.
    await http().put(`/users/${demoted.id}/roles`).set('Cookie', h.cookie).send({ roles: [{ roleId: h.roles.reporter, orgUnitId: null }] }).expect(200);
    await http().patch(`/users/${disabled.id}`).set('Cookie', h.cookie).send({ status: 'disabled' }).expect(200);
    await http().put(`/users/${narrowed.id}/roles`).set('Cookie', h.cookie).send({ roles: [{ roleId: h.roles[`pmanage_${run}`], orgUnitId: d1 }] }).expect(200);
    const second = await lapsed();
    await check.run(new Date(), [h.id]);
    const told = await toldOf(second.id);
    expect(told).toEqual(expect.arrayContaining([owner.id, isOfficer.id, keeper.id]));
    for (const gone of [demoted, disabled, narrowed, unitKeeper]) expect(told).not.toContain(gone.id);
  }, 120_000);
});
