import type { NextFunction, Request, Response } from 'express';
import type { AuthContext } from '../identity/auth.service.js';
import { SESSION_COOKIE } from '../identity/session.guard.js';
import { readCookie } from '../security/cookies.js';
import { MAX_FILE_BYTES } from './file-type.js';

/** Uploads read at once by one API process; the next is told to wait. */
export const UPLOADS_AT_ONCE = 4;

/** The upload route, under the prefix the API is served at. */
export const uploadPath = (prefix: string) => {
  if (!/^(?:\/[a-z0-9]+)*$/.test(prefix)) throw new Error(`Invalid API prefix: ${prefix}`);
  return new RegExp(`^${prefix}/attachments$`);
};

const answer = (res: Response, status: number, body: Record<string, unknown>) => {
  res.status(status).json(body);
};

/**
 * Reads the body of `POST /attachments` (docs/specs/attachments.md,
 * "Upload"): raw bytes sent as `application/octet-stream`, which a page of
 * another site cannot send without asking first, and is never allowed to.
 * Only for a caller whose session is live, looked up before a byte is read;
 * at most MAX_FILE_BYTES (413 `file_too_large` with `max`); at most
 * UPLOADS_AT_ONCE at once (503 `uploads_busy`, `Retry-After`). Not
 * compressed. Anything else is left to the route's guard and Nest, which
 * answer it as for any route.
 */
export function uploadBodyParser({
  prefix = '',
  limit = MAX_FILE_BYTES,
  resolve,
}: {
  prefix?: string;
  limit?: number;
  resolve: (token: string) => Promise<AuthContext | null>;
}) {
  const path = uploadPath(prefix);
  let reading = 0;
  return (req: Request, res: Response, next: NextFunction) => {
    if (req.method !== 'POST' || !path.test(req.path) || !req.is('application/octet-stream')) {
      next();
      return;
    }
    const bearer = req.headers.authorization?.match(/^Bearer (.+)$/)?.[1];
    const token = bearer ?? readCookie(req, SESSION_COOKIE);
    if (!token) {
      next();
      return;
    }
    resolve(token).then(
      (auth) => (auth ? read(req, res, next) : next()),
      () => next(),
    );
  };

  function read(req: Request, res: Response, next: NextFunction) {
    if (String(req.headers['content-encoding'] ?? 'identity').toLowerCase() !== 'identity') {
      req.resume();
      answer(res, 415, { statusCode: 415, message: 'Unsupported Media Type' });
      return;
    }
    const tooLarge = () => answer(res, 413, { statusCode: 413, message: 'Payload Too Large', code: 'file_too_large', max: limit });
    if (Number(req.headers['content-length'] ?? 0) > limit) {
      req.resume();
      tooLarge();
      return;
    }
    if (reading >= UPLOADS_AT_ONCE) {
      req.resume();
      res.setHeader('Retry-After', '5');
      answer(res, 503, { statusCode: 503, message: 'Service Unavailable', code: 'uploads_busy' });
      return;
    }
    reading += 1;
    let done = false;
    const finish = () => {
      if (!done) {
        done = true;
        reading -= 1;
      }
    };
    const chunks: Buffer[] = [];
    let size = 0;
    let over = false;
    req.on('data', (chunk: Buffer) => {
      if (over) return;
      size += chunk.length;
      if (size > limit) {
        over = true;
        chunks.length = 0;
        finish();
        tooLarge();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      finish();
      if (over) return;
      req.body = Buffer.concat(chunks);
      next();
    });
    req.on('error', () => {
      finish();
      if (!over && !res.headersSent) answer(res, 400, { statusCode: 400, message: 'Bad Request' });
      over = true;
    });
    req.on('close', finish);
  }
}
