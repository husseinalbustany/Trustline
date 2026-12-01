import { Pill } from "@/components/ui/pill";
import {
  harmTone,
  statusToneOf,
  wordFor,
  type HarmLevel,
  type IncidentStatus,
} from "@/lib/incidents";
import type { IncidentsText } from "./types";

/**
 * Status, harm level and the sentinel mark, always in words. Severe harm, a
 * death and a sentinel event are solid and carry a warning sign, so they
 * stand out from everything else in a list.
 */
export function IncidentPills({
  t,
  status,
  harmLevel,
  isSentinel,
}: {
  t: IncidentsText;
  status: IncidentStatus;
  harmLevel: HarmLevel;
  isSentinel: boolean;
}) {
  const tone = harmTone[harmLevel];
  return (
    <span className="flex flex-wrap items-center gap-1.5">
      <Pill tone={statusToneOf(status)}>
        {wordFor(t.status, status, t.statusOther)}
      </Pill>
      <Pill tone={tone}>
        {t.harm[harmLevel]}
      </Pill>
      {isSentinel && (
        <Pill tone="critical">
          {t.sentinel}
        </Pill>
      )}
    </span>
  );
}
