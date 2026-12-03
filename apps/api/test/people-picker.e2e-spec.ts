import '../src/env.js';
import { randomBytes } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { users } from '../src/database/schema.js';
import { testBench, type Hospital, type Staff, type TestBench } from './support/hospital.js';

/**
 * The pop-up people picker (`GET /people` paged and filtered, and
 * `GET /people/filters`), and "Link to an investigation" on an incident's
 * page (`GET /incidents/:id/investigation-candidates`): each within the
 * reach of the route that takes the choice, in one hospital only.
 */
describe('people picker and investigation candidates', () => {
  const run = randomBytes(4).toString('hex');
  let bench: TestBench;
  const http = () => bench.http();
  let h: Hospital;
  let other: Hospital;
  let d1: string;
  let u1: string;
  let d2: string;
  let otherUnit: string;
  let quality: Staff;
  let manager1: Staff;
  let alice: Staff;
  let bob: Staff;
  let carl: Staff;
  let zed: Staff;
  const JOB = `nurse_${run}`;

  const get = (who: { cookie: string }, url: string) => http().get(url).set('Cookie', who.cookie);
  const ids = (body: { items: { id: string }[] }) => body.items.map((i) => i.id);

  beforeAll(async () => {
    bench = await testBench('picker', run);
    h = await bench.createHospital('main');
    other = await bench.createHospital('other');
    d1 = await bench.createUnit(h, 'department', `D1-${run}`.toUpperCase(), null);
    u1 = await bench.createUnit(h, 'unit', `U1-${run}`.toUpperCase(), d1);
    d2 = await bench.createUnit(h, 'department', `D2-${run}`.toUpperCase(), null);
    otherUnit = await bench.createUnit(other, 'department', `O1-${run}`.toUpperCase(), null);
    quality = await bench.createStaff(h, 'quality', { role: 'quality_officer', orgUnitId: null });
    manager1 = await bench.createStaff(h, 'manager1', { role: 'department_manager', orgUnitId: d1 });
    alice = await bench.createStaff(h, 'alice', { role: 'reporter', orgUnitId: u1 });
    bob = await bench.createStaff(h, 'bob', { role: 'reporter', orgUnitId: d2 });
    carl = await bench.createStaff(h, 'carl', { role: 'reporter', orgUnitId: d1 });
    zed = await bench.createStaff(other, 'zed', { role: 'reporter', orgUnitId: otherUnit });
    // Each person's own unit (the bench gives grants, not a home).
    for (const [who, unit] of [
      [manager1, d1],
      [carl, d1],
      [alice, u1],
      [bob, d2],
      [zed, otherUnit],
    ] as const) {
      await bench.owner.db.update(users).set({ orgUnitId: unit }).where(eq(users.id, who.id));
    }
    await bench.owner.db.update(users).set({ employeeNumber: `EMP-${run}-B` }).where(eq(users.id, bob.id));
    const job = (await http().post('/job-roles').set('Cookie', h.cookie).send({ code: JOB, name: { en: 'Nurse' } }).expect(201)).body;
    await http().put(`/users/${alice.id}/job-roles`).set('Cookie', h.cookie).send({ jobRoleIds: [job.id] }).expect(200);
  }, 120_000);

  afterAll(() => bench.close());

  describe('GET /people', () => {
    it('refuses without a session (401), for whoever chooses nobody for that purpose (403), and invalid input (400)', async () => {
      await http().get('/people?for=action').expect(401);
      await http().get('/people/filters?for=action').expect(401);
      for (const purpose of ['action', 'committee', 'investigation', 'training']) {
        await get(alice, `/people?for=${purpose}`).expect(403);
        await get(alice, `/people/filters?for=${purpose}`).expect(403);
      }
      await get(quality, '/people?for=everyone').expect(400);
      await get(quality, '/people?for=action&pageSize=51').expect(400);
      await get(quality, '/people?for=action&page=0').expect(400);
      await get(quality, '/people?for=action&unitId=nope').expect(400);
      await get(quality, '/people?for=action&role=Not%20A%20Code').expect(400);
      await get(quality, '/people?for=action&extra=1').expect(400);
      await get(quality, '/people/filters?for=action&q=x').expect(400);
    });

    it('pages people with their unit, roles and job role, never an email, and searches names and employee numbers', async () => {
      const body = (await get(quality, `/people?for=action&q=Person%20alice`).expect(200)).body;
      expect(body).toMatchObject({ total: 1, page: 1, pageSize: 50, more: false });
      expect(body.items[0]).toEqual({
        id: alice.id,
        name: expect.anything(),
        unit: { id: u1, name: expect.anything() },
        roles: [{ code: 'reporter', name: expect.anything() }],
        jobRole: { code: JOB, name: { en: 'Nurse' } },
        jobRoles: [{ code: JOB, name: { en: 'Nurse' } }],
      });
      // An employee number only whole (security review 32, M1).
      expect(ids((await get(quality, `/people?for=action&q=EMP-${run}-b`).expect(200)).body)).toEqual([bob.id]);
      // Paged: one a page, the second page, and the total.
      const all = (await get(quality, `/people?for=action&unitId=${d1}`).expect(200)).body;
      expect(all.total).toBe(3);
      const second = (await get(quality, `/people?for=action&unitId=${d1}&pageSize=1&page=2`).expect(200)).body;
      expect(second).toMatchObject({ total: 3, page: 2, pageSize: 1, more: true });
      expect(ids(second)).toEqual([ids(all)[1]]);
    });

    it('filters by a unit and those beneath it, a unit alone, and a role', async () => {
      expect(ids((await get(quality, `/people?for=action&unitId=${d1}`).expect(200)).body).sort()).toEqual([alice.id, carl.id, manager1.id].sort());
      expect(ids((await get(quality, `/people?for=action&orgUnitId=${d1}`).expect(200)).body).sort()).toEqual([carl.id, manager1.id].sort());
      expect(ids((await get(quality, `/people?for=action&role=department_manager`).expect(200)).body)).toEqual([manager1.id]);
      expect(ids((await get(quality, `/people?for=action&role=department_manager&unitId=${d2}`).expect(200)).body)).toEqual([]);
    });

    it('keeps each purpose’s reach: actions and training in the units managed, investigations any staff, committees for their keepers', async () => {
      // A department's manager: its people and those beneath, never another department's.
      for (const purpose of ['action', 'training']) {
        const found = ids((await get(manager1, `/people?for=${purpose}`).expect(200)).body);
        expect(found, purpose).toEqual(expect.arrayContaining([alice.id, carl.id, manager1.id]));
        expect(found, purpose).not.toContain(bob.id);
        expect(found, purpose).not.toContain(quality.id);
        // A filter cannot widen it.
        expect(ids((await get(manager1, `/people?for=${purpose}&unitId=${d2}`).expect(200)).body), purpose).toEqual([]);
      }
      // An investigation's team: any active member of staff, as its routes take.
      expect(ids((await get(manager1, '/people?for=investigation').expect(200)).body)).toEqual(expect.arrayContaining([alice.id, bob.id, carl.id, quality.id]));
      // Committees: not for a department's manager; for the Quality officer, everyone.
      await get(manager1, '/people?for=committee').expect(403);
      expect(ids((await get(quality, '/people?for=committee').expect(200)).body)).toEqual(expect.arrayContaining([alice.id, bob.id]));
    });

    it('offers as filters the units within reach and the roles, never the external reviewer’s', async () => {
      const mine = (await get(manager1, '/people/filters?for=action').expect(200)).body;
      expect(mine.units.map((u: { id: string }) => u.id).sort()).toEqual([d1, u1].sort());
      expect(mine.roles.map((r: { code: string }) => r.code)).toEqual(expect.arrayContaining(['reporter', 'department_manager', 'quality_officer']));
      expect(mine.roles.map((r: { code: string }) => r.code)).not.toContain('external_reviewer');
      const everywhere = (await get(quality, '/people/filters?for=action').expect(200)).body;
      expect(everywhere.units.map((u: { id: string }) => u.id)).toEqual(expect.arrayContaining([d1, u1, d2]));
      await get(manager1, '/people/filters?for=committee').expect(403);
    });

    it('offers for a step of the investigation route only the people the route takes (security review 30, decision 5)', async () => {
      // Manages investigations in D1 only, but reads every unit: the route takes them.
      await bench.createRole(h, `invreader_${run}`, ['investigations.view']);
      const mixed = await bench.createStaff(h, 'mixedsigner', [
        { role: 'department_manager', orgUnitId: d1 },
        { role: `invreader_${run}`, orgUnitId: null },
      ]);
      await http().get('/people?for=investigation_signer').expect(401);
      // Only those who set the route may ask.
      await get(manager1, '/people?for=investigation_signer').expect(403);
      await get(alice, '/people?for=investigation_signer').expect(403);
      await get(manager1, '/people/filters?for=investigation_signer').expect(403);
      const offered = ids((await get(quality, '/people?for=investigation_signer').expect(200)).body);
      expect(offered).toEqual(expect.arrayContaining([quality.id, mixed.id]));
      // A department's manager reads only their department; a reporter signs nothing.
      expect(offered).not.toContain(manager1.id);
      expect(offered).not.toContain(alice.id);
      // What the picker offers, the route takes; what it leaves out, the route refuses.
      const route = (await get(quality, '/investigations/settings/route').expect(200)).body;
      const named = (userId: string, revision: number) => ({ steps: [{ kind: 'approve', userId, dueInDays: 7 }], revision });
      const refused = await http().put('/investigations/settings/route').set('Cookie', quality.cookie).send(named(manager1.id, route.revision)).expect(400);
      expect(refused.body).toMatchObject({ code: 'signer_not_organization_wide', userId: manager1.id });
      await http().put('/investigations/settings/route').set('Cookie', quality.cookie).send(named(mixed.id, route.revision)).expect(200);
    });

    it('security review 32, M1: a part of an employee number finds no one; the whole number, only for those who see numbers', async () => {
      const number = `EMP-${run}-B`;
      await bench.owner.db.update(users).set({ employeeNumber: `EMP-${run}-C` }).where(eq(users.id, carl.id));
      // The reviewer's probe: growing a fragment, character by character, never finds Bob. (From
      // three characters: one or two letters can match a name, "Person bob", which is not a number.)
      for (let n = 3; n < number.length; n++) {
        const fragment = encodeURIComponent(number.slice(0, n));
        expect(ids((await get(manager1, `/people?for=investigation&unitId=${d2}&q=${fragment}`).expect(200)).body), number.slice(0, n)).toEqual([]);
      }
      // The whole number: not for a department's manager, who sees numbers in their department only.
      expect(ids((await get(manager1, `/people?for=investigation&q=${encodeURIComponent(number)}`).expect(200)).body)).toEqual([]);
      expect(ids((await get(manager1, `/people?for=investigation&q=EMP-${run}-c`).expect(200)).body)).toEqual([carl.id]);
      // For the hospital's administrator (users.manage) and a training reader of the whole organization.
      expect(ids((await get(h, `/people?for=investigation&q=${encodeURIComponent(number.toLowerCase())}`).expect(200)).body)).toEqual([bob.id]);
      expect(ids((await get(quality, `/people?for=committee&q=${encodeURIComponent(number)}`).expect(200)).body)).toEqual([bob.id]);
    });

    it('security review 32, decision 3: at most 120 searches a minute per person, then 429 with a code', async () => {
      const busy = await bench.createStaff(h, 'busysearcher', { role: 'department_manager', orgUnitId: d1 });
      for (let batch = 0; batch < 6; batch++) {
        await Promise.all(Array.from({ length: 20 }, (_, i) => get(busy, i % 2 ? '/people?for=action' : '/people/filters?for=action').expect(200)));
      }
      const refused = await get(busy, '/people?for=action').expect(429);
      expect(refused.body).toMatchObject({ code: 'too_many_requests' });
      expect(Number(refused.headers['retry-after'])).toBeGreaterThan(0);
      await get(busy, '/people/filters?for=action').expect(429);
      // Counted per person: someone else is not held up.
      await get(manager1, '/people?for=action').expect(200);
    });

    it('decision 7: risk owners, document owners and approvers, incident assignees, each for those the older lists served', async () => {
      // An external reviewer: never offered, whatever the purpose.
      const reviewer = await bench.createStaff(h, 'reviewer', { role: 'external_reviewer', orgUnitId: null });
      await bench.owner.db.execute(
        sql`update users set kind = 'external_reviewer', access_from = current_date - 1, access_until = current_date + 3 where id = ${reviewer.id}`,
      );
      for (const purpose of ['risk', 'policy', 'policy_approver', 'incident_assignee']) {
        await http().get(`/people?for=${purpose}`).expect(401);
        await get(alice, `/people?for=${purpose}`).expect(403);
        await get(alice, `/people/filters?for=${purpose}`).expect(403);
      }
      // A department's manager manages risks (in D1), and owners may be anyone, as /risks/people.
      const owners = ids((await get(manager1, '/people?for=risk').expect(200)).body);
      expect(owners).toEqual(expect.arrayContaining([alice.id, bob.id, carl.id, quality.id]));
      expect(owners).not.toContain(reviewer.id);
      // They do not manage documents, nor triage.
      expect((await get(manager1, '/people?for=policy').expect(403)).body).toMatchObject({ code: 'missing_permission', permission: 'policies.manage' });
      await get(manager1, '/people?for=policy_approver').expect(403);
      expect((await get(manager1, '/people?for=incident_assignee').expect(403)).body).toMatchObject({ permission: 'incidents.triage' });
      // The Quality officer: everyone as a document's owner; only holders of policies.approve as an approver.
      const docOwners = ids((await get(quality, '/people?for=policy').expect(200)).body);
      expect(docOwners).toEqual(expect.arrayContaining([alice.id, bob.id, manager1.id]));
      const approvers = ids((await get(quality, '/people?for=policy_approver').expect(200)).body);
      expect(approvers).toContain(manager1.id);
      expect(approvers).not.toContain(alice.id);
      expect(approvers).not.toContain(bob.id);
      // Incident assignees: everyone, for a triager.
      const assignees = ids((await get(quality, '/people?for=incident_assignee').expect(200)).body);
      expect(assignees).toEqual(expect.arrayContaining([alice.id, bob.id, carl.id, manager1.id]));
      for (const list of [docOwners, approvers, assignees]) expect(list).not.toContain(reviewer.id);
      // Filters for them: every unit.
      expect((await get(quality, '/people/filters?for=incident_assignee').expect(200)).body.units.map((u: { id: string }) => u.id)).toEqual(
        expect.arrayContaining([d1, u1, d2]),
      );
    });

    it('stays within one hospital', async () => {
      const found = ids((await get(quality, '/people?for=investigation&pageSize=50').expect(200)).body);
      expect(found).not.toContain(zed.id);
      expect((await get(quality, `/people?for=action&unitId=${otherUnit}`).expect(200)).body).toMatchObject({ items: [], total: 0 });
      const filters = (await get(quality, '/people/filters?for=action').expect(200)).body;
      expect(filters.units.map((u: { id: string }) => u.id)).not.toContain(otherUnit);
      expect(ids((await get(other, `/people?for=action&q=Person%20alice`).expect(200)).body)).toEqual([]);
    });
  });

  describe('quality review 9: job role filter, the reader’s order, Arabic search', () => {
    let lang: Hospital;
    let lq: Staff;
    let p1: Staff;
    let p2: Staff;
    let p3: Staff;
    let job: string;

    beforeAll(async () => {
      lang = await bench.createHospital('langs', { locales: ['en', 'ar'], defaultLocale: 'en' });
      lq = await bench.createStaff(lang, 'lq', { role: 'quality_officer', orgUnitId: null });
      p1 = await bench.createStaff(lang, 'p1', { role: 'reporter', orgUnitId: null });
      p2 = await bench.createStaff(lang, 'p2', { role: 'reporter', orgUnitId: null });
      p3 = await bench.createStaff(lang, 'p3', { role: 'reporter', orgUnitId: null });
      for (const [who, name] of [
        [p1, { en: 'Zara Example', ar: 'أحمد المثال' }],
        [p2, { en: 'Adam Example', ar: 'مصطفى المثال' }],
        [p3, { ar: 'فاطمة المثال' }],
      ] as const) {
        await bench.owner.db.update(users).set({ name }).where(eq(users.id, who.id));
      }
      job = (await http().post('/job-roles').set('Cookie', lang.cookie).send({ code: `pharm_${run}`, name: { en: 'Pharmacist', ar: 'صيدلي' } }).expect(201)).body.id;
      for (const who of [p1, p2, p3]) await http().put(`/users/${who.id}/job-roles`).set('Cookie', lang.cookie).send({ jobRoleIds: [job] }).expect(200);
    }, 60_000);

    it('filters by a job role, and lists the job roles to filter by', async () => {
      expect(ids((await get(lq, `/people?for=committee&jobRoleId=${job}`).expect(200)).body).sort()).toEqual([p1.id, p2.id, p3.id].sort());
      const filters = (await get(lq, '/people/filters?for=committee').expect(200)).body;
      expect(filters.jobRoles).toContainEqual({ id: job, code: `pharm_${run}`, name: { en: 'Pharmacist', ar: 'صيدلي' } });
      // Another hospital's job role: nobody.
      expect((await get(quality, `/people?for=committee&jobRoleId=${job}`).expect(200)).body).toMatchObject({ items: [], total: 0 });
      await get(lq, '/people?for=committee&jobRoleId=nope').expect(400);
    });

    it('sorts by the name in the reader’s language, a name missing in it by the hospital’s default, then any', async () => {
      const order = async (locale: string) => ids((await get(lq, `/people?for=committee&jobRoleId=${job}&locale=${locale}`).expect(200)).body);
      // English: Adam, Zara, then the Arabic-only name.
      expect(await order('en')).toEqual([p2.id, p1.id, p3.id]);
      // Arabic: أحمد, فاطمة, مصطفى.
      expect(await order('ar')).toEqual([p1.id, p3.id, p2.id]);
      // Without a locale: the reader's own language, else the hospital's default (English here).
      expect(ids((await get(lq, `/people?for=committee&jobRoleId=${job}`).expect(200)).body)).toEqual([p2.id, p1.id, p3.id]);
      // A language the hospital does not use.
      expect((await get(lq, `/people?for=committee&locale=fr`).expect(400)).body.code).toBe('language_mismatch');
    });

    it('finds Arabic names however alif, tā’ marbūṭa and alif maqṣūra are written, and still escapes the search', async () => {
      const found = async (q: string) => ids((await get(lq, `/people?for=committee&q=${encodeURIComponent(q)}`).expect(200)).body);
      expect(await found('احمد')).toEqual([p1.id]);
      expect(await found('إحمد')).toEqual([p1.id]);
      expect(await found('فاطمه')).toEqual([p3.id]);
      expect(await found('مصطفي')).toEqual([p2.id]);
      expect(await found('مصطفى')).toEqual([p2.id]);
      // `search` too, the type-ahead pickers' parameter.
      expect(ids((await get(lq, `/people?for=committee&search=${encodeURIComponent('احمد')}`).expect(200)).body)).toEqual([p1.id]);
      // A wildcard is a character, never a pattern.
      expect(await found('_')).toEqual([]);
      expect(await found('%')).toEqual([]);
    });
  });

  describe('GET /incidents/:id/investigation-candidates', () => {
    const report = async (unit: string) =>
      (
        await http()
          .post('/incidents')
          .set('Cookie', alice.cookie)
          .send({
            type: 'incident',
            categoryId: Object.values(h.categories)[0],
            orgUnitId: unit,
            occurredAt: new Date(Date.now() - 3_600_000).toISOString(),
            description: 'A fall near the bed.',
            harmLevel: 'severe',
            anonymous: false,
          })
          .expect(201)
      ).body.id as string;
    const triage = async (id: string, unit: string, isSentinel: boolean) => {
      const { revision } = (await get(quality, `/incidents/${id}`).expect(200)).body;
      await http().post(`/incidents/${id}/triage`).set('Cookie', quality.cookie).send({ harmLevel: 'severe', isSentinel, ownerUnitId: unit, revision }).expect(200);
    };
    const open = async (incidentId: string, title: string) =>
      (await http().post('/investigations').set('Cookie', quality.cookie).send({ incidentIds: [incidentId], title: { en: title }, leadId: quality.id }).expect(201)).body;

    let plain: { id: string; reference: string };
    let sentinel: { id: string; reference: string };
    let other2: { id: string; reference: string };
    let incident: string;
    let covered: string;

    beforeAll(async () => {
      const a = await report(d2);
      await triage(a, d2, false);
      plain = await open(a, `Plain ${run}`);
      const b = await report(d1);
      await triage(b, d1, true);
      sentinel = await open(b, `Sentinel ${run}`);
      covered = b;
      const c = await report(d1);
      await triage(c, d1, false);
      other2 = await open(c, `Second ${run}`);
      const cancelled = await open(await report(d1), `Cancelled ${run}`);
      await http().post(`/investigations/${cancelled.id}/cancel`).set('Cookie', quality.cookie).send({ reason: 'Opened by mistake', revision: cancelled.revision }).expect(200);
      incident = await report(d1);
    }, 60_000);

    const url = (id: string, query = '') => `/incidents/${id}/investigation-candidates${query}`;

    it('refuses without a session (401), without investigations.manage (403), another hospital’s or an unknown incident (404), invalid input (400)', async () => {
      await http().get(url(incident)).expect(401);
      await get(alice, url(incident)).expect(403);
      await get(other, url(incident)).expect(404);
      await get(quality, url('not-an-id')).expect(404);
      await get(quality, url(zed.id)).expect(404);
      await get(quality, url(incident, '?page=0')).expect(400);
      await get(quality, url(incident, '?unitId=nope')).expect(400);
      await get(quality, url(incident, '?extra=1')).expect(400);
    });

    it('lists the open investigations the caller manages, sentinel events first, and links with the revision given', async () => {
      const body = (await get(quality, url(incident, `?q=${run}`)).expect(200)).body;
      expect(body).toMatchObject({ alreadyInvestigated: false, total: 3, page: 1, pageSize: 20 });
      expect(ids(body)[0]).toBe(sentinel.id);
      expect(ids(body).sort()).toEqual([sentinel.id, plain.id, other2.id].sort());
      expect(body.items[0]).toMatchObject({ reference: sentinel.reference, sentinel: true, unit: { id: d1 }, lead: { id: quality.id }, incidentCount: 1, overdue: false });
      // Searched by reference, filtered by unit and those beneath it.
      expect(ids((await get(quality, url(incident, `?q=${plain.reference}`)).expect(200)).body)).toEqual([plain.id]);
      expect(ids((await get(quality, url(incident, `?q=${run}&unitId=${d2}`)).expect(200)).body)).toEqual([plain.id]);
      // A department's manager: only those of their department.
      expect(ids((await get(manager1, url(incident, `?q=${run}`)).expect(200)).body).sort()).toEqual([sentinel.id, other2.id].sort());
      // The link, as from the investigation, with the revision listed.
      const target = body.items.find((i: { id: string }) => i.id === other2.id);
      await http().post(`/investigations/${other2.id}/incidents`).set('Cookie', quality.cookie).send({ incidentId: incident, revision: target.revision }).expect(200);
      // Now in an open investigation: it joins no other.
      expect((await get(quality, url(incident)).expect(200)).body).toMatchObject({ alreadyInvestigated: true, items: [], total: 0 });
      expect((await get(quality, url(covered)).expect(200)).body.alreadyInvestigated).toBe(true);
    });
  });
});
