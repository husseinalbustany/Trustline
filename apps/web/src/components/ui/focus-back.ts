/**
 * Gives focus back to what opened a dialog or drawer. When that is gone
 * (the step it opened was the last, and the page moved on), focus goes to
 * the page's heading, so the keyboard does not start again from the top.
 * Waits a frame, for the page to show what changed.
 */
export function focusBack(opener: Element | null) {
  requestAnimationFrame(() => {
    if (opener instanceof HTMLElement && opener.isConnected && opener.offsetParent !== null) {
      opener.focus();
      return;
    }
    const heading = document.querySelector<HTMLElement>("#main h1") ?? document.getElementById("main");
    if (!heading) return;
    if (!heading.hasAttribute("tabindex")) heading.setAttribute("tabindex", "-1");
    heading.focus({ preventScroll: true });
  });
}
