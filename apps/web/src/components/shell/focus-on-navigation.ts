"use client";

import { useEffect, useRef } from "react";

const visible = (el: Element) => el.getClientRects().length > 0;

/**
 * After a move to another page inside the app (a link in the top bar, a
 * breadcrumb, a choice in the command palette), focus goes to the new
 * page's heading, so the keyboard and a screen reader go on from the page
 * and not from the link that was followed.
 *
 * Not on the first load, where the browser's own start is right. Not while
 * a dialog is open, and not when the person is already in a field of the
 * new page or has moved focus themselves while it loaded. The heading is
 * the one on screen: pages visited before stay mounted, hidden, with
 * headings of their own. A page that loads its record first has no heading
 * yet, so it is looked for over a few seconds.
 */
export function useFocusOnNavigation(pathname: string) {
  const last = useRef<string | null>(null);
  useEffect(() => {
    const first = last.current === null;
    const same = last.current === pathname;
    last.current = pathname;
    if (first || same) return;
    const from = document.activeElement;
    let tries = 0;
    let timer = 0;
    const look = () => {
      const now = document.activeElement;
      // The person went somewhere themselves, or a dialog took over: left alone.
      if (document.querySelector("dialog[open]")) return;
      // (Focus parked on the page's frame, where a closing dialog leaves it when the heading is not there yet, is not theirs.)
      if (now && now !== from && now !== document.body && now.id !== "main" && visible(now)) return;
      if (now instanceof HTMLElement && visible(now) && now.closest("#main") && /^(INPUT|TEXTAREA|SELECT)$/.test(now.tagName)) return;
      const heading = [...document.querySelectorAll<HTMLElement>("#main h1")].find(visible);
      if (heading) {
        if (!heading.hasAttribute("tabindex")) heading.setAttribute("tabindex", "-1");
        heading.focus({ preventScroll: true });
        return;
      }
      if (++tries < 40) timer = window.setTimeout(look, 100);
    };
    // After the page has drawn what the move brought.
    timer = window.setTimeout(look, 0);
    return () => window.clearTimeout(timer);
  }, [pathname]);
}
