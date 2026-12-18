import type { NextFunction, Request, Response } from 'express';

/** Meta's webhook posts are small; a batch of messages stays far below this. */
export const WEBHOOK_BODY_LIMIT = 256 * 1024;

/** The webhook route, under the prefix the API is served at. */
export const webhookPath = (prefix: string) => {
  if (!/^(?:\/[a-z0-9]+)*$/.test(prefix)) throw new Error(`Invalid API prefix: ${prefix}`);
  return new RegExp(`^${prefix}/integrations/whatsapp/webhook$`);
};

/** The request with the bytes Meta signed, kept for the signature check. */
export type WithRawBody = Request & { rawBody?: Buffer };

const answer = (res: Response, status: number, message: string) => {
  res.status(status).json({ statusCode: status, message });
};

/**
 * Reads the body of `POST /integrations/whatsapp/webhook`
 * (docs/specs/whatsapp-reporting.md, "Webhook"): JSON, at most
 * WEBHOOK_BODY_LIMIT, kept as the exact bytes Meta signed (`req.rawBody`)
 * and parsed (`req.body`). The signature is checked by the route, which
 * acts on nothing before it holds. Registered before Nest's own parser,
 * which then leaves a body already read. Anything else passes through.
 */
export function webhookBodyParser({ prefix = '', limit = WEBHOOK_BODY_LIMIT }: { prefix?: string; limit?: number }) {
  const path = webhookPath(prefix);
  return (req: Request, res: Response, next: NextFunction) => {
    if (req.method !== 'POST' || !path.test(req.path) || !req.is('application/json')) {
      next();
      return;
    }
    if (String(req.headers['content-encoding'] ?? 'identity').toLowerCase() !== 'identity') {
      req.resume();
      answer(res, 415, 'Unsupported Media Type');
      return;
    }
    if (Number(req.headers['content-length'] ?? 0) > limit) {
      req.resume();
      answer(res, 413, 'Payload Too Large');
      return;
    }
    const chunks: Buffer[] = [];
    let size = 0;
    let over = false;
    req.on('data', (chunk: Buffer) => {
      if (over) return;
      size += chunk.length;
      if (size > limit) {
        over = true;
        chunks.length = 0;
        answer(res, 413, 'Payload Too Large');
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (over) return;
      const raw = Buffer.concat(chunks);
      (req as WithRawBody).rawBody = raw;
      // Nest's parser skips a body already read.
      (req as Request & { _body?: boolean })._body = true;
      try {
        req.body = raw.length ? (JSON.parse(raw.toString('utf8')) as unknown) : {};
      } catch {
        req.body = null;
      }
      next();
    });
    req.on('error', () => {
      if (!over && !res.headersSent) answer(res, 400, 'Bad Request');
      over = true;
    });
  };
}
