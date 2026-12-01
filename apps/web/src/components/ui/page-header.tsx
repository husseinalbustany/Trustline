import { Settings } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";

export function PageHeader({
  title,
  description,
  actions,
  settings,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  /**
   * A module's settings, on its main page (ui-refresh 5.1), for whoever may
   * open them: rarely used, so a quiet button before the actions.
   */
  settings?: { href: string; label: string };
}) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-4 border-b border-line pb-5">
      <div className="min-w-0">
        <h1 className="text-title font-semibold ltr:tracking-tight">{title}</h1>
        {description && (
          <p className="mt-1 max-w-2xl text-sm text-muted">{description}</p>
        )}
      </div>
      {(actions || settings) && (
        <div className="flex max-w-full shrink-0 flex-wrap items-center gap-2">
          {settings && (
            <Link
              href={settings.href}
              className="inline-flex h-9 items-center gap-2 rounded-control border border-line-strong bg-panel px-3 text-sm font-medium whitespace-nowrap text-foreground hover:bg-hover"
            >
              <Settings className="size-4" aria-hidden />
              {settings.label}
            </Link>
          )}
          {actions}
        </div>
      )}
    </div>
  );
}
