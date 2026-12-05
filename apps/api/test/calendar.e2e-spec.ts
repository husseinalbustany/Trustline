import '../src/env.js';
import { randomBytes } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { tenants, users } from '../src/database/schema.js';
import { dayOf, shiftDay } from '../src/i18n/time-zones.js';
import { testBench, type Hospital, type Staff, type TestBench } from './support/hospital.js';

type Item = { kind: string; id: string; date: string; title: string; reference?: string; state: string; mine: boolean; path: string };
type Answer = { from: string; to: string; today: string; items: Item[]; truncated: boolean };

/** The calendar (contracts/calendar-contract.md): GET /calendar. */
describe('Calendar', () => {
  const run = randomBytes(4).toString('hex');
  let bench: TestBench;
  const http = () => bench.http();
  let h: Hospital;
  let other: Hospital;
  let officer: Staff;
  let secondOfficer: Staff;
  let reviewer: Staff;
  let reporter: Staff;
  let otherOfficer: Staff;
  let today: string;
  let unit: string;
  const as = (who: { cookie: string }) => ({
    get: (url: string) => http().get(url).set('Cookie', who.cookie),
    post: (url: string) => http().post(url).set('Cookie', who.cookie),
  });
  const range = () => `from=${shiftDay(today, -20)}&to=${shiftDay(today, 40)}`;
  const calendar = async (who: Staff, extra = '') => (await as(who).get(`/calendar?${range()}${extra}`).expect(200)).body as Answer;
  const ids = (a: Answer, kind?: string) => a.items.filter((i) => !kind || i.kind === kind).map((i) => i.id);

  let providerId: string;
  let cryptoId: string;
  let actionId: string;
  let checkId: string;
  let riskId: string;

  beforeAll(async () => {
    bench = await testBench('calendar', run);
    const infosec = { industryProfile: 'infosec', accreditationStandard: 'PCI_DSS_4' };
    h = await bench.createHospital('main', infosec);
    other = await bench.createHospital('other', infosec);
    unit = await bench.createUnit(h, 'department', 'D1', null);
    officer = await bench.createStaff(h, 'officer', { role: 'quality_officer', orgUnitId: null });
    secondOfficer = await bench.createStaff(h, 'officer2', { role: 'quality_officer', orgUnitId: null });
    reviewer = await bench.createStaff(h, 'reviewer', { role: 'external_reviewer', orgUnitId: null });
    reporter = await bench.createStaff(h, 'reporter', { role: 'reporter', orgUnitId: null });
    otherOfficer = await bench.createStaff(other, 'officer', { role: 'quality_officer', orgUnitId: null });
    const [tenant] = await bench.owner.db.select({ timeZone: tenants.timeZone }).from(tenants).where(eq(tenants.id, h.id));
    today = dayOf(new Date(), tenant.timeZone);

    // A provider owned by the second officer whose AoC ran out three days ago: overdue.
    providerId = (
      await as(officer)
        .post('/providers')
        .send({ name: { en: `Card processor ${run}` }, services: { en: 'Settles card payments.' }, accountData: 'handles', ownerId: secondOfficer.id, compliance: 'aoc', aocDate: shiftDay(today, -200), aocExpiresOn: shiftDay(today, -3) })
        .expect(201)
    ).body.id;
    cryptoId = (
      await as(officer)
        .post('/inventory/crypto')
        .send({ name: { en: `Gateway certificate ${run}` }, kind: 'certificate', algorithm: 'RSA-2048', issuer: 'Example Test CA', ownerId: officer.id, endsOn: shiftDay(today, 10) })
        .expect(201)
    ).body.id;
    actionId = (await as(officer).post('/actions').send({ title: { en: `Rotate keys ${run}` }, ownerId: officer.id, orgUnitId: unit, dueOn: shiftDay(today, 5), strength: 'intermediate' }).expect(201)).body.id;
    checkId = (
      await as(officer)
        .post('/compliance/checks')
        .send({ title: { en: `Scope confirmation ${run}` }, requirements: ['12.5.2'], frequencyMonths: 6, performerId: officer.id, reviewerId: secondOfficer.id, firstDueOn: shiftDay(today, 7) })
        .expect(201)
    ).body.id;
  });

  afterAll(() => bench?.close());

  it('is for signed-in staff only', async () => {
    await http().get(`/calendar?${range()}`).expect(401);
    // An external reviewer's account (as in the PCI evidence test: made one directly, then put back).
    await bench.owner.db
      .update(users)
      .set({ kind: 'external_reviewer', accessFrom: shiftDay(today, -1), accessUntil: shiftDay(today, 7) })
      .where(eq(users.id, reviewer.id));
    try {
      expect((await as(reviewer).get(`/calendar?${range()}`).expect(403)).body.code).toBe('staff_only');
    } finally {
      await bench.owner.db.update(users).set({ kind: 'staff', accessFrom: null, accessUntil: null }).where(eq(users.id, reviewer.id));
    }
  });

  it('refuses a bad range, an unknown kind or an unknown field', async () => {
    await as(officer).get('/calendar').expect(400);
    await as(officer).get(`/calendar?from=${today}&to=${shiftDay(today, -1)}`).expect(400);
    await as(officer).get(`/calendar?from=not-a-day&to=${today}`).expect(400);
    expect((await as(officer).get(`/calendar?from=${today}&to=${shiftDay(today, 63)}`).expect(400)).body.code).toBe('range_too_long');
    await as(officer).get(`/calendar?from=${today}&to=${shiftDay(today, 62)}`).expect(200);
    await as(officer).get(`/calendar?${range()}&types=action,birthday`).expect(400);
    await as(officer).get(`/calendar?${range()}&scope=everyone`).expect(400);
    await as(officer).get(`/calendar?${range()}&colour=red`).expect(400);
    // A year a calendar never asks for (security review 44, C1).
    await as(officer).get('/calendar?from=0000-01-01&to=0000-01-31').expect(400);
    await as(officer).get('/calendar?from=2201-01-01&to=2201-01-31').expect(400);
  });

  it('answers the contract shape, sorted by date, and marks past dates overdue', async () => {
    const a = await calendar(officer, '&scope=all');
    expect(a).toMatchObject({ from: shiftDay(today, -20), to: shiftDay(today, 40), today, truncated: false });
    expect(ids(a, 'provider_aoc')).toEqual([providerId]);
    expect(a.items.find((i) => i.kind === 'provider_aoc')).toMatchObject({ date: shiftDay(today, -3), state: 'overdue', mine: false, path: `/providers/${providerId}`, title: `Card processor ${run}` });
    expect(a.items.find((i) => i.id === cryptoId)).toMatchObject({ kind: 'inventory_expiry', date: shiftDay(today, 10), state: 'due', mine: true });
    expect(a.items.find((i) => i.id === actionId)).toMatchObject({ kind: 'action', date: shiftDay(today, 5), state: 'due', mine: true, path: `/actions/${actionId}` });
    expect(a.items.find((i) => i.kind === 'control_check')).toMatchObject({ date: shiftDay(today, 7), state: 'due', mine: true, path: `/compliance/checks/${checkId}` });
    const dates = a.items.map((i) => i.date);
    expect(dates).toEqual([...dates].sort());
    // A range that leaves a date out leaves its item out.
    const later = (await as(officer).get(`/calendar?from=${shiftDay(today, 6)}&to=${shiftDay(today, 30)}&scope=all`).expect(200)).body as Answer;
    expect(later.items.map((i) => i.kind).sort()).toEqual(['control_check', 'inventory_expiry']);
  });

  it('narrows to what the caller has a part in with mine, the default', async () => {
    const mine = await calendar(officer);
    expect(ids(mine)).not.toContain(providerId);
    expect(ids(mine)).toEqual(expect.arrayContaining([cryptoId, actionId]));
    expect(mine.items.every((i) => i.mine)).toBe(true);
    const theirs = await calendar(secondOfficer);
    expect(ids(theirs)).toEqual([providerId]);
    expect(theirs.items[0].mine).toBe(true);
  });

  it('filters by kind', async () => {
    const a = await calendar(officer, '&scope=all&types=action,provider_aoc');
    expect(a.items.map((i) => i.kind).sort()).toEqual(['action', 'provider_aoc']);
  });

  it("shows nothing of a module the reader may not read", async () => {
    const a = await calendar(reporter, '&scope=all');
    expect(ids(a)).not.toContain(providerId);
    expect(ids(a)).not.toContain(cryptoId);
    expect(ids(a)).not.toContain(actionId);
    expect(a.items.filter((i) => i.kind === 'control_check')).toEqual([]);
  });

  it("never shows another hospital's dates", async () => {
    const a = await calendar(otherOfficer, '&scope=all');
    for (const id of [providerId, cryptoId, actionId]) expect(ids(a)).not.toContain(id);
    expect(a.items).toEqual([]);
  });

  it("shows a risk's review to its readers, and its owner's as theirs; nothing to a reader without the right", async () => {
    const settings = (await as(officer).get('/risks/settings').expect(200)).body as { categories: { id: string }[] };
    const risk = (
      await as(officer)
        .post('/risks')
        .send({
          orgUnitId: unit,
          categoryId: settings.categories[0].id,
          title: { en: `Keys kept in a shared folder ${run}` },
          cause: { en: 'A shared folder.' },
          event: { en: 'A key is copied.' },
          consequence: { en: 'Card data is read.' },
          ownerId: secondOfficer.id,
          inherent: { likelihood: 4, impact: 4 },
          current: { likelihood: 4, impact: 4 },
          target: { likelihood: 1, impact: 3 },
        })
        .expect(201)
    ).body as { id: string; revision: number };
    riskId = risk.id;
    const page = (await as(officer).get(`/risks/${risk.id}`).expect(200)).body as { status: string; nextReviewOn: string };
    expect(page.status).toBe('open');
    const all = (await calendar(officer, '&scope=all')).items.filter((i) => i.kind === 'risk_review');
    expect(all).toEqual([expect.objectContaining({ id: risk.id, date: page.nextReviewOn, state: 'due', mine: false, path: `/risks/${risk.id}` })]);
    expect((await calendar(officer)).items.filter((i) => i.kind === 'risk_review')).toEqual([]);
    expect((await calendar(secondOfficer)).items.filter((i) => i.kind === 'risk_review')).toEqual([expect.objectContaining({ id: risk.id, mine: true })]);
    expect((await calendar(reporter, '&scope=all')).items.filter((i) => i.kind === 'risk_review')).toEqual([]);
    // An action of the risk, the second officer's, for the test without the actions module.
    await as(officer)
      .post(`/risks/${risk.id}/actions`)
      .send({ revision: risk.revision, title: { en: `Move the keys ${run}` }, ownerId: secondOfficer.id, dueOn: shiftDay(today, 12), strength: 'stronger' })
      .expect(201);
  });

  it("shows the caller's own training due, never another person's", async () => {
    const course = (
      await as(officer)
        .post('/training/courses')
        .send({ code: `SEC-${run.toUpperCase()}`, name: { en: `Secure handling ${run}` }, delivery: 'classroom', ownerId: officer.id, ownerUnitId: null, durationMinutes: 60, renewalMonths: 12, locales: ['en'] })
        .expect(201)
    ).body;
    const draft = (await http().put(`/training/courses/${course.id}/versions/draft`).set('Cookie', officer.cookie).send({ content: [{ heading: null, text: { en: 'Keys.' } }], revision: course.revision }).expect(200)).body;
    await as(officer).post(`/training/courses/${course.id}/versions/draft/publish`).send({ retrainingNeeded: false, password: `hospital-pass-${run}`, revision: draft.revision }).expect(200);
    await as(officer).post('/training/assignments').send({ courseId: course.id, userIds: [reporter.id], dueOn: shiftDay(today, 14), reason: 'New starter' }).expect(201);
    const theirs = (await calendar(reporter)).items.filter((i) => i.kind === 'training_due');
    expect(theirs).toEqual([expect.objectContaining({ date: shiftDay(today, 14), state: 'due', mine: true, path: `/training/courses/${course.id}`, title: `Secure handling ${run}` })]);
    expect((await calendar(reporter, '&scope=all')).items.filter((i) => i.kind === 'training_due')).toEqual(theirs);
    // The officer manages training, and still sees only their own.
    expect((await calendar(officer, '&scope=all')).items.filter((i) => i.kind === 'training_due')).toEqual([]);
  });

  it('shows no key or certificate to its owner without the inventory right', async () => {
    const owned = (
      await as(officer)
        .post('/inventory/crypto')
        .send({ name: { en: `Reporter's certificate ${run}` }, kind: 'certificate', algorithm: 'RSA-2048', issuer: 'Example Test CA', ownerId: reporter.id, endsOn: shiftDay(today, 11) })
        .expect(201)
    ).body as { id: string };
    expect(ids(await calendar(officer, '&scope=all'))).toContain(owned.id);
    for (const scope of ['', '&scope=all']) expect((await calendar(reporter, scope)).items.filter((i) => i.kind === 'inventory_expiry')).toEqual([]);
  });

  it("leaves out a module the client doesn't subscribe to", async () => {
    await bench.withoutModules(h, ['providers', 'inventory']);
    const a = await calendar(officer, '&scope=all');
    expect(a.items.filter((i) => ['provider_review', 'provider_aoc', 'inventory_expiry'].includes(i.kind))).toEqual([]);
    expect(ids(a)).toContain(actionId);
  });

  it("shows only the caller's own actions without the actions module, as the tracker does", async () => {
    const title = `Move the keys ${run}`;
    const theirs = (a: Answer) => a.items.filter((i) => i.kind === 'action' && i.title === title);
    // With the module, the risk's reader sees its action in all.
    expect(theirs(await calendar(officer, '&scope=all'))).toHaveLength(1);
    await bench.withoutModules(h, ['actions']);
    expect(theirs(await calendar(officer, '&scope=all'))).toEqual([]);
    // Exactly what the tracker's own "mine" list shows them.
    for (const who of [officer, secondOfficer]) {
      const tracker = (await as(who).get('/actions?view=mine').expect(200)).body as { items: { id: string }[] };
      const shown = (await calendar(who, '&scope=all')).items.filter((i) => i.kind === 'action').map((i) => i.id);
      expect(shown.every((id) => tracker.items.some((t) => t.id === id))).toBe(true);
      expect(tracker.items.some((t) => t.id === actionId)).toBe(shown.includes(actionId));
    }
    for (const scope of ['', '&scope=all']) expect(theirs(await calendar(secondOfficer, scope))).toEqual([expect.objectContaining({ mine: true })]);
    // And the risk's review stays, the risks module being on.
    expect(ids(await calendar(officer, '&scope=all'))).toContain(riskId);
  });
});
