/**
 * What a file is, decided from its first bytes and, where the bytes alone
 * cannot say, its extension too (docs/specs/attachments.md, "Limits"): never
 * from what the browser claims. Only these kinds are taken; everything else
 * (SVG, HTML, scripts, executables, archives, macro-enabled Office files)
 * is refused.
 */

/** The largest file accepted, in bytes. */
export const MAX_FILE_BYTES = 20 * 1024 * 1024;
/** Files kept on one record at once (removed ones not counted), and over its life. */
export const MAX_FILES_PER_RECORD = 20;
export const MAX_FILES_EVER_PER_RECORD = 50;
export const MAX_NAME_LENGTH = 200;

export type Detected = { contentType: string; text: boolean };

const OFFICE: Record<string, string> = {
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
};
const TEXT: Record<string, string> = { txt: 'text/plain', log: 'text/plain', csv: 'text/csv' };

const startsWith = (bytes: Buffer, signature: number[]) => signature.every((b, i) => bytes[i] === b);

/** The extension of a (cleaned) name, lowercase, without the dot. */
export const extensionOf = (name: string) => {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
};

/** Whether a ZIP holds an entry of this exact name (from its local file headers). */
function zipHasEntry(bytes: Buffer, entry: string) {
  const wanted = Buffer.from(entry, 'utf8');
  let at = 0;
  // Local file headers ("PK\x03\x04") in order; bounded by the buffer.
  for (let seen = 0; seen < 2000 && at + 30 <= bytes.length; seen++) {
    if (bytes.readUInt32LE(at) !== 0x04034b50) return false;
    const nameLength = bytes.readUInt16LE(at + 26);
    const extraLength = bytes.readUInt16LE(at + 28);
    const flags = bytes.readUInt16LE(at + 6);
    const compressed = bytes.readUInt32LE(at + 18);
    const name = bytes.subarray(at + 30, at + 30 + nameLength);
    if (name.equals(wanted)) return true;
    // With a data descriptor the size is not in the header: give up there.
    if (flags & 0x08) return false;
    at += 30 + nameLength + extraLength + compressed;
  }
  return false;
}

/** Whether the bytes are UTF-8 text a person would read: valid, no NUL. */
function isText(bytes: Buffer) {
  if (bytes.includes(0)) return false;
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return true;
  } catch {
    return false;
  }
}

/** The kind of the file, or null when it is not one Trustline takes. */
export function detect(bytes: Buffer, name: string): Detected | null {
  const ext = extensionOf(name);
  if (bytes.length === 0) return null;
  if (startsWith(bytes, [0x25, 0x50, 0x44, 0x46, 0x2d])) return ext === 'pdf' ? { contentType: 'application/pdf', text: false } : null;
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return ext === 'png' ? { contentType: 'image/png', text: false } : null;
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return ext === 'jpg' || ext === 'jpeg' ? { contentType: 'image/jpeg', text: false } : null;
  if (startsWith(bytes, [0x50, 0x4b, 0x03, 0x04])) {
    return OFFICE[ext] && zipHasEntry(bytes, '[Content_Types].xml') ? { contentType: OFFICE[ext], text: false } : null;
  }
  if (TEXT[ext] && isText(bytes)) return { contentType: TEXT[ext], text: true };
  return null;
}

/**
 * The name kept for a file: the last part of what was sent, without control
 * characters or path separators, trimmed, at most MAX_NAME_LENGTH
 * characters (keeping the extension). Null when nothing usable is left.
 */
export function cleanName(raw: string): string | null {
  const last = raw.split(/[\\/]/).pop() ?? '';
  // eslint-disable-next-line no-control-regex
  const cleaned = last.replace(/[\u0000-\u001f\u007f-\u009f‎‏‪-‮⁦-⁩]/g, '').replace(/\s+/g, ' ').trim();
  if (!cleaned || cleaned === '.' || cleaned === '..') return null;
  if (cleaned.length <= MAX_NAME_LENGTH) return cleaned;
  const ext = extensionOf(cleaned);
  const keep = ext ? `.${ext}` : '';
  return `${cleaned.slice(0, MAX_NAME_LENGTH - keep.length)}${keep}`;
}
