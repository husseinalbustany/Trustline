"use client";

import { useEffect } from "react";

/**
 * A required field left empty is said in the page's language, not the
 * browser's ("Please fill out this field." on an Arabic page). Once, for
 * every form: the message is set as the browser finds the field empty, and
 * taken off again as soon as something is typed or chosen. A field's own
 * message (set by its screen) is left alone.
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
    const onEdit = (e: Event) => {
      const el = e.target;
      if (isField(el) && el.validationMessage === text) el.setCustomValidity("");
    };
    document.addEventListener("invalid", onInvalid, true);
    document.addEventListener("input", onEdit, true);
    document.addEventListener("change", onEdit, true);
    return () => {
      document.removeEventListener("invalid", onInvalid, true);
      document.removeEventListener("input", onEdit, true);
      document.removeEventListener("change", onEdit, true);
    };
  }, [text]);
  return null;
}
