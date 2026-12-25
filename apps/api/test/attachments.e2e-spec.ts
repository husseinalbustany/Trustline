import '../src/env.js';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { attachments, auditLog, controlCheckOccurrences, riskReviews, tenants } from '../src/database/schema.js';
import { AttachmentRegistry } from '../src/attachments/registry.js';
import { TenantDb } from '../src/database/tenant-db.service.js';
import { dayOf, shiftDay } from '../src/i18n/time-zones.js';
import { testBench, type Hospital, type Staff, type TestBench } from './support/hospital.js';

/** The smallest valid PNG: a 1×1 pixel. */
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c63000100000500010d0a2db40000000049454e44ae426082', 'hex');
/** A card number that passes the Luhn check (a test number). */
const CARD = '4111 1111 1111 1111';

type Attachment = { id: string; sha256: string; fileName: string; contentType: string; scanStatus: string; removed: unknown; canRemove?: boolean };

/**
 * Evidence file attachments (docs/specs/attachments.md): added to, listed on,
 * downloaded from and removed from records by each record's own rules; never
 * served inline; the card-number guard on names and text files; audited with
 * the file's hash; kept apart per client.
 */
describe('evidence file attachments', () => {
  const run = randomBytes(4).toString('hex');
  let bench: TestBench;
  const http = () => bench.http();
  let h: Hospital;
  let other: Hospital;
  let d1: string;
  let d2: string;
  let quality: Staff;
  let nurse: Staff;
  let d2Viewer: Staff;
  let d1Viewer: Staff;
  let otherQuality: Staff;
  let today: string;
  let incident: { id: string; reference: string };
  let png: Attachment;

  const as = (who: { cookie: string }) => ({
    get: (url: string) => http().get(url).set('Cookie', who.cookie),
    post: (url: string) => http().post(url).set('Cookie', who.cookie),
  });
  const upload = (who: { cookie: string }, query: Record<string, string>, bytes: Buffer, name: string) =>
    http()
      .post(`/attachments?${new URLSearchParams(query)}`)
      .set('Cookie', who.cookie)
      .set('Content-Type', 'application/octet-stream')
      .set('X-File-Name', encodeURIComponent(name))
      .send(bytes);
  const onIncident = (purpose = 'evidence') => ({ recordType: 'incident', recordId: incident.id, purpose });
  const binary = (who: { cookie: string }, url: string) =>
    as(who)
      .get(url)
      .buffer(true)
      .parse((r, done) => {
        const chunks: Buffer[] = [];
        r.on('data', (c: Buffer) => chunks.push(c));
        r.on('end', () => done(null, Buffer.concat(chunks)));
      });
  const audits = (action: string) =>
    bench.owner.db.select({ entityType: auditLog.entityType, entityId: auditLog.entityId, changes: auditLog.changes }).from(auditLog).where(and(eq(auditLog.tenantId, h.id), eq(auditLog.action, action)));

  beforeAll(async () => {
    bench = await testBench('attach', run);
    // The information-security profile: the card-number guard is on.
    h = await bench.createHospital('main', { industryProfile: 'infosec', accreditationStandard: 'PCI_DSS_4' });
    other = await bench.createHospital('other');
    const [tenant] = await bench.owner.db.select({ timeZone: tenants.timeZone }).from(tenants).where(eq(tenants.id, h.id));
    today = dayOf(new Date(), tenant.timeZone);
    d1 = await bench.createUnit(h, 'department', 'D1', null);
    d2 = await bench.createUnit(h, 'department', 'D2', null);
    await bench.createRole(h, `viewer_${run}`, ['incidents.view']);
    quality = await bench.createStaff(h, 'quality', { role: 'quality_officer', orgUnitId: null });
    nurse = await bench.createStaff(h, 'nurse', { role: 'reporter', orgUnitId: d1 });
    d1Viewer = await bench.createStaff(h, 'd1viewer', { role: `viewer_${run}`, orgUnitId: d1 });
    d2Viewer = await bench.createStaff(h, 'd2viewer', { role: `viewer_${run}`, orgUnitId: d2 });
    otherQuality = await bench.createStaff(other, 'quality', { role: 'quality_officer', orgUnitId: null });
    incident = (
      await as(nurse)
        .post('/incidents')
        .send({ type: 'incident', categoryId: Object.values(h.categories)[0], orgUnitId: d1, occurredAt: new Date(Date.now() - 3_600_000).toISOString(), description: `Phishing email reported ${run}.`, harmLevel: 'none', anonymous: false })
        .expect(201)
    ).body;
  }, 120_000);

  afterAll(async () => {
    await bench?.close();
  });

  it('has every record type registered by its module when the application starts', () => {
    expect(bench.app.get(AttachmentRegistry).registered().sort()).toEqual(['action', 'control_check_occurrence', 'document', 'incident', 'investigation', 'provider_review', 'risk_review']);
  });

  it('takes a file on a record for those who may add to it, hashed and audited', async () => {
    await http().post(`/attachments?${new URLSearchParams(onIncident())}`).set('Content-Type', 'application/octet-stream').send(PNG).expect(401);
    png = (await upload(quality, onIncident(), PNG, 'alert screenshot.png').expect(201)).body;
    expect(png).toMatchObject({ fileName: 'alert screenshot.png', contentType: 'image/png', scanStatus: 'not_scanned', removed: null, sha256: createHash('sha256').update(PNG).digest('hex') });
    expect(png).not.toHaveProperty('storageKey');
    const [entry] = (await audits('attachment_added')).filter((e) => (e.changes as { sha256: string }).sha256 === png.sha256);
    expect(entry).toMatchObject({ entityType: 'incident', entityId: incident.id, changes: { recordType: 'incident', recordId: incident.id, purpose: 'evidence', fileName: 'alert screenshot.png', sizeBytes: PNG.length } });
    // The record's rows are stored with the client's id.
    const [row] = await bench.owner.db.select({ tenantId: attachments.tenantId, storageKey: attachments.storageKey }).from(attachments).where(eq(attachments.id, png.id));
    expect(row).toEqual({ tenantId: h.id, storageKey: `${h.id}/${png.id}` });
  });

  it('refuses bad input, types it does not take, and what is too large', async () => {
    await upload(quality, { ...onIncident(), extra: '1' }, PNG, 'a.png').expect(400);
    await upload(quality, { recordType: 'incident', recordId: 'nope', purpose: 'evidence' }, PNG, 'a.png').expect(400);
    await upload(quality, onIncident(), Buffer.alloc(0), 'a.png').expect(400);
    expect((await upload(quality, onIncident('supporting'), PNG, 'a.png').expect(400)).body.code).toBe('purpose_not_allowed');
    // Decided by the bytes, not the name or the browser.
    expect((await upload(quality, onIncident(), Buffer.from('<html><script>alert(1)</script></html>'), 'page.html').expect(415)).body.code).toBe('file_type_not_allowed');
    expect((await upload(quality, onIncident(), PNG, 'renamed.pdf').expect(415)).body.code).toBe('file_type_not_allowed');
    expect((await upload(quality, onIncident(), Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), 'logo.txt').expect(201)).body.contentType).toBe('text/plain');
    expect((await upload(quality, onIncident(), Buffer.alloc(21 * 1024 * 1024, 1), 'big.png').expect(413)).body).toEqual({ statusCode: 413, message: 'Payload Too Large', code: 'file_too_large', max: 20 * 1024 * 1024 });
    // A form posted from elsewhere cannot carry a file: only raw bytes are read.
    await http().post(`/attachments?${new URLSearchParams(onIncident())}`).set('Cookie', quality.cookie).field('x', 'y').attach('file', PNG, 'a.png').expect(415);
  });

  it('keeps card numbers out of names and text files, saying nothing of them', async () => {
    const named = await upload(quality, onIncident(), PNG, `card ${CARD}.png`).expect(400);
    expect(named.body).toEqual({ code: 'card_number_detected' });
    const csv = await upload(quality, onIncident(), Buffer.from(`date,card,amount\n2026-12-01,${CARD},10.00\n`), 'export.csv').expect(400);
    expect(csv.body.code).toBe('card_number_detected');
    expect(JSON.stringify(csv.body)).not.toContain('4111');
    await upload(quality, onIncident(), Buffer.from('date,merchant,amount\n2026-12-01,ACME,10.00\n'), 'export.csv').expect(201);
  });

  it('shows the files only to those who see the record in full, and lets only some add or remove', async () => {
    const list = (await as(quality).get(`/attachments?recordType=incident&recordId=${incident.id}`).expect(200)).body;
    expect(list.canAdd).toBe(true);
    expect(list.items.map((i: Attachment) => i.id)).toContain(png.id);
    // Its reporter, who sees it only as such: as if there were none.
    await as(nurse).get(`/attachments?recordType=incident&recordId=${incident.id}`).expect(404);
    // They may add the photos taken with it until it is triaged, still without seeing any (the mobile app).
    await upload(nurse, onIncident(), PNG, 'mine.png').expect(201);
    await as(nurse).get(`/attachments?recordType=incident&recordId=${incident.id}`).expect(404);
    await as(nurse).get(`/attachments/${png.id}/download`).expect(404);
    // A viewer of another department sees nothing of it.
    await as(d2Viewer).get(`/attachments?recordType=incident&recordId=${incident.id}`).expect(404);
    // A viewer of its department sees it, may not add or remove.
    const seen = (await as(d1Viewer).get(`/attachments?recordType=incident&recordId=${incident.id}`).expect(200)).body;
    expect(seen.canAdd).toBe(false);
    // Who sent the reporter's photo is told only to those told who reported: not to this viewer, nor by their list.
    expect(seen.items.find((i: Attachment) => i.fileName === 'mine.png').uploadedBy).toBeNull();
    expect(JSON.stringify(seen)).not.toContain(nurse.id);
    expect(seen.items.find((i: Attachment) => i.id === png.id).uploadedBy.id).toBe(quality.id);
    expect(seen.items.find((i: Attachment) => i.id === png.id).canRemove).toBe(false);
    expect((await upload(d1Viewer, onIncident(), PNG, 'x.png').expect(403)).body.code).toBe('missing_permission');
    expect((await as(d1Viewer).post(`/attachments/${png.id}/remove`).send({ reason: 'x' }).expect(403)).body.code).toBe('missing_permission');
  });

  it('downloads, never inline, checked against its hash, audited', async () => {
    const res = await binary(d1Viewer, `/attachments/${png.id}/download`).expect(200);
    expect(Buffer.compare(res.body as Buffer, PNG)).toBe(0);
    expect(res.headers).toMatchObject({
      'content-type': 'application/octet-stream',
      'x-content-type-options': 'nosniff',
      'content-security-policy': "sandbox; default-src 'none'",
      'cache-control': 'no-store',
      'x-content-sha256': png.sha256,
    });
    expect(res.headers['content-disposition']).toBe(`attachment; filename="alert screenshot.png"; filename*=UTF-8''alert%20screenshot.png`);
    expect((await audits('attachment_downloaded')).map((e) => e.changes)).toContainEqual({ recordType: 'incident', recordId: incident.id, sha256: png.sha256 });
    await as(quality).get('/attachments/not-a-uuid/download').expect(404);
  });

  it('keeps each client apart: another client\'s record or file is not found, and the database refuses a crossing', async () => {
    await as(otherQuality).get(`/attachments?recordType=incident&recordId=${incident.id}`).expect(404);
    await upload(otherQuality, onIncident(), PNG, 'x.png').expect(404);
    await as(otherQuality).get(`/attachments/${png.id}/download`).expect(404);
    await as(otherQuality).post(`/attachments/${png.id}/remove`).send({ reason: 'x' }).expect(404);
    const db = bench.app.get(TenantDb);
    // A row naming another client's record is refused by the database.
    const crossing = await db
      .withTenant(other.id, (tx) =>
        tx.insert(attachments).values({ tenantId: other.id, recordType: 'incident', recordId: incident.id, purpose: 'evidence', fileName: 'x.png', contentType: 'image/png', sizeBytes: 1, sha256: 'a'.repeat(64), storageKey: `${other.id}/x`, scanStatus: 'not_scanned', uploadedBy: otherQuality.id }),
      )
      .then(() => null, (e: { cause?: { constraint?: string } }) => e.cause?.constraint);
    expect(crossing).toBe('attachments_record_exists');
    // A file is written once.
    const rewrite = await db
      .withTenant(h.id, (tx) => tx.update(attachments).set({ sha256: 'b'.repeat(64) }).where(eq(attachments.id, png.id)))
      .then(() => null, (e: { cause?: { constraint?: string } }) => e.cause?.constraint);
    expect(rewrite).toBe('attachments_written_once');
    // And never deleted by the application.
    await expect(db.withTenant(h.id, (tx) => tx.delete(attachments).where(eq(attachments.id, png.id)))).rejects.toThrow();
  });

  it('removes with a reason, deleting the bytes, while the record is open; audited', async () => {
    await as(quality).post(`/attachments/${png.id}/remove`).send({}).expect(400);
    const removed = (await as(quality).post(`/attachments/${png.id}/remove`).send({ reason: 'Wrong screenshot' }).expect(200)).body;
    expect(removed.removed).toMatchObject({ by: { id: quality.id }, reason: 'Wrong screenshot' });
    expect((await as(quality).get(`/attachments/${png.id}/download`).expect(409)).body.code).toBe('file_removed');
    expect((await as(quality).post(`/attachments/${png.id}/remove`).send({ reason: 'again' }).expect(409)).body.code).toBe('already_removed');
    expect((await audits('attachment_removed')).map((e) => e.changes)).toContainEqual({ recordType: 'incident', recordId: incident.id, sha256: png.sha256, reason: 'Wrong screenshot' });
    // Closed, the record takes no file and loses none.
    const kept = (await upload(quality, onIncident(), PNG, 'kept.png').expect(201)).body as Attachment;
    await as(quality).post(`/incidents/${incident.id}/triage`).send({ harmLevel: 'none', isSentinel: false, ownerUnitId: d1 }).expect(200);
    await as(quality).post(`/incidents/${incident.id}/status`).send({ to: 'closed', note: 'Blocked the sender.' }).expect(200);
    expect((await upload(quality, onIncident(), PNG, 'late.png').expect(409)).body.code).toBe('record_closed');
    expect((await as(quality).post(`/attachments/${kept.id}/remove`).send({ reason: 'x' }).expect(409)).body.code).toBe('record_closed');
    const list = (await as(quality).get(`/attachments?recordType=incident&recordId=${incident.id}`).expect(200)).body;
    expect(list.canAdd).toBe(false);
    // Still downloadable once closed.
    await binary(quality, `/attachments/${kept.id}/download`).expect(200);
  });

  it('takes an action\'s completion evidence from its owner, and a provider review\'s evidence from those who manage the register', async () => {
    const action = (
      await as(quality)
        .post('/actions')
        .send({ title: { en: `Rotate the leaked key ${run}` }, ownerId: nurse.id, orgUnitId: d1, dueOn: shiftDay(today, 7), strength: 'stronger' })
        .expect(201)
    ).body as { id: string; revision: number };
    const proof = (await upload(nurse, { recordType: 'action', recordId: action.id, purpose: 'completion_evidence' }, Buffer.from('Key rotated at 10:02, old key revoked.\n'), 'rotation.log').expect(201)).body;
    expect(proof).toMatchObject({ purpose: 'completion_evidence', contentType: 'text/plain' });
    expect((await upload(nurse, { recordType: 'action', recordId: action.id, purpose: 'supporting' }, PNG, 'a.png').expect(400)).body.code).toBe('purpose_not_allowed');
    await upload(otherQuality, { recordType: 'action', recordId: action.id, purpose: 'evidence' }, PNG, 'a.png').expect(404);

    const provider = (await as(quality).post('/providers').send({ name: { en: `Card processor ${run}` }, services: { en: 'Settles card payments.' }, accountData: 'handles', ownerId: quality.id }).expect(201)).body as { id: string; revision: number };
    const reviewed = (await as(quality).post(`/providers/${provider.id}/reviews`).send({ reviewedOn: today, outcome: 'compliant', aocDate: shiftDay(today, -10), revision: provider.revision }).expect(201)).body as { reviews: { id: string }[] };
    const review = reviewed.reviews[0].id;
    const pdf = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');
    const aoc = (await upload(quality, { recordType: 'provider_review', recordId: review, purpose: 'evidence' }, pdf, 'AOC 2026.pdf').expect(201)).body;
    expect(aoc.contentType).toBe('application/pdf');
    const [filed] = (await audits('attachment_added')).filter((e) => (e.changes as { sha256: string }).sha256 === aoc.sha256);
    expect(filed).toMatchObject({ entityType: 'provider', entityId: provider.id });
    // A reporter who is not its owner does not see the register's files.
    await as(nurse).get(`/attachments?recordType=provider_review&recordId=${review}`).expect(404);
    await as(otherQuality).get(`/attachments?recordType=provider_review&recordId=${review}`).expect(404);
  });

  it('takes a control check occurrence\'s evidence from its performer and compliance managers until it is signed', async () => {
    const password = `hospital-pass-${run}`;
    const reviewer = await bench.createStaff(h, 'checkreviewer', { role: 'quality_officer', orgUnitId: null });
    const check = (
      await as(quality)
        .post('/compliance/checks')
        .send({ title: { en: `Quarterly review ${run}` }, requirements: ['12.4.2'], frequencyMonths: 3, performerId: nurse.id, reviewerId: reviewer.id, firstDueOn: today })
        .expect(201)
    ).body as { id: string };
    const occurrences = async () => ((await as(quality).get(`/compliance/checks/${check.id}`).expect(200)).body as { occurrences: { id: string; status: string; performedAt: string | null }[] }).occurrences;
    const [occurrence] = await occurrences();
    const on = { recordType: 'control_check_occurrence', recordId: occurrence.id, purpose: 'evidence' };
    const list = `/attachments?recordType=control_check_occurrence&recordId=${occurrence.id}`;

    // No session; a purpose the record type does not take; not a uuid.
    await http().post(`/attachments?${new URLSearchParams(on)}`).set('Content-Type', 'application/octet-stream').set('X-File-Name', 'x.png').send(PNG).expect(401);
    await upload(nurse, { ...on, purpose: 'completion_evidence' }, PNG, 'export.png').expect(400);
    await upload(nurse, { ...on, recordId: 'nope' }, PNG, 'export.png').expect(400);

    // The performer adds, though they hold no compliance permission; so does a compliance manager.
    const mine = (await upload(nurse, on, PNG, 'firewall-rules.png').expect(201)).body as Attachment;
    await upload(quality, on, PNG, 'scan-summary.png').expect(201);
    expect((await audits('attachment_added')).filter((a) => a.entityId === check.id)).toHaveLength(2);
    // The reviewer reads; someone with nothing to do with the check, and another client, find nothing.
    expect(((await as(reviewer).get(list).expect(200)).body as { items: unknown[] }).items).toHaveLength(2);
    await as(d1Viewer).get(list).expect(404);
    await upload(d1Viewer, on, PNG, 'x.png').expect(404);
    await as(otherQuality).get(list).expect(404);
    await upload(otherQuality, on, PNG, 'x.png').expect(404);

    // Once signed, nothing is added or removed.
    await as(nurse).post(`/compliance/occurrences/${occurrence.id}/perform`).send({ result: 'done' }).expect(200);
    const performedAt = (await occurrences()).find((o) => o.id === occurrence.id)!.performedAt!;
    // The signature covers the files the reviewer saw (security review 38, item 1): any other list is 409, nothing signed.
    // An upload waits for a signing under way, which holds the occurrence for update.
    await bench.owner.db.transaction(async (tx) => {
      await tx.select({ id: controlCheckOccurrences.id }).from(controlCheckOccurrences).where(eq(controlCheckOccurrences.id, occurrence.id)).for('update');
      const pending = upload(nurse, on, PNG, 'during-signing.png').then((r) => r.status);
      expect(await Promise.race([pending, new Promise((done) => setTimeout(() => done('waiting'), 500))])).toBe('waiting');
      // Released (here without signing): it goes through.
      void pending.then((status) => expect(status).toBe(201));
    });
    await expect.poll(async () => ((await as(reviewer).get(list).expect(200)).body as { items: unknown[] }).items.length).toBe(3);
    const saw = ((await as(reviewer).get(list).expect(200)).body as { items: { id: string }[] }).items.map((i) => i.id);
    expect(saw).toHaveLength(3);
    const sign = (attachmentIds: string[]) => as(reviewer).post(`/compliance/occurrences/${occurrence.id}/sign`).send({ password, performedAt, attachmentIds });
    expect((await sign([saw[0]]).expect(409)).body.code).toBe('occurrence_changed');
    expect((await sign([...saw, randomUUID()]).expect(409)).body.code).toBe('occurrence_changed');
    // A file removed after the reviewer looked: the list they saw no longer holds.
    const extra = (await upload(quality, on, PNG, 'late-scan.png').expect(201)).body as Attachment;
    await as(quality).post(`/attachments/${extra.id}/remove`).send({ reason: 'Wrong file' }).expect(200);
    expect((await sign([...saw, extra.id]).expect(409)).body.code).toBe('occurrence_changed');
    await as(reviewer).post(`/compliance/occurrences/${occurrence.id}/sign`).send({ password, performedAt }).expect(400);
    await sign([...saw].reverse()).expect(200);
    const [signed] = (await audits('control_check_signed')).filter((a) => a.entityId === check.id);
    expect(signed.changes).toMatchObject({ evidenceFiles: 3 });
    expect((await upload(nurse, on, PNG, 'late.png').expect(409)).body.code).toBe('record_closed');
    expect((await as(quality).post(`/attachments/${mine.id}/remove`).send({ reason: 'Wrong file' }).expect(409)).body.code).toBe('record_closed');
    expect(((await as(nurse).get(list).expect(200)).body as { canAdd: boolean; items: unknown[] })).toMatchObject({ canAdd: false });
  });

  it('takes an investigation\'s, a document\'s and a risk review\'s files by each one\'s own rules', async () => {
    const pdf = Buffer.from('%PDF-1.4\n%%EOF\n');
    // An investigation of a second incident, led by the quality officer.
    const second = (
      await as(nurse)
        .post('/incidents')
        .send({ type: 'incident', categoryId: Object.values(h.categories)[0], orgUnitId: d1, occurredAt: new Date(Date.now() - 3_600_000).toISOString(), description: `Malware alert ${run}.`, harmLevel: 'none', anonymous: false })
        .expect(201)
    ).body as { id: string };
    await as(quality).post(`/incidents/${second.id}/triage`).send({ harmLevel: 'moderate', isSentinel: false, ownerUnitId: d1 }).expect(200);
    const inv = (await as(quality).post('/investigations').send({ incidentIds: [second.id], title: { en: `Malware ${run}` }, leadId: quality.id }).expect(201)).body as { id: string };
    await upload(quality, { recordType: 'investigation', recordId: inv.id, purpose: 'evidence' }, pdf, 'EDR timeline.pdf').expect(201);
    await as(nurse).get(`/attachments?recordType=investigation&recordId=${inv.id}`).expect(404);
    await upload(otherQuality, { recordType: 'investigation', recordId: inv.id, purpose: 'evidence' }, pdf, 'x.pdf').expect(404);

    // A document's supporting file, by the one who manages it; never evidence.
    const types = (await as(quality).get('/policies/types').expect(200)).body as { id: string }[];
    const categories = (await as(quality).get('/policies/categories').expect(200)).body as { id: string }[];
    const doc = (await as(quality).post('/policies/documents').send({ typeId: types[0].id, categoryId: categories[0].id, title: { en: `Key management ${run}` }, ownerId: quality.id, ownerUnitId: d1 }).expect(201)).body as { id: string };
    await upload(quality, { recordType: 'document', recordId: doc.id, purpose: 'supporting' }, pdf, 'Approval minutes.pdf').expect(201);
    expect((await upload(quality, { recordType: 'document', recordId: doc.id, purpose: 'evidence' }, pdf, 'x.pdf').expect(400)).body.code).toBe('purpose_not_allowed');
    await as(nurse).get(`/attachments?recordType=document&recordId=${doc.id}`).expect(404);

    // A risk review's evidence, filed under its risk.
    const settings = (await as(quality).get('/risks/settings').expect(200)).body;
    const risk = (
      await as(quality)
        .post('/risks')
        .send({ orgUnitId: d1, categoryId: settings.categories[0].id, title: { en: `Key leak ${run}` }, cause: { en: 'A cause.' }, event: { en: 'An event.' }, consequence: { en: 'A consequence.' }, ownerId: quality.id, inherent: { likelihood: 3, impact: 3 }, current: { likelihood: 2, impact: 2 } })
        .expect(201)
    ).body as { id: string; revision: number };
    await as(quality).post(`/risks/${risk.id}/reviews`).send({ revision: risk.revision, outcome: 'no_change', comment: 'Keys rotated quarterly.', current: { likelihood: 2, impact: 2 } }).expect(200);
    const [review] = await bench.owner.db.select({ id: riskReviews.id }).from(riskReviews).where(eq(riskReviews.riskId, risk.id));
    const evidence = (await upload(quality, { recordType: 'risk_review', recordId: review.id, purpose: 'evidence' }, pdf, 'Rotation log.pdf').expect(201)).body as Attachment;
    // The same bytes went to the investigation and the document above, so the
    // sha256 alone does not single out this upload's entry; its record does.
    const filed = (await audits('attachment_added')).filter((e) => {
      const c = e.changes as { recordType: string; recordId: string };
      return c.recordType === 'risk_review' && c.recordId === review.id;
    });
    expect(filed).toHaveLength(1);
    expect(filed[0]).toMatchObject({ entityType: 'risk', entityId: risk.id, changes: { sha256: evidence.sha256 } });
    await as(nurse).get(`/attachments?recordType=risk_review&recordId=${review.id}`).expect(404);
    await as(otherQuality).get(`/attachments?recordType=risk_review&recordId=${review.id}`).expect(404);
  });
});
