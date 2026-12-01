"use client";

import { TriangleAlert } from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";
import { useUiWords } from "./words";

/** A part of a long form, with its heading (ui-refresh 5.4). */
export function FormSection({ legend, help, children }: { legend: string; help?: string; children: ReactNode }) {
  return (
    <fieldset className="flex max-w-2xl flex-col gap-5">
      <legend className="mb-1 text-section font-semibold">{legend}</legend>
      {help && <p className="-mt-3 text-meta text-muted">{help}</p>}
      {children}
    </fieldset>
  );
}

/**
 * After a failed save, at the top of the form: each problem, and focus on
 * it, so the person is told what, where and how to fix it.
 */
export function ErrorSummary({ title, problems }: { title: string; problems: { text: string; field?: string }[] }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (problems.length) box.current?.focus();
  }, [problems]);
  if (problems.length === 0) return null;
  return (
    <div ref={box} tabIndex={-1} role="alert" className="rounded-panel border border-danger/50 bg-danger-soft px-4 py-3 text-sm outline-none focus-visible:outline-2 focus-visible:outline-focus">
      <p className="flex items-center gap-2 font-medium text-danger">
        <TriangleAlert className="size-4" aria-hidden />
        {title}
      </p>
      <ul className="mt-1 list-disc ps-6">
        {problems.map((p, i) => (
          <li key={i}>
            {p.field ? (
              <button
                type="button"
                onClick={() => {
                  const el = box.current?.closest("form")?.querySelector<HTMLElement>(`[name="${p.field}"]`);
                  el?.focus();
                }}
                className="text-start underline"
              >
                {p.text}
              </button>
            ) : (
              p.text
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * The save bar of a long form, stuck to the bottom of the view so the
 * primary button is always reachable, with "Unsaved changes" when true.
 */
export function StickyFormBar({ dirty = false, children }: { dirty?: boolean; children: ReactNode }) {
  const w = useUiWords();
  return (
    <div className="sticky bottom-16 z-10 -mx-4 flex flex-wrap items-center gap-2 border-t border-line bg-panel px-4 py-3 shadow-e1 lg:bottom-0">
      {children}
      {dirty && w && <span className="ms-auto text-meta text-muted">{w.unsaved}</span>}
    </div>
  );
}
