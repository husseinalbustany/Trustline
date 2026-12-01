"use client";

import { useUiWords } from "./words";

/** "(optional)" after a label: most fields are required, so the few are marked. */
export function OptionalMark() {
  const w = useUiWords();
  return w ? <span className="font-normal text-muted"> {w.optional}</span> : null;
}
