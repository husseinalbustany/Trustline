import { randomBytes } from 'node:crypto';
import { chmodSync, existsSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { NestFactory } from '@nestjs/core';
import { and, eq, isNotNull, isNull, sql } from 'drizzle-orm';
import { AppModule } from '../app.module.js';
import { setupApp } from '../app.setup.js';
import { requireEnv } from '../env.js';
import { dayOf, shiftDay } from '../i18n/time-zones.js';
import { ProvisioningService } from '../identity/provisioning.service.js';
import { TwoFactorService } from '../identity/two-factor.service.js';
import { createDatabase } from './client.js';
import { seedSignIn } from './seed-sign-in.js';
import { assertOutsideRepository, DEFAULT_CLIENT, STORY, type ClientPerson, type FintechClient, type UnitKey } from './seed-fintech-client.js';
import { complianceCalendar, en, evidenceSummary, pciInventory, providerRegister, type Call, type Ctx, type People, type Person, type Upload } from './seed-fintech-pci.js';
import { calendarSummary, incidentResponseSession, riskReviews, steeringGroup, STEERING_ROLE_OF, STEERING_ROLES } from './seed-fintech-programme.js';
import { documents } from './seed-fintech-documents.js';
import { hrChecks } from './seed-fintech-hr.js';
import { incidents, risks } from './seed-fintech-story.js';
import { training } from './seed-fintech-training.js';
import { AttachmentsService } from '../attachments/attachments.service.js';
import { auditLog, emailQueue, emailSettings, plans, roles, sessions, subscriptions, tenants, twoFactorRecoveryCodes, users, userTwoFactor } from './schema.js';
import { TrainingCheck } from '../training/training-check.service.js';
import { TenantDb } from './tenant-db.service.js';
import { withUncheckedLinks } from './unchecked-links.js';

export { FINTECH_SLUG, readClientFile } from './seed-fintech-client.js';

/**
 * The fintech demonstration client (`fintech-demo`): a made-up company that
 * runs card-linked loyalty programmes for banks, a PCI DSS service
 * provider to them and a merchant for its members' top-ups, on the
 * information-security profile
 * (docs/specs/industry-profiles.md), so that every screen of that profile
 * looks as it would in use, its PCI DSS v4.0.1 programme included. A few
 * units, ten people, incidents of every severity with one major incident,
 * its investigation and its external notices, risks from the starter list
 * with their ratings, every starter document with its PCI DSS references
 * (the PCI-critical ones written in full and imported as approved before
 * Trustline, acknowledged; the rest drafts), five courses with their quizzes and the training round
 * of June 2026, HR's checks with their sampled employee records, the compliance calendar
 * (every starter check and the custom ones of a card programme), the
 * third-party provider register and the PCI inventory: so that the PCI DSS
 * evidence view has records under most requirements; and, so that the
 * calendar has every kind of date in the next two months, the information
 * security steering group with a signed meeting and the next one planned,
 * a classroom session of the incident response team, and the risk reviews
 * recorded after the incident. Records that take files have small invented
 * ones attached (seed-fintech-evidence.ts). No real company, bank,
 * provider, person or card: every name and story here is invented, and no
 * text holds a card number. The story is in seed-fintech-story.ts, the
 * documents in seed-fintech-documents.ts (their text in
 * seed-fintech-texts.ts), the PCI areas in seed-fintech-pci.ts, the
 * steering group, the session and the risk reviews in
 * seed-fintech-programme.ts, the training in seed-fintech-training.ts
 * (its text in seed-fintech-courses.ts), HR's checks in seed-fintech-hr.ts.
 *
 * Its dates are honest: the company used Trustline from the day it is
 * built. What was approved or done before is not recorded as done in
 * Trustline: documents approved before come in by import, with the day
 * and the body that approved them; the compliance calendar's earlier
 * cycles come in as checks recorded later, with the day each was
 * performed and where its record is kept, shown as recorded later; the
 * training of June 2026 comes in from its paper forms, marked imported; only
 * the occurrences due from the last few days are performed now.
 *
 * It works in English only. The client itself is made here, as the portal
 * makes one, and everything else through the API, run in this process, so
 * that every signature, deadline and audit entry is the application's own.
 * Run once, after `seed()` (it needs the plans): a client already built is
 * left as it is. Its people sign in with `FINTECH_DEMO_PASSWORD`, or else
 * `SHOWCASE_PASSWORD`, or a password made for the run and printed once.
 *
 * **A client from a people file** (`seedFintech({ client })`, from
 * `pnpm db:seed -- --fintech-client <path.json>`; seed-fintech-client.ts
 * for the format, fintech-client.example.json for an example): the same
 * story, with the file's company name and people, each playing one or more
 * parts of it (the roles of every part they play). English only. Kept
 * outside the repository (`*.client.json` is ignored by git). Since its
 * people are real:
 * - its email is switched off for the organization from the start (audited)
 *   and left off: nothing is sent while it is built, every email queued by
 *   the build is marked skipped (`seed_build`), and its administrator
 *   switches email on in Settings when its people are to receive it;
 * - `signIn: "password"` people each get a password of their own, made
 *   for the run and written only to the file named by
 *   `--fintech-client-passwords <path>` (mode 0600, never overwritten,
 *   never printed). Never one shared password (FINTECH_CLIENT_PASSWORD is
 *   refused): with it one person could sign in as another and enrol their
 *   two-factor sign-in in their place;
 * - the people file and the passwords file are refused inside the
 *   repository unless git ignores them;
 * - `signIn: "invite"` people are given a random password for the build
 *   only, which is removed at its end: they are left invited, with no
 *   password, for their administrator to invite from the Users screen;
 * - nobody keeps a session or a two-factor enrolment the build made: each
 *   sets up their own authenticator at their first sign-in. Every one of
 *   these steps is audited, with no person as its actor: the seed did it,
 *   not one of the client's people;
 * - no password and no two-factor secret is printed.
 * - its records are invented: the story's, signed in the names of the
 *   people who play its parts.
 * `--reset-fintech` removes and builds again the client being built, and
 * only a client this seed made, the built-in one included.
 */

/** Who made a client, in its first audit entry: how a reset knows the client is this seed's to remove. */
const SEED_MARK = 'seed-fintech (pnpm db:seed)';

type Db = ReturnType<typeof createDatabase>['db'];

/** The passwords of the run: each person's, by email; the shared one to print, for the built-in (invented) client only. */
type Passwords = { of: Map<string, string>; printed: string | null; file: { path: string; lines: string[] } | null };

const made = () => randomBytes(18).toString('base64url');

/**
 * Chooses every password before anything is changed, and refuses at once
 * what cannot work. Never prints a password of a file-built client.
 */
function choosePasswords(client: FintechClient, passwordsFile?: string): Passwords {
  if (!client.fromFile) {
    const chosen = process.env.FINTECH_DEMO_PASSWORD || process.env.SHOWCASE_PASSWORD;
    const password = chosen || randomBytes(12).toString('base64url');
    return { of: new Map(client.people.map((p) => [p.email, password])), printed: chosen ? null : password, file: null };
  }
  // One password for several real people would let one sign in as another,
  // and enrol two-factor sign-in in their place.
  if (process.env.FINTECH_CLIENT_PASSWORD !== undefined) {
    throw new Error('FINTECH_CLIENT_PASSWORD is not used for a client file: each person gets a password of their own, written to --fintech-client-passwords <path>. Unset it.');
  }
  const signing = client.people.filter((p) => p.signIn === 'password');
  if (signing.length > 0 && !passwordsFile) {
    throw new Error('People who sign in with a password need one: give --fintech-client-passwords <path>, where a password made for each is written.');
  }
  if (passwordsFile) {
    assertOutsideRepository(passwordsFile, 'passwords file');
    if (existsSync(passwordsFile)) throw new Error(`The passwords file ${passwordsFile} exists already; it is never overwritten. Move it away or name another.`);
  }
  const of = new Map<string, string>();
  const lines: string[] = [];
  for (const person of client.people) {
    // Someone to be invited gets a password for the build only, never written anywhere.
    const password = made();
    of.set(person.email, password);
    if (person.signIn === 'password') lines.push(`${person.email}\t${password}`);
  }
  return { of, printed: null, file: passwordsFile ? { path: passwordsFile, lines } : null };
}

/**
 * Builds the client once. Its completion is an audit entry written last
 * (`showcase_seeded`, "Showcase data loaded"): a client that is there
 * without that entry was left half-built by a run that failed, and is
 * refused loudly, unless `reset` (`--reset-fintech`) asks to remove the
 * client, and only it, and build it again.
 */
export async function seedFintech(options: { reset?: boolean; client?: FintechClient; passwordsFile?: string } = {}) {
  const client = options.client ?? DEFAULT_CLIENT;
  const label = client.fromFile ? `The client "${client.slug}"` : 'The fintech demonstration client';
  const reset = client.fromFile ? 'pnpm db:seed -- --fintech-client <its file> --reset-fintech' : 'pnpm db:seed -- --reset-fintech';
  const { pool, db } = createDatabase(requireEnv('DATABASE_URL'));
  try {
    const [found] = await db.select({ id: tenants.id }).from(tenants).where(eq(tenants.slug, client.slug));
    if (found) {
      const built =
        (await db.select({ id: auditLog.id }).from(auditLog).where(and(eq(auditLog.tenantId, found.id), eq(auditLog.action, 'showcase_seeded'))).limit(1)).length > 0;
      if (!options.reset) {
        if (built) {
          const marked = await markExisting(db, found.id, client);
          console.log(`${label} is already seeded: left as it is${marked ? ', and marked as a demonstration client' : ''}.`);
          return;
        }
        throw new Error(
          `${label} ("${client.slug}") was left half-built by an earlier run that failed. ` +
            `Nothing was changed. To remove that client's data, and only its, and build it again, run: ${reset}`,
        );
      }
    }
    const passwords = choosePasswords(client, options.passwordsFile);
    if (found) await assertOurs(db, found.id, client.slug);
    if (passwords.file) {
      // Written before anything changes: a write that fails leaves the old
      // client as it was, and the accounts made never have a password nobody has.
      writeFileSync(passwords.file.path, `# Sign-in passwords for "${client.slug}", made by the seed. Keep this file secret.\n${passwords.file.lines.join('\n')}\n`, { mode: 0o600, flag: 'wx' });
      chmodSync(passwords.file.path, 0o600);
    }
    if (found) {
      await removeClient(db, found.id, client.slug);
      console.log(`${label} removed; building it again.`);
    }
    try {
      await build(db, client, passwords, reset);
    } catch (error) {
      console.error(`${label} could not be built: ${error instanceof Error ? error.message : String(error)}`);
      console.error(`It is left half-built. To start it again, run: ${reset}`);
      throw error;
    }
    const admin = client.people.find((p) => p.plays.includes('admin'))!;
    if (!client.fromFile) {
      console.log(`Fintech demonstration client seeded: sign in to "${client.slug}" as ${admin.email} and the others listed in seed-fintech-client.ts.`);
      if (passwords.printed) console.log(`Their password, made for this run (set FINTECH_DEMO_PASSWORD to choose one): ${passwords.printed}`);
    } else {
      const invited = client.people.filter((p) => p.signIn === 'invite').length;
      console.log(`${label} seeded. ${client.people.length - invited} people sign in with a password (each their own, written to ${passwords.file?.path ?? 'no file: none needed'}) and set up two-factor sign-in at their first sign-in; ${invited} wait to be invited from the Users screen.`);
      console.log(`Its email is switched off: its administrator switches it on in Settings when its people are to receive email.`);
    }
  } finally {
    await pool.end();
  }
}

/**
 * Whether this seed made the client: its first audit entry,
 * `client_created_by_platform`, names the seed and no member of Trustline's
 * staff (the portal always names one). Asked for every client, the
 * built-in one included; a client made otherwise is never removed here.
 */
const SEED_MADE = (tenantId: string) => sql`
  select exists (select from audit_log where tenant_id = ${tenantId} and action = 'client_created_by_platform'
    and changes->>'platformAdminName' = ${SEED_MARK}
    and coalesce(changes->'platformAdminId', 'null'::jsonb) = 'null'::jsonb) as ours`;

async function assertOurs(db: Pick<Db, 'execute'>, tenantId: string, slug: string) {
  const { rows } = await db.execute<{ ours: boolean }>(SEED_MADE(tenantId));
  if (!rows[0]?.ours) throw new Error(`The client "${slug}" was not made by this seed, and is never removed by it. Nothing was changed.`);
}

/**
 * Marks a client built by an earlier run as a demonstration client (safe
 * to repeat: a client marked already is left as it is, and nothing is
 * audited). Only a client this seed made, or the built-in one, whose slug
 * is the seed's own (one built before the seed named itself in the
 * client's first entry has no such entry). True if it was marked now.
 */
async function markExisting(db: Db, tenantId: string, client: FintechClient) {
  const { rows } = await db.execute<{ ours: boolean }>(SEED_MADE(tenantId));
  if (!rows[0]?.ours && client.fromFile) return false;
  const context = await NestFactory.createApplicationContext(AppModule, { logger: ['error', 'warn'] });
  try {
    const provisioning = context.get(ProvisioningService);
    const change = await db.transaction((tx) => provisioning.markDemonstration(tx, tenantId, { platformAdminId: null, platformAdminName: SEED_MARK }));
    return change !== null;
  } finally {
    await context.close();
  }
}

/**
 * Removes the client's rows, and only its: every table with a `tenant_id`,
 * by that id, then the client itself, in one transaction, as the owner,
 * with the links between its rows unchecked while they all go (as
 * seed-showcase.ts does for the showcase hospital). Refused for any client
 * this seed did not make (`assertOurs`).
 */
async function removeClient(db: Db, tenantId: string, slug: string) {
  await db.transaction(async (tx) => {
    const [row] = await tx.select({ slug: tenants.slug }).from(tenants).where(eq(tenants.id, tenantId));
    if (row?.slug !== slug) throw new Error('Only the client being built is ever removed by this seed');
    // Asked again in the transaction that removes it.
    await assertOurs(tx, tenantId, slug);
    const { rows: tables } = await tx.execute<{ name: string }>(sql`
      select c.relname as name from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind = 'r' and c.relname <> 'tenants'
        and exists (select from pg_attribute a where a.attrelid = c.oid and a.attname = 'tenant_id' and not a.attisdropped)
      order by c.relname`);
    await withUncheckedLinks(tx, async () => {
      for (const { name } of tables) {
        await tx.execute(sql`delete from ${sql.raw(`public."${name.replaceAll('"', '""')}"`)} where tenant_id = ${tenantId}`);
      }
      await tx.execute(sql`delete from tenants where id = ${tenantId}`);
    });
  });
}

/** The grants of every part a person plays and of the roles the file gives them, each once; someone with none reports. */
function grantsOf(person: ClientPerson, units: Record<UnitKey, string>, roleIds: Record<string, string>) {
  const grants: [string, UnitKey | null][] = [
    ...person.plays.flatMap((k) => STORY[k].grants),
    // Their seat on the steering group (seed-fintech-programme.ts), for the whole organization.
    ...person.plays.flatMap((k): [string, UnitKey | null][] => (STEERING_ROLE_OF[k] ? [[STEERING_ROLE_OF[k], null]] : [])),
    // The file's own roles, for the whole organization.
    ...person.roles.map((code): [string, UnitKey | null] => [code, null]),
  ];
  if (grants.length === 0) grants.push(['reporter', null]);
  const unique = new Map(grants.map(([role, unit]) => [`${role}:${unit}`, { roleId: roleIds[role], orgUnitId: unit ? units[unit] : null }]));
  return [...unique.values()];
}

function homeOf(person: ClientPerson): UnitKey | null {
  if (person.plays.length === 0) return 'root';
  return person.plays.map((k) => STORY[k].home).find((h) => h !== null) ?? null;
}

async function build(db: Db, client: FintechClient, passwords: Passwords, reset: string) {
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
    // A file, as the web app sends one: the raw bytes, the name in a header.
    const upload: Upload = async (recordType, recordId, purpose, file, cookie) => {
      const path = `/attachments?recordType=${recordType}&recordId=${recordId}&purpose=${purpose}`;
      const res = await fetch(`${base}${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream', 'X-File-Name': encodeURIComponent(file.name), Cookie: cookie },
        body: new Uint8Array(file.bytes),
      });
      const text = await res.text();
      if (res.status >= 300) throw new Error(`POST ${path} (${file.name}): ${res.status} ${text}`);
      return JSON.parse(text) as { id: string };
    };
    // Through the real sign-in, two-factor enrolment included (seed-sign-in.ts).
    const { login, printEnrolled } = seedSignIn(call, client.slug, passwords.printed ?? '');
    const passwordOf = (email: string) => passwords.of.get(email)!;

    // The client, as the portal makes one: on the plan with every module,
    // with what its profile starts with. English only.
    const tenantDb = app.get(TenantDb);
    const provisioning = app.get(ProvisioningService);
    const [complete] = await db.select({ id: plans.id }).from(plans).where(eq(plans.code, 'complete'));
    if (!complete) throw new Error('The plans are made by seed() first: run pnpm db:seed.');
    const tenant = await db.transaction(async (tx) => {
      const [created] = await tx
        .insert(tenants)
        .values({
          slug: client.slug,
          name: en(client.company.en),
          locales: ['en'],
          defaultLocale: 'en',
          industryProfile: 'infosec',
          accreditationStandard: 'PCI_DSS_4',
          timeZone: client.timeZone,
        })
        .returning();
      await tx.insert(subscriptions).values({ tenantId: created.id, planId: complete.id, status: 'active', startsOn: new Date().toISOString().slice(0, 10) });
      // Its first entry, as the portal writes it, naming this seed.
      await provisioning.auditClientCreated(tx, created.id, { slug: created.slug, plan: 'complete', platformAdminId: null, platformAdminName: SEED_MARK });
      // A demonstration client, whatever people it has: its records are invented (audited, by the seed).
      await provisioning.markDemonstration(tx, created.id, { platformAdminId: null, platformAdminName: SEED_MARK });
      return created;
    });
    const adminPerson = client.people.find((p) => p.plays.includes('admin'))!;
    const firstInvite = await tenantDb.withTenant(tenant.id, async (tx) => {
      // Real people: no email from the first moment, before anyone exists to be sent one.
      if (client.fromFile) {
        await tx.insert(emailSettings).values({ tenantId: tenant.id, enabled: false }).onConflictDoUpdate({ target: emailSettings.tenantId, set: { enabled: false, updatedAt: new Date() } });
        await provisioning.audit(tx, tenant.id, null, 'email_setting_changed', 'tenant', tenant.id, { enabled: { from: true, to: false } });
      }
      await provisioning.ensureSystemRoles(tx, tenant.id);
      await provisioning.ensureIncidentCategories(tx, tenant.id);
      await provisioning.ensureResponseRules(tx, tenant.id);
      await provisioning.ensurePolicyDefaults(tx, tenant.id);
      await provisioning.ensureRiskDefaults(tx, tenant.id);
      await provisioning.ensureInvestigationRoute(tx, tenant.id);
      const [administrator] = await tx.select({ id: roles.id }).from(roles).where(and(eq(roles.tenantId, tenant.id), eq(roles.code, 'administrator')));
      const user = await provisioning.createUser(tx, tenant.id, { name: en(adminPerson.name), email: adminPerson.email, jobTitle: adminPerson.jobTitle }, [{ roleId: administrator.id, orgUnitId: null }], null);
      return { userId: user.id, token: (await provisioning.createInvite(tx, tenant.id, user.id, 'invitation')).token };
    });
    await call('POST', '/auth/invite/accept', { org: client.slug, token: firstInvite.token, password: passwordOf(adminPerson.email) });
    const adminCookie = await login(adminPerson.email, passwordOf(adminPerson.email));
    const today = dayOf(new Date(), tenant.timeZone);

    // The company and its four departments.
    const units = {} as Record<UnitKey, string>;
    const unit = async (key: UnitKey, type: 'facility' | 'department', name: string) => {
      const code = key === 'root' ? client.codePrefix : `${client.codePrefix}-${key}`;
      units[key] = (await call<{ id: string }>('POST', '/org-units', { type, code, name: en(name), parentId: key === 'root' ? null : units.root }, adminCookie)).id;
    };
    await unit('root', 'facility', client.shortName);
    await unit('ENG', 'department', 'Engineering');
    await unit('OPS', 'department', 'Operations and IT');
    await unit('SEC', 'department', 'Security and Compliance');
    await unit('SUP', 'department', 'Customer Support');

    const roleIds: Record<string, string> = Object.fromEntries(
      (await call<{ roles: { code: string; id: string }[] }>('GET', '/roles', undefined, adminCookie)).roles.map((r) => [r.code, r.id]),
    );

    // The steering group's two roles, which give no permission: they say who sits on it.
    for (const [code, role] of Object.entries(STEERING_ROLES)) {
      roleIds[code] = (await call<{ id: string }>('POST', '/roles', { code, name: en(role.name), description: en(role.description), permissions: [] }, adminCookie)).id;
    }

    // The file's roles, checked against the client's own before anyone else is made.
    for (const [i, person] of client.people.entries()) {
      const unknown = person.roles.find((code) => !roleIds[code]);
      if (unknown) throw new Error(`people[${i}].roles: the client has no role "${unknown}".`);
    }

    // The people, each playing their parts.
    const p = {} as People;
    const ids = new Map<string, string>();
    const admin: Person = { id: firstInvite.userId, email: adminPerson.email, password: passwordOf(adminPerson.email), cookie: adminCookie };
    ids.set(adminPerson.email, admin.id);
    for (const k of adminPerson.plays) p[k] = admin;
    if (adminPerson.plays.length > 1 || adminPerson.roles.some((r) => r !== 'administrator')) {
      // Their other parts' roles: nobody changes their own over the API, so
      // through the service the Users screen uses, audited as it does.
      const roles = grantsOf(adminPerson, units, roleIds);
      await tenantDb.withTenant(tenant.id, async (tx) => {
        await provisioning.setRoles(tx, tenant.id, admin.id, roles, null);
        await provisioning.audit(tx, tenant.id, null, 'user_roles_changed', 'user', admin.id, { before: [{ roleId: roleIds.administrator, orgUnitId: null }], roles });
      });
      const home = homeOf(adminPerson);
      if (home) await call('PATCH', `/users/${admin.id}`, { orgUnitId: units[home] }, adminCookie);
    }
    for (const person of client.people) {
      if (person === adminPerson) continue;
      const home = homeOf(person);
      const madeUser = await call<{ user: { id: string }; invite: { token: string } }>(
        'POST',
        '/users',
        { name: en(person.name), email: person.email, orgUnitId: home ? units[home] : null, jobTitle: person.jobTitle, roles: grantsOf(person, units, roleIds) },
        adminCookie,
      );
      const password = passwordOf(person.email);
      await call('POST', '/auth/invite/accept', { org: client.slug, token: madeUser.invite.token, password });
      const signedIn: Person = { id: madeUser.user.id, email: person.email, password, cookie: await login(person.email, password) };
      ids.set(person.email, signedIn.id);
      for (const k of person.plays) p[k] = signedIn;
    }

    const ctx: Ctx = {
      call,
      upload,
      p,
      units,
      today,
      at: (daysAgo, hour) => {
        const moment = Date.parse(`${shiftDay(today, -daysAgo)}T${String(hour).padStart(2, '0')}:00:00Z`);
        // Today at an hour still to come: a few minutes ago, whatever time of day the seed runs.
        return new Date(daysAgo >= 0 ? Math.min(moment, Date.now() - 5 * 60_000) : moment).toISOString();
      },
      client,
      story: {},
    };
    const counts = {
      risks: await risks(ctx),
      incidents: await incidents(ctx),
      documents: await documents(ctx),
    };
    // The daily training check, run now for this client alone: it assigns what the matrix requires.
    const trained = await training(ctx, () => app.get(TrainingCheck).run(new Date(), [tenant.id]));
    const pciCounts = {
      checks: await complianceCalendar(ctx),
      hr: await hrChecks(ctx),
      providers: await providerRegister(ctx),
      inventory: await pciInventory(ctx),
    };
    // How the programme runs from here: the steering group, the team's session, the reviews after the incident.
    const programme = {
      steering: await steeringGroup(ctx, roleIds),
      sessions: await incidentResponseSession(ctx),
      riskReviews: await riskReviews(ctx),
    };
    const { files: documentFiles, ...documentCounts } = counts.documents;
    const files = counts.incidents.files + documentFiles + pciCounts.checks.files + pciCounts.hr.files + pciCounts.providers.files + (programme.riskReviews > 0 ? 1 : 0);
    const evidence = await evidenceSummary(ctx, p.leila);
    const calendar = await calendarSummary(ctx, p.leila);
    console.log(`  ${client.slug}: ${counts.risks} risks (${programme.riskReviews} reviewed after the incident), ${counts.incidents.incidents} incidents (${counts.incidents.notices} external notices on the major one), documents ${JSON.stringify(documentCounts)}, ${trained} training records of the four online courses, ${pciCounts.checks.checks + pciCounts.hr.checks} compliance checks (${pciCounts.checks.history} earlier cycles recorded later), ${pciCounts.providers.providers} providers, ${pciCounts.inventory.components} components and ${pciCounts.inventory.crypto} keys and certificates, ${programme.steering.meetings} steering group meetings (${programme.steering.signed} with signed minutes), ${programme.sessions} classroom session planned, ${files} evidence files.`);
    // Outside production an API with no attachment store keeps files under a key of its own
    // process (attachments/store.ts): said here, since the files of this run could then not be opened again.
    const storeProblem = app.get(AttachmentsService).problem;
    if (storeProblem) console.log(`  Evidence files: the attachment store is not set up (${storeProblem}), so the ${files} files are listed on their records and cannot be downloaded once this run ends. Set ATTACHMENT_STORAGE_DIR and ATTACHMENT_STORAGE_KEY (.env.example), then ${reset}.`);
    console.log(`  Calendar, next 60 days: ${calendar.ahead} dates (${Object.entries(calendar.byKind).sort(([a], [b]) => a.localeCompare(b)).map(([kind, n]) => `${kind} ${n}`).join(', ')}); overdue from the last 30 days: ${calendar.overdue}.`);
    console.log(`  PCI DSS evidence view: records under ${evidence.requirements} requirements and ${evidence.parts} listed parts (${evidence.records} records)${evidence.hidden.length ? `; hidden from the reader: ${evidence.hidden.join(', ')}` : ''}${evidence.empty.length ? `; parts with none: ${evidence.empty.join(', ')}` : ''}. Its ${evidence.checks.total} checks: ${evidence.checks.lastPerformed} show when last performed, ${evidence.checks.lastRecordedLate} of them recorded later.`);
    const m = evidence.measures;
    console.log(`  Compliance measures (last 12 months): ${m.onTimePercent}% on time (${m.onTime} of ${m.measured}; ${m.late} late, ${m.notPerformed} not performed; recorded later ${m.recordedLate.total}, of them ${m.recordedLate.onTime} on time). Demonstration client: ${evidence.demonstration}.`);

    if (client.fromFile) {
      const handed = await handBack(app, tenant.id, client, ids);
      console.log(`  Sign-ins handed back: ${handed.sessions} sessions ended, ${handed.twoFactor} two-factor enrolments of the build reset, ${handed.invited} people left invited with no password.`);
      const held = await holdMail(tenantDb, tenant.id);
      console.log(`  Email: ${held.skipped} emails queued by the build were marked skipped; ${held.sent} sent.`);
      if (held.sent > 0) throw new Error(`${held.sent} emails of "${client.slug}" were sent during the build.`);
    }
    // Written last: the mark that every record is there.
    await tenantDb.withTenant(tenant.id, (tx) => provisioning.audit(tx, tenant.id, null, 'showcase_seeded', 'tenant', tenant.id, {}));
    // Two-factor secrets are shown for invented people only.
    if (!client.fromFile) printEnrolled();
  } finally {
    await app.close();
  }
}

/**
 * The sign-ins of a file-built client handed to its people: every session
 * the build opened ended, every two-factor enrolment it made reset (they
 * set up their own at their first sign-in), and the build's password of
 * each person to be invited removed, leaving them invited, with no
 * password and no link: the Users screen invites them.
 *
 * The seed does this on its own, through no one's session, so no person is
 * named as having done it: each entry has no actor, as the application's
 * own system actions have (the client's first entry names the seed), and
 * a reset names no one who reset it. Only Trustline's staff, never one of
 * the client's people, reset an administrator's own two-factor sign-in.
 * No notice is queued: nobody is told by email.
 */
async function handBack(app: Awaited<ReturnType<typeof NestFactory.create>>, tenantId: string, client: FintechClient, ids: Map<string, string>) {
  const tenantDb = app.get(TenantDb);
  const provisioning = app.get(ProvisioningService);
  const twoFactor = app.get(TwoFactorService);
  const counts = { sessions: 0, twoFactor: 0, invited: 0 };
  const reason = en('Enrolled by the seed that built this organization; you set up your own authenticator at your first sign-in.');
  for (const person of client.people) {
    const userId = ids.get(person.email)!;
    await tenantDb.withTenant(tenantId, async (tx) => {
      const ended = await tx
        .update(sessions)
        .set({ revokedAt: new Date() })
        .where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt)))
        .returning({ id: sessions.id });
      counts.sessions += ended.length;
      // As TwoFactorService.reset does, with no one named as resetting it.
      const reset = await tx
        .update(userTwoFactor)
        .set({
          secretEncrypted: null,
          enabledAt: null,
          lastUsedStep: 0,
          pendingSecretEncrypted: null,
          pendingCreatedAt: null,
          pendingAttempts: 0,
          resetAt: new Date(),
          resetBy: null,
          resetReason: reason,
          updatedAt: new Date(),
        })
        .where(and(eq(userTwoFactor.userId, userId), isNotNull(userTwoFactor.enabledAt)))
        .returning({ userId: userTwoFactor.userId });
      if (reset.length > 0) {
        await tx
          .update(twoFactorRecoveryCodes)
          .set({ voidedAt: new Date() })
          .where(and(eq(twoFactorRecoveryCodes.userId, userId), isNull(twoFactorRecoveryCodes.usedAt), isNull(twoFactorRecoveryCodes.voidedAt)));
        await provisioning.audit(tx, tenantId, null, 'two_factor_reset', 'user', userId, { reasonGiven: true });
        counts.twoFactor += 1;
      }
      await twoFactor.endChallenges(tx, userId);
      if (person.signIn === 'invite') {
        await tx
          .update(users)
          .set({ passwordHash: null, passwordChangedAt: null, status: 'invited', failedAttempts: 0, lockedUntil: null, lastSignInAt: null, updatedAt: new Date() })
          .where(eq(users.id, userId));
        await provisioning.voidInvites(tx, userId);
        await provisioning.audit(tx, tenantId, null, 'user_updated', 'user', userId, { changed: ['password', 'status'], status: { from: 'active', to: 'invited' } });
        counts.invited += 1;
      }
    });
  }
  return counts;
}

/**
 * Every email the build queued for a file-built client marked skipped
 * (`seed_build`), so that none is sent later; with the organization's
 * email off, none could be sent meanwhile. How many were sent, which must
 * be none.
 */
async function holdMail(tenantDb: TenantDb, tenantId: string) {
  return tenantDb.withTenant(tenantId, async (tx) => {
    const skipped = await tx
      .update(emailQueue)
      .set({ status: 'skipped', reason: 'seed_build', updatedAt: new Date() })
      .where(eq(emailQueue.status, 'pending'))
      .returning({ id: emailQueue.id });
    const [{ sent }] = (await tx.execute<{ sent: number }>(sql`select count(*)::int as sent from email_queue where status = 'sent'`)).rows;
    return { skipped: skipped.length, sent };
  });
}

