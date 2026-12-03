import { Fragment, type ReactNode } from "react";

/**
 * A sentence of the dictionary with its values put in, each in its own
 * `<bdi>`: a name or a typed text written in the other direction (or ending
 * in a full stop) then keeps its order and does not reorder the words
 * around it. For plain strings with no markup, `fill()` does the same with
 * isolate characters.
 */
export function Filled({ pattern, values }: { pattern: string; values: Record<string, ReactNode> }) {
  return (
    <>
      {pattern.split(/(\{\w+\})/).map((part, i) => {
        const key = /^\{(\w+)\}$/.exec(part)?.[1];
        if (key === undefined || !(key in values)) return <Fragment key={i}>{part}</Fragment>;
        const value = values[key];
        // A record's reference is one piece: never broken at its hyphens.
        const reference = typeof value === "string" && /^[A-Z]{2,4}-\d{4}-\d{3,6}$/.test(value);
        return (
          <bdi key={i} className={reference ? "whitespace-nowrap" : undefined}>
            {value}
          </bdi>
        );
      })}
    </>
  );
}
