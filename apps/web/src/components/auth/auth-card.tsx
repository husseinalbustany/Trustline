import type { ReactNode } from "react";
import { ThemeQuick, type ThemeWords } from "@/components/shell/theme";

export function AuthCard({
  eyebrow,
  title,
  theme,
  children,
}: {
  eyebrow: string;
  title: string;
  /** The theme choice, for a page with no menu. */
  theme?: ThemeWords;
  children: ReactNode;
}) {
  return (
    <main className="flex flex-1 items-center justify-center bg-canvas px-4 py-12">
      <div className="flex w-full max-w-sm flex-col gap-5 rounded-panel border border-line bg-panel p-6">
        <div className="relative">
          <p className="text-sm font-medium text-accent-text">{eyebrow}</p>
          <h1 className="mt-1 text-title font-semibold ltr:tracking-tight">
            {title}
          </h1>
          {/* After the heading in the page's order, so Tab does not start on it; drawn in the corner as before. */}
          {theme && (
            <div className="absolute -end-2 -top-2">
              <ThemeQuick t={theme} />
            </div>
          )}
        </div>
        {children}
      </div>
    </main>
  );
}
