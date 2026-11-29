import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { requireEnv } from '../../src/env.js';
import { createPlatformAdmin } from '../../src/platform/create-admin.js';

/**
 * The platform's clearance of insights and the assistant
 * (`ai_platform_settings.insights_cleared`) is one row for every client of
 * the database, and the AI test files run side by side (security review 21,
 * M1). So:
 *
 * - a file that needs it cleared **holds** it: a shared advisory lock for
 *   as long as it runs. If the gate is off, it clears it, by a member of
 *   Trustline's staff kept for the tests alone (`GATE_ADMIN`), with a
 *   reference that says it was the tests;
 * - when it **lets go**, the last file out sets the gate back off, if the
 *   tests cleared it. A clearance made otherwise is never touched;
 * - a test that needs it off takes the lock alone (`withGateOff`), waiting
 *   for every holder to finish, and puts it back as it was.
 *
 * So a run never leaves a database cleared by the tests, and nobody is
 * ever recorded as having cleared it but the member of staff who did.
 */
const KEY = 7_340_021;
export const GATE_ADMIN = 'ai-tests-gate@test.invalid';
export const TEST_REFERENCE = 'Cleared by the AI tests while they run';

type Gate = {
  insights_cleared: boolean;
  insights_cleared_basis: string | null;
  insights_clearance_reference: string | null;
  insights_cleared_by: string | null;
  insights_cleared_at: Date | null;
};

async function connect() {
  const client = new pg.Client({ connectionString: requireEnv('DATABASE_URL') });
  await client.connect();
  return client;
}

async function gateAdminId(client: pg.Client) {
  await createPlatformAdmin({ email: GATE_ADMIN, name: 'AI tests', password: randomBytes(18).toString('hex') });
  const { rows } = await client.query<{ id: string }>('select id from platform_admins where email = $1', [GATE_ADMIN]);
  return rows[0].id;
}

async function read(client: pg.Client): Promise<Gate | null> {
  const { rows } = await client.query<Gate>(
    'select insights_cleared, insights_cleared_basis, insights_clearance_reference, insights_cleared_by, insights_cleared_at from ai_platform_settings',
  );
  return rows[0] ?? null;
}

async function write(client: pg.Client, gate: Gate) {
  await client.query('insert into ai_platform_settings (id) values (true) on conflict do nothing');
  await client.query(
    `update ai_platform_settings set insights_cleared = $1, insights_cleared_basis = $2, insights_clearance_reference = $3,
       insights_cleared_by = $4, insights_cleared_at = $5`,
    [gate.insights_cleared, gate.insights_cleared_basis, gate.insights_clearance_reference, gate.insights_cleared_by, gate.insights_cleared_at],
  );
}

const OFF: Gate = { insights_cleared: false, insights_cleared_basis: null, insights_clearance_reference: null, insights_cleared_by: null, insights_cleared_at: null };

/** Clears it as the tests' member of staff, unless cleared already. */
async function clearForTests(client: pg.Client) {
  await client.query('begin');
  try {
    await client.query('insert into ai_platform_settings (id) values (true) on conflict do nothing');
    await client.query('select id from ai_platform_settings for update');
    const gate = await read(client);
    if (!gate?.insights_cleared) {
      await write(client, {
        insights_cleared: true,
        insights_cleared_basis: 'legal_review',
        insights_clearance_reference: TEST_REFERENCE,
        insights_cleared_by: await gateAdminId(client),
        insights_cleared_at: new Date(),
      });
    }
    await client.query('commit');
  } catch (error) {
    await client.query('rollback');
    throw error;
  }
}

/** Holds the gate cleared for the file; `release()` lets go, the last one out setting it back. */
export async function holdGate() {
  const client = await connect();
  await client.query('select pg_advisory_lock_shared($1)', [KEY]);
  await clearForTests(client);
  let held = true;
  return {
    /**
     * Clears it again as the tests (after a test cleared it through the
     * portal, by a member of staff its run removes).
     */
    async reclaim() {
      // Straight from cleared to cleared: the other files never see it off.
      await write(client, {
        insights_cleared: true,
        insights_cleared_basis: 'legal_review',
        insights_clearance_reference: TEST_REFERENCE,
        insights_cleared_by: await gateAdminId(client),
        insights_cleared_at: new Date(),
      });
    },
    async release() {
      if (!held) return;
      held = false;
      await client.query('select pg_advisory_unlock_shared($1)', [KEY]);
      const { rows } = await client.query<{ alone: boolean }>('select pg_try_advisory_lock($1) as alone', [KEY]);
      if (rows[0].alone) {
        const gate = await read(client);
        if (gate?.insights_clearance_reference === TEST_REFERENCE) await write(client, OFF);
        await client.query('select pg_advisory_unlock($1)', [KEY]);
      }
      await client.end();
    },
  };
}

/** Runs `check` with the gate off, alone, and puts it back as it was. The caller must not hold it. */
export async function withGateOff(check: () => Promise<void>) {
  const client = await connect();
  try {
    await client.query('select pg_advisory_lock($1)', [KEY]);
    const before = (await read(client)) ?? OFF;
    await write(client, OFF);
    try {
      await check();
    } finally {
      await write(client, before);
      await client.query('select pg_advisory_unlock($1)', [KEY]);
    }
  } finally {
    await client.end();
  }
}
