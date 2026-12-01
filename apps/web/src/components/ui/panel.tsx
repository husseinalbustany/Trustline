import type { ReactNode } from "react";
import { EmptyState } from "./states";

export { EmptyState };

/** A panel: flat on the canvas, an edge and no shadow (ui-refresh 3.4). */
export function Panel({
  title,
  actions,
  children,
  className = "",
}: {
  title?: string;
  /** At the inline end of the title: a quiet button or a link. */
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={`rounded-panel border border-line bg-panel ${className}`}>
      {title && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3 lg:px-5">
          <h2 className="text-panel-title font-semibold">{title}</h2>
          {actions}
        </div>
      )}
      {children}
    </section>
  );
}
