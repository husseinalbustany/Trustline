/*
 * Not a client module: the root layout, a server component, inlines this
 * text in <head>.
 */
/** Where the choice is kept in the browser. */
export const THEME_KEY = "trustline.theme";

/**
 * Where this browser keeps the hospital's look (docs/specs/hospital-looks.md),
 * as the last session gave it: only so that the first paint is already in
 * it. The session's value always wins once it is read.
 */
export const LOOK_KEY = "trustline.look";

/**
 * Runs in <head> before the first paint (docs/specs/ui-refresh.md,
 * section 4): reads the stored choice, works out light or dark, and sets
 * `data-theme-choice` and `data-theme` on <html>. It keeps following the
 * system while the page is open. With scripts blocked, nothing is set and
 * the CSS follows the system by itself.
 *
 * It also sets `data-look` from the hospital's last known look, except in
 * Trustline's own admin portal, which keeps the calm look. Under the
 * night look, "follow the system" means dark: that look is made for it. A
 * person who chose light keeps light.
 */
export const themeScript = `(function(){try{var d=document.documentElement,c=localStorage.getItem(${JSON.stringify(
  THEME_KEY,
)});if(c!=="light"&&c!=="dark")c="system";var l=localStorage.getItem(${JSON.stringify(
  LOOK_KEY,
)});if((l==="bright"||l==="night")&&!/^\\/[a-z]{2}\\/platform(\\/|$)/.test(location.pathname))d.setAttribute("data-look",l);var m=window.matchMedia("(prefers-color-scheme: dark)");var a=function(){var h=d.getAttribute("data-theme-choice")||"system";d.setAttribute("data-theme",h==="system"?(m.matches||d.getAttribute("data-look")==="night"?"dark":"light"):h)};d.setAttribute("data-theme-choice",c);a();m.addEventListener("change",a)}catch(e){}})()`;
