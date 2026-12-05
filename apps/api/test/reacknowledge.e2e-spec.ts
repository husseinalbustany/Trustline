import '../src/env.js';
import { randomBytes } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import {
  auditLog,
  documentAcknowledgementRounds,
  documentAcknowledgements,
  documents,
  documentVersions,
  notifications,
  users,
} from '../src/database/schema.js';
import { TenantDb } from '../src/database/tenant-db.service.js';
import { INFOSEC_STARTER_DOCUMENTS } from '../src/identity/infosec-content.js';
import { addMonths, dayOf, shiftDay, startOfDay } from '../src/i18n/time-zones.js';
import { PolicyCheck } from '../src/policies/policy-check.service.js';
import { testBench, type Hospital, type Staff, type TestBench } from './support/hospital.js';

const DAY = 86_400_000;
const ZONE = 'Asia/Riyadh';

/**
 * Asking staff to acknowledge a document again every so many months
 * (docs/specs/reacknowledgement.md; PCI DSS 12.6.3): the setting, the daily
 * check that opens the next round, and the rounds kept.
 */
describe('policies: acknowledging again every so many months', () => {
  const run = randomBytes(4).toString('hex');
  let bench: TestBench;
  let check: PolicyCheck;
  let tenantDb: TenantDb;
  const http = () => bench.http();
  const password = `hospital-pass-${run}`;

  let c: Hospital;
  let other: Hospital;
  let dept: string;
  let writer: Staff;
  let quality: Staff;
  let approver: Staff;
  let reader: Staff;
  let idle: Staff;
  let types: Record<string, string>;
  let categories: Record<string, string>;

  const get = (cookie: string, url: string) => http().get(`/policies${url}`).set('Cookie', cookie);
  const post = (cookie: string, url: string, body: unknown = {}) =>
    http().post(`/policies${url}`).set('Cookie', cookie).send(body as object);
  const patch = (cookie: string, url: string, body: unknown) =>
    http().patch(`/policies${url}`).set('Cookie', cookie).send(body as object);
  const runCheck = (now: Date) => check.run(now, [c.id]);
  /** Noon, the client's time, so many days from today. */
  const noonOn = (day: string) => new Date(startOfDay(day, ZONE).getTime() + DAY / 2);

  async function staff(name: string, role: string | string[], homeUnit: string | null) {
    const person = await bench.createStaff(c, name, [role].flat().map((r) => ({ role: r, orgUnitId: null })));
    if (homeUnit) await bench.owner.db.update(users).set({ orgUnitId: homeUnit }).where(eq(users.id, person.id));
    return person;
  }

  const base = () => ({
    typeId: types.procedure,
    categoryId: categories.SAF,
    title: { en: `Doc ${randomBytes(3).toString('hex')}` },
    ownerId: writer.id,
    ownerUnitId: dept,
  });

  /** A document published today, by the usual route. */
  async function published(extra: Record<string, unknown>) {
    const doc = (await post(writer.cookie, '/documents', { ...base(), ...extra }).expect(201)).body;
    let version = (await get(writer.cookie, `/documents/${doc.id}/versions/${doc.inProgress.id}`).expect(200)).body;
    version = (
      await patch(writer.cookie, `/documents/${doc.id}/versions/${version.id}`, {
        content: { en: { purpose: 'Why.', scope: 'Who.', responsibilities: 'Whose.', steps: '1. First.' } },
        revision: version.revision,
      }).expect(200)
    ).body;
    for (const [who, action] of [
      [writer, 'submit'],
      [quality, 'approve'],
      [approver, 'approve'],
      [writer, 'publish'],
    ] as const) {
      version = (
        await post(who.cookie, `/documents/${doc.id}/versions/${version.id}/${action}`, {
          revision: version.revision,
          ...(action === 'approve' && { password }),
        }).expect(200)
      ).body;
    }
    return { doc, version };
  }

  const live = (versionId: string) =>
    bench.owner.db
      .select()
      .from(documentAcknowledgements)
      .where(eq(documentAcknowledgements.versionId, versionId));
  const kept = (versionId: string) =>
    bench.owner.db
      .select()
      .from(documentAcknowledgementRounds)
      .where(eq(documentAcknowledgementRounds.versionId, versionId))
      .orderBy(documentAcknowledgementRounds.round);
  const sentTo = async (userId: string, documentId: string) =>
    (
      await bench.owner.db
        .select({ kind: notifications.kind })
        .from(notifications)
        .where(and(eq(notifications.userId, userId), eq(notifications.documentId, documentId)))
        .orderBy(notifications.createdAt)
    ).map((n) => n.kind);
  const audits = (documentId: string, action: string) =>
    bench.owner.db
      .select({ actorId: auditLog.actorId, changes: auditLog.changes })
      .from(auditLog)
      .where(and(eq(auditLog.entityId, documentId), eq(auditLog.action, action)))
      .orderBy(auditLog.occurredAt);

  beforeAll(async () => {
    bench = await testBench('reack', run);
    check = bench.app.get(PolicyCheck, { strict: false });
    tenantDb = bench.app.get(TenantDb, { strict: false });
    c = await bench.createHospital('c', { timeZone: ZONE });
    other = await bench.createHospital('o', { timeZone: ZONE });
    const facility = await bench.createUnit(c, 'facility', 'F', null);
    dept = await bench.createUnit(c, 'department', 'D', facility);
    await bench.createRole(c, 'writer', ['policies.view', 'policies.manage']);
    writer = await staff('writer', 'writer', dept);
    quality = await staff('quality', 'quality_officer', null);
    approver = await staff('approver', ['administrator', 'approving_authority'], null);
    reader = await staff('reader', 'reporter', dept);
    idle = await staff('idle', 'reporter', dept);
    types = Object.fromEntries(
      (await get(c.cookie, '/types').expect(200)).body.map((t: { code: string; id: string }) => [t.code, t.id]),
    );
    categories = Object.fromEntries(
      (await get(c.cookie, '/categories').expect(200)).body.map((t: { code: string; id: string }) => [t.code, t.id]),
    );
  }, 120_000);

  afterAll(async () => {
    await check.stop();
    await bench.close();
  });

  it('is a setting of the document: off unless set, one to sixty months, changed by its manager, in its history', async () => {
    for (const months of [0, 61, 1.5, 'twelve']) {
      await post(writer.cookie, '/documents', { ...base(), reacknowledgeMonths: months }).expect(400);
    }
    const plain = (await post(writer.cookie, '/documents', base()).expect(201)).body;
    expect(plain).toMatchObject({ reacknowledgeMonths: null, acknowledgementRound: 1, acknowledgementRoundOn: null });
    const set = (await post(writer.cookie, '/documents', { ...base(), reacknowledgeMonths: 12 }).expect(201)).body;
    expect(set.reacknowledgeMonths).toBe(12);
    expect((await audits(set.id, 'document_created'))[0].changes).toMatchObject({ reacknowledgeMonths: 12 });

    // A reader cannot change it; its manager can, and can turn it off.
    await patch(reader.cookie, `/documents/${plain.id}`, { reacknowledgeMonths: 6, revision: plain.revision }).expect(403);
    await patch(writer.cookie, `/documents/${plain.id}`, { reacknowledgeMonths: 0, revision: plain.revision }).expect(400);
    const on = (await patch(writer.cookie, `/documents/${plain.id}`, { reacknowledgeMonths: 6, revision: plain.revision }).expect(200)).body;
    expect(on.reacknowledgeMonths).toBe(6);
    const off = (await patch(writer.cookie, `/documents/${plain.id}`, { reacknowledgeMonths: null, revision: on.revision }).expect(200)).body;
    expect(off.reacknowledgeMonths).toBeNull();
    expect((await audits(plain.id, 'document_updated')).map((a) => a.changes)).toEqual([
      { reacknowledgeMonths: { from: null, to: 6 } },
      { reacknowledgeMonths: { from: 6, to: null } },
    ]);
    const history = (await get(writer.cookie, `/documents/${plain.id}/changes`).expect(200)).body;
    expect(JSON.stringify(history)).toContain('reacknowledgeMonths');
  }, 60_000);

  // The database closes a round only for a day that has come (security
  // review 42), so the tests move the past instead of the clock: as the
  // owner, the day the version took effect or the day the round opened.
  const tookEffect = (versionId: string, day: string) =>
    bench.owner.db.update(documentVersions).set({ effectiveOn: day }).where(eq(documentVersions.id, versionId));
  const roundOpened = (documentId: string, day: string) =>
    bench.owner.db.update(documents).set({ acknowledgementRoundOn: day }).where(eq(documents.id, documentId));
  const close = (tenantId: string, versionId: string, day: string) =>
    tenantDb.withTenant(tenantId, (tx) => tx.execute(sql`select document_acknowledgements_close_round(${versionId}::uuid, ${day}::date)`));

  it('asks everyone again when the months have run, keeps the round that ended with its signatures, and says so once', async () => {
    const today = dayOf(new Date(), ZONE);
    const asking = { acknowledgementRequired: true, audience: { orgUnitIds: [dept], roleIds: [] } };
    const { doc, version } = await published({ ...asking, reacknowledgeMonths: 6 });
    // Neither of these is asked again: one has no such setting, the other asks for no acknowledgement.
    const never = await published(asking);
    const unasked = await published({ reacknowledgeMonths: 6 });
    await tookEffect(never.version.id, addMonths(today, -7));
    await tookEffect(unasked.version.id, addMonths(today, -7));
    await post(reader.cookie, `/documents/${doc.id}/versions/${version.id}/acknowledge`, { password }).expect(200);
    await post(reader.cookie, `/documents/${never.doc.id}/versions/${never.version.id}/acknowledge`, { password }).expect(200);
    const first = await live(version.id);
    const given = first.find((a) => a.userId === reader.id)!;
    expect(given.signatureId).toBeTruthy();
    expect(first.map((a) => a.userId)).toContain(idle.id);

    // A day short of six months: nothing.
    await tookEffect(version.id, shiftDay(addMonths(today, -6), 1));
    await runCheck(new Date());
    expect(await kept(version.id)).toEqual([]);
    expect((await live(version.id)).find((a) => a.userId === reader.id)!.acknowledgedAt).toEqual(given.acknowledgedAt);

    // Six months to the day, two processes at once: one round opened.
    await tookEffect(version.id, addMonths(today, -6));
    await Promise.all([runCheck(new Date()), runCheck(new Date())]);
    const second = await live(version.id);
    expect(second.map((a) => a.userId).sort()).toEqual(first.map((a) => a.userId).sort());
    for (const a of second) expect(a).toMatchObject({ acknowledgedAt: null, signatureId: null, dueOn: shiftDay(today, 14) });
    const past = await kept(version.id);
    expect(past).toHaveLength(first.length);
    expect(past.find((a) => a.userId === reader.id)).toMatchObject({
      round: 1,
      assignedAt: given.assignedAt,
      dueOn: given.dueOn,
      acknowledgedAt: given.acknowledgedAt,
      signatureId: given.signatureId,
    });
    expect(past.find((a) => a.userId === idle.id)).toMatchObject({ round: 1, acknowledgedAt: null, signatureId: null });
    const [row] = await bench.owner.db.select().from(documents).where(eq(documents.id, doc.id));
    expect(row).toMatchObject({ acknowledgementRound: 2, acknowledgementRoundOn: today });
    const opened = await audits(doc.id, 'document_reacknowledgement_opened');
    expect(opened).toEqual([
      {
        actorId: null,
        changes: {
          versionId: version.id,
          version: version.version,
          acknowledgementRound: 2,
          reacknowledgeMonths: 6,
          acknowledgementsAsked: first.length,
          dueOn: shiftDay(today, 14),
        },
      },
    ]);
    expect((await sentTo(reader.id, doc.id)).filter((k) => k === 'acknowledgement_assigned')).toHaveLength(1);
    // The other two: as they were.
    expect(await kept(never.version.id)).toEqual([]);
    expect(await kept(unasked.version.id)).toEqual([]);
    expect((await live(never.version.id)).find((a) => a.userId === reader.id)!.acknowledgedAt).toBeTruthy();

    // What the manager sees: this round's figures, and the one that ended.
    const figures = (await get(writer.cookie, `/documents/${doc.id}/versions/${version.id}/acknowledgements`).expect(200)).body;
    expect(figures).toMatchObject({ round: 2, acknowledged: 0, targeted: first.length });
    expect(figures.earlierRounds).toEqual([
      expect.objectContaining({ round: 1, asked: first.length, acknowledged: 1, closedOn: today }),
    ]);
    expect((await get(writer.cookie, `/documents/${never.doc.id}/versions/${never.version.id}/acknowledgements`).expect(200)).body).toMatchObject({ round: 1, earlierRounds: [] });

    // The reader is asked as on the first day, and acknowledges again; the usual reminders reach the one who does not.
    const again = (await get(reader.cookie, `/documents/${doc.id}`).expect(200)).body;
    expect(again.myAcknowledgement).toMatchObject({ versionId: version.id, acknowledgedAt: null });
    await post(reader.cookie, `/documents/${doc.id}/versions/${version.id}/acknowledge`, { password }).expect(200);
    await runCheck(noonOn(shiftDay(today, 8)));
    await runCheck(noonOn(shiftDay(today, 16)));
    const reminders = (await sentTo(idle.id, doc.id)).filter((k) => k !== 'document_published');
    expect(reminders).toEqual(expect.arrayContaining(['acknowledgement_assigned', 'acknowledgement_due', 'acknowledgement_overdue']));
    expect(await kept(version.id)).toHaveLength(first.length);

    // A check told it is a day that has not come opens nothing: the database goes by its own clock.
    await runCheck(noonOn(addMonths(today, 6)));
    expect(await kept(version.id)).toHaveLength(first.length);
    expect((await bench.owner.db.select().from(documents).where(eq(documents.id, doc.id)))[0].acknowledgementRound).toBe(2);

    // Six months after the second round opened, the third; both earlier ones kept.
    await roundOpened(doc.id, addMonths(today, -6));
    await runCheck(new Date());
    const rounds = await kept(version.id);
    expect(rounds.map((r) => r.round).sort((a, b) => a - b)).toEqual([...first.map(() => 1), ...first.map(() => 2)]);
    expect(rounds.filter((r) => r.userId === reader.id).every((r) => r.signatureId)).toBe(true);
    expect((await get(writer.cookie, `/documents/${doc.id}/versions/${version.id}/acknowledgements`).expect(200)).body).toMatchObject({ round: 3 });

    // The person's own record: what they did in each round, the two that ended and the one open.
    const record = (await get(writer.cookie, `/people/${reader.id}/acknowledgements`).expect(200)).body;
    const mine = record.items.filter((i: { version: { id: string } | null }) => i.version?.id === version.id);
    expect(mine.map((i: { state: string; roundClosedOn: string | null }) => `${i.state} ${i.roundClosedOn}`).sort((x: string, y: string) => x.localeCompare(y))).toEqual([
      `acknowledged ${today}`,
      `acknowledged ${today}`,
      'pending null',
    ]);
    const idleRecord = (await get(writer.cookie, `/people/${idle.id}/acknowledgements`).expect(200)).body;
    expect(idleRecord.items.filter((i: { version: { id: string } | null }) => i.version?.id === version.id)).toHaveLength(3);
    expect(idleRecord.total).toBe(idleRecord.items.length);

    // The version's CSV says which round it is of.
    const file = (await get(writer.cookie, `/documents/${doc.id}/versions/${version.id}/acknowledgements/export`).expect(200)).text;
    const [heading, ...lines] = file.replace(/^﻿/, '').trim().split('\r\n');
    expect(heading.split(',')[3]).toBe('"Round of acknowledgement"');
    expect(lines).toHaveLength(first.length);
    for (const line of lines) expect(line.split(',')[3]).toMatch(/^"?3"?$/);

    // A new version starts again: round 1 from the day it takes effect, the earlier version's rounds kept.
    let next = (await post(writer.cookie, `/documents/${doc.id}/versions`, {}).expect(201)).body;
    next = (
      await patch(writer.cookie, `/documents/${doc.id}/versions/${next.id}`, { changeSummary: { en: 'Wording made plainer.' }, revision: next.revision }).expect(200)
    ).body;
    for (const [who, action] of [
      [writer, 'submit'],
      [quality, 'approve'],
      [approver, 'approve'],
      [writer, 'publish'],
    ] as const) {
      next = (
        await post(who.cookie, `/documents/${doc.id}/versions/${next.id}/${action}`, {
          revision: next.revision,
          ...(action === 'approve' && { password }),
        }).expect(200)
      ).body;
    }
    expect(next.status).toBe('published');
    const [reset] = await bench.owner.db.select().from(documents).where(eq(documents.id, doc.id));
    expect(reset).toMatchObject({ publishedVersionId: next.id, reacknowledgeMonths: 6, acknowledgementRound: 1, acknowledgementRoundOn: null });
    expect((await get(writer.cookie, `/documents/${doc.id}/versions/${next.id}/acknowledgements`).expect(200)).body).toMatchObject({ round: 1, earlierRounds: [] });
    expect(await kept(version.id)).toHaveLength(first.length * 2);
    // Its own six months count from its own day.
    await runCheck(new Date());
    expect(await kept(next.id)).toEqual([]);
    await tookEffect(next.id, addMonths(today, -6));
    await runCheck(new Date());
    expect(await kept(next.id)).not.toHaveLength(0);
    expect((await kept(next.id)).every((r) => r.round === 1)).toBe(true);
    expect((await bench.owner.db.select().from(documents).where(eq(documents.id, doc.id)))[0]).toMatchObject({ acknowledgementRound: 2, acknowledgementRoundOn: today });
  }, 180_000);

  it('refuses the application a round that is not due, another client\'s, a day that has not come, and any writing of rounds itself', async () => {
    const today = dayOf(new Date(), ZONE);
    const { doc, version } = await published({ acknowledgementRequired: true, audience: { orgUnitIds: [dept], roleIds: [] } });
    const untouched = async () => {
      expect(await live(version.id)).not.toHaveLength(0);
      expect(await kept(version.id)).toEqual([]);
      expect((await bench.owner.db.select().from(documents).where(eq(documents.id, doc.id)))[0]).toMatchObject({ acknowledgementRound: 1, acknowledgementRoundOn: null });
    };
    // Not set to be acknowledged again.
    await expect(close(c.id, version.id, today)).rejects.toThrow();
    // Set, to twelve months, and published today: not due, so refused, to its own client too.
    await bench.owner.db.update(documents).set({ reacknowledgeMonths: 12 }).where(eq(documents.id, doc.id));
    await expect(close(c.id, version.id, today)).rejects.toThrow();
    // Nor by naming a day that has not come.
    await expect(close(c.id, version.id, addMonths(today, 12))).rejects.toThrow();
    await untouched();
    // Due now: still never another client's to close.
    await tookEffect(version.id, addMonths(today, -12));
    await expect(close(other.id, version.id, today)).rejects.toThrow();
    await untouched();
    // The application writes neither the rounds kept, nor the round a document is in, and deletes no acknowledgement.
    const [asked] = await live(version.id);
    await expect(
      tenantDb.withTenant(c.id, (tx) =>
        tx.insert(documentAcknowledgementRounds).values({
          tenantId: c.id,
          versionId: version.id,
          userId: asked.userId,
          round: 1,
          assignedAt: new Date(),
          dueOn: asked.dueOn,
        }),
      ),
    ).rejects.toThrow();
    await expect(
      tenantDb.withTenant(c.id, (tx) => tx.delete(documentAcknowledgements).where(eq(documentAcknowledgements.versionId, version.id))),
    ).rejects.toThrow();
    await expect(
      tenantDb.withTenant(c.id, (tx) => tx.update(documents).set({ acknowledgementRound: 5 }).where(eq(documents.id, doc.id))),
    ).rejects.toThrow();
    await expect(
      tenantDb.withTenant(c.id, (tx) => tx.update(documents).set({ acknowledgementRoundOn: addMonths(today, -24) }).where(eq(documents.id, doc.id))),
    ).rejects.toThrow();
    await untouched();
    // Its own client, due: closed once, the document moved on by the database; a second close is refused as not due.
    await close(c.id, version.id, today);
    expect(await kept(version.id)).not.toHaveLength(0);
    expect(await live(version.id)).toEqual([]);
    expect((await bench.owner.db.select().from(documents).where(eq(documents.id, doc.id)))[0]).toMatchObject({ acknowledgementRound: 2, acknowledgementRoundOn: today });
    await expect(close(c.id, version.id, today)).rejects.toThrow();
    // The other client sees none of this one's rounds.
    expect(await tenantDb.withTenant(other.id, (tx) => tx.select().from(documentAcknowledgementRounds))).toEqual([]);
    expect(await tenantDb.withTenant(c.id, (tx) => tx.select().from(documentAcknowledgementRounds).where(eq(documentAcknowledgementRounds.versionId, version.id)))).not.toHaveLength(0);
  }, 60_000);

  it('sets the two starter documents every member of staff acknowledges to once a year', () => {
    const yearly = INFOSEC_STARTER_DOCUMENTS.filter((d) => d.reacknowledgeMonths);
    expect(yearly.map((d) => [d.number, d.title.en, d.reacknowledgeMonths])).toEqual([
      ['1', 'Information Security Policy', 12],
      ['4', 'Acceptable Use of End-User Technologies', 12],
    ]);
  });
});
