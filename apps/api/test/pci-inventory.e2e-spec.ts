import '../src/env.js';
import { randomBytes, randomUUID } from 'node:crypto';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { auditLog, emailQueue, inventoryCrypto, notifications, roles, tenants } from '../src/database/schema.js';
import { EmailWorker } from '../src/email/email-worker.service.js';
import { InventoryCheck } from '../src/inventory/inventory-check.service.js';
import { dayOf, shiftDay } from '../src/i18n/time-zones.js';
import { testBench, type Hospital, type Staff, type TestBench } from './support/hospital.js';

/**
 * The PCI inventory (docs/specs/pci-inventory.md): system components, keys
 * and certificates, retired never deleted; reminders before and from a
 * key's or certificate's end date; the card-number guard; the external
 * reviewer of an information-security client only; one client only.
 */
describe('PCI inventory', () => {
  const run = randomBytes(4).toString('hex');
  let bench: TestBench;
  const http = () => bench.http();
  let sec: Hospital;
  let hospital: Hospital;
  let officer: Staff;
  let owner: Staff;
  let reporter: Staff;
  let secReviewer: Staff;
  let hospitalReviewer: Staff;
  let hospitalOfficer: Staff;
  let check: InventoryCheck;
  let today: string;

  const as = (who: { cookie: string }) => ({
    get: (url: string) => http().get(url).set('Cookie', who.cookie),
    post: (url: string) => http().post(url).set('Cookie', who.cookie),
    patch: (url: string) => http().patch(url).set('Cookie', who.cookie),
  });
  const component = (extra: Record<string, unknown> = {}) => ({
    name: { en: `Payment gateway ${run}` },
    purpose: { en: 'Receives card payments from the web shop and passes them to the acquirer.' },
    kind: 'application',
    scope: 'cde',
    location: 'Primary data centre, rack 4',
    ownerId: owner.id,
    ...extra,
  });
  const crypto = (extra: Record<string, unknown> = {}) => ({
    name: { en: `Gateway TLS certificate ${run}` },
    kind: 'certificate',
    algorithm: 'RSA-2048, TLS 1.2 ECDHE-RSA-AES256-GCM-SHA384',
    issuer: 'Example Test CA',
    ownerId: owner.id,
    endsOn: shiftDay(today, 200),
    ...extra,
  });
  type Item = { id: string; reference: string; revision: number; active: boolean; state?: string | null };
  const kinds = async (userId: string) =>
    (await bench.owner.db.select({ kind: notifications.kind }).from(notifications).where(eq(notifications.userId, userId))).map((n) => n.kind);
  const reminders = async (cryptoId: string) =>
    Number(
      (await bench.owner.db.execute<{ count: number }>(sql`select count(*) as count from inventory_crypto_reminders where crypto_id = ${cryptoId}::uuid`)).rows[0]
        .count,
    );

  beforeAll(async () => {
    bench = await testBench('inventory', run);
    check = bench.app.get(InventoryCheck, { strict: false });
    sec = await bench.createHospital('sec', { industryProfile: 'infosec', accreditationStandard: 'PCI_DSS_4' });
    hospital = await bench.createHospital('hosp');
    const [tenant] = await bench.owner.db.select({ timeZone: tenants.timeZone }).from(tenants).where(eq(tenants.id, sec.id));
    today = dayOf(new Date(), tenant.timeZone);
    officer = await bench.createStaff(sec, 'officer', { role: 'quality_officer', orgUnitId: null });
    owner = await bench.createStaff(sec, 'owner', { role: 'reporter', orgUnitId: null });
    reporter = await bench.createStaff(sec, 'reporter', { role: 'reporter', orgUnitId: null });
    secReviewer = await bench.createStaff(sec, 'reviewer', { role: 'external_reviewer', orgUnitId: null });
    hospitalOfficer = await bench.createStaff(hospital, 'hofficer', { role: 'quality_officer', orgUnitId: null });
    hospitalReviewer = await bench.createStaff(hospital, 'hreviewer', { role: 'external_reviewer', orgUnitId: null });
    for (const r of [secReviewer, hospitalReviewer]) {
      await bench.owner.db.execute(
        sql`update users set kind = 'external_reviewer', access_from = ${shiftDay(today, -1)}::date, access_until = ${shiftDay(today, 4)}::date where id = ${r.id}`,
      );
    }
  }, 120_000);

  afterAll(() => bench?.close());

  it('gives the built-in roles their permissions: the inventory to an external reviewer of an information-security client only', async () => {
    const heldBy = async (tenantId: string) => {
      const rows = await bench.owner.db
        .select({ code: roles.code, permissions: roles.permissions })
        .from(roles)
        .where(and(eq(roles.tenantId, tenantId), inArray(roles.code, ['administrator', 'quality_officer', 'external_reviewer', 'reporter'])));
      return (code: string) => rows.find((r) => r.code === code)!.permissions;
    };
    const ofSec = await heldBy(sec.id);
    for (const code of ['administrator', 'quality_officer']) expect(ofSec(code)).toEqual(expect.arrayContaining(['inventory.view', 'inventory.manage']));
    expect(ofSec('external_reviewer')).toContain('inventory.view');
    expect(ofSec('external_reviewer')).not.toContain('inventory.manage');
    expect(ofSec('reporter')).not.toContain('inventory.view');
    expect((await heldBy(hospital.id))('external_reviewer')).not.toContain('inventory.view');
  });

  it('refuses without a session (401), without the permission (403), and invalid input (400)', async () => {
    await http().get('/inventory/components').expect(401);
    await http().post('/inventory/components').send(component()).expect(401);
    await http().get('/inventory/crypto').expect(401);
    await http().post('/inventory/crypto').send(crypto()).expect(401);
    expect((await as(reporter).get('/inventory/components').expect(403)).body).toEqual({ code: 'missing_permission', permission: 'inventory.view' });
    await as(reporter).get('/inventory/crypto').expect(403);
    expect((await as(reporter).post('/inventory/components').send(component()).expect(403)).body.permission).toBe('inventory.manage');
    expect((await as(reporter).post('/inventory/crypto').send(crypto()).expect(403)).body.permission).toBe('inventory.manage');
    // Invalid input.
    await as(officer).post('/inventory/components').send(component({ kind: 'mainframe' })).expect(400);
    await as(officer).post('/inventory/components').send(component({ scope: 'maybe' })).expect(400);
    await as(officer).post('/inventory/components').send(component({ extra: 1 })).expect(400);
    await as(officer).post('/inventory/crypto').send(crypto({ endsOn: 'next year' })).expect(400);
    await as(officer).post('/inventory/crypto').send(crypto({ kind: 'password' })).expect(400);
    // Never the key itself (decision 5): no field takes it.
    await as(officer).post('/inventory/crypto').send(crypto({ privateKey: '-----BEGIN PRIVATE KEY-----' })).expect(400);
    await as(officer).get('/inventory/crypto?state=whenever').expect(400);
    // Not an id: no such item (parseId's answer everywhere).
    await as(officer).get('/inventory/components/not-an-id').expect(404);
    // The owner is this client's active staff: not another client's, not an external reviewer.
    expect((await as(officer).post('/inventory/components').send(component({ ownerId: hospitalOfficer.id })).expect(400)).body.code).toBe('unknown_person');
    expect((await as(officer).post('/inventory/crypto').send(crypto({ ownerId: secReviewer.id })).expect(400)).body.code).toBe('unknown_person');
    // Text in a language the client does not use.
    await as(officer).post('/inventory/components').send(component({ name: { de: 'Zahlungsgateway' } })).expect(400);
  });

  it('keeps a component and a key serving it: references, changes at a revision, retired with a reason, never deleted, audited', async () => {
    let c = (await as(officer).post('/inventory/components').send(component()).expect(201)).body as Item & { scope: string; keys: Item[] };
    expect(c.reference).toMatch(/^SYS-\d{4}-\d{5}$/);
    expect(c).toMatchObject({ scope: 'cde', kind: 'application', active: true, owner: { id: owner.id } });
    let k = (await as(officer).post('/inventory/crypto').send(crypto({ componentId: c.id })).expect(201)).body as Item & { component: { id: string } };
    expect(k.reference).toMatch(/^KEY-\d{4}-\d{5}$/);
    expect(k).toMatchObject({ component: { id: c.id, reference: c.reference }, state: null, issuer: 'Example Test CA' });
    c = (await as(officer).get(`/inventory/components/${c.id}`).expect(200)).body;
    expect(c.keys.map((x) => x.id)).toEqual([k.id]);
    // Changes, at the current revision only.
    c = (await as(officer).patch(`/inventory/components/${c.id}`).send({ revision: c.revision, scope: 'connected' }).expect(200)).body;
    expect(c).toMatchObject({ scope: 'connected', revision: 2 });
    expect((await as(officer).patch(`/inventory/components/${c.id}`).send({ revision: 1, scope: 'cde' }).expect(409)).body.code).toBe('stale_item');
    k = (await as(officer).patch(`/inventory/crypto/${k.id}`).send({ revision: k.revision, endsOn: shiftDay(today, 300), algorithm: 'ECDSA P-256' }).expect(200)).body;
    expect(k).toMatchObject({ endsOn: shiftDay(today, 300), algorithm: 'ECDSA P-256', revision: 2 });
    // A component that does not exist here.
    expect((await as(officer).patch(`/inventory/crypto/${k.id}`).send({ revision: k.revision, componentId: randomUUID() }).expect(400)).body.code).toBe('unknown_component');
    // Retired with a reason; then neither changed nor retired again.
    await as(officer).post(`/inventory/crypto/${k.id}/retire`).send({ revision: k.revision }).expect(400);
    k = (await as(officer).post(`/inventory/crypto/${k.id}/retire`).send({ revision: k.revision, reason: { en: 'Replaced by the renewed certificate.' } }).expect(200)).body;
    expect(k).toMatchObject({ active: false, retiredReason: { en: 'Replaced by the renewed certificate.' } });
    expect((await as(officer).patch(`/inventory/crypto/${k.id}`).send({ revision: k.revision, algorithm: 'RSA-4096' }).expect(409)).body.code).toBe('item_retired');
    c = (await as(officer).post(`/inventory/components/${c.id}/retire`).send({ revision: c.revision, reason: { en: 'Decommissioned.' } }).expect(200)).body;
    expect(c.active).toBe(false);
    // A retired component serves no new key.
    expect((await as(officer).post('/inventory/crypto').send(crypto({ componentId: c.id })).expect(400)).body.code).toBe('component_retired');
    // Still listed, as history.
    const retired = (await as(officer).get('/inventory/components?status=retired').expect(200)).body.items.map((i: Item) => i.id);
    expect(retired).toContain(c.id);
    // Audited.
    const actions = (await bench.owner.db.select({ action: auditLog.action }).from(auditLog).where(and(eq(auditLog.tenantId, sec.id), inArray(auditLog.entityId, [c.id, k.id])))).map(
      (a) => a.action,
    );
    expect(actions).toEqual(
      expect.arrayContaining([
        'inventory_component_created',
        'inventory_component_updated',
        'inventory_component_retired',
        'inventory_crypto_created',
        'inventory_crypto_updated',
        'inventory_crypto_retired',
      ]),
    );
    // No free text in the audit (security review 36, M1): that a reason was given, that the algorithm changed.
    const entries = await bench.owner.db
      .select({ action: auditLog.action, changes: auditLog.changes })
      .from(auditLog)
      .where(and(eq(auditLog.tenantId, sec.id), inArray(auditLog.entityId, [c.id, k.id])));
    const of = (action: string) => entries.find((e) => e.action === action)!.changes as Record<string, unknown>;
    expect(of('inventory_crypto_retired')).toEqual({ reasonGiven: true });
    expect(of('inventory_component_retired')).toEqual({ reasonGiven: true });
    expect(of('inventory_crypto_updated').changed).toEqual(expect.arrayContaining(['algorithm', 'endsOn']));
    expect(of('inventory_crypto_updated')).not.toHaveProperty('algorithm');
    expect(of('inventory_crypto_created')).not.toHaveProperty('algorithm');
    const written = JSON.stringify(entries.map((e) => e.changes));
    for (const text of ['Replaced by the renewed certificate.', 'Decommissioned.', 'ECDSA P-256', 'RSA-2048']) expect(written).not.toContain(text);
    // The application may not delete either.
    await expect(
      bench.owner.db.transaction(async (tx) => {
        await tx.execute(sql`set local role trustline_app`);
        await tx.execute(sql`select set_config('app.tenant_id', ${sec.id}, true)`);
        await tx.execute(sql`delete from inventory_crypto where id = ${k.id}::uuid`);
      }),
    ).rejects.toThrow();
  });

  it('reminds the owner and the keepers before and from the end date, once per item and end date, never for a retired one', async () => {
    const soon = (await as(officer).post('/inventory/crypto').send(crypto({ endsOn: shiftDay(today, 10) })).expect(201)).body as Item;
    const past = (await as(officer).post('/inventory/crypto').send(crypto({ kind: 'key', issuer: null, algorithm: 'AES-256', endsOn: shiftDay(today, -1) })).expect(201))
      .body as Item;
    const gone = (await as(officer).post('/inventory/crypto').send(crypto({ endsOn: shiftDay(today, 5) })).expect(201)).body as Item;
    await as(officer).post(`/inventory/crypto/${gone.id}/retire`).send({ revision: gone.revision, reason: { en: 'Revoked.' } }).expect(200);
    expect((await as(officer).get('/inventory/crypto?state=expired').expect(200)).body.items.map((i: Item) => i.id)).toContain(past.id);
    expect((await as(officer).get('/inventory/crypto?state=expiring').expect(200)).body.items.map((i: Item) => i.id)).toContain(soon.id);
    expect((await as(officer).get(`/inventory/crypto/${soon.id}`).expect(200)).body.state).toBe('expiring');

    expect(await check.run(new Date(), [sec.id])).toMatchObject({ clients: 1, failed: 0 });
    await check.run(new Date(), [sec.id]);
    expect(await kinds(owner.id)).toEqual(expect.arrayContaining(['inventory_crypto_expiring', 'inventory_crypto_expired']));
    expect(await kinds(officer.id)).toEqual(expect.arrayContaining(['inventory_crypto_expiring', 'inventory_crypto_expired']));
    expect(await kinds(reporter.id)).not.toContain('inventory_crypto_expiring');
    // Once each; none for the retired one.
    expect(await reminders(soon.id)).toBe(1);
    expect(await reminders(past.id)).toBe(1);
    expect(await reminders(gone.id)).toBe(0);
    // A new end date gives new reminders.
    const renewed = (await as(officer).patch(`/inventory/crypto/${soon.id}`).send({ revision: soon.revision, endsOn: shiftDay(today, 20) }).expect(200)).body as Item;
    expect(renewed.state).toBe('expiring');
    await check.run(new Date(), [sec.id]);
    expect(await reminders(soon.id)).toBe(2);
    const [row] = await bench.owner.db.select({ endsOn: inventoryCrypto.endsOn }).from(inventoryCrypto).where(eq(inventoryCrypto.id, soon.id));
    expect(row.endsOn).toBe(shiftDay(today, 20));
  });

  it('quality review 10, item 5: emails the owner and the keepers when a key or certificate nears or passes its end date', async () => {
    const soon = (await as(officer).post('/inventory/crypto').send(crypto({ endsOn: shiftDay(today, 12) })).expect(201)).body as Item;
    const past = (await as(officer).post('/inventory/crypto').send(crypto({ kind: 'key', issuer: null, algorithm: 'AES-256', endsOn: shiftDay(today, -2) })).expect(201)).body as Item;
    await check.run(new Date(), [sec.id]);
    const mails = (
      await bench.owner.db
        .select({ kind: notifications.kind, userId: notifications.userId, data: notifications.data, category: emailQueue.category })
        .from(emailQueue)
        .innerJoin(notifications, eq(notifications.id, emailQueue.notificationId))
        .where(eq(emailQueue.tenantId, sec.id))
    ).filter((m) => [soon.id, past.id].includes((m.data as { cryptoId?: string }).cryptoId ?? ''));
    const to = (id: string, kind: string) => new Set(mails.filter((m) => m.kind === kind && (m.data as { cryptoId: string }).cryptoId === id).map((m) => m.userId));
    expect(to(soon.id, 'inventory_crypto_expiring').has(owner.id)).toBe(true);
    expect(to(soon.id, 'inventory_crypto_expiring').has(officer.id)).toBe(true);
    expect(to(past.id, 'inventory_crypto_expired').has(owner.id)).toBe(true);
    expect(mails.every((m) => m.category === 'immediate')).toBe(true);
    expect(mails.some((m) => m.userId === reporter.id)).toBe(false);

    await bench.app.get(EmailWorker, { strict: false }).run(new Date(), [sec.id]);
    const sent = (
      await bench.owner.db.execute<{ subject: string; text_body: string }>(sql`
        select o.subject, o.text_body from email_outbox o join email_queue q on q.id = o.queue_id
        where o.tenant_id = ${sec.id} and q.user_id = ${owner.id} and q.category = 'immediate'`)
    ).rows;
    const expired = sent.find((m) => m.subject === `Key or certificate ${past.reference} has reached its end date`)!;
    expect(expired.text_body).toContain(`/en/inventory/crypto/${past.id}`);
    expect(sent.some((m) => m.subject.startsWith(`Key or certificate ${soon.reference} reaches its end date on `))).toBe(true);
  });

  it('refuses a card number in any of its text, for an information-security client', async () => {
    expect((await as(officer).post('/inventory/components').send(component({ name: { en: 'Card 4111 1111 1111 1111' } })).expect(400)).body).toEqual({
      code: 'card_number_detected',
    });
    expect((await as(officer).post('/inventory/components').send(component({ location: 'Rack 4111111111111111' })).expect(400)).body).toEqual({
      code: 'card_number_detected',
    });
    expect((await as(officer).post('/inventory/crypto').send(crypto({ issuer: 'CA 4111111111111111' })).expect(400)).body).toEqual({ code: 'card_number_detected' });
  });

  it('refuses key material in any of its text, for every client (400 secret_detected)', async () => {
    const pem = '-----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC7\n-----END PRIVATE KEY-----';
    const base64 = 'MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC7VJTUt9Us8cKj';
    const hex = '603deb1015ca71be2b73aef0857d77811f352c073b6108d72d9810a30914dff4';
    const ssh = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIG';
    const refused = async (url: string, payload: Record<string, unknown>, who = officer) =>
      expect((await as(who).post(url).send(payload).expect(400)).body).toEqual({ code: 'secret_detected' });
    await refused('/inventory/crypto', crypto({ purpose: { en: `Key for the gateway: ${pem}` } }));
    await refused('/inventory/crypto', crypto({ algorithm: hex }));
    await refused('/inventory/crypto', crypto({ algorithm: `AES-256 ${hex.toUpperCase()}` }));
    await refused('/inventory/crypto', crypto({ issuer: base64 }));
    await refused('/inventory/crypto', crypto({ name: { en: ssh } }));
    await refused('/inventory/components', component({ location: `Vault ${base64}` }));
    await refused('/inventory/components', component({ purpose: { en: ssh.replace('ssh-ed25519', 'ssh-rsa') } }));
    // In a change and a retire reason too.
    const k = (await as(officer).post('/inventory/crypto').send(crypto()).expect(201)).body as Item;
    expect((await as(officer).patch(`/inventory/crypto/${k.id}`).send({ revision: k.revision, purpose: { en: pem } }).expect(400)).body).toEqual({ code: 'secret_detected' });
    expect((await as(officer).post(`/inventory/crypto/${k.id}/retire`).send({ revision: k.revision, reason: { en: `Rotated, old key ${hex}` } }).expect(400)).body).toEqual({
      code: 'secret_detected',
    });
    // For a hospital as well: it is no card guard.
    await refused('/inventory/crypto', crypto({ ownerId: hospitalOfficer.id, algorithm: hex }), hospitalOfficer);
    // What identifies a key still passes: a cipher suite, a fingerprint written grouped.
    const fine = (await as(officer)
      .post('/inventory/crypto')
      .send(
        crypto({
          algorithm: 'TLS_ECDHE_ECDSA_WITH_CHACHA20_POLY1305_SHA256',
          purpose: { en: 'SHA-256 fingerprint 3A:7F:1C:9B:22:E4:0D:5A:88:61:F2:3C:AB:90:4E:17:6D:C3:58:0F:91:2B:EA:74:3D:66:18:C5:0B:F9:27:4A' },
        }),
      )
      .expect(201)).body as Item;
    expect(fine.reference).toMatch(/^KEY-/);
  });

  it('lets an information-security client’s external reviewer read it, never keep it; not a hospital’s', async () => {
    const c = (await as(officer).post('/inventory/components').send(component()).expect(201)).body as Item;
    await as(secReviewer).get('/inventory/components').expect(200);
    await as(secReviewer).get(`/inventory/components/${c.id}`).expect(200);
    await as(secReviewer).get('/inventory/crypto').expect(200);
    expect((await as(secReviewer).post('/inventory/components').send(component()).expect(403)).body.code).toMatch(/missing_permission|read_only_access/);
    expect((await as(hospitalReviewer).get('/inventory/components').expect(403)).body.code).toBe('missing_permission');
  });

  it('stays within one client: another client’s item is 404 on every route', async () => {
    const c = (await as(officer).post('/inventory/components').send(component()).expect(201)).body as Item;
    const k = (await as(officer).post('/inventory/crypto').send(crypto({ componentId: c.id })).expect(201)).body as Item;
    await as(hospitalOfficer).get(`/inventory/components/${c.id}`).expect(404);
    await as(hospitalOfficer).patch(`/inventory/components/${c.id}`).send({ revision: c.revision, scope: 'out_of_scope' }).expect(404);
    await as(hospitalOfficer).post(`/inventory/components/${c.id}/retire`).send({ revision: c.revision, reason: { en: 'x' } }).expect(404);
    await as(hospitalOfficer).get(`/inventory/crypto/${k.id}`).expect(404);
    await as(hospitalOfficer).patch(`/inventory/crypto/${k.id}`).send({ revision: k.revision, algorithm: 'x' }).expect(404);
    await as(hospitalOfficer).post(`/inventory/crypto/${k.id}/retire`).send({ revision: k.revision, reason: { en: 'x' } }).expect(404);
    // Nor may it point a key of its own at it.
    expect((await as(hospitalOfficer).post('/inventory/crypto').send(crypto({ ownerId: hospitalOfficer.id, componentId: c.id })).expect(400)).body.code).toBe('unknown_component');
    expect((await as(hospitalOfficer).get('/inventory/components').expect(200)).body.items.map((i: Item) => i.id)).not.toContain(c.id);
    expect((await as(hospitalOfficer).get('/inventory/crypto').expect(200)).body.items.map((i: Item) => i.id)).not.toContain(k.id);
    await as(officer).get(`/inventory/crypto/${randomUUID()}`).expect(404);
  });

  it('offers any active member of staff as an owner (for=inventory), to those who keep the inventory for the whole organization only', async () => {
    await http().get('/people?for=inventory').expect(401);
    expect((await as(reporter).get('/people?for=inventory').expect(403)).body).toEqual({ code: 'missing_permission', permission: 'inventory.manage' });
    // Reading is not keeping: the external reviewer reads the inventory but chooses no one.
    await as(secReviewer).get('/people?for=inventory').expect(403);
    // inventory.manage over one unit counts for nothing, as on the inventory's routes.
    const unit = await bench.createUnit(sec, 'department', 'DI', null);
    await bench.createRole(sec, `imanage_${run}`, ['inventory.manage']);
    const unitKeeper = await bench.createStaff(sec, 'unitkeeper', { role: `imanage_${run}`, orgUnitId: unit });
    expect((await as(unitKeeper).get('/people?for=inventory').expect(403)).body).toEqual({ code: 'missing_permission', permission: 'inventory.manage' });
    expect((await as(unitKeeper).get('/people/filters?for=inventory').expect(403)).body.permission).toBe('inventory.manage');
    await as(unitKeeper).post('/inventory/components').send(component()).expect(403);
    // For the whole organization: this client's staff, never an external reviewer, never another client's.
    const ids = ((await as(officer).get('/people?for=inventory').expect(200)).body as { items: { id: string }[] }).items.map((p) => p.id);
    expect(ids).toEqual(expect.arrayContaining([owner.id, reporter.id]));
    expect(ids).not.toContain(secReviewer.id);
    expect(ids).not.toContain(hospitalOfficer.id);
    await as(officer).get('/people/filters?for=inventory').expect(200);
  });

  it('answers as if it did not exist for a client without the module, and sends it no reminder', async () => {
    const without = await bench.createHospital('noinventory', { industryProfile: 'infosec', accreditationStandard: 'PCI_DSS_4' });
    await bench.withoutModules(without, ['inventory']);
    await http().get('/inventory/components').set('Cookie', without.cookie).expect(404);
    // Nor its people picker: the permission belongs to a module the client does not have.
    expect((await http().get('/people?for=inventory').set('Cookie', without.cookie).expect(403)).body.permission).toBe('inventory.manage');
    expect(await check.run(new Date(), [without.id])).toMatchObject({ clients: 1, notified: 0, failed: 0 });
  });
});
