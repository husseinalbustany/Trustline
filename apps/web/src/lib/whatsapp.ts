import type { Localized } from "@/lib/localized";
import type { HarmLevel, IncidentType } from "@/lib/incidents";

/** WhatsApp reporting (docs/specs/whatsapp-reporting.md), as the API answers it. */
export const whatsappStatuses = ["pending_review", "collecting", "confirmed", "rejected"] as const;
export type WhatsAppStatus = (typeof whatsappStatuses)[number];

export type MyWhatsApp = {
  available: boolean;
  number: string | null;
  linked: { last4: string; linkedAt: string } | null;
};

export type LinkCode = { code: string; expiresAt: string; number: string };

export type WhatsAppSettings = {
  connected: boolean;
  active: boolean;
  number: string | null;
  anonymousAllowed: boolean;
  serverReady: boolean;
};

export type WhatsAppListItem = {
  id: string;
  code: string;
  status: WhatsAppStatus;
  anonymous: boolean;
  reporter: { id: string; name: Localized } | null;
  createdAt: string;
  lastMessageAt: string;
  summary: string | null;
  messages: number;
  incidentReference: string | null;
};

export type WhatsAppList = { items: WhatsAppListItem[]; total: number; counts: Partial<Record<WhatsAppStatus, number>> };

/** One field the AI read: its value, how sure it was, and the words it rests on. */
export type ReadField<T> = { value: T | null; confidence: number; evidence: string };

export type Extraction = {
  language: string;
  summaryEnglish: string;
  type: ReadField<IncidentType>;
  categoryCode: ReadField<string>;
  orgUnitId: ReadField<string>;
  occurredAt: ReadField<string>;
  description: ReadField<string>;
  immediateAction: ReadField<string>;
  harmLevelSuggestion: ReadField<HarmLevel>;
  mayIdentifyPatient: boolean;
};

export type WhatsAppMessage = {
  id: string;
  kind: "text" | "audio" | "other";
  body: string | null;
  transcript: string | null;
  hasAudio: boolean;
  sentAt: string;
};

export type WhatsAppReport = {
  id: string;
  code: string;
  status: WhatsAppStatus;
  anonymous: boolean;
  reporter: { id: string; name: Localized } | null;
  createdAt: string;
  lastMessageAt: string;
  extraction: Extraction | null;
  extractionFailed: boolean;
  decidedAt: string | null;
  rejectReason: string | null;
  incident: { id: string; reference: string } | null;
  purged: boolean;
  messages: WhatsAppMessage[];
};

/** Below this, a field is shown as one to check (the API's LOW_CONFIDENCE). */
export const LOW_CONFIDENCE = 0.7;

export const audioPath = (reportId: string, messageId: string) =>
  `/api/v1/whatsapp/reports/${encodeURIComponent(reportId)}/messages/${encodeURIComponent(messageId)}/audio`;
