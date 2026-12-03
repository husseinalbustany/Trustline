import { mkdtemp, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Server } from 'node:http';
import { renderRemotely } from './renderer.js';
import { renderServer } from './render-server.js';

const BROWSER = ['/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome'].find((b) => existsSync(b));

/** The separate renderer (security review 34, M4), over a socket as compose runs it. */
describe.skipIf(!BROWSER)('the separate PDF renderer', () => {
  let dir: string;
  let server: Server;
  let socket: string;

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'pdf-render-'));
    socket = join(dir, 'render.sock');
    server = renderServer(BROWSER!);
    await new Promise<void>((done) => server.listen(socket, done));
  });

  afterAll(async () => {
    await new Promise<void>((done) => server.close(() => done()));
    await rm(dir, { recursive: true, force: true });
  });

  it('prints the page it is sent, and nothing else is served', async () => {
    const pdf = await renderRemotely(`unix:${socket}`, '<!doctype html><html><body><h1>Printed</h1></body></html>');
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
  }, 60_000);

  it('refuses a page with a script, frame or object, unprinted', async () => {
    for (const page of ['<p>x</p><script>1</script>', '<p>x</p><IFRAME src="x">', '<p>x</p>< object data="x">']) {
      await expect(renderRemotely(`unix:${socket}`, page)).rejects.toMatchObject({ code: 'pdf_failed' });
    }
    // What people typed is escaped, and printed.
    const pdf = await renderRemotely(`unix:${socket}`, '<p>&lt;script&gt;alert(1)&lt;/script&gt;</p>');
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
  }, 60_000);

  it('answers a failure by its code, never the page', async () => {
    await expect(renderRemotely(`unix:${join(dir, 'nothing.sock')}`, '<p>x</p>')).rejects.toMatchObject({ code: 'pdf_failed' });
  });
});
