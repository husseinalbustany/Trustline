"use client";

import { useEffect, useState } from "react";
import { api } from "./api";

const running = new Map<string, Promise<unknown>>();

/** Asks the API once when two parts of a page ask for the same thing at the same moment. */
export function readOnce<T>(path: string): Promise<T> {
  let asked = running.get(path);
  if (!asked) {
    asked = api<T>(path).finally(() => running.delete(path));
    running.set(path, asked);
  }
  return asked as Promise<T>;
}

/** Someone back at the tab after this long sees what others did meanwhile. */
const STALE_MS = 60_000;

/**
 * Several reads side by side, each shown as it comes: absent while on its
 * way (or never asked for: no path), null when it failed. Asked again when
 * the reader comes back to the tab; until the new answer is in, and if it
 * fails, the earlier one stands.
 */
export function useReads<T>(paths: { [K in keyof T]: string | null }): { [K in keyof T]?: T[K] | null } {
  const [got, setGot] = useState<{ [K in keyof T]?: T[K] | null }>({});
  const asked = JSON.stringify(paths);
  useEffect(() => {
    let current = true;
    let last = 0;
    const read = () => {
      last = Date.now();
      for (const [key, path] of Object.entries(JSON.parse(asked) as Record<string, string | null>)) {
        if (!path) continue;
        readOnce(path).then(
          (value) => current && setGot((g) => ({ ...g, [key]: value })),
          () => current && setGot((g) => (g[key as keyof T] ? g : { ...g, [key]: null })),
        );
      }
    };
    read();
    const back = () => {
      if (document.visibilityState === "visible" && Date.now() - last > STALE_MS) read();
    };
    document.addEventListener("visibilitychange", back);
    return () => {
      current = false;
      document.removeEventListener("visibilitychange", back);
    };
  }, [asked]);
  return got;
}
