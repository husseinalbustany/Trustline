import { parseArgs } from 'node:util';
import { eq } from 'drizzle-orm';
import { requireEnv } from '../env.js';
import { createDatabase } from '../database/client.js';
import { auditLog, tenants, whatsappChannels } from '../database/schema.js';

/** What `--number-id`, `--number` and `--token` must look like (schema.ts, whatsapp_channels). */
const PHONE_NUMBER_ID = /^[0-9]{5,30}$/;
const DISPLAY_NUMBER = /^\+[1-9][0-9]{7,14}$/;
const TOKEN_ENV = /^WHATSAPP_TOKEN_[A-Z0-9_]{1,50}$/;

export type ConnectInput = {
  slug: string;
  phoneNumberId: string;
  displayNumber: string;
  tokenEnv: string;
  active: boolean;
};

/**
 * Connects a client to its WhatsApp Business number, or changes or switches
 * off the connection (docs/specs/whatsapp-reporting.md, "Connecting a
 * number"). Run by Trustline's staff, as the owner role, once Meta has
 * the number set up: the running API cannot connect a number. The access
 * token itself is never stored: only the name of the variable that holds it
 * on the API's server (`WHATSAPP_TOKEN_<NAME>`). Audited in the client's
 * trail.
 */
export async function connectWhatsApp(input: ConnectInput) {
  if (!PHONE_NUMBER_ID.test(input.phoneNumberId)) throw new Error('--number-id must be the phone number ID Meta shows, digits only');
  if (!DISPLAY_NUMBER.test(input.displayNumber)) throw new Error('--number must be the number in international form, such as +9715…');
  if (!TOKEN_ENV.test(input.tokenEnv)) throw new Error('--token must name a variable WHATSAPP_TOKEN_<NAME>, never the token itself');
  const { pool, db } = createDatabase(requireEnv('DATABASE_URL'));
  try {
    return await db.transaction(async (tx) => {
      const [tenant] = await tx.select({ id: tenants.id }).from(tenants).where(eq(tenants.slug, input.slug));
      if (!tenant) throw new Error(`No client has the identifier ${input.slug}`);
      const values = {
        phoneNumberId: input.phoneNumberId,
        displayNumber: input.displayNumber,
        tokenEnv: input.tokenEnv,
        active: input.active,
        updatedAt: new Date(),
      };
      await tx
        .insert(whatsappChannels)
        .values({ tenantId: tenant.id, ...values })
        .onConflictDoUpdate({ target: whatsappChannels.tenantId, set: values });
      await tx.insert(auditLog).values({
        tenantId: tenant.id,
        actorId: null,
        action: 'whatsapp_channel_connected',
        entityType: 'tenant',
        entityId: tenant.id,
        changes: { displayNumber: input.displayNumber, active: input.active },
      });
      return { tenantId: tenant.id };
    });
  } finally {
    await pool.end();
  }
}

if (import.meta.main) {
  const { values } = parseArgs({
    options: {
      client: { type: 'string' },
      'number-id': { type: 'string' },
      number: { type: 'string' },
      token: { type: 'string' },
      off: { type: 'boolean', default: false },
    },
  });
  if (!values.client || !values['number-id'] || !values.number || !values.token) {
    console.error('Usage: pnpm --filter api platform:connect-whatsapp --client <slug> --number-id <Meta phone number ID> --number <+E.164> --token WHATSAPP_TOKEN_<NAME> [--off]');
    process.exit(2);
  }
  await connectWhatsApp({
    slug: values.client,
    phoneNumberId: values['number-id'],
    displayNumber: values.number,
    tokenEnv: values.token,
    active: !values.off,
  });
  console.log(`WhatsApp ${values.off ? 'switched off' : 'connected'} for ${values.client}: ${values.number}`);
}
