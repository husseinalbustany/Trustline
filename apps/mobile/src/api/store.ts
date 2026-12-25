import { useCallback, useEffect, useSyncExternalStore } from 'react';
import type { Transport } from './client';

/**
 * What the server answered, by path, in memory only: nothing of a record is
 * written to the phone. A screen shows what is held at once and asks again
 * behind it; a change marks everything as old.
 */
export type Entry<R> = { data?: R; error?: unknown; loading: boolean; at?: number };
const EMPTY: Entry<never> = { loading: true };
const FRESH_MS = 15_000;

export class Store {
  private entries = new Map<string, Entry<unknown>>();
  private listeners = new Set<() => void>();
  private running = new Map<string, Promise<void>>();
  private epoch = 0;
  onError: (err: unknown) => void = () => {};

  constructor(private transport: () => Transport) {}

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };
  get = (path: string) => this.entries.get(path) ?? EMPTY;

  private set(path: string, entry: Entry<unknown>) {
    this.entries.set(path, entry);
    this.listeners.forEach((l) => l());
  }

  load(path: string, force = false): Promise<void> {
    const held = this.entries.get(path);
    if (!force && held?.at && Date.now() - held.at < FRESH_MS) return Promise.resolve();
    const already = this.running.get(path);
    if (already) return already;
    const epoch = this.epoch;
    if (held?.error) this.set(path, { ...held, error: undefined, loading: true });
    const run = this.transport()
      .request(path)
      .then(
        (data) => {
          // An answer asked for before a change, or by someone since signed out, is dropped.
          if (epoch === this.epoch) this.set(path, { data, loading: false, at: Date.now() });
        },
        (error) => {
          if (epoch !== this.epoch) return;
          this.set(path, { ...this.entries.get(path), error, loading: false });
          this.onError(error);
        },
      )
      .finally(() => {
        if (this.running.get(path) === run) this.running.delete(path);
      });
    this.running.set(path, run);
    return run;
  }

  /** After a change: everything held is old. What is on screen is asked for again. */
  changed() {
    this.epoch++;
    this.running.clear();
    for (const [path, entry] of this.entries) this.entries.set(path, { ...entry, at: undefined });
    this.listeners.forEach((l) => l());
    this.watched.forEach((_, path) => void this.load(path));
  }
  /** An answer kept from before, shown until the server is asked again. */
  prime(path: string, data: unknown) {
    this.set(path, { data, loading: false });
  }
  /** Signed out: nothing of it stays. */
  clear() {
    this.epoch++;
    this.running.clear();
    this.entries.clear();
    this.listeners.forEach((l) => l());
  }

  private watched = new Map<string, number>();
  watch(path: string) {
    this.watched.set(path, (this.watched.get(path) ?? 0) + 1);
    void this.load(path);
    return () => {
      const left = this.watched.get(path)! - 1;
      if (left) this.watched.set(path, left);
      else this.watched.delete(path);
    };
  }
  refreshWatched = () => Promise.all([...this.watched.keys()].map((path) => this.load(path, true)));
}

/** One path's answer, kept up to date while the screen is mounted. `null` asks for nothing. */
export function useEntry<R>(store: Store, path: string | null) {
  const entry = useSyncExternalStore(
    store.subscribe,
    () => (path ? store.get(path) : EMPTY) as Entry<R>,
    () => (path ? store.get(path) : EMPTY) as Entry<R>,
  );
  useEffect(() => (path ? store.watch(path) : undefined), [store, path]);
  const reload = useCallback(() => (path ? store.load(path, true) : Promise.resolve()), [store, path]);
  return { ...entry, reload };
}
