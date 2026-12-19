import { z } from 'zod';

/**
 * What Meta's WhatsApp Cloud API posts to the webhook, read for what
 * Trustline uses and nothing else. Lenient: fields Meta adds are ignored,
 * and an entry that cannot be read is skipped, not the whole call.
 */
const message = z.object({
  from: z.string().max(32),
  id: z.string().min(1).max(200),
  timestamp: z.string().regex(/^\d{1,12}$/),
  type: z.string().max(40),
  text: z.object({ body: z.string() }).optional(),
  audio: z.object({ id: z.string().max(200), mime_type: z.string().max(100).optional() }).optional(),
});

const status = z.object({
  id: z.string().min(1).max(200),
  status: z.string().max(40),
});

const value = z.object({
  metadata: z.object({ phone_number_id: z.string().max(40) }),
  messages: z.array(z.unknown()).max(100).optional(),
  statuses: z.array(z.unknown()).max(100).optional(),
});

const payload = z.object({
  object: z.literal('whatsapp_business_account'),
  entry: z
    .array(
      z.object({
        changes: z.array(z.object({ field: z.string(), value: z.unknown() })).max(100),
      }),
    )
    .max(100),
});

export type InboundMessage = {
  phoneNumberId: string;
  from: string;
  waMessageId: string;
  sentAt: Date;
  kind: 'text' | 'audio' | 'other';
  body: string | null;
  mediaId: string | null;
  mediaType: string | null;
};

export type DeliveryStatus = {
  phoneNumberId: string;
  waMessageId: string;
  status: 'sent' | 'delivered' | 'read' | 'failed';
};

/** The messages and delivery statuses in one webhook call, or null when it is not one. */
export function readWebhook(body: unknown): { messages: InboundMessage[]; statuses: DeliveryStatus[] } | null {
  const parsed = payload.safeParse(body);
  if (!parsed.success) return null;
  const messages: InboundMessage[] = [];
  const statuses: DeliveryStatus[] = [];
  for (const entry of parsed.data.entry) {
    for (const change of entry.changes) {
      if (change.field !== 'messages') continue;
      const v = value.safeParse(change.value);
      if (!v.success) continue;
      const phoneNumberId = v.data.metadata.phone_number_id;
      for (const raw of v.data.messages ?? []) {
        const m = message.safeParse(raw);
        if (!m.success) continue;
        const kind = m.data.type === 'text' && m.data.text ? 'text' : m.data.type === 'audio' && m.data.audio ? 'audio' : 'other';
        messages.push({
          phoneNumberId,
          from: m.data.from,
          waMessageId: m.data.id,
          sentAt: new Date(Number(m.data.timestamp) * 1000),
          kind,
          // Longer than a WhatsApp message can be is cut, never refused.
          body: kind === 'text' ? m.data.text!.body.slice(0, 4096) : null,
          mediaId: kind === 'audio' ? m.data.audio!.id : null,
          mediaType: kind === 'audio' ? (m.data.audio!.mime_type ?? null) : null,
        });
      }
      for (const raw of v.data.statuses ?? []) {
        const s = status.safeParse(raw);
        if (!s.success) continue;
        if (!['sent', 'delivered', 'read', 'failed'].includes(s.data.status)) continue;
        statuses.push({ phoneNumberId, waMessageId: s.data.id, status: s.data.status as DeliveryStatus['status'] });
      }
    }
  }
  return { messages, statuses };
}
