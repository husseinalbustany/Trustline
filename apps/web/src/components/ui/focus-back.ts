/**
 * Gives focus back to what opened a dialog or drawer. When that is gone
 * (the step it opened was the last, and the page moved on), focus goes to
 * the page's heading, so the keyboard does not start again from the top.
 * Waits a frame, for the page to show what changed.
 */
export function focusBack(opener: Element | null) {
  requestAnimationFrame(() => {
    // Drawn at all: a fixed bar's button has no offset parent, and is there all the same.
    if (opener instanceof HTMLElement && opener.isConnected && opener.getClientRects().length > 0) {
      opener.focus();
      return;
    }
    // The heading of the page on screen: pages visited before stay mounted, hidden, with headings of their own.
    const heading = [...document.querySelectorAll<HTMLElement>("#main h1")].find((h) => h.getClientRects().length > 0) ?? document.getElementById("main");
    if (!heading) return;
    if (!heading.hasAttribute("tabindex")) heading.setAttribute("tabindex", "-1");
    heading.focus({ preventScroll: true });
  });
}
