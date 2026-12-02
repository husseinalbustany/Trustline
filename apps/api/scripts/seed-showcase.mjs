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
  await seedShowcase();
  await runner.close();
} finally {
  await server.close();
}
