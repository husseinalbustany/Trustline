/** Bytes and base64, by hand: the phone's own fetch reads neither data addresses nor blobs the way a browser does. */
export function toBase64(bytes: Uint8Array) {
  let out = '';
  // A multiple of 3, so that the pieces join without padding between them.
  for (let i = 0; i < bytes.length; i += 0x7ffe) out += btoa(String.fromCharCode(...bytes.subarray(i, i + 0x7ffe)));
  return out;
}
export function fromBase64(text: string) {
  const raw = atob(text);
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}
