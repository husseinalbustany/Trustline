import type { ReactNode } from "react";

/**
 * A kind, not a state (ui-refresh 5.8): "Policy", "Preventive", "Governing
 * body". An outline in muted text, no icon, so the one pill that is a state
 * stands out beside it.
 */
export function Tag({ icon, children }: { icon?: ReactNode; children: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1 rounded-sm border border-line-strong px-1.5 py-px text-micro font-medium whitespace-nowrap text-muted">
      {icon}
      {children}
    </span>
  );
}
