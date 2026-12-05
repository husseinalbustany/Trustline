import { randomBytes } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { NestFactory } from '@nestjs/core';
import { and, eq, sql } from 'drizzle-orm';
import { AppModule } from '../app.module.js';
import { setupApp } from '../app.setup.js';
import { requireEnv } from '../env.js';
import { dayOf, shiftDay } from '../i18n/time-zones.js';
import { INFOSEC_STARTER_COURSES, INFOSEC_STARTER_DOCUMENTS, INFOSEC_STARTER_RISKS } from '../identity/infosec-content.js';
import { ProvisioningService } from '../identity/provisioning.service.js';
import { createDatabase } from './client.js';
import { seedSignIn } from './seed-sign-in.js';
import { auditLog, plans, roles, subscriptions, tenants, users } from './schema.js';
import { TrainingCheck } from '../training/training-check.service.js';
import { TenantDb } from './tenant-db.service.js';

/**
 * The fintech demonstration client (`fintech-demo`): a made-up company that
 * runs loyalty programmes for banks, on the information-security profile
 * (docs/specs/industry-profiles.md), so that every screen of that profile
 * looks as it would in use. A few units, ten people, incidents of every
 * severity with one major incident and its investigation, risks from the
 * starter list with their ratings, some of the starter documents published,
 * and two courses assigned. No real company, bank, person or card: every
 * name and every story here is invented, and no text holds a card number.
 *
 * It works in English only. The client itself is made here, as the portal
 * makes one, and everything else through the API, run in this process, so
 * that every signature, deadline and audit entry is the application's own.
 * Run once, after `seed()` (it needs the plans): a client already built is
 * left as it is. Its people sign in with `FINTECH_DEMO_PASSWORD`, or else
 * `SHOWCASE_PASSWORD`, or a password made for the run and printed once.
 */
export const FINTECH_SLUG = 'fintech-demo';
const DOMAIN = 'fintech-demo.invalid';
const ADMIN_EMAIL = `admin@${DOMAIN}`;
const COMPANY = 'Juniper Points (demonstration company)';

/** The command that starts the demonstration client again, said wherever it is needed. */
const RESET = 'pnpm db:seed -- --reset-fintech';

type Db = ReturnType<typeof createDatabase>['db'];
type Call = <T = any>(method: string, path: string, body?: unknown, cookie?: string) => Promise<T>; // eslint-disable-line @typescript-eslint/no-explicit-any
type Person = { id: string; cookie: string };
type People = Record<string, Person>;

const en = (text: string) => ({ en: text });

/**
 * Builds the demonstration client once. Its completion is an audit entry
 * written last (`showcase_seeded`, "Showcase data loaded"): a client that is
 * there without that entry was left half-built by a run that failed, and is
 * refused loudly, unless `reset` (`--reset-fintech`) asks to remove the
 * client, and only it, and build it again.
 */
export async function seedFintech(options: { reset?: boolean } = {}) {
  const { pool, db } = createDatabase(requireEnv('DATABASE_URL'));
  try {
    const [found] = await db.select({ id: tenants.id }).from(tenants).where(eq(tenants.slug, FINTECH_SLUG));
    if (found) {
      const built =
        (await db.select({ id: auditLog.id }).from(auditLog).where(and(eq(auditLog.tenantId, found.id), eq(auditLog.action, 'showcase_seeded'))).limit(1)).length > 0;
      if (!options.reset) {
        if (built) {
          console.log('Fintech demonstration client already seeded: left as it is.');
          return;
        }
        throw new Error(
          `The fintech demonstration client ("${FINTECH_SLUG}") was left half-built by an earlier run that failed. ` +
            `Nothing was changed. To remove that client's data, and only its, and build it again, run: ${RESET}`,
        );
      }
      await removeClient(db, found.id);
      console.log('Fintech demonstration client removed; building it again.');
    }
    const password = process.env.FINTECH_DEMO_PASSWORD || process.env.SHOWCASE_PASSWORD || randomBytes(12).toString('base64url');
    try {
      await build(db, password);
    } catch (error) {
      console.error(`The fintech demonstration client could not be built: ${error instanceof Error ? error.message : String(error)}`);
      console.error(`It is left half-built. To start it again, run: ${RESET}`);
      throw error;
    }
    console.log(`Fintech demonstration client seeded: sign in to "${FINTECH_SLUG}" as ${ADMIN_EMAIL} and the others listed in seed-fintech.ts.`);
    if (!process.env.FINTECH_DEMO_PASSWORD && !process.env.SHOWCASE_PASSWORD) {
      console.log(`Their password, made for this run (set FINTECH_DEMO_PASSWORD to choose one): ${password}`);
    }
  } finally {
    await pool.end();
  }
}

/**
 * Removes the demonstration client's rows, and only its: every table with a
 * `tenant_id`, by that id, then the client itself, in one transaction, as
 * the owner, with the links between its rows unchecked while they all go
 * (as seed-showcase.ts does for the showcase hospital). Refused for any
 * slug but this one.
 */
async function removeClient(db: Db, tenantId: string) {
  await db.transaction(async (tx) => {
    const [row] = await tx.select({ slug: tenants.slug }).from(tenants).where(eq(tenants.id, tenantId));
    if (row?.slug !== FINTECH_SLUG) throw new Error('Only the fintech demonstration client is ever removed by this seed');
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

async function build(db: Db, password: string) {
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
    const { login, printEnrolled } = seedSignIn(call, FINTECH_SLUG, password);

    // The client, as the portal makes one: on the plan with every module,
    // with what its profile starts with.
    const tenantDb = app.get(TenantDb);
    const provisioning = app.get(ProvisioningService);
    const [complete] = await db.select({ id: plans.id }).from(plans).where(eq(plans.code, 'complete'));
    if (!complete) throw new Error('The plans are made by seed() first: run pnpm db:seed.');
    const tenant = await db.transaction(async (tx) => {
      const [created] = await tx
        .insert(tenants)
        .values({
          slug: FINTECH_SLUG,
          name: en(COMPANY),
          locales: ['en'],
          defaultLocale: 'en',
          industryProfile: 'infosec',
          accreditationStandard: 'PCI_DSS_4',
          timeZone: 'Asia/Beirut',
        })
        .returning();
      await tx.insert(subscriptions).values({ tenantId: created.id, planId: complete.id, status: 'active', startsOn: new Date().toISOString().slice(0, 10) });
      return created;
    });
    const firstInvite = await tenantDb.withTenant(tenant.id, async (tx) => {
      await provisioning.ensureSystemRoles(tx, tenant.id);
      await provisioning.ensureIncidentCategories(tx, tenant.id);
      await provisioning.ensureResponseRules(tx, tenant.id);
      await provisioning.ensurePolicyDefaults(tx, tenant.id);
      await provisioning.ensureRiskDefaults(tx, tenant.id);
      await provisioning.ensureInvestigationRoute(tx, tenant.id);
      const [administrator] = await tx.select({ id: roles.id }).from(roles).where(and(eq(roles.tenantId, tenant.id), eq(roles.code, 'administrator')));
      const user = await provisioning.createUser(tx, tenant.id, { name: en('Dana Whitfield'), email: ADMIN_EMAIL }, [{ roleId: administrator.id, orgUnitId: null }], null);
      return (await provisioning.createInvite(tx, tenant.id, user.id, 'invitation')).token;
    });
    await call('POST', '/auth/invite/accept', { org: FINTECH_SLUG, token: firstInvite, password });
    const admin = await login(ADMIN_EMAIL);
    const today = dayOf(new Date(), tenant.timeZone);

    // The company and its four departments.
    const units: Record<string, string> = {};
    const unit = async (code: string, type: 'facility' | 'department', name: string, parent: string | null) => {
      units[code] = (await call<{ id: string }>('POST', '/org-units', { type, code, name: en(name), parentId: parent }, admin)).id;
    };
    await unit('JPT', 'facility', 'Juniper Points', null);
    await unit('JPT-ENG', 'department', 'Engineering', units.JPT);
    await unit('JPT-OPS', 'department', 'Operations and IT', units.JPT);
    await unit('JPT-SEC', 'department', 'Security and Compliance', units.JPT);
    await unit('JPT-SUP', 'department', 'Customer Support', units.JPT);

    const roleIds: Record<string, string> = Object.fromEntries(
      (await call<{ roles: { code: string; id: string }[] }>('GET', '/roles', undefined, admin)).roles.map((r) => [r.code, r.id]),
    );

    // The people: invented names.
    const people: People = { admin: { id: (await db.select({ id: users.id }).from(users).where(and(eq(users.tenantId, tenant.id), eq(users.email, ADMIN_EMAIL))))[0].id, cookie: admin } };
    const person = async (key: string, name: string, home: string, grants: [string, string | null][], jobTitle: string) => {
      const email = `${key}@${DOMAIN}`;
      const made = await call<{ user: { id: string }; invite: { token: string } }>(
        'POST',
        '/users',
        { name: en(name), email, orgUnitId: units[home], jobTitle, roles: grants.map(([role, orgUnitId]) => ({ roleId: roleIds[role], orgUnitId })) },
        admin,
      );
      await call('POST', '/auth/invite/accept', { org: FINTECH_SLUG, token: made.invite.token, password });
      people[key] = { id: made.user.id, cookie: await login(email) };
    };
    await person('samir', 'Samir Okafor', 'JPT', [['approving_authority', null], ['reporter', null]], 'Chief executive');
    await person('leila', 'Leila Brandt', 'JPT-SEC', [['quality_officer', null]], 'Information security officer');
    await person('tomas', 'Tomas Ferreira', 'JPT-SEC', [['quality_officer', null]], 'PCI compliance manager');
    await person('jonas', 'Jonas Abara', 'JPT-SEC', [['reporter', null]], 'Security operations engineer');
    await person('priya', 'Priya Nakamura', 'JPT-ENG', [['department_manager', units['JPT-ENG']]], 'Head of engineering');
    await person('marco', 'Marco Lindqvist', 'JPT-ENG', [['reporter', null]], 'Software developer');
    await person('farah', 'Farah Delacroix', 'JPT-OPS', [['department_manager', units['JPT-OPS']]], 'IT and cloud operations lead');
    await person('nour', 'Nour Castellan', 'JPT-SUP', [['department_manager', units['JPT-SUP']]], 'Customer support lead');
    await person('elena', 'Elena Voss', 'JPT-SUP', [['reporter', null]], 'Support agent');

    await risks(call, people, units, today);
    await incidents(call, people, units, today);
    await documents(call, people, units, password);
    // The daily training check, run now for this client alone: it assigns what the matrix requires.
    await training(call, people, units, password, () => app.get(TrainingCheck).run(new Date(), [tenant.id]));
    // Written last: the mark that every record is there.
    await tenantDb.withTenant(tenant.id, (tx) => provisioning.audit(tx, tenant.id, null, 'showcase_seeded', 'tenant', tenant.id, {}));
    printEnrolled();
  } finally {
    await app.close();
  }
}

/** Risks from the starter list (infosec-content.ts), rated, two with an action. */
async function risks(call: Call, p: People, units: Record<string, string>, today: string) {
  const settings = await call<{ categories: { code: string; id: string }[] }>('GET', '/risks/settings', undefined, p.leila.cookie);
  const category = (code: string) => settings.categories.find((c) => c.code === code)!.id;
  const starter = (title: string) => {
    const found = INFOSEC_STARTER_RISKS.find((r) => r.title.en.startsWith(title));
    if (!found) throw new Error(`No starter risk "${title}"`);
    return found;
  };
  const rated: [string, string | null, string, [number, number], [number, number], [number, number], number, string, string, string][] = [
    [
      'Card numbers stored outside', null, 'tomas', [4, 4], [3, 4], [2, 4], 60,
      'Customers type card numbers into support messages, and application logs are not masked everywhere.',
      'A card number is kept in a ticket, a log or an export where it is not protected.',
      'Card data exposed outside the cardholder data environment; a finding in the annual assessment.',
    ],
    [
      'Compromise of a privileged credential', 'JPT-OPS', 'farah', [3, 5], [2, 5], [1, 5], 90,
      'A few shared administrator accounts remain, and access is reviewed once a year.',
      'An attacker signs in with an administrator account.',
      'Systems in the cardholder data environment are changed or read without leave.',
    ],
    [
      'API keys or secrets leaked', 'JPT-ENG', 'priya', [4, 3], [3, 3], [2, 2], 45,
      'Secrets are sometimes pasted into configuration files during testing.',
      'A key is committed to a repository and found by someone outside the team.',
      'A partner bank interface is called by someone else in the company’s name.',
    ],
    [
      'Malicious script injected', 'JPT-ENG', 'priya', [3, 5], [3, 5], [2, 5], 30,
      'Third-party scripts on the redemption page are not all listed or checked for changes.',
      'A changed script reads what members type on the payment step.',
      'Account data compromised; card brands and customer banks must be notified.',
    ],
    [
      'A service provider is breached', null, 'tomas', [3, 4], [3, 4], [2, 3], 120,
      'Two providers have not sent this year’s attestation of compliance.',
      'A provider that handles data for the company is breached.',
      'Members’ data exposed through a provider; contracts with banks put at risk.',
    ],
    [
      'Security logging or monitoring fails', 'JPT-OPS', 'farah', [3, 4], [2, 4], [1, 4], 30,
      'Nothing raises an alert when a log source goes quiet.',
      'Log forwarding stops and nobody notices for hours.',
      'An intrusion in that window cannot be seen or investigated.',
    ],
    [
      'Loyalty account takeover', 'JPT-SUP', 'nour', [4, 3], [3, 2], [2, 2], 90,
      'Members reuse passwords, and a second sign-in step is optional.',
      'Members’ accounts are taken over and their points redeemed.',
      'Members lose points; complaints reach the partner bank.',
    ],
  ];
  const made: { id: string; revision: number }[] = [];
  for (const [title, home, owner, inherent, current, target, dueIn, cause, event, consequence] of rated) {
    const source = starter(title);
    made.push(
      await call('POST', '/risks', {
        orgUnitId: home ? units[home] : null,
        categoryId: category(source.categoryCode),
        title: en(source.title.en),
        cause: en(cause),
        event: en(event),
        consequence: en(consequence),
        ownerId: p[owner].id,
        inherent: { likelihood: inherent[0], impact: inherent[1] },
        current: { likelihood: current[0], impact: current[1] },
        target: { likelihood: target[0], impact: target[1] },
        treatment: 'reduce',
        targetOn: shiftDay(today, dueIn),
      }, p.leila.cookie),
    );
  }
  await call('POST', `/risks/${made[0].id}/actions`, {
    revision: made[0].revision,
    title: en('Run a data discovery scan over the support mailbox and the ticket system every month'),
    description: en('Anything that looks like a card number is removed and the finding recorded as an incident.'),
    ownerId: p.tomas.id,
    dueOn: shiftDay(today, 21),
    strength: 'intermediate',
    hierarchy: 'administrative',
  }, p.leila.cookie);
  await call('POST', `/risks/${made[3].id}/actions`, {
    revision: made[3].revision,
    title: en('List every script on the redemption page and alert on any change'),
    description: null,
    ownerId: p.priya.id,
    dueOn: shiftDay(today, 14),
    strength: 'stronger',
    hierarchy: 'engineering',
  }, p.leila.cookie);
}

/** Incidents of every severity, and the investigation of the major one. */
async function incidents(call: Call, p: People, units: Record<string, string>, today: string) {
  const categories = await call<{ code: string; id: string }[]>('GET', '/incident-categories', undefined, p.leila.cookie);
  const category = (code: string) => {
    const found = categories.find((c) => c.code === code);
    if (!found) throw new Error(`No incident category "${code}"`);
    return found.id;
  };
  const at = (daysAgo: number, hour: number) => new Date(Date.parse(`${shiftDay(today, -daysAgo)}T${String(hour).padStart(2, '0')}:00:00Z`)).toISOString();
  const report = (who: string, code: string, home: string, daysAgo: number, hour: number, description: string, harmLevel: string, immediateAction: string) =>
    call<{ id: string; reference: string }>(
      'POST',
      '/incidents',
      { type: 'incident', categoryId: category(code), orgUnitId: units[home], occurredAt: at(daysAgo, hour), description, immediateAction, harmLevel, anonymous: false },
      p[who].cookie,
    );
  const triage = async (id: string, harmLevel: string, isSentinel: boolean, owner: string, assignee: string) => {
    const incident = await call<{ revision: number }>('GET', `/incidents/${id}`, undefined, p.leila.cookie);
    return call<{ revision: number }>('POST', `/incidents/${id}/triage`, { harmLevel, isSentinel, ownerUnitId: units[owner], assignedTo: p[assignee].id, revision: incident.revision }, p.leila.cookie);
  };
  const move = async (id: string, who: string, to: string, note: string) => {
    const incident = await call<{ revision: number }>('GET', `/incidents/${id}`, undefined, p[who].cookie);
    await call('POST', `/incidents/${id}/status`, { to, note, revision: incident.revision }, p[who].cookie);
  };

  // Critical, and a major incident: a changed script on the redemption page.
  const script = await report(
    'jonas', 'account_data_compromise', 'JPT-ENG', 6, 7,
    'The tamper check on the points-redemption page raised an alert: a script loaded from a partner’s content network had changed and was sending form fields to an address we do not know. The page takes card payments for top-ups.',
    'severe',
    'The script was taken off the page and the top-up step switched off. The servers were isolated and left running to keep the evidence.',
  );
  // High: card numbers in a shared mailbox.
  const mailbox = await report(
    'elena', 'card_data_outside_cde', 'JPT-SUP', 4, 10,
    'A member wrote their full card number and expiry date in an email to support. The message sat in the shared support mailbox, which the whole support team can read, and was copied into a ticket.',
    'severe',
    'The email and the ticket text were removed, and the member was told not to send card details.',
  );
  // High: logging stopped overnight.
  const logging = await report(
    'farah', 'control_failure', 'JPT-OPS', 3, 6,
    'Log forwarding from the payment interface servers stopped late in the evening after a certificate ran out, and nothing alerted us. It was found at the morning check, about eight hours later.',
    'severe',
    'Certificate renewed and forwarding restarted. The logs kept on the servers for that night were copied to the log store.',
  );
  // Medium: a password typed into a fake page.
  const phished = await report(
    'marco', 'phishing', 'JPT-ENG', 9, 14,
    'I followed a link in an email that looked like our code-hosting sign-in page and typed my password before noticing the address was wrong. I had no second-step prompt.',
    'moderate',
    'Password changed within minutes and active sessions signed out.',
  );
  // Low: a lost laptop, encrypted.
  const laptop = await report(
    'nour', 'lost_device', 'JPT-SUP', 2, 18,
    'A support laptop was left in a taxi on the way back from a customer visit. Its disk is encrypted and it locks after a few minutes.',
    'mild',
    'IT was told the same evening; the laptop was locked and wiped remotely.',
  );
  // No impact, not yet triaged: a phishing email reported and not opened.
  await report(
    'elena', 'phishing', 'JPT-SUP', 0, 8,
    'An email claiming to be from one of our customer banks asked me to open an invoice. I did not open it and used the report button.',
    'none',
    'None needed.',
  );

  await triage(script.id, 'death', true, 'JPT-SEC', 'leila');
  await triage(mailbox.id, 'severe', false, 'JPT-SUP', 'tomas');
  await triage(logging.id, 'severe', false, 'JPT-OPS', 'farah');
  await triage(phished.id, 'moderate', false, 'JPT-SEC', 'jonas');
  await triage(laptop.id, 'mild', false, 'JPT-OPS', 'farah');

  await move(mailbox.id, 'leila', 'in_progress', 'Checking the mailbox and the ticket system for other card numbers.');
  await move(phished.id, 'leila', 'in_progress', 'Sign-in records for the account are being checked.');
  await move(phished.id, 'leila', 'closed', 'No sign-in from an unknown place was found. A second sign-in step is now required for code hosting, and the sender’s address is blocked.');
  await move(script.id, 'leila', 'in_progress', 'The incident response team is working from the playbook for a suspected account data compromise.');
  await call('POST', `/incidents/${script.id}/comments`, { body: 'The acquirer and the card brands were told this morning; the contact list in the incident response plan has the times.', visibility: 'internal' }, p.leila.cookie);

  // The investigation of the major incident.
  const opened = await call<{ id: string }>(
    'POST',
    '/investigations',
    { incidentIds: [script.id], title: en('Changed third-party script on the points-redemption page'), leadId: p.leila.id, memberIds: [p.priya.id, p.farah.id] },
    p.leila.cookie,
  );
  const inv = opened.id;
  const lead = p.leila.cookie;
  for (const [daysAgo, hour, text, source] of [
    [8, 16, 'The partner’s content network publishes a new build of its analytics script.', 'record'],
    [7, 22, 'The changed script is first served to members on the redemption page.', 'record'],
    [6, 7, 'The weekly tamper check runs and raises an alert to the security operations mailbox.', 'record'],
    [6, 8, 'Security operations confirm the change, take the script off the page and switch off top-ups.', 'statement'],
    [6, 10, 'The acquirer is told, and the incident response team meets.', 'record'],
  ] as const) {
    await call('POST', `/investigations/${inv}/timeline`, { moment: { precision: 'minute', at: at(daysAgo, hour) }, text: en(text), source }, lead);
  }
  await call('POST', `/investigations/${inv}/notes`, {
    kind: 'interview',
    text: en('The developer who added the analytics script said it was loaded straight from the partner’s network so that it would stay up to date, and that nobody asked for it to be added to the script inventory.'),
    evidenceReference: 'Interview record 1',
  }, lead);
  const chain = await call<{ id: string }>('POST', `/investigations/${inv}/whys`, {
    problem: en('A changed script ran on the redemption page for about nine hours.'),
    whys: [
      en('The page loaded the script from a partner’s network without checking what it received.'),
      en('The script was not in the inventory of scripts allowed on payment pages.'),
      en('Adding a third-party script did not go through change management.'),
      en('The change procedure covers our own code only, not what a page loads from others.'),
    ],
  }, lead);
  const analysis = await call<{ categories: { id: string; key: string | null }[] }>('GET', `/investigations/${inv}/analysis`, undefined, lead);
  const fish = (key: string) => analysis.categories.find((c) => c.key === key)?.id ?? analysis.categories[0]?.id ?? null;
  const cause = async (text: string, key: string, classification: string, chainId?: string) =>
    (await call<{ id: string }>('POST', `/investigations/${inv}/causes`, { text: en(text), categoryId: fish(key), classification, ...(chainId ? { chainId } : {}) }, lead)).id;
  const root = await cause('Third-party scripts on payment pages are outside change management and the script inventory.', 'organization', 'root', chain.id);
  const weekly = await cause('The tamper check runs once a week, so a change can go unseen for days.', 'equipment', 'contributing');
  await cause('The alert went to a shared mailbox that is not watched at night.', 'communication', 'contributing');
  const recommend = (text: string, strength: string, hierarchy: string, causeIds: string[], owner: string, dueIn: number) =>
    call<{ id: string; revision: number }>('POST', `/investigations/${inv}/recommendations`, { text: en(text), strength, hierarchy, causeIds, proposedOwnerId: p[owner].id, proposedDueOn: shiftDay(today, dueIn) }, lead);
  const r1 = await recommend('Serve every script on payment pages from our own servers, with an integrity check, and keep them in the inventory.', 'stronger', 'engineering', [root], 'priya', 21);
  await recommend('Run the tamper check every hour and send its alerts to the on-call responder.', 'intermediate', 'engineering', [weekly], 'farah', 14);
  await recommend('Bring third-party scripts into the change procedure.', 'intermediate', 'administrative', [root], 'tomas', 30);
  await call('POST', `/investigations/${inv}/recommendations/${r1.id}/action`, {
    title: en('Host the redemption page’s scripts ourselves, with integrity checks'),
    description: null,
    revision: r1.revision,
  }, lead);
  const current = await call<{ revision: number }>('GET', `/investigations/${inv}`, undefined, lead);
  await call('PATCH', `/investigations/${inv}/report`, {
    summary: en('A partner’s analytics script on the redemption page was changed at its source and sent form fields elsewhere for about nine hours before the weekly tamper check caught it.'),
    findings: en('The script was loaded from outside without an integrity check, was not in the script inventory, and its alert reached a mailbox nobody watches at night.'),
    revision: current.revision,
  }, lead);
}

/** Some of the starter documents: five in force, one waiting for approval, one being written. */
async function documents(call: Call, p: People, units: Record<string, string>, password: string) {
  const writer = p.tomas;
  const types = await call<{ id: string; code: string; sections: { key: string; required: boolean }[] }[]>('GET', '/policies/types', undefined, writer.cookie);
  const categories = await call<{ id: string; code: string }[]>('GET', '/policies/categories', undefined, writer.cookie);
  const categoryId = (code: string) => (categories.find((c) => c.code === code) ?? categories[0]).id;
  const starter = (number: string) => INFOSEC_STARTER_DOCUMENTS.find((d) => d.number === number)!;
  const wording: Record<string, (title: string) => string> = {
    purpose: (title) => `To set out what Juniper Points expects of its people under the ${title}, and why.`,
    scope: () => 'Everyone who works for Juniper Points, and every system that stores, handles or can affect cardholder data.',
    responsibilities: () => 'The information security officer owns this document. Managers see that their teams follow it. Everyone reports what goes against it as an incident.',
    steps: () => '1. Read this document when you join and each time it changes.\n2. Follow it in your daily work.\n3. Report anything that goes against it through Trustline.',
  };
  const write = async (number: string, owner: string, home: string, category: string, acknowledge: boolean, upTo: 'draft' | 'in_review' | 'published') => {
    const source = starter(number);
    const type = types.find((t) => t.code === source.typeCode)!;
    const doc = await call<{ id: string; inProgress: { id: string } }>('POST', '/policies/documents', {
      typeId: type.id,
      categoryId: categoryId(category),
      title: en(source.title.en),
      ownerId: p[owner].id,
      ownerUnitId: units[home],
      reviewMonths: source.reviewMonths,
      acknowledgementRequired: acknowledge,
    }, writer.cookie);
    const path = `/policies/documents/${doc.id}/versions/${doc.inProgress.id}`;
    let version = await call<{ revision: number }>('GET', path, undefined, writer.cookie);
    const content = Object.fromEntries(
      type.sections.filter((s) => s.required || wording[s.key]).map((s) => [s.key, (wording[s.key] ?? wording.purpose)(source.title.en)]),
    );
    version = await call('PATCH', path, { revision: version.revision, content: { en: content } }, writer.cookie);
    if (upTo === 'draft') return { doc, path };
    version = await call('POST', `${path}/submit`, { revision: version.revision }, writer.cookie);
    if (upTo === 'in_review') return { doc, path };
    version = await call('POST', `${path}/approve`, { revision: version.revision, password }, p.leila.cookie);
    version = await call('POST', `${path}/approve`, { revision: version.revision, password }, p.samir.cookie);
    await call('POST', `${path}/publish`, { revision: version.revision }, writer.cookie);
    return { doc, path };
  };
  const policy = await write('1', 'leila', 'JPT-SEC', 'INF', true, 'published');
  const use = await write('4', 'leila', 'JPT-SEC', 'INF', true, 'published');
  await write('9', 'leila', 'JPT-SEC', 'INF', false, 'published');
  await write('14', 'leila', 'JPT-SEC', 'INF', false, 'published');
  await write('18', 'leila', 'JPT-SEC', 'INF', false, 'published');
  await write('13', 'farah', 'JPT-OPS', 'INF', false, 'in_review');
  await write('20', 'tomas', 'JPT-SEC', 'GOV', false, 'draft');
  // Some have read and acknowledged the two that everyone must.
  for (const who of ['priya', 'marco', 'farah', 'jonas', 'nour']) await call('POST', `${policy.path}/acknowledge`, { password }, p[who].cookie);
  for (const who of ['priya', 'jonas', 'elena']) await call('POST', `${use.path}/acknowledge`, { password }, p[who].cookie);
}

/** Two of the starter courses, required in the training matrix, with a few completions. */
async function training(call: Call, p: People, units: Record<string, string>, password: string, assignRequired: () => Promise<unknown>) {
  const starter = (code: string) => INFOSEC_STARTER_COURSES.find((c) => c.code === code)!;
  const course = async (code: string, short: string, minutes: number) => {
    const source = starter(code);
    const made = await call<{ id: string; revision: number }>('POST', '/training/courses', {
      code: short,
      name: en(source.name.en),
      delivery: 'online',
      ownerId: p.leila.id,
      ownerUnitId: null,
      durationMinutes: minutes,
      renewalMonths: source.renewalMonths,
      locales: ['en'],
    }, p.leila.cookie);
    const draft = await call<{ revision: number }>('PUT', `/training/courses/${made.id}/versions/draft`, { content: [{ heading: null, text: en(source.description.en) }], revision: made.revision }, p.leila.cookie);
    await call('POST', `/training/courses/${made.id}/versions/draft/publish`, { retrainingNeeded: false, password, revision: draft.revision }, p.leila.cookie);
    return made.id;
  };
  const awareness = await course('security_awareness', 'SEC-AWARE', 30);
  const coding = await course('secure_coding', 'SEC-CODE', 60);
  // Required in the training matrix, so that compliance has something to count:
  // awareness of everyone, secure coding of Engineering.
  await call('POST', '/training/requirements', { courseId: awareness, orgUnitId: null, kind: 'mandatory', dueDays: 21 }, p.leila.cookie);
  await call('POST', '/training/requirements', { courseId: coding, orgUnitId: units['JPT-ENG'], kind: 'mandatory', dueDays: 30 }, p.leila.cookie);
  await assignRequired();
  for (const who of ['tomas', 'jonas', 'priya', 'nour']) await call('POST', `/training/courses/${awareness}/complete`, { password }, p[who].cookie);
  await call('POST', `/training/courses/${coding}/complete`, { password }, p.priya.cookie);
}
