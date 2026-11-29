import '../src/env.js';
import { randomBytes, randomUUID } from 'node:crypto';
import { testBench, type Hospital, type Staff, type TestBench } from './support/hospital.js';

/**
 * Risk management, step 10 (docs/specs/risk-management.md, "Assessments
 * that feed the register"): an area assessment from its form, its rows
 * rated, the rows at or above the threshold raised or linked before it is
 * completed, and its approval by another person.
 */
describe('risk management: assessments', () => {
  const run = randomBytes(4).toString('hex');
  let bench: TestBench;
  const http = () => bench.http();
  let h: Hospital;
  let other: Hospital;
  let d1: string;
  let quality: Staff;
  let d1Manager: Staff;
  let reporter: Staff;
  let otherQuality: Staff;
  let forms: { id: string; code: string; kind: string; hazards: { key: string }[] }[];
  let categories: Record<string, string>;

  const as = (who: { cookie: string }) => ({
    get: (url: string) => http().get(url).set('Cookie', who.cookie),
    post: (url: string) => http().post(url).set('Cookie', who.cookie),
    patch: (url: string) => http().patch(url).set('Cookie', who.cookie),
  });

  beforeAll(async () => {
    bench = await testBench('ras', run);
    h = await bench.createHospital('main');
    other = await bench.createHospital('other');
    const facility = await bench.createUnit(h, 'facility', 'F', null);
    d1 = await bench.createUnit(h, 'department', 'D1', facility);
    quality = await bench.createStaff(h, 'quality', { role: 'quality_officer', orgUnitId: null });
    d1Manager = await bench.createStaff(h, 'd1manager', { role: 'department_manager', orgUnitId: d1 });
    reporter = await bench.createStaff(h, 'reporter', { role: 'reporter', orgUnitId: d1 });
    otherQuality = await bench.createStaff(other, 'otherquality', { role: 'quality_officer', orgUnitId: null });
    forms = (await as(quality).get('/risks/assessments/forms').expect(200)).body.items;
    categories = Object.fromEntries((await as(quality).get('/risks/settings').expect(200)).body.categories.map((c: { code: string; id: string }) => [c.code, c.id]));
  }, 120_000);

  afterAll(() => bench.close());

  it('answers 401 without a session, 403 without the right, 400 for what it does not take, 404 for another client’s', async () => {
    await http().get('/risks/assessments').expect(401);
    await http().post('/risks/assessments').send({}).expect(401);
    const area = forms.find((f) => f.code === 'area_assessment')!;
    await as(reporter).post('/risks/assessments').send({ formId: area.id, orgUnitId: d1, subject: { en: 'Store room' } }).expect(403);
    await as(quality).post('/risks/assessments').send({ formId: area.id, orgUnitId: d1 }).expect(400);
    expect((await as(quality).post('/risks/assessments').send({ formId: randomUUID(), orgUnitId: d1, subject: { en: 'x' } }).expect(400)).body.code).toBe('unknown_form');
    const made = (await as(quality).post('/risks/assessments').send({ formId: area.id, orgUnitId: d1, subject: { en: `Store room ${run}` } }).expect(201)).body;
    await as(otherQuality).get(`/risks/assessments/${made.id}`).expect(404);
    await as(reporter).get(`/risks/assessments/${made.id}`).expect(404);
  });

  it('starts from the form’s hazards, carries the rows at the threshold before it is completed, and is approved by another person', async () => {
    const area = forms.find((f) => f.code === 'area_assessment')!;
    expect(forms.map((f) => f.code).sort()).toEqual(['area_assessment', 'hira']);
    let a = (await as(d1Manager).post('/risks/assessments').send({ formId: area.id, orgUnitId: d1, subject: { en: `Ward store ${run}` } }).expect(201)).body;
    expect(a).toMatchObject({ status: 'draft', kind: 'area', assessorId: d1Manager.id, reference: expect.stringMatching(/^RAS-\d{4}-\d{5}$/) });
    expect(a.rows).toHaveLength(area.hazards.length);
    expect((await as(d1Manager).post(`/risks/assessments/${a.id}/complete`).send({ revision: a.revision }).expect(409)).body.code).toBe('rows_not_answered');
    for (const row of a.rows.slice(1)) {
      a = (await as(d1Manager).patch(`/risks/assessments/${a.id}/rows/${row.id}`).send({ revision: a.revision, answer: 'not_present' }).expect(200)).body;
    }
    const first = a.rows[0];
    a = (await as(d1Manager).patch(`/risks/assessments/${a.id}/rows/${first.id}`).send({ revision: a.revision, answer: 'risk', rating: { likelihood: 3, impact: 4 } }).expect(200)).body;
    expect(a.rows[0]).toMatchObject({ band: 'high', score: 12 });
    const refused = await as(d1Manager).post(`/risks/assessments/${a.id}/complete`).send({ revision: a.revision }).expect(409);
    expect(refused.body).toEqual({ code: 'rows_not_carried', rowIds: [first.id] });
    a = (await as(d1Manager)
      .post(`/risks/assessments/${a.id}/rows/${first.id}/raise`)
      .send({ revision: a.revision, title: { en: `Floor stays wet ${run}` }, categoryId: categories.people_safety, ownerId: d1Manager.id })
      .expect(200)).body;
    expect(a.rows[0]).toMatchObject({ carried: 'raised', risk: { status: 'proposed' } });
    const raised = (await as(quality).get(`/risks/${a.rows[0].riskId}`).expect(200)).body;
    expect(raised).toMatchObject({ status: 'proposed', source: 'assessment', orgUnitId: d1 });
    a = (await as(d1Manager).post(`/risks/assessments/${a.id}/complete`).send({ revision: a.revision }).expect(200)).body;
    expect(a.status).toBe('completed');
    // The rows are kept as completed, in the database too.
    await as(d1Manager).patch(`/risks/assessments/${a.id}/rows/${first.id}`).send({ revision: a.revision, answer: 'controlled' }).expect(409);
    expect((await as(d1Manager).post(`/risks/assessments/${a.id}/approve`).send({ revision: a.revision }).expect(403)).body.code).toBe('same_person');
    a = (await as(quality).post(`/risks/assessments/${a.id}/approve`).send({ revision: a.revision }).expect(200)).body;
    expect(a).toMatchObject({ status: 'approved', approvedBy: quality.id, reviewDueOn: expect.any(String) });
    // The risk's page names the assessment behind it, to those who read it.
    const page = (await as(quality).get(`/risks/${a.rows[0].riskId}`).expect(200)).body;
    expect(page.assessments).toEqual([expect.objectContaining({ id: a.id, reference: a.reference, status: 'approved' })]);
  });

  it('lets a manager for the whole organization adjust a form', async () => {
    const area = forms.find((f) => f.code === 'area_assessment')! as { id: string; revision: number; hazards: { key: string; label: unknown }[] };
    const hira = forms.find((f) => f.code === 'hira')! as { id: string; revision: number };
    const url = (id: string) => `/risks/settings/assessment-forms/${id}`;
    await http().patch(url(area.id)).send({}).expect(401);
    await as(d1Manager).patch(url(area.id)).send({ revision: area.revision, reviewMonths: 24 }).expect(403);
    await as(quality).patch(url(area.id)).send({ revision: area.revision, reviewMonths: 99 }).expect(400);
    await as(otherQuality).patch(url(area.id)).send({ revision: 1, reviewMonths: 24 }).expect(404);
    expect((await as(quality).patch(url(hira.id)).send({ revision: hira.revision, hazards: [] }).expect(400)).body.code).toBe('hazards_not_taken');
    const hazards = [...area.hazards.map((h) => ({ key: h.key, label: { en: (h.label as { en: string }).en } })), { key: 'lone_working', label: { en: 'Working alone' } }];
    const changed = (await as(quality).patch(url(area.id)).send({ revision: area.revision, reviewMonths: 24, hazards }).expect(200)).body;
    expect(changed).toMatchObject({ reviewMonths: 24, revision: area.revision + 1 });
    expect(changed.hazards).toHaveLength(hazards.length);
    expect((await as(quality).patch(url(area.id)).send({ revision: area.revision, active: false }).expect(409)).body.code).toBe('stale_form');
  });
});
