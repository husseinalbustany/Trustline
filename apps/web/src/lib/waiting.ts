import type { NavItemKey } from "@/config/navigation";

/**
 * What waits on the signed-in person (`GET /me/waiting`): counts only. A
 * count of a module the client lacks is null.
 */
export type Waiting = {
  actions: { open: number; overdue: number; dueSoon: number; checksDue: number; checksOverdue: number };
  approvals: {
    total: number;
    documents: number | null;
    risks: number | null;
    investigations: number | null;
    committeeMinutes: number;
    reportPacks: number;
  };
  acknowledgements: number | null;
  training: { due: number; overdue: number } | null;
  investigations: { assigned: number; overdue: number } | null;
  suspended: boolean;
};

/** A menu item's count: how many, and whether any of them is late. */
export type NavCount = { count: number; urgent: boolean };

const sum = (...xs: (number | null | undefined)[]) => xs.reduce<number>((a, x) => a + (x ?? 0), 0);

/**
 * Each count beside the menu item that opens it, as the contract's table
 * says. Nothing for a zero: a badge is only drawn when something waits.
 */
export function navCounts(w: Waiting | null): Partial<Record<NavItemKey, NavCount>> {
  if (!w) return {};
  const out: Partial<Record<NavItemKey, NavCount>> = {};
  const put = (key: NavItemKey, count: number, urgent = false) => {
    if (count > 0) out[key] = { count, urgent };
  };
  put("actions", w.actions.open + w.actions.checksDue, w.actions.overdue > 0 || w.actions.checksOverdue > 0);
  put("policiesAwaiting", sum(w.approvals.documents, w.acknowledgements));
  put("risksMine", sum(w.approvals.risks));
  put("training", w.training?.due ?? 0, (w.training?.overdue ?? 0) > 0);
  put("investigations", sum(w.investigations?.assigned, w.approvals.investigations), (w.investigations?.overdue ?? 0) > 0);
  put("committees", w.approvals.committeeMinutes);
  put("reports", w.approvals.reportPacks);
  return out;
}

/** A closed section shows the sum of what waits in it. */
export function groupCount(items: { key: NavItemKey }[], counts: Partial<Record<NavItemKey, NavCount>>): NavCount | null {
  const mine = items.map((i) => counts[i.key]).filter((x): x is NavCount => !!x);
  if (mine.length === 0) return null;
  return { count: mine.reduce((a, x) => a + x.count, 0), urgent: mine.some((x) => x.urgent) };
}

