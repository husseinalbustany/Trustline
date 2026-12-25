import type { Photo, Transport } from '../api/client';
import { ApiError, OfflineError } from '../api/client';
import type { ReportSent } from '../api/types';
import type { Sealed } from '../native/device.types';

/**
 * Reports written without a connection. Each waits, encrypted, under the
 * account that wrote it, and is sent once: it carries its own number, by
 * which the server knows a report it already has (a phone may lose the
 * answer to a report that arrived).
 */
export type ReportBody = {
  submissionId: string;
  type: string;
  categoryId: string;
  orgUnitId: string;
  occurredAt: string;
  description: string;
  immediateAction?: string;
  harmLevel: string;
  startedAt: string;
  anonymous: boolean;
};
export type Waiting = { owner: string; body: ReportBody; photos: Photo[]; /** The server will not take it as it is: its writer must look at it again. */ refused?: boolean };
export type Sent = { report: ReportSent; photosFailed: boolean };

/** Sends one report, then its photos. A photo that fails never loses the report. */
export async function sendReport(transport: Transport, body: ReportBody, photos: Photo[]): Promise<Sent> {
  const report = await transport.request<ReportSent>('/incidents', { method: 'POST', body });
  let photosFailed = false;
  if (report.id && !body.anonymous) {
    for (const photo of photos) {
      try {
        await transport.upload(`/attachments?recordType=incident&recordId=${report.id}&purpose=evidence`, photo);
      } catch {
        photosFailed = true;
      }
    }
  }
  return { report, photosFailed };
}

export class Outbox {
  private queue: Promise<unknown> = Promise.resolve();
  constructor(private sealed: Sealed) {}

  /** One thing at a time: two changes never read the same list and lose one. */
  private inTurn<R>(work: () => Promise<R>): Promise<R> {
    const next = this.queue.then(work, work);
    this.queue = next.catch(() => {});
    return next;
  }
  private async all(): Promise<Waiting[]> {
    try {
      return JSON.parse((await this.sealed.read()) ?? '[]') as Waiting[];
    } catch {
      return [];
    }
  }
  private keep = (items: Waiting[]) => (items.length ? this.sealed.write(JSON.stringify(items)) : this.sealed.clear());

  count = (owner: string) => this.inTurn(async () => (await this.all()).filter((w) => w.owner === owner && !w.refused).length);
  /** What the server refused, for its writer to correct. */
  returned = (owner: string) => this.inTurn(async () => (await this.all()).filter((w) => w.owner === owner && w.refused));
  drop = (submissionId: string) => this.inTurn(async () => this.keep((await this.all()).filter((w) => w.body.submissionId !== submissionId)));
  add = (item: Waiting) => this.inTurn(async () => this.keep([...(await this.all()), item]));
  /** One person's, never a colleague's on the same phone. */
  clear = (owner: string) => this.inTurn(async () => this.keep((await this.all()).filter((w) => w.owner !== owner)));

  /** Sends what waits for this person. Stops at the first sign of no connection; what the server will not take stays, marked, for its writer. */
  flush = (owner: string, transport: Transport) =>
    this.inTurn(async () => {
      const sent: Sent[] = [];
      for (const item of await this.all()) {
        if (item.owner !== owner || item.refused) continue;
        try {
          sent.push(await sendReport(transport, item.body, item.photos));
        } catch (err) {
          if (err instanceof ApiError && err.status >= 400 && err.status < 500 && ![401, 408, 429].includes(err.status)) {
            await this.keep((await this.all()).map((w) => (w.body.submissionId === item.body.submissionId ? { ...w, refused: true } : w)));
            continue;
          }
          if (err instanceof OfflineError || err instanceof ApiError) break;
          throw err;
        }
        await this.keep((await this.all()).filter((w) => w.body.submissionId !== item.body.submissionId));
      }
      return { sent };
    });
}
