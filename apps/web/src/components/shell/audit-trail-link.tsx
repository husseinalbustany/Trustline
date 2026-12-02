"use client";

import { History } from "lucide-react";
import { useParams } from "next/navigation";
import { useSession } from "@/components/shell/session";
import { ButtonLink } from "@/components/ui/button-link";
import { useUiWords } from "@/components/ui/words";
import { auditPathForReference } from "@/lib/audit";

/**
 * "Audit trail" on a record's page, opening the trail filtered to that
 * record by its reference (quality review 8, should-fix 3). Only for those
 * who may read the whole trail.
 */
export function AuditTrailLink({ reference }: { reference: string }) {
  const session = useSession();
  const w = useUiWords();
  const { lang } = useParams<{ lang: string }>();
  if (session.scope?.["audit.view"] !== "all" || !w) return null;
  return (
    <ButtonLink variant="secondary" href={auditPathForReference(lang, reference)}>
      <History className="size-4" aria-hidden />
      {w.auditTrail}
    </ButtonLink>
  );
}
