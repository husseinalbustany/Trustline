import { existsSync } from 'node:fs';
import { chmod, rm } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { BROWSER_VARIABLE, printWithBrowser, RENDER_MAX_BYTES } from './renderer.js';

/**
 * The separate PDF renderer (security review 34, M4): a process in a
 * container of its own that holds no secret, no identity and no network,
 * whose only work is to print the page the API sends it. A browser broken
 * into here finds nothing to take and nowhere to send it.
 *
 *   PDF_RENDER_SOCKET=/run/pdf/render.sock  (compose: a socket on a volume
 *                                            shared with the API alone)
 *   PDF_RENDER_PORT=3002                     (App Service sidecar: 127.0.0.1 only;
 *                                            wins over the socket)
 *
 * POST /render with the page (text/html, at most RENDER_MAX_BYTES) answers
 * the PDF; GET /health answers 200. At most AT_ONCE pages at a time; the
 * next is answered 503 at once, and the API's own queue waits.
 */
const AT_ONCE = 2;

export function renderServer(browser: string): Server {
  let running = 0;
  return createServer((req: IncomingMessage, res: ServerResponse) => {
    const reply = (status: number, body: Buffer | string = '', type = 'text/plain') => {
      res.writeHead(status, { 'Content-Type': type, 'Content-Length': Buffer.byteLength(body), 'Cache-Control': 'no-store' });
      res.end(body);
    };
    if (req.method === 'GET' && req.url === '/health') return reply(200, 'ok');
    if (req.method !== 'POST' || req.url !== '/render') return reply(404);
    if (Number(req.headers['content-length'] ?? 0) > RENDER_MAX_BYTES) {
      req.resume();
      return reply(413);
    }
    if (running >= AT_ONCE) {
      req.resume();
      return reply(503);
    }
    running++;
    const chunks: Buffer[] = [];
    let size = 0;
    let over = false;
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > RENDER_MAX_BYTES) over = true;
      else chunks.push(chunk);
    });
    req.on('end', () => {
      if (over) {
        running--;
        return reply(413);
      }
      printWithBrowser(browser, Buffer.concat(chunks).toString('utf8')).then(
        (pdf) => reply(200, pdf, 'application/pdf'),
        (error: { code?: string }) => reply(error.code === 'pdf_timeout' ? 504 : 500),
      ).finally(() => {
        running--;
      });
    });
    req.on('error', () => {
      running--;
    });
  });
}

if (import.meta.main) {
  const browser = process.env[BROWSER_VARIABLE]?.trim() || '/usr/bin/chromium';
  if (!existsSync(browser)) throw new Error(`${BROWSER_VARIABLE}: no browser at ${browser}`);
  const server = renderServer(browser);
  // A port (App Service sidecar) wins over the image's socket (compose).
  const port = Number(process.env.PDF_RENDER_PORT?.trim() || 0);
  const socket = port ? '' : process.env.PDF_RENDER_SOCKET?.trim();
  if (socket) {
    await rm(socket, { force: true });
    server.listen(socket, () => {
      // The API's user is another: the socket's volume is shared by these two containers alone.
      void chmod(socket, 0o666);
      console.log(`PDF renderer listening on ${socket}`);
    });
  } else {
    server.listen(port || 3002, '127.0.0.1', () => console.log(`PDF renderer listening on 127.0.0.1:${port || 3002}`));
  }
  const stop = () => server.close(() => process.exit(0));
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}
