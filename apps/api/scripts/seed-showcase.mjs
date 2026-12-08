// Runs the showcase seed (src/database/seed-showcase.ts) through Vite's
// module runner, as the tests run the application: it builds the hospital
// through the API in this process, and Nest needs the decorators' metadata,
// which tsx does not emit.
//
// Flags, after `pnpm db:seed --`:
//   --reset-showcase                    the showcase hospital removed and built again
//   --reset-fintech                     the fintech client of this run removed and built again
//   --fintech-client <path.json>        build the fintech story for the client in this people
//                                       file instead of the built-in fictional one
//                                       (src/database/seed-fintech-client.ts; example:
//                                       src/database/fintech-client.example.json)
//   --fintech-client-passwords <path>   with --fintech-client: where each password person's
//                                       own password, made for the run, is written (mode
//                                       0600, never overwritten, never printed). Both files
//                                       are refused inside the repository unless git
//                                       ignores them.
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer, createServerModuleRunner } from 'vite';

/** The value after a flag, or undefined; a flag with no value is refused. */
function valueOf(flag) {
  const at = process.argv.indexOf(flag);
  if (at === -1) return undefined;
  const value = process.argv[at + 1];
  if (!value || value.startsWith('--')) throw new Error(`${flag} needs a path after it.`);
  // Relative to where the command was typed, not to apps/api.
  return resolve(process.env.INIT_CWD ?? process.cwd(), value);
}

const server = await createServer({
  configFile: false,
  // A path, not a URL's pathname, which on Windows is /D:/… and is read as D:\D:\….
  root: fileURLToPath(new URL('..', import.meta.url)),
  resolve: { tsconfigPaths: true },
  server: { middlewareMode: true, hmr: false, watch: null },
  appType: 'custom',
  logLevel: 'error',
});
try {
  const clientFile = valueOf('--fintech-client');
  const passwordsFile = valueOf('--fintech-client-passwords');
  if (passwordsFile && !clientFile) throw new Error('--fintech-client-passwords is for a client built with --fintech-client.');
  const runner = createServerModuleRunner(server.environments.ssr, { hmr: false });
  // Read and checked before anything is built, so that a file that does not hold changes nothing.
  const { seedFintech, readClientFile } = await runner.import('/src/database/seed-fintech.ts');
  const client = clientFile ? readClientFile(clientFile) : undefined;
  // Before anything is built: the administrators the seeds make are enrolled in two-factor
  // sign-in for real, which needs the API's key (src/database/seed-sign-in.ts). Without one,
  // outside production, a key for local work is made and kept in the repository's .env.
  const { ensureTwoFactorKey } = await runner.import('/src/database/seed-sign-in.ts');
  ensureTwoFactorKey();
  const { seedShowcase } = await runner.import('/src/database/seed-showcase.ts');
  // `pnpm db:seed -- --reset-showcase`: the showcase hospital removed and built again.
  await seedShowcase({ reset: process.argv.includes('--reset-showcase') });
  // Then the fintech client (src/database/seed-fintech.ts), the same way:
  // the built-in fictional one, or the one of the people file.
  // `--reset-fintech`: that client, and only it, removed and built again.
  await seedFintech({ reset: process.argv.includes('--reset-fintech'), client, passwordsFile });
  await runner.close();
} catch (error) {
  process.exitCode = 1;
  // The seed's own refusals, said plainly; anything else with its stack.
  const known = error instanceof Error && /--reset-(showcase|fintech)|client file|FINTECH_CLIENT_PASSWORD|--fintech-client|passwords file|never removed|repository|TWO_FACTOR_KEY/.test(error.message);
  if (known) console.error(error.message);
  else console.error(error);
} finally {
  await server.close();
}
