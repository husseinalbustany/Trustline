import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { spawn } from 'node:child_process';
import { request as httpRequest } from 'node:http';
import { existsSync, readFileSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { withDemonstrationNotice } from '../../i18n/demonstration.js';

/** The browser that prints, installed with the deployment. */
export const BROWSER_VARIABLE = 'PDF_BROWSER';
/** Where the embedded faces are read from. */
export const FONT_DIR_VARIABLE = 'PDF_FONT_DIR';
/**
 * `1`: the browser runs without its own sandbox. For containers whose
 * runtime does not allow the user namespaces the sandbox needs (Docker's
 * default seccomp profile, Azure App Service): the container (unprivileged
 * user, no capabilities, read-only) is then the boundary around a browser
 * that prints only pages Trustline wrote, with no network and nothing
 * loaded from outside. Said in the log at start.
 */
export const NO_SANDBOX_VARIABLE = 'PDF_BROWSER_NO_SANDBOX';
/** The separate renderer (render-server.ts): `unix:/path` or `http://127.0.0.1:<port>`. */
export const RENDERER_URL_VARIABLE = 'PDF_RENDERER_URL';

const BROWSERS = ['/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome'];
const FONTS = { regular: 'DejaVuSans.ttf', bold: 'DejaVuSans-Bold.ttf' };
/** Seconds one PDF may take before its browser is killed. */
export const PDF_TIMEOUT_MS = 30_000;
/** PDFs made at once in one API process; the rest wait their turn. */
const AT_ONCE = 2;
const QUEUE = 20;

/**
 * The shared renderer (docs/specs/document-pdf.md, "The renderer"): a page
 * of HTML printed to PDF by a headless browser, in a process of its own for
 * each PDF, with an empty profile in a private directory, no network (a
 * proxy that is not there, names that resolve to nothing, background
 * networking off), no session, a time limit, and at most two at once. The
 * page itself must load nothing: its content security policy allows only
 * its own style, and fonts and images as `data:`. The faces it embeds are
 * read once, from the deployment's files, never fetched.
 */
@Injectable()
export class PdfRenderer {
  private readonly logger = new Logger(PdfRenderer.name);
  readonly browser: string | null;
  /** The faces as `@font-face` rules with `data:` sources, or none. */
  readonly fontFaces: string;
  private running = 0;
  private readonly waiting: (() => void)[] = [];

  /** The separate renderer, if this deployment has one (PDF_RENDERER_URL). */
  readonly remote: string | null;

  constructor() {
    const remote = process.env[RENDERER_URL_VARIABLE]?.trim();
    this.remote = remote && /^(unix:\/|http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$)/.test(remote) ? remote : null;
    const named = process.env[BROWSER_VARIABLE]?.trim();
    this.browser = named ? (existsSync(named) ? named : null) : (BROWSERS.find((b) => existsSync(b)) ?? null);
    const dir = process.env[FONT_DIR_VARIABLE]?.trim() || '/usr/share/fonts/truetype/dejavu';
    const face = (file: string, weight: number) => {
      const path = join(dir, file);
      if (!existsSync(path)) return '';
      return `@font-face { font-family: "Trustline Document"; font-weight: ${weight}; src: url(data:font/ttf;base64,${readFileSync(path).toString('base64')}) format("truetype"); }`;
    };
    this.fontFaces = [face(FONTS.regular, 400), face(FONTS.bold, 700)].join('\n');
  }

  /** Said once at start: what the PDFs lack here. */
  warn() {
    if (process.env[RENDERER_URL_VARIABLE]?.trim() && !this.remote) {
      this.logger.warn(`${RENDERER_URL_VARIABLE} must be unix:/path or http://127.0.0.1:<port>: ignored`);
    }
    if (this.remote) this.logger.log(`PDFs are printed by the separate renderer at ${this.remote}`);
    else if (!this.browser) this.logger.warn(`No browser for PDFs (${BROWSER_VARIABLE}): the PDF routes answer 503`);
    if (!this.fontFaces.trim()) this.logger.warn(`No faces to embed in PDFs (${FONT_DIR_VARIABLE}): the system's are used`);
    if (!this.remote && this.browser && process.env[NO_SANDBOX_VARIABLE] === '1') {
      this.logger.warn(`${NO_SANDBOX_VARIABLE}=1: the PDF browser runs without its own sandbox; the container is its boundary`);
    }
  }

  private async turn() {
    if (this.running < AT_ONCE) {
      this.running++;
      return;
    }
    if (this.waiting.length >= QUEUE) throw new ServiceUnavailableException({ code: 'pdf_busy' });
    await new Promise<void>((go) => this.waiting.push(go));
    this.running++;
  }

  private done() {
    this.running--;
    this.waiting.shift()?.();
  }

  /**
   * The page printed to PDF: by the separate renderer where PDF_RENDERER_URL
   * names one (production: a container with no secrets, no identity and no
   * network, security review 34, M4), else by a browser in this process's
   * container (development). 503 `pdf_unavailable` with neither.
   *
   * `client`: the client the PDF is of. A demonstration client's says so
   * at the top of its first page, and faintly across every page
   * (docs/specs/demonstration-clients.md). Required, so that no PDF can
   * leave it out by forgetting.
   */
  async render(html: string, client: { demonstration: boolean }): Promise<Buffer> {
    if (!this.remote && !this.browser) throw new ServiceUnavailableException({ code: 'pdf_unavailable' });
    const page = client.demonstration ? withDemonstrationNotice(html) : html;
    await this.turn();
    try {
      return this.remote ? await renderRemotely(this.remote, page) : await printWithBrowser(this.browser!, page);
    } catch (error) {
      if (error instanceof ServiceUnavailableException) throw error;
      const code = (error as { code?: string }).code;
      throw new ServiceUnavailableException({ code: code === 'pdf_timeout' || code === 'pdf_busy' ? code : 'pdf_failed' });
    } finally {
      this.done();
    }
  }
}

/** A failure of printing, by its code only: never the page. */
class PrintError extends Error {
  constructor(readonly code: 'pdf_timeout' | 'pdf_failed' | 'pdf_busy') {
    super(code);
  }
}

/**
 * Prints a page with the browser at `browser`, in a process of its own, with
 * an empty profile in a private directory, no network, scripts off, and a
 * time limit. Used in this process (development) and by the separate
 * renderer (render-server.ts).
 */
export async function printWithBrowser(browser: string, html: string): Promise<Buffer> {
  // A second layer beside the page's own policy, which allows no script
  // (security review 34, M4): Trustline's pages hold no script, frame or
  // embedded object, and what people typed is escaped, so a page that does
  // is refused unprinted. (Chromium's --blink-settings=scriptEnabled=false
  // stops --print-to-pdf from printing at all, in Chromium 156: not usable.)
  if (ACTIVE_CONTENT.test(html)) throw new PrintError('pdf_failed');
  const dir = await mkdtemp(join(tmpdir(), 'trustline-pdf-'));
  try {
    const page = join(dir, 'page.html');
    const out = join(dir, 'page.pdf');
    await writeFile(page, html, { mode: 0o600 });
    const args = [
      '--headless=new',
      '--disable-gpu',
      '--disable-dev-shm-usage',
      `--user-data-dir=${join(dir, 'profile')}`,
      // No network: every request to a proxy that is not there, every
      // name to nothing.
      '--proxy-server=socks5://127.0.0.1:9',
      '--host-resolver-rules=MAP * ~NOTFOUND',
      '--disable-background-networking',
      '--disable-component-update',
      '--disable-sync',
      '--disable-extensions',
      '--disable-default-apps',
      '--no-first-run',
      '--no-default-browser-check',
      '--metrics-recording-only',
      '--mute-audio',
      '--renderer-process-limit=1',
      '--no-pdf-header-footer',
      // Chromium refuses its own sandbox as root (development
      // containers), and cannot have it where user namespaces are not
      // allowed (NO_SANDBOX_VARIABLE, above).
      ...(process.getuid?.() === 0 || process.env[NO_SANDBOX_VARIABLE] === '1' ? ['--no-sandbox'] : []),
      `--print-to-pdf=${out}`,
      `file://${page}`,
    ];
    await new Promise<void>((resolve, reject) => {
      const child = spawn(browser, args, { stdio: 'ignore', env: { PATH: process.env.PATH ?? '', HOME: dir, TMPDIR: dir } });
      const timer = setTimeout(() => {
        child.kill('SIGKILL');
        reject(new PrintError('pdf_timeout'));
      }, PDF_TIMEOUT_MS);
      child.on('error', () => {
        clearTimeout(timer);
        reject(new PrintError('pdf_failed'));
      });
      child.on('exit', () => {
        clearTimeout(timer);
        resolve();
      });
    });
    if (!existsSync(out)) throw new PrintError('pdf_failed');
    return await readFile(out);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** Markup that runs or loads something; never in a page Trustline writes. */
const ACTIVE_CONTENT = /<\s*(script|iframe|object|embed|frame|base|link|meta\s+http-equiv\s*=\s*["']?refresh)\b/i;

/** The largest page the separate renderer takes, and the largest PDF it answers. */
export const RENDER_MAX_BYTES = 16 * 1024 * 1024;

/**
 * The page sent to the separate renderer: `unix:/path/to/socket` (compose:
 * a socket on a volume the two containers alone share) or
 * `http://127.0.0.1:<port>` (an App Service sidecar). The answer is the PDF.
 */
export function renderRemotely(target: string, html: string): Promise<Buffer> {
  const body = Buffer.from(html, 'utf8');
  const socketPath = target.startsWith('unix:') ? target.slice('unix:'.length) : undefined;
  const url = socketPath ? null : new URL(target);
  return new Promise<Buffer>((resolve, reject) => {
    const req = httpRequest(
      {
        ...(socketPath ? { socketPath } : { hostname: url!.hostname, port: url!.port }),
        method: 'POST',
        path: '/render',
        headers: { 'Content-Type': 'text/html; charset=utf-8', 'Content-Length': String(body.length) },
        timeout: PDF_TIMEOUT_MS + 5_000,
      },
      (res) => {
        const chunks: Buffer[] = [];
        let size = 0;
        res.on('data', (chunk: Buffer) => {
          size += chunk.length;
          if (size > RENDER_MAX_BYTES) {
            req.destroy();
            reject(new PrintError('pdf_failed'));
            return;
          }
          chunks.push(chunk);
        });
        res.on('end', () => {
          if (res.statusCode === 200) resolve(Buffer.concat(chunks));
          else reject(new PrintError(res.statusCode === 503 ? 'pdf_busy' : res.statusCode === 504 ? 'pdf_timeout' : 'pdf_failed'));
        });
      },
    );
    req.on('timeout', () => {
      req.destroy();
      reject(new PrintError('pdf_timeout'));
    });
    req.on('error', () => reject(new PrintError('pdf_failed')));
    req.end(body);
  });
}
