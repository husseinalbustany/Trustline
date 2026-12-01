import { TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";
import { OptionalMark } from "./optional-mark";

export const inputClass =
  "h-10 w-full rounded-control border border-line-strong bg-panel px-3 text-sm font-normal disabled:bg-sunken disabled:text-subtle aria-invalid:border-danger [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:text-base";

/**
 * The same control on the pages built for a phone first: tall enough for a
 * thumb, and in a text size a phone does not zoom into when it is tapped.
 */
export const roomyInputClass =
  "h-12 w-full rounded-control border border-line-strong bg-panel px-3 text-base font-normal";

/**
 * A labelled form control. The control sits inside the label, so no ids are
 * needed: Next.js keeps visited pages mounted but hidden, and ids repeated
 * across them would attach a label to the wrong page's control.
 *
 * Help that must be read first sits between the label and the control
 * (`helpFirst`); otherwise under it. An error sits under the control with
 * its icon, inside the label, so it is read with the field's name.
 */
export function Field({
  label,
  help,
  helpFirst = false,
  optional = false,
  error,
  children,
}: {
  label: string;
  help?: string;
  helpFirst?: boolean;
  /** Marked "(optional)": most fields are required. */
  optional?: boolean;
  error?: string | null;
  children: ReactNode;
}) {
  const helpText = help && <span className="text-meta font-normal text-muted">{help}</span>;
  return (
    <label className="flex flex-col gap-1.5 text-sm font-medium">
      <span>
        {label}
        {optional && <OptionalMark />}
      </span>
      {helpFirst && helpText}
      {children}
      {!helpFirst && helpText}
      {error && (
        <span className="flex items-start gap-1.5 text-meta font-normal text-danger">
          <TriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          {error}
        </span>
      )}
    </label>
  );
}
