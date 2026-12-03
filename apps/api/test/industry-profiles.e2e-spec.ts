import '../src/env.js';
import { randomBytes } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { incidentCategories, incidentResponseRules, riskCategories, tenants } from '../src/database/schema.js';
import { INFOSEC_INCIDENT_CATEGORIES, INFOSEC_RISK_CATEGORIES } from '../src/identity/infosec-content.js';
import { DEFAULT_RESPONSE_RULES } from '../src/incidents/response-rules.js';
import { testBench, type Hospital, type Staff, type TestBench } from './support/hospital.js';

/**
 * Industry profiles, stage 1 (docs/specs/industry-profiles.md): the profile
 * on the client and in the session, provisioning by profile, the RCA days,
 * the medical option, and the card-number guard; a hospital as before.
 */
describe('industry profiles', () => {
  const run = randomBytes(4).toString('hex');
  let bench: TestBench;
  const http = () => bench.http();
  let hospital: Hospital;
  let secure: Hospital;
  let hq: Staff;
  let sq: Staff;
  let hUnit: string;
  let sUnit: string;
  const CARD = '4111 1111 1111 1111';

  const as = (who: { cookie: string }) => ({
    get: (url: string) => http().get(url).set('Cookie', who.cookie),
    post: (url: string) => http().post(url).set('Cookie', who.cookie),
    patch: (url: string) => http().patch(url).set('Cookie', who.cookie),
  });
  const report = (who: { cookie: string }, h: Hospital, unit: string, description: string) =>
    as(who).post('/incidents').send({
      type: 'incident',
      categoryId: Object.values(h.categories)[0],
      orgUnitId: unit,
      occurredAt: new Date(Date.now() - 3_600_000).toISOString(),
      description,
      harmLevel: 'moderate',
      anonymous: false,
    });

  beforeAll(async () => {
    bench = await testBench('profiles', run);
    hospital = await bench.createHospital('hospital');
    secure = await bench.createHospital('secure', { industryProfile: 'infosec', accreditationStandard: 'PCI_DSS_4' });
    hUnit = await bench.createUnit(hospital, 'department', 'D1', null);
    sUnit = await bench.createUnit(secure, 'department', 'S1', null);
    hq = await bench.createStaff(hospital, 'hq', { role: 'quality_officer', orgUnitId: null });
    sq = await bench.createStaff(secure, 'sq', { role: 'quality_officer', orgUnitId: null });
  }, 120_000);

  afterAll(() => bench?.close());

  it('keeps the profile on the client and in the session; a hospital by default, the standard optional', async () => {
    expect((await as(hospital).get('/auth/me').expect(200)).body.tenant).toMatchObject({ industryProfile: 'healthcare', accreditationStandard: 'JCI' });
    expect((await as(secure).get('/auth/me').expect(200)).body.tenant).toMatchObject({ industryProfile: 'infosec', accreditationStandard: 'PCI_DSS_4' });
    // No standard at all, and an unknown profile or standard refused.
    const none = await bench.createHospital('nostandard', { accreditationStandard: null });
    expect((await as(none).get('/auth/me').expect(200)).body.tenant).toMatchObject({ industryProfile: 'healthcare', accreditationStandard: null });
    const base = { slug: `${bench.prefix}-bad-${run}`.slice(0, 40), name: { en: 'Bad' }, locales: ['en'], defaultLocale: 'en', signInMethod: 'password', dataRegion: null };
    await http().post('/platform/tenants').set('Cookie', bench.platform).send({ ...base, industryProfile: 'retail' }).expect(400);
    await http().post('/platform/tenants').set('Cookie', bench.platform).send({ ...base, accreditationStandard: 'ISO_9001' }).expect(400);
  });

  it('provisions by profile: the role name, the starting incident categories', async () => {
    const roleName = async (h: Hospital) =>
      ((await as(h).get('/roles').expect(200)).body.roles as { code: string; name: { en: string } }[]).find((r) => r.code === 'quality_officer')!.name.en;
    expect(await roleName(hospital)).toBe('Quality officer');
    expect(await roleName(secure)).toBe('Information security officer');
    expect(Object.keys(hospital.categories)).toContain('medication');
    expect(Object.keys(secure.categories).sort()).toEqual(INFOSEC_INCIDENT_CATEGORIES.map((c) => c.code).sort());
    // Risk categories and response times by profile; Critical's closing days, unset in the research, are 30.
    const riskCodes = async (h: Hospital) =>
      (await bench.owner.db.select({ code: riskCategories.code }).from(riskCategories).where(eq(riskCategories.tenantId, h.id))).map((r) => r.code).sort();
    expect(await riskCodes(secure)).toEqual(INFOSEC_RISK_CATEGORIES.map((c) => c.code).sort());
    expect(await riskCodes(hospital)).toContain('people_safety');
    const rules = async (h: Hospital) =>
      Object.fromEntries(
        (await bench.owner.db.select().from(incidentResponseRules).where(eq(incidentResponseRules.tenantId, h.id))).map((r) => [
          r.harmLevel,
          { triageWithinHours: r.triageWithinHours, closeWithinDays: r.closeWithinDays },
        ]),
      );
    expect(await rules(hospital)).toEqual(DEFAULT_RESPONSE_RULES);
    expect((await rules(secure)).death).toEqual({ triageWithinHours: 1, closeWithinDays: 30 });
    expect((await rules(secure)).severe).toEqual({ triageWithinHours: 4, closeWithinDays: 30 });
  });

  it('changes the profile only while the client has no incident, renaming its roles', async () => {
    const later = await bench.createHospital('later');
    await http().patch(`/platform/tenants/${later.id}`).set('Cookie', bench.platform).send({ industryProfile: 'infosec' }).expect(200);
    const [row] = await bench.owner.db.select({ profile: tenants.industryProfile }).from(tenants).where(eq(tenants.id, later.id));
    expect(row.profile).toBe('infosec');
    const roles = (await as(later).get('/roles').expect(200)).body.roles as { code: string; name: { en: string } }[];
    expect(roles.find((r) => r.code === 'quality_officer')!.name.en).toBe('Information security officer');
    // With an incident: locked.
    await report(hq, hospital, hUnit, 'A fall near the bed.').expect(201);
    expect((await http().patch(`/platform/tenants/${hospital.id}`).set('Cookie', bench.platform).send({ industryProfile: 'infosec' }).expect(409)).body.code).toBe('profile_locked');
  });

  it('takes the RCA days from the profile: 45 at most for a hospital, 30 by default and 90 at most for information security', async () => {
    const settingsOf = async (who: Staff) => (await as(who).get('/investigations/settings').expect(200)).body;
    expect((await settingsOf(hq)).sentinelDays).toBe(45);
    let s = await settingsOf(sq);
    expect(s.sentinelDays).toBe(30);
    s = (await as(sq).patch('/investigations/settings').send({ sentinelDays: 90, revision: s.revision }).expect(200)).body;
    expect(s.sentinelDays).toBe(90);
    await as(sq).patch('/investigations/settings').send({ sentinelDays: 91, revision: s.revision }).expect(400);
    const h = await settingsOf(hq);
    expect((await as(hq).patch('/investigations/settings').send({ sentinelDays: 46, revision: h.revision }).expect(400)).body).toEqual(
      expect.objectContaining({ code: 'sentinel_days_above_cap', cap: 45 }),
    );
  });

  it('has no medical option for information security: not shown, never allowed', async () => {
    const hospitalAi = (await http().get(`/platform/tenants/${hospital.id}/ai`).set('Cookie', bench.platform).expect(200)).body;
    expect(hospitalAi).toHaveProperty('medicalOptionAllowed', false);
    const secureAi = (await http().get(`/platform/tenants/${secure.id}/ai`).set('Cookie', bench.platform).expect(200)).body;
    expect(secureAi).not.toHaveProperty('medicalOptionAllowed');
    expect((await http().patch(`/platform/tenants/${secure.id}/ai`).set('Cookie', bench.platform).send({ medicalOptionAllowed: true }).expect(400)).body.code).toBe(
      'not_for_profile',
    );
  });

  it('refuses a card number in incidents, comments and public reports for information security, and never echoes it', async () => {
    const refused = await report(sq, secure, sUnit, `Customer card ${CARD} was seen in a log.`).expect(400);
    expect(refused.body).toEqual({ code: 'card_number_detected' });
    expect(JSON.stringify(refused.body)).not.toContain('4111');
    // Dashes, no separators: the same.
    await report(sq, secure, sUnit, 'Card 4111-1111-1111-1111 leaked.').expect(400);
    await report(sq, secure, sUnit, 'Card 4111111111111111 leaked.').expect(400);
    // Not Luhn-valid, or too short: not a card number.
    const ok = (await report(sq, secure, sUnit, 'Ticket 4111 1111 1111 1112 and phone 0501234567.').expect(201)).body;
    expect((await as(sq).post(`/incidents/${ok.id}/comments`).send({ body: `It was ${CARD}.`, visibility: 'everyone' }).expect(400)).body.code).toBe(
      'card_number_detected',
    );
    await as(sq).post(`/incidents/${ok.id}/comments`).send({ body: 'Contained.', visibility: 'everyone' }).expect(201);
    // Without sign-in, by the client's slug: once counted and the client found (security review 34, L3).
    await http().put('/settings/reporting').set('Cookie', secure.cookie).send({ publicReporting: true }).expect(200);
    const publicBody = { type: 'incident', categoryId: Object.values(secure.categories)[0], orgUnitId: sUnit, occurredAt: new Date(Date.now() - 3_600_000).toISOString(), harmLevel: 'mild' };
    expect(
      (await http().post(`/public/reporting/${secure.slug}`).set('X-Forwarded-For', '198.51.100.61').send({ ...publicBody, description: `Card ${CARD}` }).expect(400)).body,
    ).toEqual({ code: 'card_number_detected' });
    // A slug nobody has: not found, as any other, the guard never reached.
    await http().post(`/public/reporting/nobody-${run}`).set('X-Forwarded-For', '198.51.100.62').send({ ...publicBody, description: `Card ${CARD}` }).expect(404);
    // A hospital: as before.
    await report(hq, hospital, hUnit, `A number ${CARD} on a form.`).expect(201);
  });

  it('tells the public form and the follow-up by code the client’s profile, and nothing more of it', async () => {
    for (const [h, unit, profile] of [
      [hospital, hUnit, 'healthcare'],
      [secure, sUnit, 'infosec'],
    ] as const) {
      await http().put('/settings/reporting').set('Cookie', h.cookie).send({ publicReporting: true }).expect(200);
      const form = (await http().get(`/public/reporting/${h.slug}`).set('X-Forwarded-For', '198.51.100.71').expect(200)).body;
      expect(form.industryProfile).toBe(profile);
      const sent = (
        await http()
          .post(`/public/reporting/${h.slug}`)
          .set('X-Forwarded-For', '198.51.100.72')
          .send({ type: 'incident', categoryId: Object.values(h.categories)[0], orgUnitId: unit, occurredAt: new Date(Date.now() - 3_600_000).toISOString(), description: `Seen ${run}.`, harmLevel: 'mild' })
          .expect(201)
      ).body;
      const view = (await http().post(`/public/follow-up/${h.slug}`).set('X-Forwarded-For', '198.51.100.73').send({ code: sent.followUpCode }).expect(200)).body;
      expect(view.hospital).toMatchObject({ industryProfile: profile });
      expect(view.hospital).not.toHaveProperty('accreditationStandard');
    }
  });

  it('security review 34, M2 and L2: every free-text write, whatever the route or the case of its path; identifiers never', async () => {
    const riskBody = async (who: Staff, unit: string, title: string) => {
      const settings = (await as(who).get('/risks/settings').expect(200)).body;
      return {
        orgUnitId: unit,
        categoryId: settings.categories[0].id,
        title: { en: title },
        cause: { en: 'A cause.' },
        event: { en: 'An event.' },
        consequence: { en: 'A consequence.' },
        ownerId: who.id,
        inherent: { likelihood: 3, impact: 3 },
        current: { likelihood: 2, impact: 2 },
      };
    };
    // A risk, which the old guard did not see.
    expect((await as(sq).post('/risks').send(await riskBody(sq, sUnit, `Card ${CARD} in a log`)).expect(400)).body).toEqual({ code: 'card_number_detected' });
    await as(sq).post('/risks').send(await riskBody(sq, sUnit, 'Logs keep too much')).expect(201);
    // An investigation's title, which it did not see either.
    const incident = (await report(sq, secure, sUnit, 'A laptop was lost.').expect(201)).body;
    const open = (title: string) => as(sq).post('/investigations').send({ incidentIds: [incident.id], title: { en: title }, leadId: sq.id });
    expect((await open(`Card ${CARD}`).expect(400)).body).toEqual({ code: 'card_number_detected' });
    await open('Lost laptop').expect(201);
    // The path written in capitals reaches the same route, and the same check.
    expect((await http().post(`/INCIDENTS/${incident.id}/comments`).set('Cookie', sq.cookie).send({ body: `It was ${CARD}.`, visibility: 'everyone' }).expect(400)).body).toEqual({
      code: 'card_number_detected',
    });
    // A hospital writes the same as before.
    await as(hq).post('/risks').send(await riskBody(hq, hUnit, `Card ${CARD} in a log`)).expect(201);
  });

  it('security review 34, L4: a profile change replaces the defaults, clamps the RCA days, and can be run again', async () => {
    const client = await bench.createHospital('switcher');
    const categoryCodes = async () =>
      (await bench.owner.db.select({ code: incidentCategories.code }).from(incidentCategories).where(and(eq(incidentCategories.tenantId, client.id), eq(incidentCategories.active, true))))
        .map((c) => c.code)
        .sort();
    const riskCodes = async () =>
      (await bench.owner.db.select({ code: riskCategories.code }).from(riskCategories).where(and(eq(riskCategories.tenantId, client.id), eq(riskCategories.active, true))))
        .map((r) => r.code)
        .sort();
    const severeRule = async () =>
      (await bench.owner.db.select().from(incidentResponseRules).where(eq(incidentResponseRules.tenantId, client.id))).find((r) => r.harmLevel === 'severe')!;
    const toProfile = (industryProfile: string) => http().patch(`/platform/tenants/${client.id}`).set('Cookie', bench.platform).send({ industryProfile });
    expect(await categoryCodes()).toContain('medication');

    await toProfile('infosec').expect(200);
    expect(await categoryCodes()).toEqual(INFOSEC_INCIDENT_CATEGORIES.map((c) => c.code).sort());
    expect(await riskCodes()).toEqual(INFOSEC_RISK_CATEGORIES.map((c) => c.code).sort());
    expect(await severeRule()).toMatchObject({ triageWithinHours: 4, closeWithinDays: 30 });
    // Ninety days, as information security allows; then back to a hospital: brought to 45.
    const qo = await bench.createStaff(client, 'switchqo', { role: 'quality_officer', orgUnitId: null });
    const settings = (await as(qo).get('/investigations/settings').expect(200)).body;
    await as(qo).patch('/investigations/settings').send({ sentinelDays: 90, revision: settings.revision }).expect(200);
    await toProfile('healthcare').expect(200);
    expect((await as(qo).get('/investigations/settings').expect(200)).body.sentinelDays).toBe(45);
    expect(await categoryCodes()).toContain('medication');
    expect(await categoryCodes()).not.toContain(INFOSEC_INCIDENT_CATEGORIES.find((c) => !['other'].includes(c.code))!.code);
    expect(await severeRule()).toMatchObject(DEFAULT_RESPONSE_RULES.severe);
    // Sent again unchanged: nothing more changes, and nothing fails.
    const before = await categoryCodes();
    await toProfile('healthcare').expect(200);
    expect(await categoryCodes()).toEqual(before);
  });
});
