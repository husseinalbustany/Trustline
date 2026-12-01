import { LoaderCircle } from "lucide-react";
import type { ButtonHTMLAttributes } from "react";

/**
 * Buttons (ui-refresh 5.6, step 2). One primary per page; secondary beside
 * it; quiet for actions in a row or a toolbar; danger for what removes or
 * ends something. While busy, a spinner, the same width, and no second
 * press.
 */
export const buttonStyles = {
  primary: "bg-accent text-accent-fg hover:bg-accent-hover focus-visible:outline-offset-[3px]",
  secondary: "border border-line-strong bg-panel text-foreground hover:bg-hover",
  quiet: "text-foreground hover:bg-hover",
  danger: "bg-critical text-critical-fg hover:opacity-90 focus-visible:outline-offset-[3px]",
};

export const buttonSizes = {
  sm: "h-8 px-2.5 text-sm",
  md: "h-9 px-3 text-sm [@media(pointer:coarse)]:h-11",
  lg: "h-11 px-4 text-base",
};

export const buttonBase =
  "inline-flex items-center justify-center gap-2 rounded-control font-medium whitespace-nowrap disabled:cursor-not-allowed disabled:opacity-60";

export function Button({
  variant = "primary",
  size = "md",
  busy = false,
  className = "",
  children,
  disabled,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: keyof typeof buttonStyles;
  size?: keyof typeof buttonSizes;
  /** Working: a spinner beside the label, which the caller sets to its "…ing" word. */
  busy?: boolean;
}) {
  return (
    <button
      type="button"
      {...props}
      disabled={disabled || busy}
      aria-busy={busy || undefined}
      className={`${buttonBase} ${buttonSizes[size]} ${buttonStyles[variant]} ${className}`}
    >
      {busy && <LoaderCircle className="size-4 shrink-0 motion-safe:animate-spin" aria-hidden />}
      {children}
    </button>
  );
}
