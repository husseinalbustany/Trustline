"use client";

import { useEffect, type RefObject } from "react";

/**
 * Tells the page how much room a fixed or sticky bar takes (ui-refresh 3.4):
 * its height goes into a variable on `<html>` that `scroll-padding` in
 * `globals.css` adds up, so a control that takes focus is scrolled clear of
 * the bar instead of under it. Kept while the bar is drawn and measured
 * again when it wraps to more lines; taken away with the bar, and with a
 * page that is hidden but still mounted.
 */
export function useBarSpace(ref: RefObject<HTMLElement | null>, name: "--bar-record-bottom" | "--bar-record-top" | "--bar-parts", shown = true) {
  useEffect(() => {
    const el = ref.current;
    if (!el || !shown) return;
    const root = document.documentElement;
    const measure = () => root.style.setProperty(name, `${el.offsetHeight}px`);
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => {
      watch.disconnect();
      root.style.removeProperty(name);
    };
  }, [ref, name, shown]);
}
