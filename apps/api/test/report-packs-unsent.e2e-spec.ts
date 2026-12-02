import '../src/env.js';
import { randomBytes } from 'node:crypto';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { emailQueue, notifications, tenants } from '../src/database/schema.js';
import { dayOf, shiftDay } from '../src/i18n/time-zones.js';
import { PacksService, UNSENT_DAYS } from '../src/reports/packs/packs.service.js';
import { monthOf } from '../src/reports/snapshots.service.js';
import { testBench, type Hospital, type Staff, type TestBench } from './support/hospital.js';

/**
 * Quality review 8: a monthly committee pack left a draft. Its preparers
 * are reminded 7 days after it was drafted, once, then once a week while it
 * stays a draft, with the weekly emails; a unit's pack only to those who
 * prepare packs of that unit; a pack sent on, or younger, not at all.
 */
describe('committee packs left as drafts', () => {
  const run = randomBytes(4).toString('hex');
  let bench: TestBench;
  const http = () => bench.http();
  let h: Hospital;
  let other: Hospital;
  let today: string;
  let d1: string;
  let quality: Staff;
  let d1Preparer: Staff;
  let d2Preparer: Staff;
  let otherQuality: Staff;
  let packs: PacksService;

  const as = (who: { cookie: string }) => ({
    post: (url: string) => http().post(url).set('Cookie', who.cookie),
  });
  const reminded = (userId: string, packId: string) =>
    bench.owner.db
      .select({ id: notifications.id, data: notifications.data })
      .from(notifications)
      .where(and(eq(notifications.userId, userId), sql`${notifications.kind}::text = 'report_pack_unsent'`, sql`${notifications.data} ->> 'packId' = ${packId}`));
  const age = (packId: string, days: number) =>
    bench.owner.db.transaction(async (tx) => {
      await tx.execute(sql`set local session_replication_role = replica`);
      await tx.execute(sql`update report_packs set created_at = now() - ${`${days} days`}::interval where id = ${packId}`);
    });

  beforeAll(async () => {
    bench = await testBench('pkun', run);
    h = await bench.createHospital('main');
    other = await bench.createHospital('other');
    const [tenant] = await bench.owner.db.select({ timeZone: tenants.timeZone }).from(tenants).where(eq(tenants.id, h.id));
    today = dayOf(new Date(), tenant.timeZone);
    d1 = await bench.createUnit(h, 'department', 'D1', null);
    const d2 = await bench.createUnit(h, 'department', 'D2', null);
    await bench.createRole(h, 'pack_preparer', ['reports.view', 'reports.manage']);
    quality = await bench.createStaff(h, 'quality', { role: 'quality_officer', orgUnitId: null });
    d1Preparer = await bench.createStaff(h, 'd1prep', { role: 'pack_preparer', orgUnitId: d1 });
    d2Preparer = await bench.createStaff(h, 'd2prep', { role: 'pack_preparer', orgUnitId: d2 });
    otherQuality = await bench.createStaff(other, 'quality', { role: 'quality_officer', orgUnitId: null });
    packs = bench.app.get(PacksService, { strict: false });
  }, 120_000);

  afterAll(() => bench.close());

  it(`reminds the preparers once ${UNSENT_DAYS} days after a draft, then once a week, by the weekly email`, async () => {
    const month = monthOf(shiftDay(monthOf(today), -1)).slice(0, 7);
    const orgPack = (await as(quality).post('/reports/packs').send({ kind: 'monthly_quality', month }).expect(201)).body;
    const unitPack = (await as(quality).post('/reports/packs').send({ kind: 'monthly_quality', month, unitId: d1 }).expect(201)).body;
    // Younger than the days: nobody.
    await age(orgPack.id, UNSENT_DAYS - 1);
    await packs.remindUnsent(h.id, new Date());
    expect(await reminded(quality.id, orgPack.id)).toHaveLength(0);
    // Old enough: once, however often the check runs.
    await age(orgPack.id, UNSENT_DAYS + 1);
    await age(unitPack.id, UNSENT_DAYS + 1);
    await packs.remindUnsent(h.id, new Date());
    await packs.remindUnsent(h.id, new Date());
    const [first] = await reminded(quality.id, orgPack.id);
    expect(first.data).toMatchObject({ number: orgPack.number, month, days: UNSENT_DAYS + 1 });
    expect(await reminded(quality.id, orgPack.id)).toHaveLength(1);
    const [queued] = await bench.owner.db.select({ category: emailQueue.category }).from(emailQueue).where(inArray(emailQueue.notificationId, [first.id]));
    expect(queued.category).toBe('weekly_digest');
    // The organization's pack: not those who prepare one unit's packs.
    expect(await reminded(d1Preparer.id, orgPack.id)).toHaveLength(0);
    // A unit's pack: its unit's preparers and the organization's, not another unit's.
    expect(await reminded(d1Preparer.id, unitPack.id)).toHaveLength(1);
    expect(await reminded(quality.id, unitPack.id)).toHaveLength(1);
    expect(await reminded(d2Preparer.id, unitPack.id)).toHaveLength(0);
    // Nor anyone of another client.
    await packs.remindUnsent(other.id, new Date());
    expect(await reminded(otherQuality.id, orgPack.id)).toHaveLength(0);
    // A week on, still a draft: once more.
    const nextWeek = new Date(Date.now() + 7 * 86_400_000);
    await packs.remindUnsent(h.id, nextWeek);
    await packs.remindUnsent(h.id, nextWeek);
    expect(await reminded(quality.id, orgPack.id)).toHaveLength(2);
  });

  it('reminds nobody of a pack sent on for signature', async () => {
    const month = monthOf(shiftDay(monthOf(today), -32)).slice(0, 7);
    const pack = (await as(quality).post('/reports/packs').send({ kind: 'monthly_quality', month }).expect(201)).body;
    // Sent to a committee's chair, who reads the organization's reports.
    await bench.createRole(h, 'pack_chair', ['reports.view']);
    const chair = await bench.createStaff(h, 'chair', { role: 'pack_chair', orgUnitId: null });
    const committeeId = (
      await http()
        .post('/committees')
        .set('Cookie', h.cookie)
        .send({ code: `pk_${run}`, name: { en: 'Quality committee' }, chairRoleId: h.roles.pack_chair })
        .expect(201)
    ).body.id as string;
    await as(quality).post(`/reports/packs/${pack.id}/submit`).send({ committeeId, meetingOn: today, chairId: chair.id, revision: pack.revision }).expect(200);
    await age(pack.id, UNSENT_DAYS + 3);
    await packs.remindUnsent(h.id, new Date());
    expect(await reminded(quality.id, pack.id)).toHaveLength(0);
  });
});
