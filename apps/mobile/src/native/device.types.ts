import type { Photo } from '../api/client';
import type { Lang } from '../words';

export type Feel = 'tap' | 'success' | 'warning';

export type Sealed = { read(): Promise<string | null>; write(text: string): Promise<void>; clear(): Promise<void> };

/** Everything the app asks of the phone, in one place: `device.ts` on a phone, `device.web.ts` in the preview. */
export interface Device {
  feel(kind: Feel): void;
  /** Small values in the phone's keychain, readable only while it is unlocked, never backed up to another phone. */
  secret: { get(key: string): Promise<string | null>; set(key: string, value: string): Promise<void>; remove(key: string): Promise<void> };
  /** A larger text, encrypted (AES-256-GCM) with a key that lives in the keychain. */
  sealed(name: 'waiting' | 'basics'): Sealed;
  biometrics: { available(): Promise<boolean>; ask(reason: string, cancel: string): Promise<boolean> };
  /** A photo re-encoded as a JPEG of at most 1600 px: its location and the phone's details do not survive that. */
  photo(from: 'camera' | 'library'): Promise<Photo | null>;
  /** Speech to text on the phone itself. Gives a function that stops it, or null where the phone cannot. */
  listen(lang: Lang, heard: (text: string) => void, ended: () => void): Promise<(() => void) | null>;
  onConnection(changed: (online: boolean) => void): () => void;
  /** Hides records from the app switcher and from screenshots. */
  protectScreen(): void;
  /** Mirrors the layout for Arabic. True when the app must restart for it. */
  setDirection(rtl: boolean): boolean;
  restart(): void;
  uuid(): string;
}
