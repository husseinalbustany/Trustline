/*
 * Not a client module: the root layout, a server component, inlines this
 * text in <head>.
 */
/** Where the choice is kept in the browser. */
export const THEME_KEY = "trustline.theme";

/**
 * Runs in <head> before the first paint (docs/specs/ui-refresh.md,
 * section 4): reads the stored choice, works out light or dark, and sets
 * `data-theme-choice` and `data-theme` on <html>. It keeps following the
 * system while the page is open. With scripts blocked, nothing is set and
 * the CSS follows the system by itself.
 */
export const themeScript = `(function(){try{var d=document.documentElement,c=localStorage.getItem(${JSON.stringify(
  THEME_KEY,
)});if(c!=="light"&&c!=="dark")c="system";var m=window.matchMedia("(prefers-color-scheme: dark)");var a=function(){var h=d.getAttribute("data-theme-choice")||"system";d.setAttribute("data-theme",h==="system"?(m.matches?"dark":"light"):h)};d.setAttribute("data-theme-choice",c);a();m.addEventListener("change",a)}catch(e){}})()`;
