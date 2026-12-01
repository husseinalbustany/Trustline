"use client";

import { usePathname } from "next/navigation";
import { useEffect, useSyncExternalStore } from "react";

/**
 * What a page adds to the frame it is shown in: the last steps of its
 * breadcrumb (a committee, then its meeting; a record's reference), and
 * whether it puts an action bar above the phone's bottom bar, so the page
 * leaves room for it. Kept per address: a page hidden by navigation (they
 * stay mounted) drops what it set, and nothing of one page shows on another.
 */
export type Crumb = { text: string; href?: string };
type Extra = { path: string; crumbs: Crumb[]; bar: boolean };

let extras: Extra[] = [];
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((on) => on());
const subscribe = (on: () => void) => {
  listeners.add(on);
  return () => listeners.delete(on);
};
const read = () => extras;
const none: Extra[] = [];

function useExtra(extra: Omit<Extra, "path">) {
  const path = usePathname();
  const key = JSON.stringify(extra);
  useEffect(() => {
    const mine: Extra = { path, ...(JSON.parse(key) as Omit<Extra, "path">) };
    extras = [...extras, mine];
    emit();
    return () => {
      extras = extras.filter((e) => e !== mine);
      emit();
    };
  }, [path, key]);
}

/** The steps after the section, ending with the page itself (not a link). */
export function useTrail(crumbs: Crumb[]) {
  useExtra({ crumbs, bar: false });
}

/** This page shows an action bar at the foot of a phone's screen. */
export function usePhoneBar(on: boolean) {
  useExtra({ crumbs: [], bar: on });
}

/** For the frame: what the page at this address added. */
export function useExtras(pathname: string) {
  const all = useSyncExternalStore(subscribe, read, () => none).filter((e) => e.path === pathname);
  return { crumbs: all.flatMap((e) => e.crumbs), bar: all.some((e) => e.bar) };
}
