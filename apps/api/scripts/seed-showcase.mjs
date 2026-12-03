// Runs the showcase seed (src/database/seed-showcase.ts) through Vite's
// module runner, as the tests run the application: it builds the hospital
// through the API in this process, and Nest needs the decorators' metadata,
// which tsx does not emit.
import { createServer, createServerModuleRunner } from 'vite';

const server = await createServer({
  configFile: false,
  root: new URL('..', import.meta.url).pathname,
  resolve: { tsconfigPaths: true },
  server: { middlewareMode: true, hmr: false, watch: null },
  appType: 'custom',
  logLevel: 'error',
});
try {
  const runner = createServerModuleRunner(server.environments.ssr, { hmr: false });
  const { seedShowcase } = await runner.import('/src/database/seed-showcase.ts');
  // `pnpm db:seed -- --reset-showcase`: the showcase hospital removed and built again.
  await seedShowcase({ reset: process.argv.includes('--reset-showcase') });
  // Then the fintech demonstration client (src/database/seed-fintech.ts), the
  // same way. `pnpm db:seed -- --reset-fintech`: it removed and built again.
  const { seedFintech } = await runner.import('/src/database/seed-fintech.ts');
  await seedFintech({ reset: process.argv.includes('--reset-fintech') });
  await runner.close();
} catch (error) {
  process.exitCode = 1;
  if (!(error instanceof Error && /--reset-(showcase|fintech)/.test(error.message))) console.error(error);
  else console.error(error.message);
} finally {
  await server.close();
}
