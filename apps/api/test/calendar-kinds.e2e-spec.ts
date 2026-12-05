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
});
