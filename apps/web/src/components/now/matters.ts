import { liveDeadline, type IncidentListItem } from "@/lib/incidents";
import { momentFrom } from "@/lib/format";
import { can } from "@/components/shell/session";
import type { Session } from "@/lib/identity";

/** Late first of all; then what only the reader can move on; then what is in someone's hands. */
export type Tone = "late" | "mine" | "moving";
/** What the reader is asked to do with it. */
export type Ask = "triage" | "sign" | "handle";

export type Matter = {
  id: string;
  item: IncidentListItem;
  /** Null when it does not wait for the reader. */
  ask: Ask | null;
  tone: Tone;
  born: Date;
  /** Null for someone who sees it only as its reporter: they are sent no deadline. */
  due: { at: Date; kind: "triage" | "closure"; late: boolean } | null;
};

/** What the reader may do about it. The API checks again when they do it. */
function askOf(item: IncidentListItem, session: Session): Ask | null {
  if (item.access !== "full") return null;
  if (item.status === "new") return can(session, "incidents.triage") ? "triage" : null;
  if (item.status === "awaiting_sign_off") return can(session, "incidents.sign_off") ? "sign" : null;
  return item.assignedToMe ? "handle" : null;
}

export function mattersOf(items: IncidentListItem[], session: Session, now: Date): Matter[] {
  return items
    .map((item): Matter => {
      const live = liveDeadline(item, now);
      const ask = askOf(item, session);
      return {
        id: item.id,
        item,
        ask,
        tone: live?.late ? "late" : ask ? "mine" : "moving",
        born: momentFrom(item.reportedAt) ?? now,
        due: live && { at: live.due, kind: live.kind, late: live.late },
      };
    })
    // The nearest deadline first; what has none comes last.
    .sort((a, b) => (a.due?.at.getTime() ?? Infinity) - (b.due?.at.getTime() ?? Infinity) || a.born.getTime() - b.born.getTime());
}
