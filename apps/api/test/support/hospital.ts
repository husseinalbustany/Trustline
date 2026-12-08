import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../../src/app.module.js';
import { setupApp } from '../../src/app.setup.js';
import { createDatabase } from '../../src/database/client.js';
import { orgUnits } from '../../src/database/schema.js';
import { requireEnv } from '../../src/env.js';
import { signInLimits } from '../../src/identity/sign-in-limits.js';
import { createPlatformAdmin } from '../../src/platform/create-admin.js';
import { removeTestData } from '../cleanup.js';

export type Hospital = {
  id: string;
  slug: string;
  /** The session of its first administrator. */
  cookie: string;
  adminId: string;
  roles: Record<string, string>;
  categories: Record<string, string>;
};

export type Staff = { id: string; email: string; name: string; cookie: string };

/**
 * What an end-to-end test of the hospital side needs: the application, a
 * signed-in member of Trustline staff to create hospitals with, and helpers
 * to people them. Everything is created through the API, under a prefix of
 * the run's own, and removed by `close()`.
 */
export async function testBench(tag: string, run: string) {
  const prefix = `${tag}-${run}`;
  const staffEmail = `staff-${tag}-${run}@test.invalid`;
  const staffPassword = `platform-pass-${run}`;
  const password = `hospital-pass-${run}`;
  // The owner role: to build the org unit tree, to move records in time and
  // to look at what was stored.
  const owner = createDatabase(requireEnv('DATABASE_URL'));

  await createPlatformAdmin({
    email: staffEmail,
    name: 'Staff',
    password: staffPassword,
  });
  const moduleRef = await Test.createTestingModule({
    imports: [AppModule],
  }).compile();
  const app: INestApplication<App> = moduleRef.createNestApplication();
  setupApp(app);
  await app.init();
  const http = () => request(app.getHttpServer());

  const cookieOf = (res: request.Response) =>
    res.get('Set-Cookie')![0].split(';')[0];
  // The ceiling per address on sign-in is not what a suite peopling its
  // hospitals is about: forgotten as each is signed in (security review 46, S5).
  const login = (org: string, email: string) => {
    signInLimits.forget();
    return http().post('/auth/login').send({ org, email, password });
  };

  const platform = cookieOf(
    await http()
      .post('/platform/auth/login')
      .send({ email: staffEmail, password: staffPassword })
      .expect(200),
  );

  /** Creates a hospital with its first administrator, signed in. */
  async function createHospital(
    suffix: string,
    settings: Record<string, unknown> = {},
  ): Promise<Hospital> {
    const slug = `${prefix}-${suffix}`;
    const adminEmail = `admin-${tag}-${suffix}-${run}@test.invalid`;
    const tenant = await http()
      .post('/platform/tenants')
      .set('Cookie', platform)
      .send({
        slug,
        name: { en: `Hospital ${suffix}` },
        accreditationStandard: 'JCI',
        locales: ['en'],
        defaultLocale: 'en',
        signInMethod: 'password',
        dataRegion: null,
        ...settings,
      })
      .expect(201);
    const created = await http()
      .post(`/platform/tenants/${tenant.body.id}/administrators`)
      .set('Cookie', platform)
      .send({ name: { en: `Admin ${suffix}` }, email: adminEmail })
      .expect(201);
    await http()
      .post('/auth/invite/accept')
      .send({ org: slug, token: created.body.invite.token, password })
      .expect(204);
    const cookie = cookieOf(await login(slug, adminEmail).expect(200));
    const roleList = await http()
      .get('/roles')
      .set('Cookie', cookie)
      .expect(200);
    const categoryList = await http()
      .get('/incident-categories')
      .set('Cookie', cookie)
      .expect(200);
    return {
      id: tenant.body.id,
      slug,
      cookie,
      adminId: created.body.user.id,
      roles: Object.fromEntries(
        roleList.body.roles.map((r: { code: string; id: string }) => [
          r.code,
          r.id,
        ]),
      ),
      categories: Object.fromEntries(
        categoryList.body.map((c: { code: string; id: string }) => [
          c.code,
          c.id,
        ]),
      ),
    };
  }

  async function createUnit(
    hospital: Hospital,
    type: 'facility' | 'department' | 'unit',
    code: string,
    parentId: string | null,
  ) {
    const [unit] = await owner.db
      .insert(orgUnits)
      .values({
        tenantId: hospital.id,
        type,
        code,
        parentId,
        name: { en: `Unit ${code}` },
      })
      .returning({ id: orgUnits.id });
    return unit.id;
  }

  /** Adds a role of the hospital's own, with exactly these permissions. */
  async function createRole(
    hospital: Hospital,
    code: string,
    permissions: string[],
  ) {
    const role = await http()
      .post('/roles')
      .set('Cookie', hospital.cookie)
      .send({ code, name: { en: code }, permissions })
      .expect(201);
    hospital.roles[code] = role.body.id;
  }

  /**
   * Creates a user with one role, several, or none. Signed in, unless
   * `signIn` is false: then they stay invited and have never set a password.
   */
  async function createStaff(
    hospital: Hospital,
    name: string,
    grant:
      | { role: string; orgUnitId: string | null }
      | { role: string; orgUnitId: string | null }[]
      | null,
    { signIn = true } = {},
  ): Promise<Staff> {
    const grants = grant === null ? [] : Array.isArray(grant) ? grant : [grant];
    const email = `${name}-${tag}-${run}@test.invalid`;
    const created = await http()
      .post('/users')
      .set('Cookie', hospital.cookie)
      .send({
        name: { en: `Person ${name}` },
        email,
        roles: grants.map((g) => ({
          roleId: hospital.roles[g.role],
          orgUnitId: g.orgUnitId,
        })),
      })
      .expect(201);
    const id = created.body.user.id as string;
    if (!signIn) return { id, email, name: `Person ${name}`, cookie: '' };
    await http()
      .post('/auth/invite/accept')
      .send({ org: hospital.slug, token: created.body.invite.token, password })
      .expect(204);
    const cookie = cookieOf(await login(hospital.slug, email).expect(200));
    return { id, email, name: `Person ${name}`, cookie };
  }

  /**
   * Moves a hospital to a plan of every module but these (made once per
   * bench, under its prefix): for tests of what one module's absence leaves
   * alone, such as closing a sentinel event without the investigations
   * module (docs/specs/investigations.md, decision 6).
   */
  const plansWithout = new Map<string, string>();
  async function withoutModules(hospital: Hospital, modules: string[]) {
    const key = [...modules].sort().join(',');
    let planId = plansWithout.get(key);
    if (!planId) {
      const { MODULES } = await import('../../src/subscriptions/modules.js');
      const plan = await http()
        .post('/platform/plans')
        .set('Cookie', platform)
        .send({
          code: `${prefix}-no-${key.replace(/,/g, '-')}`,
          name: { en: `Without ${key}`, ar: `دون ${key}`, fr: `Sans ${key}` },
          modules: MODULES.filter((m) => !modules.includes(m)),
          limits: { users: null, sites: null, storageMb: null, aiCreditsPerMonth: null },
          extras: { sso: false, publicReporting: false, clinicalAiSuggestions: false },
        })
        .expect(201);
      planId = plan.body.id as string;
      plansWithout.set(key, planId);
    }
    await http().patch(`/platform/tenants/${hospital.id}/subscription`).set('Cookie', platform).send({ planId }).expect(200);
  }

  async function close() {
    await removeTestData(prefix, staffEmail);
    await owner.pool.end();
    await app.close();
  }

  return {
    app,
    http,
    owner,
    platform,
    prefix,
    cookieOf,
    login,
    createHospital,
    createUnit,
    createRole,
    createStaff,
    withoutModules,
    close,
  };
}

export type TestBench = Awaited<ReturnType<typeof testBench>>;

/**
 * A time zone where it is now between 03:00 and 22:00: for a test of what
 * runs at the database's own time, after 02:00 on the client's calendar.
 */
export function daytimeZone(now = new Date()) {
  for (const zone of ['UTC', 'Asia/Riyadh', 'Asia/Tokyo', 'Pacific/Auckland', 'America/New_York', 'America/Los_Angeles', 'Pacific/Honolulu']) {
    const hour = Number(
      new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', hourCycle: 'h23' }).format(now),
    );
    if (hour >= 3 && hour < 22) return zone;
  }
  throw new Error('no time zone in daytime');
}
