"use client";

import { CircleCheck, X } from "lucide-react";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { useUiWords } from "./words";

type Toast = { id: number; text: string };

const ToastContext = createContext<(text: string) => void>(() => {});

/** Says that an action worked, without moving the page (ui-refresh 5.7). */
export const useToast = () => useContext(ToastContext);

function Item({ toast, onDone }: { toast: Toast; onDone: () => void }) {
  const w = useUiWords();
  const [paused, setPaused] = useState(false);
  const left = useRef(Math.max(6000, toast.text.length * 60));
  useEffect(() => {
    if (paused) return;
    const started = Date.now();
    const timer = setTimeout(onDone, left.current);
    return () => {
      clearTimeout(timer);
      left.current -= Date.now() - started;
    };
  }, [paused, onDone]);
  return (
    <div
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
      className="pointer-events-auto flex items-start gap-3 rounded-panel border border-line bg-raised px-4 py-3 text-sm shadow-e2"
    >
      <CircleCheck className="mt-0.5 size-4 shrink-0 text-good" aria-hidden />
      <p className="min-w-0 flex-1">{toast.text}</p>
      {w && (
        <button
          type="button"
          onClick={onDone}
          aria-label={w.close}
          className="-me-1 -mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-control text-muted hover:bg-hover hover:text-foreground"
        >
          <X className="size-4" aria-hidden />
        </button>
      )}
    </div>
  );
}

/**
 * Toasts: at the bottom, inline end (full width above the bottom bar on a
 * phone), at most three, each six seconds or longer for long text, paused
 * on hover and focus. Never an error, and never the only way to do
 * something.
 */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const next = useRef(0);
  const show = useCallback((text: string) => {
    const id = ++next.current;
    setToasts((all) => [...all.slice(-2), { id, text }]);
  }, []);
  return (
    <ToastContext.Provider value={show}>
      {children}
      <div
        role="status"
        aria-live="polite"
        className="pointer-events-none fixed inset-x-3 bottom-20 z-[60] flex flex-col gap-2 sm:inset-x-auto sm:end-6 sm:bottom-6 sm:w-96 print:hidden"
      >
        {toasts.map((t) => (
          <Item key={t.id} toast={t} onDone={() => setToasts((all) => all.filter((x) => x.id !== t.id))} />
        ))}
      </div>
    </ToastContext.Provider>
  );
}
