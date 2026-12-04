"use client";

import { Plus } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useSession } from "@/components/shell/session";
import { Banner } from "@/components/ui/banner";
import { Button } from "@/components/ui/button";
import { EmptyState, Panel } from "@/components/ui/panel";
import { ErrorState, Skeleton } from "@/components/ui/states";
import { actionPath, type ActionsText, type IncidentActions as Loaded } from "@/lib/actions";
import { api, codeOf, statusOf } from "@/lib/api";
import { dayFormat, fill } from "@/lib/format";
import { isReviewer } from "@/lib/identity";
import { pick, type Localized } from "@/lib/localized";
import { ActionFields, FormDialog, StatePill, actionInput, useExplain, usePeopleOptions, type Person } from "./parts";

/**
 * The actions an incident called for, on the incident's page
 * (docs/specs/actions.md, "Incidents"): the list, "Add an action" for
 * whoever the API says may, and the warning when only weak ones are open.
 * Served by the incidents module, so it works without the tracker. Drawn
 * only for someone who sees the incident in full.
 */
export function IncidentActions({
  lang,
  t,
  incidentId,
  revision,
  staff,
  onAdded,
  path,
  title,
}: {
  lang: string;
  t: ActionsText;
  incidentId: string;
  /** The incident's revision, sent with a new action. */
  revision: number;
  /** People the incident's page already lists, to name an owner. */
  staff: Person[];
  /** The incident changed with its new action: read it again. */
  onAdded: () => void;
  /** Another record's actions, served the same way (a control check's occurrence): its API path. */
  path?: string;
  title?: string;
}) {
  const at = path ?? `/incidents/${incidentId}/actions`;
  const session = useSession();
  const [data, setData] = useState<Loaded | null>(null);
  const [problem, setProblem] = useState<"hidden" | "failed" | null>(null);
  const [round, setRound] = useState(0);
  const [adding, setAdding] = useState(false);
  const explain = useExplain(t.errors);
  const day = dayFormat(lang);
  const inLang = (text: Localized | null | undefined) => pick(text, lang, session.tenant.defaultLocale);
  const people = usePeopleOptions(staff);

  useEffect(() => {
    let current = true;
    api<Loaded>(at)
      .then((next) => {
        if (!current) return;
        setData(next);
        setProblem(null);
      })
      // Not a reader of the incident in full: there is nothing to show.
      .catch((err) => current && setProblem(statusOf(err) === 404 || statusOf(err) === 403 ? "hidden" : "failed"));
    return () => {
      current = false;
    };
  }, [at, round]);

  if (problem === "hidden") return null;
  const mayAdd = !!data?.mayAdd && !isReviewer(session);

  return (
    <Panel
      title={title ?? t.panel.title}
      actions={
        mayAdd && (
          <Button variant="secondary" size="sm" onClick={() => setAdding(true)}>
            <Plus className="size-4" aria-hidden />
            {t.panel.add}
          </Button>
        )
      }
    >
      {problem === "failed" ? (
        <ErrorState onRetry={() => setRound((r) => r + 1)}>{t.panel.loadError}</ErrorState>
      ) : !data ? (
        <Skeleton label={t.loading} rows={2} />
      ) : (
        <>
          {data.allWeaker && (
            <Banner tone="warn" title={t.allWeakerTitle} className="m-4">
              <p>{t.allWeaker}</p>
            </Banner>
          )}
          {data.items.length === 0 ? (
            <EmptyState>{t.panel.empty}</EmptyState>
          ) : (
            <ul>
              {data.items.map((a) => (
                <li key={a.id} className="flex flex-col gap-1 border-b border-line px-4 py-3 last:border-b-0 lg:px-5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Link href={actionPath(lang, a.id)} className="font-medium text-accent-text hover:underline">
                      <bdi dir="ltr">{a.reference}</bdi>
                    </Link>
                    <StatePill t={t} action={a} />
                  </div>
                  <p className="text-sm break-words">
                    <bdi>{inLang(a.title)}</bdi>
                  </p>
                  <p className="flex flex-wrap gap-x-3 text-meta text-muted">
                    <span>{fill(t.panel.ownerDue, { name: inLang(data.people[a.ownerId]) || t.someone, date: day(a.dueOn) ?? "" })}</span>
                    <span>{t.strengthShort[a.strength]}</span>
                  </p>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      <FormDialog
        open={adding}
        onClose={() => setAdding(false)}
        title={t.panel.add}
        confirm={t.create}
        busyLabel={t.saving}
        wide
        explain={explain}
        done={t.done.created}
        onSubmit={async (form) => {
          const again = () => {
            setRound((r) => r + 1);
            onAdded();
          };
          try {
            // No unit: the department handling the incident, else where it happened.
            await api(at, { method: "POST", body: { revision, ...actionInput(form) } });
            again();
          } catch (err) {
            // The incident moved on meanwhile: read it again, so the next try can pass.
            if (codeOf(err) === "stale_incident" || codeOf(err) === "incident_closed") again();
            throw err;
          }
        }}
      >
        <ActionFields t={t} lang={lang} people={people} />
      </FormDialog>
    </Panel>
  );
}
