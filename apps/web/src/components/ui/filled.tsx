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
        return key !== undefined && key in values ? <bdi key={i}>{values[key]}</bdi> : <Fragment key={i}>{part}</Fragment>;
      })}
    </>
  );
}
