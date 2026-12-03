"use client";

import { useEffect } from "react";

/**
 * A required field left empty is said in the page's language, not the
 * browser's ("Please fill out this field." on an Arabic page). Once, for
 * every form: the message is set as the browser finds the field empty, and
 * taken off again as soon as something is typed or chosen. A field's own
 * message (set by its screen) is left alone.
 *
 * A message set this way stays until it is taken off, and while it stays
 * the browser refuses the form. So it is taken off in three places: on the
 * field that was edited; on every radio of its group, since the browser
 * marks them all and only the one picked says it changed; and, as the form
 * is sent again (its button pressed, or Enter in one of its boxes), on every
 * field of that form, so that a value put in by the
 * page (a person picked from a list, with no typing) is judged afresh. The
 * browser then marks again whatever is still empty.
 */
export function RequiredMessages({ text }: { text: string }) {
  useEffect(() => {
    type Field = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
    const isField = (el: EventTarget | null): el is Field =>
      el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement;
    const onInvalid = (e: Event) => {
      const el = e.target;
      if (!isField(el)) return;
      if (el.validity.valueMissing && (!el.validity.customError || el.validationMessage === text)) el.setCustomValidity(text);
    };
    const clear = (el: Element | null) => {
      if (isField(el) && el.validity.customError && el.validationMessage === text) el.setCustomValidity("");
    };
    const onEdit = (e: Event) => {
      const el = e.target;
      if (!isField(el)) return;
      clear(el);
      // The whole group: the browser marked each radio, and only the one picked reports the change.
      if (el instanceof HTMLInputElement && el.type === "radio" && el.name) {
        const group = el.form ? el.form.elements.namedItem(el.name) : null;
        if (group instanceof RadioNodeList) group.forEach((radio) => clear(radio as Element));
      }
    };
    // Sent again: every field of the form is judged afresh, before the browser checks it.
    const onSend = (e: Event) => {
      const button = e.target instanceof Element ? e.target.closest<HTMLButtonElement | HTMLInputElement>("button, input[type=submit], input[type=image]") : null;
      if (!button || button.type !== "submit" || !button.form) return;
      for (const el of button.form.elements) clear(el);
    };
    // Sent by Enter from a box: a form with no button to press is sent that way and no click is made.
    const onEnter = (e: KeyboardEvent) => {
      if (e.key !== "Enter" || !(e.target instanceof HTMLInputElement) || !e.target.form) return;
      for (const el of e.target.form.elements) clear(el);
    };
    document.addEventListener("invalid", onInvalid, true);
    document.addEventListener("input", onEdit, true);
    document.addEventListener("change", onEdit, true);
    document.addEventListener("click", onSend, true);
    document.addEventListener("keydown", onEnter, true);
    return () => {
      document.removeEventListener("invalid", onInvalid, true);
      document.removeEventListener("input", onEdit, true);
      document.removeEventListener("change", onEdit, true);
      document.removeEventListener("click", onSend, true);
      document.removeEventListener("keydown", onEnter, true);
    };
  }, [text]);
  return null;
}
