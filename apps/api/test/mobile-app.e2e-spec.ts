import '../src/env.js';
import { randomBytes, randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { attachments, auditLog, incidents, notifications } from '../src/database/schema.js';
import { testBench, type Hospital, type Staff, type TestBench } from './support/hospital.js';

const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c63000100000500010d0a2db40000000049454e44ae426082', 'hex');

/**
 * What the mobile app needs of the API beyond the web's (docs/specs/mobile-app.md):
 * a bearer session, a report that arrives once however often it is sent, and
 * a reporter's own photos on the report they just made.
 */
describe('the mobile app', () => {
  const run = randomBytes(4).toString('hex');
  let bench: TestBench;
  const http = () => bench.http();
  let h: Hospital;
  let other: Hospital;
  let ward: string;
  let quality: Staff;
  let nurse: Staff;
  let colleague: Staff;
  let stranger: Staff;

  const as = (who: { cookie: string }) => ({
    get: (url: string) => http().get(url).set('Cookie', who.cookie),
    post: (url: string) => http().post(url).set('Cookie', who.cookie),
  });
  const report = (extra: object = {}) => ({
    type: 'hazard',
    categoryId: Object.values(h.categories)[0],
    orgUnitId: ward,
    occurredAt: new Date(Date.now() - 3_600_000).toISOString(),
    description: `The rail is loose ${run}.`,
    harmLevel: 'none',
    anonymous: false,
    ...extra,
  });
  const photo = (who: { cookie: string }, id: string) =>
    http().post(`/attachments?recordType=incident&recordId=${id}&purpose=evidence`).set('Cookie', who.cookie).set('Content-Type', 'application/octet-stream').set('X-File-Name', 'photo.png').send(PNG);
  const stored = (submissionId: string) => bench.owner.db.select({ id: incidents.id, reportedBy: incidents.reportedBy }).from(incidents).where(eq(incidents.submissionId, submissionId));

  beforeAll(async () => {
    bench = await testBench('mobile', run);
    h = await bench.createHospital('main');
    other = await bench.createHospital('other');
    ward = await bench.createUnit(h, 'department', 'W1', null);
    quality = await bench.createStaff(h, 'quality', { role: 'quality_officer', orgUnitId: null });
    nurse = await bench.createStaff(h, 'nurse', { role: 'reporter', orgUnitId: ward });
    colleague = await bench.createStaff(h, 'colleague', { role: 'reporter', orgUnitId: ward });
    stranger = await bench.createStaff(other, 'stranger', { role: 'quality_officer', orgUnitId: null });
  }, 120_000);
  afterAll(() => bench?.close());

  it('signs in with a bearer token, no cookie, and signs out for good', async () => {
    const signedIn = await http().post('/auth/login').send({ org: h.slug, email: nurse.email, password: `hospital-pass-${run}`, client: 'mobile' }).expect(200);
    expect(signedIn.body.token).toEqual(expect.any(String));
    expect(signedIn.headers['set-cookie']).toBeUndefined();
    const bearer = { Authorization: `Bearer ${signedIn.body.token}` };
    expect((await http().get('/auth/me').set(bearer).expect(200)).body.user.id).toBe(nurse.id);
    await http().post('/auth/logout').set(bearer).expect((r) => expect([200, 204]).toContain(r.status));
    await http().get('/auth/me').set(bearer).expect(401);
  });

  it('stores a report once, however often its phone sends it', async () => {
    const submissionId = randomUUID();
    const body = report({ submissionId });
    const [a, b] = await Promise.all([as(nurse).post('/incidents').send(body), as(nurse).post('/incidents').send(body)]);
    const again = await as(nurse).post('/incidents').send(body).expect(201);
    expect([a.status, b.status]).toEqual([201, 201]);
    expect(a.body).toEqual({ id: expect.any(String), reference: expect.stringMatching(/^INC-/) });
    expect(b.body).toEqual(a.body);
    expect(again.body).toEqual(a.body);
    expect(await stored(submissionId)).toHaveLength(1);
    // Told and written down once too.
    const written = await bench.owner.db.select({ id: auditLog.id }).from(auditLog).where(and(eq(auditLog.entityId, a.body.id), eq(auditLog.action, 'incident_reported')));
    expect(written).toHaveLength(1);
    const told = await bench.owner.db.select({ id: notifications.id }).from(notifications).where(and(eq(notifications.incidentId, a.body.id), eq(notifications.userId, quality.id)));
    expect(told).toHaveLength(1);
  });

  it('answers nobody else with it, in this hospital or another', async () => {
    const submissionId = randomUUID();
    const mine = (await as(nurse).post('/incidents').send(report({ submissionId })).expect(201)).body;
    const theirs = (await as(colleague).post('/incidents').send(report({ submissionId })).expect(201)).body;
    expect(theirs.id).not.toBe(mine.id);
    expect((await stored(submissionId)).map((r) => r.reportedBy).sort()).toEqual([nurse.id, colleague.id].sort());
    await as(stranger).get(`/incidents/${mine.id}`).expect(404);
  });

  it('keeps no trace of the number of an anonymous report', async () => {
    const submissionId = randomUUID();
    const first = (await as(nurse).post('/incidents').send(report({ submissionId, anonymous: true })).expect(201)).body;
    expect(first.followUpCode).toEqual(expect.any(String));
    expect(await stored(submissionId)).toEqual([]);
    const [row] = await bench.owner.db.select().from(incidents).where(eq(incidents.id, first.id));
    expect(JSON.stringify(row)).not.toContain(submissionId);
    expect(row.reportedBy).toBeNull();
  });

  it('refuses a number that is not one, and one from the public form', async () => {
    await as(nurse).post('/incidents').send(report({ submissionId: 'again' })).expect(400);
    await as(nurse).post('/incidents').send(report({ submissionId: null })).expect(400);
  });

  it('takes the reporter’s photos until it is triaged, shows them to its handlers only', async () => {
    const { id } = (await as(nurse).post('/incidents').send(report()).expect(201)).body;
    const list = `/attachments?recordType=incident&recordId=${id}`;
    const sent = (await photo(nurse, id).expect(201)).body;
    await as(nurse).get(list).expect(404);
    await as(nurse).get(`/attachments/${sent.id}/download`).expect(404);
    await as(nurse).post(`/attachments/${sent.id}/remove`).send({ reason: 'x' }).expect(404);
    // Not a colleague's report, not another hospital's, not an anonymous one.
    await photo(colleague, id).expect(404);
    await photo(stranger, id).expect(404);
    const hidden = (await as(nurse).post('/incidents').send(report({ anonymous: true })).expect(201)).body;
    await photo(nurse, hidden.id).expect(404);
    const seen = (await as(quality).get(list).expect(200)).body;
    expect(seen.items.map((x: { id: string }) => x.id)).toEqual([sent.id]);
    const [entry] = await bench.owner.db.select({ actorId: auditLog.actorId }).from(auditLog).where(and(eq(auditLog.entityId, id), eq(auditLog.action, 'attachment_added')));
    expect(entry.actorId).toBe(nurse.id);
    const page = (await as(quality).get(`/incidents/${id}`).expect(200)).body;
    await as(quality).post(`/incidents/${id}/triage`).send({ harmLevel: 'none', isSentinel: false, ownerUnitId: ward, assignedTo: null, revision: page.revision }).expect(200);
    expect((await photo(nurse, id).expect(409)).body.code).toBe('record_closed');
    expect(await bench.owner.db.select({ id: attachments.id }).from(attachments).where(eq(attachments.recordId, id))).toHaveLength(1);
  });
});
