"use client";

import { X } from "lucide-react";
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { Button } from "./button";
import { Field } from "./field";
import { focusBack } from "./focus-back";
import { useUiWords } from "./words";

/**
 * A modal over the page (ui-refresh 5.7, 5.9): a native <dialog>, so focus
 * stays inside and Escape closes it. It gives focus back to what opened it.
 * 480 wide on a desktop; a sheet from the bottom on a phone.
 */
export function Dialog({
  open,
  onClose,
  title,
  children,
  footer,
  width = "md",
  locked = false,
}: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  width?: "md" | "lg" | "xl";
  /** While an answer is awaited: it cannot be closed. */
  locked?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const opener = useRef<Element | null>(null);
  const w = useUiWords();
  // Named by its title: without it a screen reader announces a bare "dialog".
  const titleId = useId();

  // Taken away while open (its screen moved on): focus goes back all the same.
  // Only then: one that was never opened, or was closed, has no focus to give
  // back, and would otherwise move it when its page is left or hidden (and,
  // under the dev server's double mount, on the first load of every page).
  const shown = useRef(false);
  useEffect(
    () => () => {
      if (shown.current) focusBack(opener.current);
      shown.current = false;
    },
    [],
  );

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) {
      opener.current = document.activeElement;
      shown.current = true;
      d.showModal();
    } else if (!open && d.open) {
      shown.current = false;
      d.close();
    }
  }, [open]);

  return (
    <dialog
      ref={ref}
      aria-labelledby={open ? titleId : undefined}
      onCancel={(e) => {
        e.preventDefault();
        // A dialog over a dialog (drawn elsewhere, still inside it for React): Escape closes this one only.
        e.stopPropagation();
        if (!locked) onClose();
      }}
      onClose={(e) => {
        e.stopPropagation();
        focusBack(opener.current);
      }}
      className={`m-auto w-[min(var(--dw),calc(100vw-2rem))] rounded-panel border border-line bg-raised p-0 text-foreground shadow-e3 backdrop:bg-scrim max-sm:mb-0 max-sm:w-full max-sm:max-w-full max-sm:rounded-b-none ${
        width === "xl" ? "[--dw:52rem]" : width === "lg" ? "[--dw:40rem]" : "[--dw:30rem]"
      }`}
    >
      {open && (
        <div className="flex max-h-[85dvh] flex-col">
          <div className="flex items-start justify-between gap-3 border-b border-line px-5 py-4">
            <h2 id={titleId} className="text-section font-semibold">{title}</h2>
            {w && (
              <button
                type="button"
                onClick={onClose}
                disabled={locked}
                aria-label={w.close}
                className="-me-2 flex size-9 shrink-0 items-center justify-center rounded-control text-muted hover:bg-hover hover:text-foreground disabled:opacity-50"
              >
                <X className="size-4" aria-hidden />
              </button>
            )}
          </div>
          <div className="overflow-y-auto px-5 py-4">{children}</div>
          {footer && <div className="flex flex-wrap justify-end gap-2 border-t border-line px-5 py-3">{footer}</div>}
        </div>
      )}
    </dialog>
  );
}

/**
 * A confirmation for what cannot be undone or that others will see
 * (ui-refresh 5.7): the title is the action as a verb, the body gives the
 * facts, the buttons are the same verb and Cancel, and focus starts on
 * Cancel. A reason, when one is needed, is asked in the dialog.
 */
export function ConfirmDialog({
  open,
  onClose,
  title,
  children,
  confirm,
  busyLabel,
  danger = false,
  reason,
  onConfirm,
  explain,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children?: ReactNode;
  confirm: string;
  /** The "…ing" word while it is sent. */
  busyLabel?: string;
  danger?: boolean;
  reason?: { label: string; help?: string };
  /** Sends it; throws what the API answered, which is shown in the dialog. */
  onConfirm: (reason: string) => Promise<void>;
  /** The words of a refusal, from the screen. */
  explain: (err: unknown) => string;
}) {
  const w = useUiWords();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const confirmButton = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (open) cancel.current?.focus();
  }, [open]);

  async function send(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const text = String(new FormData(e.currentTarget).get("reason") ?? "").trim();
    setBusy(true);
    setError(null);
    try {
      await onConfirm(text);
      setBusy(false);
      onClose();
    } catch (err) {
      // The button was disabled while busy, which drops focus to the page:
      // put it back on the button, under the refusal that is read out.
      flushSync(() => {
        setError(explain(err));
        setBusy(false);
      });
      confirmButton.current?.focus();
    }
  }

  return (
    <Dialog open={open} onClose={() => !busy && onClose()} title={title} locked={busy}>
      <form onSubmit={(e) => void send(e)} className="flex flex-col gap-4">
        {children && <div className="text-sm">{children}</div>}
        {reason && (
          <Field label={reason.label} help={reason.help}>
            <textarea name="reason" required rows={3} maxLength={1000} dir="auto" className="w-full rounded-control border border-line-strong bg-panel px-3 py-2 text-sm font-normal" />
          </Field>
        )}
        {error && (
          <p role="alert" className="rounded-control border border-danger/40 bg-danger-soft px-3 py-2 text-sm text-danger">
            {error}
          </p>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          <Button ref={cancel} variant="secondary" onClick={onClose} disabled={busy}>
            {w?.cancel}
          </Button>
          <Button ref={confirmButton} type="submit" variant={danger ? "danger" : "primary"} busy={busy}>
            {busy && busyLabel ? busyLabel : confirm}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
