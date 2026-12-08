import '../src/env.js';
import { randomBytes } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { tenants, users } from '../src/database/schema.js';
import { dayOf, shiftDay } from '../src/i18n/time-zones.js';
import { testBench, type Hospital, type Staff, type TestBench } from './support/hospital.js';

type Item = { kind: string; id: string; date: string; time?: string; title: string; reference?: string; state: string; mine: boolean; path: string };
type Answer = { items: Item[] };

/**
 * The calendar's later kinds (contracts/calendar-contract.md): each through
 * its module's own read rule, and nothing of it for a reader without it.
 */
describe('Calendar: policies, committees, training sessions, investigations', () => {
  const run = randomBytes(4).toString('hex');
  let bench: TestBench;
  const http = () => bench.http();
  const password = `hospital-pass-${run}`;
  let h: Hospital;
  let other: Hospital;
  let dept: string;
  let writer: Staff; // policies.view + policies.manage
  let quality: Staff;
  let approver: Staff;
  let reader: Staff; // reporter: reads published documents
  let outsider: Staff; // reports.view only: no module's records
  let otherOfficer: Staff;
  let today: string;
  const as = (who: { cookie: string }) => ({
    get: (url: string) => http().get(url).set('Cookie', who.cookie),
    post: (url: string, body: object = {}) => http().post(url).set('Cookie', who.cookie).send(body),
    patch: (url: string, body: object) => http().patch(url).set('Cookie', who.cookie).send(body),
  });
  const calendar = async (who: Staff, extra = '') =>
    (await as(who).get(`/calendar?from=${shiftDay(today, -20)}&to=${shiftDay(today, 40)}${extra}`).expect(200)).body as Answer;
  const of = (a: Answer, kind: string) => a.items.filter((i) => i.kind === kind);

  async function staff(name: string, role: string | string[], homeUnit: string | null) {
    const person = await bench.createStaff(h, name, [role].flat().map((r) => ({ role: r, orgUnitId: null })));
    if (homeUnit) await bench.owner.db.update(users).set({ orgUnitId: homeUnit }).where(eq(users.id, person.id));
    return person;
  }

  beforeAll(async () => {
    bench = await testBench('calkinds', run);
    h = await bench.createHospital('main');
    other = await bench.createHospital('other');
    const facility = await bench.createUnit(h, 'facility', 'F', null);
    dept = await bench.createUnit(h, 'department', 'D', facility);
    await bench.createRole(h, `writer_${run}`, ['policies.view', 'policies.manage']);
    await bench.createRole(h, `reports_${run}`, ['reports.view']);
    writer = await staff('writer', `writer_${run}`, dept);
    quality = await staff('quality', 'quality_officer', null);
    approver = await staff('approver', ['administrator', 'approving_authority'], null);
    reader = await staff('reader', 'reporter', dept);
    outsider = await staff('outsider', `reports_${run}`, dept);
    otherOfficer = await bench.createStaff(other, 'officer', { role: 'quality_officer', orgUnitId: null });
    const [tenant] = await bench.owner.db.select({ timeZone: tenants.timeZone }).from(tenants).where(eq(tenants.id, h.id));
    today = dayOf(new Date(), tenant.timeZone);
  });

  afterAll(() => bench?.close());

  describe('policies', () => {
    let docId: string;

    beforeAll(async () => {
      const ids = async (url: string) =>
        Object.fromEntries((await as(h).get(`/policies${url}`).expect(200)).body.map((t: { code: string; id: string }) => [t.code, t.id]));
      const types = await ids('/types');
      const categories = await ids('/categories');
      const doc = (
        await as(writer)
          .post('/policies/documents', { typeId: types.procedure, categoryId: categories.SAF, title: { en: `Hand hygiene ${run}` }, ownerId: writer.id, ownerUnitId: dept, reviewMonths: 1, acknowledgementRequired: true })
          .expect(201)
      ).body;
      docId = doc.id;
      let version = (await as(writer).get(`/policies/documents/${doc.id}/versions/${doc.inProgress.id}`).expect(200)).body;
      version = (
        await as(writer)
          .patch(`/policies/documents/${doc.id}/versions/${version.id}`, { content: { en: { purpose: 'Why.', scope: 'Who.', responsibilities: 'Whose.', steps: '1. First.' } }, revision: version.revision })
          .expect(200)
      ).body;
      for (const [who, action] of [
        [writer, 'submit'],
        [quality, 'approve'],
        [approver, 'approve'],
        [writer, 'publish'],
      ] as const) {
        version = (
          await as(who)
            .post(`/policies/documents/${doc.id}/versions/${version.id}/${action}`, { revision: version.revision, ...(action === 'approve' && { password }) })
            .expect(200)
        ).body;
      }
    });

    it("shows the document's review to whoever sees it, and to its owner as theirs", async () => {
      const owner = of(await calendar(writer), 'policy_review');
      expect(owner).toEqual([expect.objectContaining({ id: docId, state: 'due', mine: true, path: `/policies/${docId}`, title: `Hand hygiene ${run}` })]);
      expect(of(await calendar(reader), 'policy_review')).toEqual([]);
      expect(of(await calendar(reader, '&scope=all'), 'policy_review').map((i) => i.id)).toEqual([docId]);
    });

    it("shows a reader's own acknowledgement, and the round to those with full sight", async () => {
      const own = of(await calendar(reader), 'policy_acknowledgement');
      expect(own).toEqual([expect.objectContaining({ id: docId, mine: true, path: `/policies/${docId}` })]);
      // The reader has no sight of the figures: only their own, in all too.
      expect(of(await calendar(reader, '&scope=all'), 'policy_acknowledgement')).toEqual(own);
      // Full sight: the round, to its figures; one item, still the writer's own while they have not acknowledged.
      expect(of(await calendar(writer), 'policy_acknowledgement')).toEqual([expect.objectContaining({ id: docId, mine: true, path: `/policies/${docId}` })]);
      const round = of(await calendar(writer, '&scope=all'), 'policy_acknowledgement');
      expect(round).toEqual([expect.objectContaining({ id: docId, date: own[0].date, mine: true, path: `/policies/${docId}/acknowledgements` })]);
    });

    it('shows nothing of a document to a reader without the right, nor to another hospital', async () => {
      for (const who of [outsider, otherOfficer]) {
        const a = await calendar(who, '&scope=all');
        expect([...of(a, 'policy_review'), ...of(a, 'policy_acknowledgement')]).toEqual([]);
      }
    });
  });

  describe('committees', () => {
    let chair: Staff;
    let member: Staff;
    let meetingId: string;

    beforeAll(async () => {
      await bench.createRole(h, `cmtchair_${run}`, ['reports.view']);
      await bench.createRole(h, `cmtmember_${run}`, ['incidents.report']);
      chair = await staff('chair', ['reporter', `cmtchair_${run}`], null);
      member = await staff('member', ['reporter', `cmtmember_${run}`], null);
      const committeeId = (
        await as(h)
          .post('/risks/settings/committees', { code: `quality_${run}`, name: { en: `Quality committee ${run}` }, memberRoleId: h.roles[`cmtmember_${run}`], chairRoleId: h.roles[`cmtchair_${run}`] })
          .expect(201)
      ).body.id;
      meetingId = (await as(chair).post(`/committees/${committeeId}/meetings`, { meetingOn: shiftDay(today, 9) }).expect(201)).body.id;
    });

    it("shows a meeting, scheduled, to its committee's members and readers, with no time of day", async () => {
      const theirs = of(await calendar(member), 'committee_meeting');
      expect(theirs).toEqual([expect.objectContaining({ id: meetingId, date: shiftDay(today, 9), state: 'scheduled', mine: true, path: `/committees/meetings/${meetingId}`, title: `Quality committee ${run}` })]);
      expect(theirs[0].time).toBeUndefined();
      // The quality officer reads every committee: in all, not as theirs.
      expect(of(await calendar(quality), 'committee_meeting')).toEqual([]);
      expect(of(await calendar(quality, '&scope=all'), 'committee_meeting')).toEqual([expect.objectContaining({ id: meetingId, mine: false })]);
    });

    it('shows a meeting’s time of day once it is given one', async () => {
      const m = (await as(chair).get(`/committees/meetings/${meetingId}`).expect(200)).body;
      await as(chair).patch(`/committees/meetings/${meetingId}`, { startsAtTime: '13:45', revision: m.revision }).expect(200);
      expect(of(await calendar(member), 'committee_meeting')).toEqual([expect.objectContaining({ id: meetingId, date: shiftDay(today, 9), time: '13:45' })]);
      expect(of(await calendar(quality, '&scope=all'), 'committee_meeting')).toEqual([expect.objectContaining({ id: meetingId, time: '13:45', mine: false })]);
    });

    it('shows nothing of a meeting to a reader without standing, nor to another hospital', async () => {
      for (const who of [outsider, reader, otherOfficer]) expect(of(await calendar(who, '&scope=all'), 'committee_meeting')).toEqual([]);
    });
  });

  describe('training sessions', () => {
    let trainee: Staff;
    let sessionId: string;
    let startsAt: Date;

    beforeAll(async () => {
      trainee = await staff('trainee', 'reporter', null);
      const course = (
        await as(quality)
          .post('/training/courses', { code: `FIRE-${run.toUpperCase()}`, name: { en: `Fire safety ${run}` }, delivery: 'classroom', ownerId: quality.id, ownerUnitId: null, durationMinutes: 60, renewalMonths: 12, locales: ['en'] })
          .expect(201)
      ).body;
      const draft = (
        await http()
          .put(`/training/courses/${course.id}/versions/draft`)
          .set('Cookie', quality.cookie)
          .send({ content: [{ heading: null, text: { en: 'Exits.' } }], revision: course.revision })
          .expect(200)
      ).body;
      await as(quality).post(`/training/courses/${course.id}/versions/draft/publish`, { retrainingNeeded: false, password, revision: draft.revision }).expect(200);
      startsAt = new Date(Date.now() + 3 * 86_400_000);
      startsAt.setUTCSeconds(0, 0);
      const session = (
        await as(quality)
          .post('/training/sessions', {
            courseId: course.id,
            orgUnitId: dept,
            startsAt: startsAt.toISOString(),
            endsAt: new Date(startsAt.getTime() + 3_600_000).toISOString(),
            place: { en: 'Room 2' },
            locale: 'en',
            trainerIds: [quality.id],
            capacity: 5,
          })
          .expect(201)
      ).body;
      sessionId = session.id;
      await http().put(`/training/sessions/${session.id}/people`).set('Cookie', quality.cookie).send({ add: [trainee.id], revision: session.revision }).expect(200);
    });

    it('shows a session, scheduled, with its time on the client clock, to its trainer and the people on its list', async () => {
      const [tenant] = await bench.owner.db.select({ timeZone: tenants.timeZone }).from(tenants).where(eq(tenants.id, h.id));
      const local = new Intl.DateTimeFormat('en-GB', { timeZone: tenant.timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(startsAt);
      for (const who of [quality, trainee]) {
        expect(of(await calendar(who), 'training_session')).toEqual([
          expect.objectContaining({ id: sessionId, date: dayOf(startsAt, tenant.timeZone), time: local, state: 'scheduled', mine: true, path: `/training/sessions/${sessionId}`, title: `Fire safety ${run}` }),
        ]);
      }
    });

    it('shows nothing of a session to a reader without the right, nor to another hospital', async () => {
      for (const who of [outsider, reader, otherOfficer]) expect(of(await calendar(who, '&scope=all'), 'training_session')).toEqual([]);
    });
  });

  describe('investigations', () => {
    let member: Staff;
    let investigation: { id: string; dueOn: string };
    const around = async (who: Staff, extra = '') =>
      ((await as(who).get(`/calendar?from=${shiftDay(investigation.dueOn, -30)}&to=${shiftDay(investigation.dueOn, 30)}${extra}`).expect(200)).body as Answer).items.filter((i) => i.kind === 'investigation_deadline');

    beforeAll(async () => {
      member = await staff('teammate', 'reporter', null);
      const incident = (
        await as(reader)
          .post('/incidents', { type: 'incident', categoryId: Object.values(h.categories)[0], orgUnitId: dept, occurredAt: new Date(Date.now() - 3_600_000).toISOString(), description: 'A fall near the bed.', harmLevel: 'moderate', anonymous: false })
          .expect(201)
      ).body;
      investigation = (await as(quality).post('/investigations', { incidentIds: [incident.id], title: { en: `Falls near beds ${run}` }, leadId: quality.id, memberIds: [member.id] }).expect(201)).body;
    });

    it("shows an investigation's deadline to its team as theirs, and to its readers in all", async () => {
      expect(await around(member)).toEqual([expect.objectContaining({ id: investigation.id, date: investigation.dueOn, state: 'due', mine: true, path: `/investigations/${investigation.id}`, title: `Falls near beds ${run}` })]);
      expect(await around(quality)).toEqual([expect.objectContaining({ id: investigation.id, mine: true })]);
    });

    it('shows nothing of an investigation to a reader without the right, nor to another hospital', async () => {
      // The reporter of the incident is not on the team and reads no investigation.
      for (const who of [outsider, reader, otherOfficer]) expect(await around(who, '&scope=all')).toEqual([]);
    });
  });
});
