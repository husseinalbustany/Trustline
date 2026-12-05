import { randomBytes } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { NestFactory } from '@nestjs/core';
import { and, eq, sql } from 'drizzle-orm';
import { AppModule } from '../app.module.js';
import { setupApp } from '../app.setup.js';
import { requireEnv } from '../env.js';
import { addMonths, dayOf, shiftDay } from '../i18n/time-zones.js';
import type { Localized } from '../i18n/locales.js';
import { ProvisioningService } from '../identity/provisioning.service.js';
import { createDatabase } from './client.js';
import { seedSignIn } from './seed-sign-in.js';
import { auditLog, roles, tenants, users } from './schema.js';
import { TenantDb } from './tenant-db.service.js';

/**
 * The showcase hospital (`showcase`): a made-up hospital with made-up people
 * and records, enough that every screen looks as it would in use. Risks with
 * their ratings and actions, incidents, an investigation with its timeline,
 * 5 Whys, fishbone and recommendations, a quality committee with signed
 * minutes and actions arising, standalone actions, and training. No real
 * hospital, person or patient: every name and every story here is invented.
 *
 * Its base (units, roles, categories, documents) comes with the demo
 * hospitals in `seed()`. This builds the rest through the API itself, run
 * in this process, so that every signature, fingerprint, timeline and
 * audit entry is the application's own. Run once: a showcase hospital with
 * people already is left as it is. Its people sign in with
 * `SHOWCASE_PASSWORD`, or a password made for the run and printed once.
 */
export const SHOWCASE_SLUG = 'showcase';
const ADMIN_EMAIL = 'admin@showcase.invalid';

const t = (en: string, ar: string, fr: string): Localized => ({ en, ar, fr });

type Call = <T = any>(method: string, path: string, body?: unknown, cookie?: string) => Promise<T>; // eslint-disable-line @typescript-eslint/no-explicit-any

/** The command that starts the showcase hospital again, said wherever it is needed. */
const RESET = 'pnpm db:seed -- --reset-showcase';

/**
 * Builds the showcase hospital once. Its completion is an audit entry
 * written last (`showcase_seeded`): a hospital with its administrator and
 * without that entry was left half-built by a run that failed, and is
 * refused loudly, unless `reset` (`--reset-showcase`) asks to remove the
 * showcase hospital's data, and only its, and build it again.
 */
export async function seedShowcase(options: { reset?: boolean } = {}) {
  const { pool, db } = createDatabase(requireEnv('DATABASE_URL'));
  try {
    let [tenant] = await db.select().from(tenants).where(eq(tenants.slug, SHOWCASE_SLUG));
    if (!tenant) throw new Error('The showcase hospital is made by seed() first: run pnpm db:seed.');
    const built = async (id: string) =>
      (await db.select({ id: auditLog.id }).from(auditLog).where(and(eq(auditLog.tenantId, id), eq(auditLog.action, 'showcase_seeded'))).limit(1)).length > 0;
    const started = async (id: string) =>
      (await db.select({ id: users.id }).from(users).where(and(eq(users.tenantId, id), eq(users.email, ADMIN_EMAIL))).limit(1)).length > 0;
    if (await built(tenant.id)) {
      if (!options.reset) {
        console.log('Showcase hospital already seeded: left as it is.');
        return;
      }
    } else if ((await started(tenant.id)) && !options.reset) {
      throw new Error(
        `The showcase hospital ("${SHOWCASE_SLUG}") was left half-built by an earlier run that failed: it has people but not all its records. ` +
          `Nothing was changed. To remove the showcase hospital's data, and only its, and build it again, run: ${RESET}`,
      );
    }
    if (options.reset && (await started(tenant.id))) {
      await removeShowcase(db, tenant.id);
      console.log('Showcase hospital removed; building it again.');
      const { seed } = await import('./seed.js');
      await seed();
      [tenant] = await db.select().from(tenants).where(eq(tenants.slug, SHOWCASE_SLUG));
    }
    const password = process.env.SHOWCASE_PASSWORD || randomBytes(12).toString('base64url');
    try {
      await build(tenant, password, db);
    } catch (error) {
      console.error(`The showcase hospital could not be built: ${error instanceof Error ? error.message : String(error)}`);
      console.error(`It is left half-built. To start it again, run: ${RESET}`);
      throw error;
    }
    console.log(`Showcase hospital seeded: sign in to "${SHOWCASE_SLUG}" as admin@showcase.invalid and the others listed in seed-showcase.ts.`);
    if (!process.env.SHOWCASE_PASSWORD) console.log(`Their password, made for this run (set SHOWCASE_PASSWORD to choose one): ${password}`);
  } finally {
    await pool.end();
  }
}

/**
 * Removes the showcase hospital's rows, and only its: every table with a
 * `tenant_id`, by that id, then the hospital itself, in one transaction, as
 * the owner, with the links between its rows unchecked while they all go
 * (as the deletion of a client at the end of its contract does). Refused
 * for any slug but the showcase's.
 */
async function removeShowcase(db: ReturnType<typeof createDatabase>['db'], tenantId: string) {
  await db.transaction(async (tx) => {
    const [row] = await tx.select({ slug: tenants.slug }).from(tenants).where(eq(tenants.id, tenantId));
    if (row?.slug !== SHOWCASE_SLUG) throw new Error('Only the showcase hospital is ever removed by the seed');
    const { rows: tables } = await tx.execute<{ name: string }>(sql`
      select c.relname as name from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind = 'r' and c.relname <> 'tenants'
        and exists (select from pg_attribute a where a.attrelid = c.oid and a.attname = 'tenant_id' and not a.attisdropped)
      order by c.relname`);
    await tx.execute(sql`set local session_replication_role = replica`);
    for (const { name } of tables) {
      await tx.execute(sql`delete from ${sql.raw(`public."${name.replaceAll('"', '""')}"`)} where tenant_id = ${tenantId}`);
    }
    await tx.execute(sql`delete from tenants where id = ${tenantId}`);
    await tx.execute(sql`set local session_replication_role = origin`);
  });
}

async function build(tenant: typeof tenants.$inferSelect, password: string, db: ReturnType<typeof createDatabase>['db']) {
  const app = await NestFactory.create(AppModule, { logger: ['error', 'warn'] });
  setupApp(app);
  await app.listen(0, '127.0.0.1');
  const base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
  try {
    const call: Call = async (method, path, body, cookie) => {
      const res = await fetch(`${base}${path}`, {
        method,
        headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      const text = await res.text();
      const parsed: unknown = text ? (() => { try { return JSON.parse(text); } catch { return text; } })() : null;
      if (res.status >= 300) throw new Error(`${method} ${path}: ${res.status} ${JSON.stringify(parsed)}`);
      const cookieOut = res.headers.getSetCookie?.()[0]?.split(';')[0];
      return (cookieOut ? { body: parsed, cookie: cookieOut } : parsed) as never;
    };
    // Through the real sign-in, two-factor enrolment included (seed-sign-in.ts).
    const { login, printEnrolled } = seedSignIn(call, tenant.slug, password);
    const today = dayOf(new Date(), tenant.timeZone);

    // The first administrator, as the portal makes one, then everyone else
    // through the API.
    const tenantDb = app.get(TenantDb);
    const provisioning = app.get(ProvisioningService);
    const adminEmail = ADMIN_EMAIL;
    const firstInvite = await tenantDb.withTenant(tenant.id, async (tx) => {
      const [administrator] = await tx.select({ id: roles.id }).from(roles).where(and(eq(roles.tenantId, tenant.id), eq(roles.code, 'administrator')));
      const user = await provisioning.createUser(
        tx,
        tenant.id,
        { name: t('Nadia Khoury', 'نادية خوري', 'Nadia Khoury'), email: adminEmail },
        [{ roleId: administrator.id, orgUnitId: null }],
        null,
      );
      return (await provisioning.createInvite(tx, tenant.id, user.id, 'invitation')).token;
    });
    await call('POST', '/auth/invite/accept', { org: tenant.slug, token: firstInvite, password });
    const admin = await login(adminEmail);

    const roleIds: Record<string, string> = Object.fromEntries(
      (await call<{ roles: { code: string; id: string }[] }>('GET', '/roles', undefined, admin)).roles.map((r) => [r.code, r.id]),
    );
    for (const [code, name, permissions] of [
      ['committee_chair', t('Quality committee chair', 'رئاسة لجنة الجودة', 'Présidence du comité qualité'), ['reports.view']],
      ['committee_member', t('Quality committee member', 'عضو لجنة الجودة', 'Membre du comité qualité'), ['reports.view']],
      ['trainer', t('Trainer', 'مدرّب', 'Formateur'), ['incidents.report', 'training.view']],
    ] as const) {
      roleIds[code] = (await call<{ id: string }>('POST', '/roles', { code, name, permissions }, admin)).id;
    }
    const units: Record<string, string> = Object.fromEntries(
      (await call<{ code: string; id: string }[]>('GET', '/org-units', undefined, admin)).map((u) => [u.code, u.id]),
    );
    const unit = (suffix: string) => units[`CGH${suffix}`];

    // The people: invented names, in the three languages.
    type Person = { id: string; cookie: string };
    const people: Record<string, Person> = {};
    const person = async (key: string, name: Localized, home: string | null, grants: [string, string | null][], jobTitle = '') => {
      const email = `${key}@showcase.invalid`;
      const made = await call<{ user: { id: string }; invite: { token: string } }>(
        'POST',
        '/users',
        { name, email, ...(home ? { orgUnitId: home } : {}), jobTitle, roles: grants.map(([role, orgUnitId]) => ({ roleId: roleIds[role], orgUnitId })) },
        admin,
      );
      await call('POST', '/auth/invite/accept', { org: tenant.slug, token: made.invite.token, password });
      people[key] = { id: made.user.id, cookie: await login(email) };
    };
    await person('rami', t('Rami Aziz', 'رامي عزيز', 'Rami Aziz'), unit('-QM'), [['quality_officer', null], ['committee_member', null]], 'Quality manager');
    await person('layla', t('Layla Mansour', 'ليلى منصور', 'Layla Mansour'), unit('-QM'), [['quality_officer', null], ['committee_member', null]], 'Patient safety officer');
    await person('hana', t('Dr Hana Saab', 'د. هناء صعب', 'Dr Hana Saab'), unit(''), [['approving_authority', null], ['committee_chair', null], ['reporter', null]], 'Medical director');
    await person('sara', t('Sara Haddad', 'سارة حداد', 'Sara Haddad'), unit('-NUR'), [['department_manager', unit('-NUR')], ['committee_member', null]], 'Director of nursing');
    await person('youssef', t('Youssef Darwish', 'يوسف درويش', 'Youssef Darwish'), unit('-NUR-MED'), [['reporter', null]], 'Staff nurse');
    await person('tarek', t('Tarek Hamdan', 'طارق حمدان', 'Tarek Hamdan'), unit('-QM'), [['reporter', null], ['committee_member', null]], 'Pharmacist');
    await person('walid', t('Walid Fares', 'وليد فارس', 'Walid Fares'), unit(''), [['reporter', null]], 'Facilities engineer');
    await person('rima', t('Rima Khalil', 'ريما خليل', 'Rima Khalil'), unit('-NUR-ICU'), [['reporter', null], ['trainer', null]], 'Clinical educator');
    const { rami, layla, hana, sara, youssef, tarek, walid, rima } = people;

    await risks(call, { rami, layla, sara, walid }, unit, today);
    await investigations(call, { rami, layla, sara, youssef, tarek }, unit, today, password);
    await committee(call, { admin: { id: '', cookie: admin }, rami, layla, hana, sara, tarek }, today, password, db);
    await standalone(call, { rami, layla, sara, walid }, unit, today);
    await training(call, { rami, rima, youssef, sara, tarek, walid }, unit, today, password);
    // Written last: the mark that every record is there.
    await tenantDb.withTenant(tenant.id, (tx) => provisioning.audit(tx, tenant.id, null, 'showcase_seeded', 'tenant', tenant.id, {}));
    printEnrolled();
  } finally {
    await app.close();
  }
}

/** Risks on the register, in the three languages, rated and with actions. */
async function risks(call: Call, p: Record<string, { id: string; cookie: string }>, unit: (s: string) => string, today: string) {
  const settings = await call<{ categories: { code: string; id: string }[] }>('GET', '/risks/settings', undefined, p.rami.cookie);
  const category = (code: string) => settings.categories.find((c) => c.code === code)!.id;
  const made = [];
  for (const r of [
    {
      orgUnitId: unit('-NUR-MED'),
      categoryId: category('people_safety'),
      title: t('Falls of older patients at night', 'سقوط المرضى المسنّين ليلًا', 'Chutes des patients âgés la nuit'),
      cause: t('Fewer staff at night and bed alarms not always switched on.', 'قلة الطاقم ليلًا وعدم تشغيل أجهزة إنذار الأسرّة دائمًا.', 'Moins de personnel la nuit et alarmes de lit pas toujours activées.'),
      event: t('A patient at risk gets up alone and falls.', 'ينهض مريض معرّض للخطر وحده فيسقط.', 'Un patient à risque se lève seul et chute.'),
      consequence: t('Injury, a longer stay, a complaint.', 'إصابة وإقامة أطول وشكوى.', 'Blessure, séjour prolongé, plainte.'),
      ownerId: p.sara.id,
      inherent: { likelihood: 4, impact: 4 },
      current: { likelihood: 3, impact: 4 },
      target: { likelihood: 2, impact: 3 },
      treatment: 'reduce',
      targetOn: shiftDay(today, 90),
    },
    {
      orgUnitId: unit('-QM'),
      categoryId: category('people_safety'),
      title: t('Look-alike medicines stored side by side', 'تخزين أدوية متشابهة الشكل جنبًا إلى جنب', 'Médicaments d’aspect semblable rangés côte à côte'),
      cause: t('Two strengths of the same medicine in similar packs on one shelf.', 'عيارا الدواء نفسه في عبوات متشابهة على رف واحد.', 'Deux dosages du même médicament en emballages proches sur une étagère.'),
      event: t('The wrong strength is picked and given.', 'يُختار العيار الخطأ ويُعطى للمريض.', 'Le mauvais dosage est prélevé et administré.'),
      consequence: t('Harm from an overdose.', 'ضرر ناجم عن جرعة زائدة.', 'Préjudice dû à un surdosage.'),
      ownerId: p.layla.id,
      inherent: { likelihood: 3, impact: 5 },
      current: { likelihood: 2, impact: 5 },
      target: { likelihood: 1, impact: 5 },
      treatment: 'reduce',
      targetOn: shiftDay(today, 60),
    },
    {
      orgUnitId: null,
      categoryId: category('operations'),
      title: t('Backup generator not tested under load', 'عدم اختبار المولّد الاحتياطي تحت الحمل', 'Groupe électrogène de secours non testé en charge'),
      cause: t('The monthly test runs without load since the last refit.', 'يُجرى الاختبار الشهري دون حمل منذ آخر صيانة.', 'L’essai mensuel se fait sans charge depuis la dernière révision.'),
      event: t('A power cut and the generator fails to take the load.', 'انقطاع التيار وعجز المولّد عن تحمّل الحمل.', 'Une coupure de courant et le groupe ne prend pas la charge.'),
      consequence: t('Life-support equipment stops; theatres close.', 'توقف أجهزة دعم الحياة وإغلاق غرف العمليات.', 'Arrêt des équipements vitaux ; fermeture des blocs.'),
      ownerId: p.walid.id,
      inherent: { likelihood: 2, impact: 5 },
      current: { likelihood: 2, impact: 5 },
      target: { likelihood: 1, impact: 5 },
      treatment: 'reduce',
      targetOn: shiftDay(today, 30),
    },
    {
      orgUnitId: unit('-QM'),
      categoryId: category('information'),
      title: t('Patient records shared by personal messaging apps', 'مشاركة سجلات المرضى عبر تطبيقات المراسلة الشخصية', 'Dossiers patients partagés par messageries personnelles'),
      cause: t('No approved way to send a photo of a wound to a consultant.', 'لا توجد وسيلة معتمدة لإرسال صورة جرح إلى الاستشاري.', 'Aucun moyen approuvé d’envoyer la photo d’une plaie au consultant.'),
      event: t('A record leaves the hospital on a personal phone.', 'يخرج سجل من المستشفى على هاتف شخصي.', 'Un dossier sort de l’hôpital sur un téléphone personnel.'),
      consequence: t('A breach of confidentiality reported to the regulator.', 'خرق للسرية يُبلَّغ عنه إلى الجهة الرقابية.', 'Une atteinte à la confidentialité signalée à l’autorité.'),
      ownerId: p.layla.id,
      inherent: { likelihood: 3, impact: 3 },
      current: { likelihood: 3, impact: 3 },
      target: { likelihood: 2, impact: 2 },
      treatment: 'reduce',
      targetOn: shiftDay(today, 120),
    },
  ]) {
    made.push(await call<{ id: string; revision: number }>('POST', '/risks', r, p.rami.cookie));
  }
  // Actions on the first two.
  const [falls, medicines] = made;
  await call('POST', `/risks/${falls.id}/actions`, {
    revision: falls.revision,
    title: t('Switch on bed alarms for every patient scored at risk of falling', 'تشغيل إنذار السرير لكل مريض مصنّف معرّضًا للسقوط', 'Activer l’alarme de lit pour chaque patient évalué à risque de chute'),
    description: t('Checked at each night handover.', 'يُتحقّق منه عند كل تسليم ليلي.', 'Vérifié à chaque relève de nuit.'),
    ownerId: p.sara.id,
    dueOn: shiftDay(today, 21),
    strength: 'intermediate',
    hierarchy: 'engineering',
  }, p.rami.cookie);
  await call('POST', `/risks/${medicines.id}/actions`, {
    revision: medicines.revision,
    title: t('Separate the two strengths and label them in colour', 'فصل العيارين ووسمهما بالألوان', 'Séparer les deux dosages et les étiqueter en couleur'),
    description: null,
    ownerId: p.layla.id,
    dueOn: shiftDay(today, 10),
    strength: 'stronger',
    hierarchy: 'substitution',
  }, p.rami.cookie);
}

/** Incidents, triaged, and an investigation with its analysis and recommendations. */
async function investigations(call: Call, p: Record<string, { id: string; cookie: string }>, unit: (s: string) => string, today: string, password: string) {
  const categories = await call<{ code: string; id: string }[]>('GET', '/incident-categories', undefined, p.rami.cookie);
  const category = (code: string) => (categories.find((c) => c.code === code) ?? categories[0]).id;
  const ward = unit('-NUR-MED');
  const at = (daysAgo: number, hour: number) => new Date(Date.parse(`${shiftDay(today, -daysAgo)}T${String(hour).padStart(2, '0')}:00:00Z`)).toISOString();
  const report = async (who: { cookie: string }, code: string, daysAgo: number, hour: number, description: string, harmLevel: string, immediateAction = '') =>
    call<{ id: string; reference: string }>('POST', '/incidents', { type: 'incident', categoryId: category(code), orgUnitId: ward, occurredAt: at(daysAgo, hour), description, immediateAction, harmLevel, anonymous: false }, who.cookie);
  const triage = async (id: string, harmLevel: string, isSentinel: boolean) => {
    const incident = await call<{ revision: number }>('GET', `/incidents/${id}`, undefined, p.rami.cookie);
    await call('POST', `/incidents/${id}/triage`, { harmLevel, isSentinel, ownerUnitId: unit('-NUR'), assignedTo: p.layla.id, revision: incident.revision }, p.rami.cookie);
  };
  const dose = await report(p.youssef, 'medication', 12, 2, 'A tenfold dose of an anticoagulant was drawn up for a patient on the medical ward. The second nurse check stopped it at the bedside; the patient received the right dose.', 'none', 'Dose discarded, prescriber informed, pharmacy asked to review the stock.');
  const dose2 = await report(p.tarek, 'medication', 9, 15, 'The higher strength of the same anticoagulant was found in the lower-strength bin during the pharmacy check of the ward cupboard.', 'none', 'Stock separated and the bin relabelled.');
  const fall = await report(p.youssef, 'fall', 5, 3, 'An older patient got out of bed alone at night to reach the bathroom and fell. Bed alarm was off. Wrist pain; X-ray showed a fracture.', 'moderate', 'Patient assessed by the doctor on call, X-ray, family informed.');
  await report(p.youssef, 'other', 2, 10, 'The call bell in bay 4 did not ring at the nurses’ station.', 'none', 'Facilities called; a hand bell left with the patient.');
  await triage(dose.id, 'severe', true);
  await triage(dose2.id, 'none', false);
  await triage(fall.id, 'moderate', false);

  // The investigation of the two dosing events.
  const opened = await call<{ id: string; revision: number }>(
    'POST',
    '/investigations',
    { incidentIds: [dose.id], title: t('Tenfold anticoagulant doses on the medical ward', 'جرعات مضاعفة عشر مرات من مضاد التخثر في جناح الباطنية', 'Doses d’anticoagulant décuplées au service de médecine'), leadId: p.layla.id, memberIds: [p.tarek.id, p.sara.id] },
    p.rami.cookie,
  );
  const inv = opened.id;
  let current = await call<{ revision: number }>('GET', `/investigations/${inv}`, undefined, p.layla.cookie);
  await call('POST', `/investigations/${inv}/incidents`, { incidentId: dose2.id, revision: current.revision }, p.rami.cookie);
  const lead = p.layla.cookie;
  for (const [daysAgo, hour, text, source] of [
    [14, 9, t('Pharmacy receives the new 10 mg/mL presentation; it is stored beside the 1 mg/mL.', 'تستلم الصيدلية العبوة الجديدة 10 ملغ/مل وتُخزَّن بجانب 1 ملغ/مل.', 'La pharmacie reçoit la nouvelle présentation 10 mg/mL, rangée à côté de la 1 mg/mL.'), 'record'],
    [12, 1, t('The night nurse takes a vial from the ward cupboard by its colour.', 'تأخذ ممرضة الليل قارورة من خزانة الجناح بحسب لونها.', 'L’infirmière de nuit prend un flacon dans l’armoire du service à sa couleur.'), 'statement'],
    [12, 2, t('The second nurse reads the label at the bedside and stops the dose.', 'تقرأ الممرضة الثانية الملصق عند السرير وتوقف الجرعة.', 'La seconde infirmière lit l’étiquette au lit du patient et arrête la dose.'), 'statement'],
    [9, 15, t('The pharmacy check finds the higher strength in the lower-strength bin.', 'يكشف فحص الصيدلية العيار الأعلى في صندوق العيار الأدنى.', 'Le contrôle de la pharmacie trouve le dosage fort dans le bac du dosage faible.'), 'observation'],
  ] as const) {
    await call('POST', `/investigations/${inv}/timeline`, { moment: { precision: 'minute', at: new Date(Date.parse(`${shiftDay(today, -daysAgo)}T${String(hour).padStart(2, '0')}:00:00Z`)).toISOString() }, text, source }, lead);
  }
  await call('POST', `/investigations/${inv}/notes`, { kind: 'interview', text: { en: 'The night nurse said the two vials look the same in the dim light and that the bins were not labelled with the strength.' }, evidenceReference: 'Interview record 1' }, lead);
  const chain = await call<{ id: string }>(
    'POST',
    `/investigations/${inv}/whys`,
    {
      problem: t('A tenfold dose was drawn up.', 'سُحبت جرعة مضاعفة عشر مرات.', 'Une dose décuplée a été préparée.'),
      whys: [
        t('The wrong strength was taken from the cupboard.', 'أُخذ العيار الخطأ من الخزانة.', 'Le mauvais dosage a été pris dans l’armoire.'),
        t('Both strengths sat in neighbouring bins with the same colour.', 'كان العياران في صندوقين متجاورين باللون نفسه.', 'Les deux dosages étaient dans des bacs voisins de même couleur.'),
        t('The new presentation was stored where the old one had been.', 'خُزّنت العبوة الجديدة حيث كانت القديمة.', 'La nouvelle présentation a été rangée à la place de l’ancienne.'),
        t('No one checks the storage when a new presentation arrives.', 'لا أحد يراجع التخزين عند وصول عبوة جديدة.', 'Personne ne vérifie le rangement à l’arrivée d’une nouvelle présentation.'),
      ],
    },
    lead,
  );
  const analysis = await call<{ categories: { id: string; key: string | null; name: Localized }[] }>('GET', `/investigations/${inv}/analysis`, undefined, lead);
  const fish = (key: string) => analysis.categories.find((c) => c.key === key)?.id ?? analysis.categories[0]?.id ?? null;
  const cause = async (text: Localized, key: string, classification: string, chainId?: string) =>
    (await call<{ id: string }>('POST', `/investigations/${inv}/causes`, { text, categoryId: fish(key), classification, ...(chainId ? { chainId } : {}) }, lead)).id;
  const root = await cause(t('No check of storage when a new presentation is introduced.', 'غياب مراجعة التخزين عند إدخال عبوة جديدة.', 'Aucune vérification du rangement à l’introduction d’une présentation.'), 'organization', 'root', chain.id);
  const contributing = await cause(t('Look-alike packaging of the two strengths.', 'تشابه عبوتي العيارين.', 'Emballages semblables des deux dosages.'), 'equipment', 'contributing');
  await cause(t('Low light on the ward at night.', 'إضاءة خافتة في الجناح ليلًا.', 'Faible éclairage du service la nuit.'), 'environment', 'contributing');
  const recommend = async (text: Localized, strength: string, hierarchy: string, causeIds: string[], ownerId: string, dueIn: number) =>
    call<{ id: string; revision: number }>('POST', `/investigations/${inv}/recommendations`, { text, strength, hierarchy, causeIds, proposedOwnerId: ownerId, proposedDueOn: shiftDay(today, dueIn) }, lead);
  const r1 = await recommend(t('Keep only one strength of the anticoagulant on wards; the higher strength in pharmacy only.', 'الاكتفاء بعيار واحد من مضاد التخثر في الأجنحة، والعيار الأعلى في الصيدلية فقط.', 'Un seul dosage d’anticoagulant dans les services ; le dosage fort à la pharmacie seulement.'), 'stronger', 'elimination', [root, contributing], p.tarek.id, 30);
  await recommend(t('Add a storage check to the introduction of every new presentation.', 'إضافة مراجعة للتخزين عند إدخال كل عبوة جديدة.', 'Ajouter une vérification du rangement à chaque nouvelle présentation.'), 'intermediate', 'administrative', [root], p.layla.id, 45);
  await call('POST', `/investigations/${inv}/recommendations/${r1.id}/action`, {
    title: t('Withdraw the 10 mg/mL presentation from ward stock', 'سحب عبوة 10 ملغ/مل من مخزون الأجنحة', 'Retirer la présentation 10 mg/mL des stocks des services'),
    description: null,
    revision: r1.revision,
  }, lead);
  current = await call<{ revision: number }>('GET', `/investigations/${inv}`, undefined, lead);
  await call('PATCH', `/investigations/${inv}/report`, {
    summary: t('Two events with the same anticoagulant in one week, one stopped at the bedside.', 'حادثتان بمضاد التخثر نفسه في أسبوع واحد، أوقفت إحداهما عند السرير.', 'Deux événements avec le même anticoagulant en une semaine, l’un arrêté au lit du patient.'),
    findings: t('A new presentation was stored beside the old one with no check of storage.', 'خُزّنت عبوة جديدة بجانب القديمة دون مراجعة للتخزين.', 'Une nouvelle présentation a été rangée à côté de l’ancienne sans vérification.'),
    revision: current.revision,
  }, lead);
  void password;
}

/** The quality committee: two signed meetings with actions arising, and the next one planned. */
async function committee(call: Call, p: Record<string, { id: string; cookie: string }>, today: string, password: string, db: ReturnType<typeof createDatabase>['db']) {
  // Kept by the administrator, who holds neither of its roles (security review 27, M1).
  const roles = await call<{ items: { id: string; name: Localized }[] }>('GET', '/committees/roles', undefined, p.admin.cookie);
  const roleId = (en: string) => roles.items.find((r) => r.name.en === en)!.id;
  const c = await call<{ id: string }>('POST', '/committees', {
    code: 'quality_safety',
    name: t('Quality and Patient Safety Committee', 'لجنة الجودة وسلامة المرضى', 'Comité qualité et sécurité des patients'),
    memberRoleId: roleId('Quality committee member'),
    chairRoleId: roleId('Quality committee chair'),
    frequency: 'monthly',
    quorum: 3,
  }, p.admin.cookie);
  const prepare = p.rami.cookie;
  const meeting = async (
    meetingOn: string,
    items: { title: Localized; discussion?: Localized; decision?: Localized; actions?: { title: Localized; ownerId: string; dueIn: number; strength: string }[] }[],
    absent: string[],
    sign: boolean,
  ) => {
    let m = await call<any>('POST', `/committees/${c.id}/meetings`, { meetingOn, place: t('Board room, second floor', 'قاعة الاجتماعات، الطابق الثاني', 'Salle du conseil, deuxième étage') }, prepare); // eslint-disable-line @typescript-eslint/no-explicit-any
    m = await call('PUT', `/committees/meetings/${m.id}/attendees`, {
      attendees: [p.hana, p.rami, p.layla, p.sara, p.tarek].map((x) => ({ userId: x.id, status: absent.includes(x.id) ? 'apologies' : 'present' })),
      inAttendance: [{ name: 'Visiting infection control adviser' }],
      revision: m.revision,
    }, prepare);
    for (const item of items) {
      m = await call('POST', `/committees/meetings/${m.id}/items`, { title: item.title, discussion: item.discussion ?? null, decision: item.decision ?? null, revision: m.revision }, prepare);
      if (item.actions) {
        const last = m.items[m.items.length - 1];
        m = await call('PUT', `/committees/meetings/${m.id}/items/${last.id}/actions`, {
          actions: item.actions.map((a) => ({ title: a.title, ownerId: a.ownerId, dueOn: shiftDay(today, a.dueIn), strength: a.strength })),
          revision: m.revision,
        }, prepare);
      }
    }
    if (!sign) return m;
    m = await call('POST', `/committees/meetings/${m.id}/send`, { chairId: p.hana.id, revision: m.revision }, prepare);
    return call<any>('POST', `/committees/meetings/${m.id}/sign`, { password, contentHash: m.contentHash }, p.hana.cookie); // eslint-disable-line @typescript-eslint/no-explicit-any
  };
  const first = await meeting(addMonths(today, -2), [
    {
      title: t('Medication incidents in the quarter', 'حوادث الأدوية خلال الربع', 'Incidents médicamenteux du trimestre'),
      discussion: t('Eleven medication incidents, most without harm. Two involved look-alike packaging.', 'أحد عشر حادثًا دوائيًا، معظمها دون ضرر. اثنان منها بسبب تشابه العبوات.', 'Onze incidents médicamenteux, la plupart sans dommage. Deux liés à des emballages semblables.'),
      decision: t('Pharmacy to review the storage of look-alike medicines on every ward.', 'تراجع الصيدلية تخزين الأدوية المتشابهة في كل الأجنحة.', 'La pharmacie revoit le rangement des médicaments semblables dans chaque service.'),
      actions: [
        { title: t('Audit look-alike storage on all wards', 'تدقيق تخزين الأدوية المتشابهة في كل الأجنحة', 'Auditer le rangement des médicaments semblables dans tous les services'), ownerId: p.tarek.id, dueIn: 14, strength: 'intermediate' },
        { title: t('Present the audit to the next committee', 'عرض نتائج التدقيق على الاجتماع القادم', 'Présenter l’audit au prochain comité'), ownerId: p.layla.id, dueIn: 21, strength: 'weaker' },
      ],
    },
    {
      title: t('Falls prevention', 'الوقاية من السقوط', 'Prévention des chutes'),
      discussion: t('Falls at night rose on the medical ward.', 'ارتفعت حالات السقوط ليلًا في جناح الباطنية.', 'Les chutes de nuit ont augmenté au service de médecine.'),
      decision: t('Bed alarms for every patient scored at risk.', 'إنذار السرير لكل مريض معرّض للخطر.', 'Alarme de lit pour chaque patient à risque.'),
      actions: [{ title: t('Buy twenty bed alarms for the medical ward', 'شراء عشرين جهاز إنذار سرير لجناح الباطنية', 'Acheter vingt alarmes de lit pour le service de médecine'), ownerId: p.sara.id, dueIn: 7, strength: 'stronger' }],
    },
    { title: t('Hand hygiene results', 'نتائج نظافة الأيدي', 'Résultats de l’hygiène des mains'), discussion: t('Compliance at 86%, up from 81%.', 'الالتزام 86% مقارنةً بـ81%.', 'Observance à 86 %, contre 81 %.') },
  ], [], true);
  // Some of what the first meeting decided is done, one is now late.
  const firstActions = first.items.flatMap((i: { actions: { id: string; title: Localized }[] }) => i.actions);
  const done = firstActions.find((a: { title: Localized }) => a.title.en?.startsWith('Buy twenty'));
  if (done) {
    const a = await call<{ revision: number }>('GET', `/actions/${done.id}`, undefined, p.sara.cookie);
    await call('POST', `/actions/${done.id}/complete`, { revision: a.revision, note: 'Twenty alarms delivered and fitted; staff shown how to use them.' }, p.sara.cookie);
  }
  const late = firstActions.find((a: { title: Localized }) => a.title.en?.startsWith('Audit look-alike'));
  // Overdue, as it would be weeks on: the API takes no due day in the past,
  // and the database keeps the first due day as it was.
  if (late) await db.execute(sql`update actions set due_on = ${shiftDay(today, -6)}::date where id = ${late.id}::uuid`);
  // One was done, checked and found not effective: reopened, so its page keeps the earlier cycle.
  const again = firstActions.find((a: { title: Localized }) => a.title.en?.startsWith('Present the audit'));
  if (again) {
    let a = await call<{ revision: number }>('GET', `/actions/${again.id}`, undefined, p.layla.cookie);
    a = await call('POST', `/actions/${again.id}/complete`, { revision: a.revision, note: 'Audit presented to the committee.', evidenceReference: 'Committee papers, quality office shared folder' }, p.layla.cookie);
    await call('POST', `/actions/${again.id}/verify`, { revision: a.revision, outcome: 'not_effective', note: 'The audit covered two wards of six, so the committee could not decide on storage.', next: 'reopen' }, p.rami.cookie);
  }

  await meeting(addMonths(today, -1), [
    {
      title: t('Matters arising', 'متابعة الإجراءات السابقة', 'Suivi des actions'),
      discussion: t('Bed alarms are in place. The storage audit is behind.', 'أجهزة الإنذار مركّبة. تدقيق التخزين متأخر.', 'Les alarmes sont installées. L’audit du rangement a pris du retard.'),
    },
    {
      title: t('Sentinel event: tenfold anticoagulant dose', 'حدث جسيم: جرعة مضاعفة عشر مرات من مضاد التخثر', 'Événement sentinelle : dose d’anticoagulant décuplée'),
      discussion: t('Stopped at the bedside. The investigation is open and due within 45 days.', 'أوقف عند السرير. التحقيق مفتوح ويستحق خلال 45 يومًا.', 'Arrêté au lit du patient. L’enquête est ouverte, à rendre sous 45 jours.'),
      decision: t('Withdraw the higher strength from ward stock now, ahead of the report.', 'سحب العيار الأعلى من مخزون الأجنحة فورًا قبل صدور التقرير.', 'Retirer le dosage fort des stocks des services dès maintenant, sans attendre le rapport.'),
      actions: [{ title: t('Confirm the withdrawal on every ward', 'التأكد من السحب في كل الأجنحة', 'Confirmer le retrait dans chaque service'), ownerId: p.tarek.id, dueIn: 5, strength: 'stronger' }],
    },
  ], [p.sara.id], true);
  // The next meeting, with its agenda.
  await meeting(shiftDay(today, 7), [
    { title: t('Matters arising', 'متابعة الإجراءات السابقة', 'Suivi des actions') },
    { title: t('Investigation report: anticoagulant doses', 'تقرير التحقيق: جرعات مضاد التخثر', 'Rapport d’enquête : doses d’anticoagulant') },
    { title: t('Monthly quality report', 'تقرير الجودة الشهري', 'Rapport qualité mensuel') },
  ], [], false);
}

/** Improvement ideas in the tracker; one did not work and has a follow-up. */
async function standalone(call: Call, p: Record<string, { id: string; cookie: string }>, unit: (s: string) => string, today: string) {
  for (const [title, ownerId, dueIn, strength, home] of [
    [t('Night-light strips along the medical ward corridor', 'شرائط إضاءة ليلية على طول ممر جناح الباطنية', 'Bandes lumineuses de nuit le long du couloir de médecine'), p.walid.id, 30, 'stronger', '-NUR-MED'],
    [t('Laminated check card for high-alert medicines', 'بطاقة مراجعة مغلّفة للأدوية عالية الخطورة', 'Carte plastifiée de contrôle des médicaments à haut risque'), p.sara.id, 14, 'weaker', '-NUR'],
    [t('Replace call bells in bays 1 to 6', 'استبدال أجراس النداء في الأقسام من 1 إلى 6', 'Remplacer les sonnettes des chambres 1 à 6'), p.walid.id, 20, 'intermediate', '-NUR-MED'],
  ] as const) {
    const made = await call<{ id: string; revision: number }>('POST', '/actions', { title, description: null, ownerId, orgUnitId: unit(home), dueOn: shiftDay(today, dueIn), strength, hierarchy: null }, p.rami.cookie);
    // The weaker one was done, checked and found not effective: a stronger action follows it.
    if (strength !== 'weaker') continue;
    const a = await call<{ revision: number }>('POST', `/actions/${made.id}/complete`, { revision: made.revision, note: 'Cards printed and hung at every medicine trolley.', evidenceReference: 'Photographs of the trolleys, nursing office' }, p.sara.cookie);
    await call('POST', `/actions/${made.id}/verify`, {
      revision: a.revision,
      outcome: 'not_effective',
      note: 'A spot check on three shifts found the card was not read before preparing a dose.',
      next: 'follow_up',
      followUp: {
        title: t('Second-nurse check recorded in the chart for high-alert medicines', 'تسجيل تحقق ممرض ثانٍ في الملف للأدوية عالية الخطورة', 'Contrôle par un second infirmier noté au dossier pour les médicaments à haut risque'),
        ownerId: p.sara.id,
        dueOn: shiftDay(today, 30),
        strength: 'stronger',
      },
    }, p.layla.cookie);
  }
}

/** Courses, assignments, an online completion and a held session. */
async function training(call: Call, p: Record<string, { id: string; cookie: string }>, unit: (s: string) => string, today: string, password: string) {
  const course = async (code: string, name: Localized, delivery: string, renewalMonths: number, text: Localized) => {
    const made = await call<{ id: string; revision: number }>('POST', '/training/courses', { code, name, delivery, ownerId: p.rami.id, ownerUnitId: null, durationMinutes: 45, renewalMonths, locales: ['en', 'ar', 'fr'] }, p.rami.cookie);
    const draft = await call<{ revision: number }>('PUT', `/training/courses/${made.id}/versions/draft`, { content: [{ heading: null, text }], revision: made.revision }, p.rami.cookie);
    await call('POST', `/training/courses/${made.id}/versions/draft/publish`, { retrainingNeeded: false, password, revision: draft.revision }, p.rami.cookie);
    return made.id;
  };
  const hands = await course('HAND-HYG', t('Hand hygiene', 'نظافة الأيدي', 'Hygiène des mains'), 'online', 12, t('The five moments for hand hygiene, and how to rub and wash.', 'اللحظات الخمس لنظافة الأيدي وطريقة الفرك والغسل.', 'Les cinq moments de l’hygiène des mains, friction et lavage.'));
  const fire = await course('FIRE-SAFE', t('Fire safety', 'السلامة من الحرائق', 'Sécurité incendie'), 'classroom', 12, t('Raising the alarm, evacuation routes and using an extinguisher.', 'إطلاق الإنذار ومسارات الإخلاء واستخدام طفاية الحريق.', 'Donner l’alerte, itinéraires d’évacuation et utilisation d’un extincteur.'));
  const staff = [p.youssef.id, p.sara.id, p.tarek.id, p.walid.id];
  await call('POST', '/training/assignments', { courseId: hands, userIds: staff, dueOn: shiftDay(today, 20), reason: 'Annual' }, p.rami.cookie);
  await call('POST', '/training/assignments', { courseId: fire, userIds: staff, dueOn: shiftDay(today, 30), reason: 'Annual' }, p.rami.cookie);
  for (const who of [p.youssef, p.sara]) await call('POST', `/training/courses/${hands}/complete`, { password }, who.cookie);
  let session = await call<any>('POST', '/training/sessions', { // eslint-disable-line @typescript-eslint/no-explicit-any
    courseId: fire,
    orgUnitId: unit(''),
    startsAt: new Date(Date.now() - 60 * 60_000).toISOString(),
    endsAt: new Date(Date.now() + 30 * 60_000).toISOString(),
    place: t('Training room 1', 'قاعة التدريب 1', 'Salle de formation 1'),
    locale: 'en',
    trainerIds: [p.rima.id],
  }, p.rami.cookie);
  session = await call('PUT', `/training/sessions/${session.id}/people`, { add: [], remove: [], fromAssignments: true, revision: session.revision }, p.rami.cookie);
  session = await call('POST', `/training/sessions/${session.id}/signing/open`, { revision: session.revision }, p.rima.cookie);
  await call('POST', `/training/sessions/${session.id}/attendance`, { password }, p.youssef.cookie);
  await call('POST', `/training/sessions/${session.id}/attendance`, { userId: p.tarek.id, password }, p.rima.cookie);
  session = await call('GET', `/training/sessions/${session.id}`, undefined, p.rima.cookie);
  session = await call('POST', `/training/sessions/${session.id}/paper`, { userId: p.walid.id, paperReference: 'Sheet 3', revision: session.revision }, p.rima.cookie);
}

