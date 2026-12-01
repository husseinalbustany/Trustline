"use client";

import { useSubscriptionRefusal } from "@/components/shell/subscription";
import { Pill } from "@/components/ui/pill";
import type { Dictionary } from "@/i18n/dictionaries";
import { codeOf, statusOf } from "@/lib/api";
import type { AssignmentState } from "@/lib/training";

export type TrainingText = Dictionary["training"];

/** A refusal of the training routes, in words: the subscription's first. */
export function useExplain(t: TrainingText) {
  const refusal = useSubscriptionRefusal();
  return (err: unknown) => {
    const said = refusal(err);
    if (said) return said;
    const code = codeOf(err);
    const e = t.errors as Record<string, string>;
    if (code && Object.hasOwn(e, code)) return e[code];
    const status = statusOf(err);
    if (status === 404) return e.notFound;
    if (status === 403) return e.missing_permission;
    return status === 400 ? e.invalid : e.generic;
  };
}

const stateTone = { due: "warn", overdue: "danger", expired: "danger", completed: "good", withdrawn: "neutral" } as const;

export function StatePill({ t, state }: { t: TrainingText; state: AssignmentState }) {
  return <Pill tone={stateTone[state] ?? "neutral"}>{t.state[state] ?? state}</Pill>;
}

/** Why a list could not be read: a refusal, or anything else. */
export const loadProblem = (err: unknown) => (statusOf(err) === 403 ? "denied" : "error");

/** The words for it: a refusal says so, anything else asks for a reload. */
export const problemText = (t: TrainingText, why: string) => (why === "denied" ? t.errors.missing_permission : t.loadError);
