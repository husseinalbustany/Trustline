import { TriangleAlert } from "lucide-react";
import { cloneElement, isValidElement, useId, type ReactNode } from "react";
import { OptionalMark } from "./optional-mark";

export const inputClass =
  "h-10 w-full rounded-control border border-line-strong bg-panel px-3 text-sm font-normal disabled:bg-sunken disabled:text-subtle aria-invalid:border-danger [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:text-base";

/**
 * The same control on the pages built for a phone first: tall enough for a
 * thumb, and in a text size a phone does not zoom into when it is tapped.
 */
export const roomyInputClass =
  "h-12 w-full rounded-control border border-line-strong bg-panel px-3 text-base font-normal";

type ControlProps = { "aria-describedby"?: string; "aria-invalid"?: boolean | "true" | "false" | "grammar" | "spelling" };

/**
 * A labelled form control. The control sits inside the label, so no ids are
 * needed to name it: Next.js keeps visited pages mounted but hidden, and ids
 * repeated across them would attach a label to the wrong page's control.
 *
 * Only the label's words are the control's name. Help and an error are its
 * description (`aria-describedby`, with ids from `useId`, which stay unique
 * across mounted pages), and an error also marks it `aria-invalid`. Help
 * that must be read first shows between the label and the control
 * (`helpFirst`); otherwise under it. An error shows under the control with
 * its icon. The label is laid out through (`display: contents`), so the
 * help sits outside it and still shows in its place.
 */
export function Field({
  label,
  help,
  helpFirst = false,
  optional = false,
  error,
  invalid = false,
  describedBy,
  children,
}: {
  label: string;
  help?: string;
  helpFirst?: boolean;
  /** Marked "(optional)": most fields are required. */
  optional?: boolean;
  error?: string | null;
  /** Refused for a reason said elsewhere: an alert above the field, named by `describedBy`. */
  invalid?: boolean;
  describedBy?: string;
  children: ReactNode;
}) {
  const id = useId();
  const helpId = help ? `${id}-help` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  // A plain control takes the description; anything else (a picker with parts of its own) is left as it is.
  const plain = isValidElement<ControlProps>(children) && typeof children.type === "string" && ["input", "select", "textarea"].includes(children.type);
  const control = plain
    ? cloneElement(children, {
        "aria-describedby": [children.props["aria-describedby"], describedBy, errorId, helpId].filter(Boolean).join(" ") || undefined,
        "aria-invalid": children.props["aria-invalid"] ?? (error || invalid ? true : undefined),
      })
    : children;
  return (
    <div className="flex flex-col gap-1.5 text-sm font-medium">
      <label className="contents">
        <span className="-order-2">
          {label}
          {optional && <OptionalMark />}
        </span>
        {control}
      </label>
      {help && (
        <span id={helpId} className={`text-meta font-normal text-muted ${helpFirst ? "-order-1" : "order-1"}`}>
          {help}
        </span>
      )}
      {error && (
        <span id={errorId} className="order-2 flex items-start gap-1.5 text-meta font-normal text-danger">
          <TriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          {error}
        </span>
      )}
    </div>
  );
}
