"use client";

import { ShieldAlert } from "lucide-react";
import { useContext } from "react";
import { SessionContext } from "@/components/shell/session";
import { useUiWords } from "./words";

/**
 * The words to put on a form where people type freely, for a client in the
 * information-security profile (industry profiles, decision 10): no card
 * numbers. Null for every other client, and outside the app.
 */
export function useCardNotice(): string | null {
  const session = useContext(SessionContext);
  const w = useUiWords();
  return session?.tenant.industryProfile === "infosec" && w ? w.cardNotice : null;
}

/** "Never enter card numbers…", where there is something to say. */
export function CardNotice({ text }: { text: string | null | undefined }) {
  if (!text) return null;
  return (
    <p className="flex items-start gap-2 rounded-control border border-warn/40 bg-warn-soft px-3 py-2 text-sm">
      <ShieldAlert className="mt-0.5 size-4 shrink-0 text-warn" aria-hidden />
      <span>{text}</span>
    </p>
  );
}
