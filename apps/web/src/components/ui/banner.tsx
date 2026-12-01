import { CircleAlert, CircleDot, TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";

const tones = {
  info: { className: "border-info/40 bg-info-soft", icon: "text-info", Icon: CircleDot },
  warn: { className: "border-warn/40 bg-warn-soft", icon: "text-warn", Icon: CircleAlert },
  danger: { className: "border-danger/40 bg-danger-soft", icon: "text-danger", Icon: TriangleAlert },
} as const;

/**
 * A lasting fact about this page or record (ui-refresh 5.7): "Entered from
 * paper", the reviewer's notice, the subscription. At the top of the
 * content; it stays while the fact holds. Never a passing result: that is
 * a toast.
 */
export function Banner({
  tone = "info",
  title,
  icon,
  children,
  className = "",
}: {
  tone?: keyof typeof tones;
  title?: ReactNode;
  /** In place of the tone's icon, a more specific one of the same tone. */
  icon?: ReactNode;
  children?: ReactNode;
  className?: string;
}) {
  const t = tones[tone];
  return (
    <div role="note" className={`flex items-start gap-3 rounded-panel border px-4 py-3 text-sm ${t.className} ${className}`}>
      <span className={`mt-0.5 shrink-0 ${t.icon}`} aria-hidden>
        {icon ?? <t.Icon className="size-4" />}
      </span>
      <div className="flex min-w-0 flex-col gap-1">
        {title && <p className="font-medium">{title}</p>}
        {children}
      </div>
    </div>
  );
}
