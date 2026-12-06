"use client";

import { X } from "lucide-react";
import { useEffect, useId, useRef, type ReactNode } from "react";
import { focusBack } from "./focus-back";
import { useUiWords } from "./words";

/**
 * A panel from the inline end over the page (ui-refresh 5.3, 5.4): filters,
 * a short edit. Full screen on a phone. The page under it does not move.
 * It appears without sliding under reduced motion.
 */
export function Drawer({
  open,
  onClose,
  title,
  children,
  footer,
  wide = false,
}: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  /** For a long form, such as a risk rating with its level cards. */
  wide?: boolean;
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
        onClose();
      }}
      onClose={() => focusBack(opener.current)}
      onClick={(e) => {
        if (e.target === ref.current) onClose();
      }}
      className={`ms-auto me-0 my-0 h-dvh max-h-dvh w-full max-w-full border-s border-line bg-raised p-0 text-foreground shadow-e3 backdrop:bg-scrim ${wide ? "sm:w-[42rem]" : "sm:w-[28rem]"}`}
    >
      {open && (
        <div className="flex h-full flex-col">
          <div className="flex items-center justify-between gap-3 border-b border-line px-5 py-4">
            <h2 id={titleId} className="text-section font-semibold">{title}</h2>
            {w && (
              <button
                type="button"
                onClick={onClose}
                aria-label={w.close}
                className="-me-2 flex size-9 items-center justify-center rounded-control text-muted hover:bg-hover hover:text-foreground"
              >
                <X className="size-4" aria-hidden />
              </button>
            )}
          </div>
          <div className="flex-1 overflow-y-auto px-5 py-4">{children}</div>
          {footer && <div className="flex flex-wrap justify-end gap-2 border-t border-line px-5 py-3">{footer}</div>}
        </div>
      )}
    </dialog>
  );
}
