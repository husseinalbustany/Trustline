import '../src/env.js';
import { randomBytes } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { auditLog } from '../src/database/schema.js';
import { testBench, type Hospital, type Staff, type TestBench } from './support/hospital.js';

/**
 * The look of a hospital's screens (docs/specs/hospital-looks.md): one of
 * three, chosen by its administrators for everyone in it, carried by the
 * session, and audited.
 */
describe('the hospital look', () => {
  const run = randomBytes(4).toString('hex');
  let bench: TestBench;
  const http = () => bench.http();
  let h: Hospital;
  let other: Hospital;
  let reporter: Staff;
  const as = (who: { cookie: string }) => ({
    get: (url: string) => http().get(url).set('Cookie', who.cookie),
    put: (url: string) => http().put(url).set('Cookie', who.cookie),
  });

  beforeAll(async () => {
    bench = await testBench('look', run);
    h = await bench.createHospital('main');
    other = await bench.createHospital('other');
    reporter = await bench.createStaff(h, 'reporter', { role: 'reporter', orgUnitId: null });
  }, 120_000);

  afterAll(() => bench?.close());

  it('starts as the calm look, for everyone', async () => {
    expect((await as(h).get('/auth/me').expect(200)).body.tenant.look).toBe('calm');
    expect((await as(reporter).get('/auth/me').expect(200)).body.tenant.look).toBe('calm');
  });

  it('is changed only by an administrator of the whole hospital, to one of the three', async () => {
    await http().put('/settings/look').send({ look: 'night' }).expect(401);
    await as(reporter).put('/settings/look').send({ look: 'night' }).expect(403);
    await as(h).put('/settings/look').send({ look: 'purple' }).expect(400);
    await as(h).put('/settings/look').send({ look: 'night', tenantId: other.id }).expect(400);
    await as(h).put('/settings/look').send({}).expect(400);
    expect((await as(h).get('/auth/me').expect(200)).body.tenant.look).toBe('calm');
  });

  it('applies to everyone in the hospital and to no other, and is audited once per change', async () => {
    expect((await as(h).put('/settings/look').send({ look: 'bright' }).expect(200)).body).toEqual({ look: 'bright' });
    expect((await as(reporter).get('/auth/me').expect(200)).body.tenant.look).toBe('bright');
    expect((await as(other).get('/auth/me').expect(200)).body.tenant.look).toBe('calm');
    // The same again changes nothing.
    await as(h).put('/settings/look').send({ look: 'bright' }).expect(200);
    await as(h).put('/settings/look').send({ look: 'night' }).expect(200);
    expect((await as(reporter).get('/auth/me').expect(200)).body.tenant.look).toBe('night');
    const entries = await bench.owner.db
      .select({ actorId: auditLog.actorId, entityId: auditLog.entityId, changes: auditLog.changes })
      .from(auditLog)
      .where(and(eq(auditLog.tenantId, h.id), eq(auditLog.action, 'hospital_look_changed')))
      .orderBy(auditLog.occurredAt);
    expect(entries).toEqual([
      { actorId: h.adminId, entityId: h.id, changes: { from: 'calm', to: 'bright' } },
      { actorId: h.adminId, entityId: h.id, changes: { from: 'bright', to: 'night' } },
    ]);
    const others = await bench.owner.db
      .select({ id: auditLog.id })
      .from(auditLog)
      .where(and(eq(auditLog.tenantId, other.id), eq(auditLog.action, 'hospital_look_changed')));
    expect(others).toEqual([]);
  });
});
