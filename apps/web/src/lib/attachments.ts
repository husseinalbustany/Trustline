import type { Localized } from "./localized";

/** Evidence files (docs/specs/attachments.md). */
export type AttachmentRecordType = "incident" | "action" | "investigation" | "document" | "risk_review" | "provider_review" | "control_check_occurrence";
export type AttachmentPurpose = "evidence" | "completion_evidence" | "supporting";
export type ScanStatus = "not_scanned" | "pending" | "clean" | "infected" | "scan_failed";

type Named = { id: string; name: Localized } | null;

export type Attachment = {
  id: string;
  recordType: AttachmentRecordType;
  recordId: string;
  purpose: AttachmentPurpose;
  fileName: string;
  contentType: string;
  sizeBytes: number;
  sha256: string;
  scanStatus: ScanStatus;
  /** Null where it would name an incident’s reporter to someone who is not told. */
  uploadedBy: Named | null;
  uploadedAt: string;
  removed: { at: string; by: Named; reason: string | null } | null;
  canRemove: boolean;
};

export type AttachmentList = {
  /** Whether the reader may add a file now (the record is open and theirs to add to). */
  canAdd: boolean;
  /** The purposes this record takes. */
  purposes: AttachmentPurpose[];
  items: Attachment[];
};

/** The API's own limit (spec, "Limits"): said before a file is sent. */
export const MAX_FILE_BYTES = 20 * 1024 * 1024;
/** What the API accepts, by extension, for the file chooser's hint only: the API decides from the bytes. */
export const ACCEPTED = ".pdf,.png,.jpg,.jpeg,.docx,.xlsx,.pptx,.txt,.csv,.log";
