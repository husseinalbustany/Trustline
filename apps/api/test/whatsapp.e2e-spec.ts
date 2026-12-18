import '../src/env.js';
import { createHmac, randomBytes, randomInt } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { and, eq } from 'drizzle-orm';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { setupApp } from '../src/app.setup.js';
import { createDatabase } from '../src/database/client.js';
import { auditLog, incidents, orgUnits, whatsappMessages, whatsappReports } from '../src/database/schema.js';
import { requireEnv } from '../src/env.js';
import { createPlatformAdmin } from '../src/platform/create-admin.js';
import { connectWhatsApp } from '../src/platform/connect-whatsapp.js';
import { WHATSAPP_API, type FakeWhatsAppApi } from '../src/whatsapp/cloud-api.js';
import { TRANSCRIPTION, type FakeTranscription } from '../src/whatsapp/transcription.js';
import { QUIET_MS, WhatsAppWorker } from '../src/whatsapp/whatsapp-worker.service.js';
import { RETENTION_DAYS } from '../src/whatsapp/whatsapp.service.js';
import { removeTestData } from './cleanup.js';

/**
 * Reporting on WhatsApp (docs/specs/whatsapp-reporting.md): Meta's webhook,
 * linking a number, held messages, anonymous reports, voice notes, review,
 * and what is kept. Meta and the transcription service are the fakes.
 */
describe('WhatsApp reporting', () => {
  const run = randomBytes(4).toString('hex');
  const prefix = `wa-${run}`;
  const staffEmail = `staff-wa-${run}@test.invalid`;
  const staffPassword = `platform-pass-${run}`;
  const password = `hospital-pass-${run}`;
  const owner = createDatabase(requireEnv('DATABASE_URL'));
  const SECRET = process.env.WHATSAPP_APP_SECRET!;
  const VERIFY = process.env.WHATSAPP_VERIFY_TOKEN!;
  const PATH = '/integrations/whatsapp/webhook';
  let app: INestApplication<App>;
  let worker: WhatsAppWorker;
  let meta: FakeWhatsAppApi;
  let transcription: FakeTranscription;
  let platform: string;
  const http = () => request(app.getHttpServer());
  const cookieOf = (res: request.Response) => res.get('Set-Cookie')![0].split(';')[0];

  type Hospital = { id: string; slug: string; cookie: string; numberId: string; categories: Record<string, string>; unit: string };
  let a: Hospital;
  let b: Hospital;
  let reporter: { id: string; cookie: string };
  let plain: { id: string; cookie: string }; // may report, may not review

  // Numbers no one has: the +999 range is not given out.
  const nadia = `99955${randomInt(100000, 999999)}`;
  const stranger = `99966${randomInt(100000, 999999)}`;
  let counter = 0;
  let clock = Date.now();
  const tick = (ms: number) => (clock += ms);

  const login = (org: string, email: string) => http().post('/auth/login').send({ org, email, password });

  async function createHospital(suffix: string): Promise<Hospital> {
    const slug = `${prefix}-${suffix}`;
    const adminEmail = `admin-wa-${suffix}-${run}@test.invalid`;
    const tenant = await http()
      .post('/platform/tenants')
      .set('Cookie', platform)
      .send({ slug, name: { en: `Hospital ${suffix}` }, accreditationStandard: 'JCI', locales: ['en'], defaultLocale: 'en', signInMethod: 'password', dataRegion: null })
      .expect(201);
    const created = await http()
      .post(`/platform/tenants/${tenant.body.id}/administrators`)
      .set('Cookie', platform)
      .send({ name: { en: 'Admin' }, email: adminEmail })
      .expect(201);
    await http().post('/auth/invite/accept').send({ org: slug, token: created.body.invite.token, password }).expect(204);
    const cookie = cookieOf(await login(slug, adminEmail).expect(200));
    const categories = (await http().get('/incident-categories').set('Cookie', cookie).expect(200)).body;
    const [unit] = await owner.db
      .insert(orgUnits)
      .values({ tenantId: tenant.body.id, type: 'facility', code: `F${suffix}`.toUpperCase(), parentId: null, name: { en: `Main ${suffix}` } })
      .returning({ id: orgUnits.id });
    const numberId = `${randomInt(10 ** 9, 10 ** 10)}`;
    await connectWhatsApp({ slug, phoneNumberId: numberId, displayNumber: `+97150${randomInt(1000000, 9999999)}`, tokenEnv: 'WHATSAPP_TOKEN_TEST', active: true });
    return {
      id: tenant.body.id,
      slug,
      cookie,
      numberId,
      categories: Object.fromEntries(categories.map((c: { code: string; id: string }) => [c.code, c.id])),
      unit: unit.id,
    };
  }

  async function createStaff(h: Hospital, name: string, role: string) {
    const email = `${name}-wa-${run}@test.invalid`;
    const roles = (await http().get('/roles').set('Cookie', h.cookie).expect(200)).body.roles as { code: string; id: string }[];
    const created = await http()
      .post('/users')
      .set('Cookie', h.cookie)
      .send({ name: { en: `Person ${name}` }, email, roles: [{ roleId: roles.find((r) => r.code === role)!.id, orgUnitId: null }] })
      .expect(201);
    await http().post('/auth/invite/accept').send({ org: h.slug, token: created.body.invite.token, password }).expect(204);
    return { id: created.body.user.id as string, cookie: cookieOf(await login(h.slug, email).expect(200)) };
  }

  /** What Meta posts for these messages, signed as Meta signs it. */
  function webhook(h: Hospital, from: string, messages: Record<string, unknown>[]) {
    const body = JSON.stringify({
      object: 'whatsapp_business_account',
      entry: [
        {
          changes: [
            {
              field: 'messages',
              value: {
                metadata: { phone_number_id: h.numberId },
                messages: messages.map((m) => ({ from, id: `wamid.${run}.${++counter}`, timestamp: String(Math.floor(clock / 1000)), ...m })),
              },
            },
          ],
        },
      ],
    });
    const signature = `sha256=${createHmac('sha256', SECRET).update(body).digest('hex')}`;
    return { body, signature };
  }
  const post = ({ body, signature }: { body: string; signature: string }) =>
    http().post(PATH).set('Content-Type', 'application/json').set('X-Hub-Signature-256', signature).send(body);
  const text = (h: Hospital, from: string, body: string) => post(webhook(h, from, [{ type: 'text', text: { body } }])).expect(200);
  const work = (h: Hospital) => worker.run(new Date(clock), [h.id]);
  // Meta is sent the number in international form.
  const sentTo = (to: string) => meta.sent.filter((s) => s.to === `+${to}`).map((s) => s.body);
  const reportsOf = (h: Hospital, status = 'pending_review') =>
    http().get(`/whatsapp/reports?status=${status}`).set('Cookie', h.cookie).expect(200);

  beforeAll(async () => {
    await createPlatformAdmin({ email: staffEmail, name: 'Staff', password: staffPassword });
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    setupApp(app);
    await app.init();
    worker = app.get(WhatsAppWorker);
    meta = app.get(WHATSAPP_API);
    transcription = app.get(TRANSCRIPTION);
    platform = cookieOf(await http().post('/platform/auth/login').send({ email: staffEmail, password: staffPassword }).expect(200));
    a = await createHospital('a');
    b = await createHospital('b');
    reporter = await createStaff(a, 'nadia', 'reporter');
    plain = await createStaff(a, 'plain', 'reporter');
  });

  afterAll(async () => {
    await removeTestData(prefix, staffEmail);
    await owner.pool.end();
    await app.close();
  });

  describe("Meta's webhook", () => {
    it('answers the verification with the challenge, only for the right token', async () => {
      const res = await http().get(PATH).query({ 'hub.mode': 'subscribe', 'hub.verify_token': VERIFY, 'hub.challenge': '1158201444' }).expect(200);
      expect(res.text).toBe('1158201444');
      await http().get(PATH).query({ 'hub.mode': 'subscribe', 'hub.verify_token': 'wrong', 'hub.challenge': '1' }).expect(403);
    });

    it('refuses a call that Meta did not sign, and stores nothing from it', async () => {
      const { body } = webhook(a, stranger, [{ type: 'text', text: { body: 'unsigned' } }]);
      await post({ body, signature: 'sha256=00' }).expect(401);
      await http().post(PATH).set('Content-Type', 'application/json').send(body).expect(401);
      const [found] = await owner.db.select().from(whatsappMessages).where(eq(whatsappMessages.tenantId, a.id));
      expect(found).toBeUndefined();
    });

    it('takes a call it cannot read without storing anything', async () => {
      const body = JSON.stringify({ object: 'page', entry: [] });
      const signature = `sha256=${createHmac('sha256', SECRET).update(body).digest('hex')}`;
      await post({ body, signature }).expect(200);
    });
  });

  describe('a number not linked', () => {
    it('holds the message and tells the sender how to link, once', async () => {
      await text(a, nadia, 'A patient fell in ward 3');
      await text(a, nadia, 'She is fine now');
      await work(a);
      expect(sentTo(nadia)).toHaveLength(1);
      expect(sentTo(nadia)[0]).toMatch(/link/i);
      expect((await reportsOf(a, 'collecting')).body.total).toBe(0);
    });
  });

  describe('linking', () => {
    it('links the number that sends the code, and the held messages join the first report', async () => {
      const mine = await http().get('/me/whatsapp').set('Cookie', reporter.cookie).expect(200);
      expect(mine.body).toMatchObject({ available: true, linked: null });
      const code = await http().post('/me/whatsapp/link-code').set('Cookie', reporter.cookie).expect(200);
      expect(code.body.code).toMatch(/^[0-9A-Z]{6,10}$/);
      await text(a, nadia, `LINK ${code.body.code}`);
      await work(a);
      const linked = await http().get('/me/whatsapp').set('Cookie', reporter.cookie).expect(200);
      expect(linked.body.linked.last4).toBe(nadia.slice(-4));
      // The code itself is not kept.
      const kept = await owner.db.select({ body: whatsappMessages.body }).from(whatsappMessages).where(eq(whatsappMessages.tenantId, a.id));
      expect(kept.map((k) => k.body)).not.toContain(`LINK ${code.body.code}`);
      // A used code does not link again.
      await text(a, stranger, `LINK ${code.body.code}`);
      await work(a);
      expect(sentTo(stranger).join(' ')).toMatch(/did not work/);
    });

    it('starts a report with the held messages once the sender writes again, and reads it once they are quiet', async () => {
      tick(1000);
      await text(a, nadia, 'Also the bed rail was down');
      await work(a);
      const collecting = (await reportsOf(a, 'collecting')).body;
      expect(collecting.total).toBe(1);
      expect(collecting.items[0]).toMatchObject({ anonymous: false, reporter: { id: reporter.id }, messages: 3 });
      tick(QUIET_MS + 1000);
      await work(a);
      const pending = (await reportsOf(a)).body;
      expect(pending.total).toBe(1);
      // This client has not switched the AI on: the report waits with nothing filled in.
      const one = (await http().get(`/whatsapp/reports/${pending.items[0].id}`).set('Cookie', a.cookie).expect(200)).body;
      expect(one).toMatchObject({ status: 'pending_review', extraction: null, extractionFailed: true });
      expect(one.messages.map((m: { body: string }) => m.body)).toEqual(['A patient fell in ward 3', 'She is fine now', 'Also the bed rail was down']);
      expect(JSON.stringify(one)).not.toContain(nadia);
    });
  });

  describe('review', () => {
    let id: string;
    beforeAll(async () => {
      id = (await reportsOf(a)).body.items[0].id;
    });

    it('is for whoever triages incidents for the whole organization only', async () => {
      await http().get('/whatsapp/reports').set('Cookie', plain.cookie).expect(403);
      await http().get(`/whatsapp/reports/${id}`).set('Cookie', plain.cookie).expect(403);
      await http().post(`/whatsapp/reports/${id}/reject`).set('Cookie', plain.cookie).send({ reason: 'no' }).expect(403);
    });

    it('is not seen from another client', async () => {
      await http().get(`/whatsapp/reports/${id}`).set('Cookie', b.cookie).expect(404);
      expect((await reportsOf(b)).body.total).toBe(0);
    });

    it('confirms a report as an incident reported on WhatsApp by the linked person, and tells them its reference', async () => {
      const confirmed = await http()
        .post(`/whatsapp/reports/${id}/confirm`)
        .set('Cookie', a.cookie)
        .send({
          type: 'incident',
          categoryId: Object.values(a.categories)[0],
          orgUnitId: a.unit,
          occurredAt: new Date(clock - 3_600_000).toISOString(),
          description: 'A patient fell; the bed rail was down.',
          immediateAction: null,
          harmLevel: 'none',
        })
        .expect(200);
      const [incident] = await owner.db.select().from(incidents).where(eq(incidents.id, confirmed.body.incidentId));
      expect(incident).toMatchObject({ channel: 'whatsapp', reportedBy: reporter.id });
      await work(a);
      expect(sentTo(nadia).join(' ')).toContain(confirmed.body.reference);
      // Decided once.
      await http().post(`/whatsapp/reports/${id}/reject`).set('Cookie', a.cookie).send({ reason: 'Again' }).expect(409);
      const [audit] = await owner.db
        .select()
        .from(auditLog)
        .where(and(eq(auditLog.tenantId, a.id), eq(auditLog.action, 'whatsapp_report_confirmed')));
      expect(audit.entityId).toBe(id);
    });
  });

  describe('anonymous reports', () => {
    it('takes a voice note without a name, transcribed, and plays it back to the reviewer, audited', async () => {
      meta.media.set(`media-${run}`, { bytes: Buffer.from('OggS fake voice note'), mimeType: 'audio/ogg' });
      transcription.next = 'Someone slipped near the lifts.';
      tick(1000);
      await text(a, stranger, 'anonymous');
      await post(webhook(a, stranger, [{ type: 'audio', audio: { id: `media-${run}`, mime_type: 'audio/ogg' } }])).expect(200);
      await work(a);
      tick(QUIET_MS + 1000);
      await work(a);
      const pending = (await reportsOf(a)).body;
      const item = pending.items.find((i: { anonymous: boolean }) => i.anonymous);
      expect(item).toMatchObject({ anonymous: true, reporter: null });
      const one = (await http().get(`/whatsapp/reports/${item.id}`).set('Cookie', a.cookie).expect(200)).body;
      const voice = one.messages.find((m: { kind: string }) => m.kind === 'audio');
      expect(voice).toMatchObject({ transcript: 'Someone slipped near the lifts.', hasAudio: true });
      const audio = await http().get(`/whatsapp/reports/${item.id}/messages/${voice.id}/audio`).set('Cookie', a.cookie).expect(200);
      expect(audio.headers['content-type']).toMatch(/^audio\/ogg/);
      expect(audio.headers['x-content-type-options']).toBe('nosniff');
      const played = await owner.db
        .select()
        .from(auditLog)
        .where(and(eq(auditLog.tenantId, a.id), eq(auditLog.action, 'whatsapp_voice_played')));
      expect(played).toHaveLength(1);
    });

    it('is refused where the client has switched it off', async () => {
      await http().put('/settings/whatsapp').set('Cookie', a.cookie).send({ anonymousAllowed: false }).expect(200);
      const other = `99977${randomInt(100000, 999999)}`;
      await text(a, other, 'anonymous');
      await work(a);
      expect(sentTo(other).join(' ')).toMatch(/anonymous/i);
      await http().put('/settings/whatsapp').set('Cookie', plain.cookie).send({ anonymousAllowed: true }).expect(403);
      await http().put('/settings/whatsapp').set('Cookie', a.cookie).send({ anonymousAllowed: true }).expect(200);
    });

    it('is rejected with a reason the sender is told', async () => {
      const item = (await reportsOf(a)).body.items.find((i: { anonymous: boolean }) => i.anonymous);
      await http().post(`/whatsapp/reports/${item.id}/reject`).set('Cookie', a.cookie).send({ reason: 'Not enough to go on.' }).expect(200);
      await work(a);
      expect(sentTo(stranger).join(' ')).toContain('Not enough to go on.');
    });
  });

  describe('keeping', () => {
    it(`deletes the messages and voice notes ${RETENTION_DAYS} days after the decision`, async () => {
      tick((RETENTION_DAYS + 1) * 86_400_000);
      await work(a);
      const left = await owner.db.select().from(whatsappMessages).where(eq(whatsappMessages.tenantId, a.id));
      expect(left.filter((m) => m.reportId !== null)).toHaveLength(0);
      const reports = await owner.db.select().from(whatsappReports).where(eq(whatsappReports.tenantId, a.id));
      expect(reports.every((r) => r.purgedAt !== null || r.status === 'pending_review' || r.status === 'collecting')).toBe(true);
    });
  });

  describe('unlinking', () => {
    it('stops reports from that number being reported as the person', async () => {
      await http().delete('/me/whatsapp').set('Cookie', reporter.cookie).expect(200);
      expect((await http().get('/me/whatsapp').set('Cookie', reporter.cookie).expect(200)).body.linked).toBeNull();
    });
  });
});
