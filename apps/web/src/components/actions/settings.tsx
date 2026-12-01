"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useSession } from "@/components/shell/session";
import { Banner } from "@/components/ui/banner";
import { Button } from "@/components/ui/button";
import { Field, inputClass } from "@/components/ui/field";
import { PageHeader } from "@/components/ui/page-header";
import { Panel } from "@/components/ui/panel";
import { ErrorState, Skeleton } from "@/components/ui/states";
import { useToast } from "@/components/ui/toast";
import type { ActionsText } from "@/lib/actions";
import { api } from "@/lib/api";
import { isReviewer } from "@/lib/identity";
import { useExplain } from "./parts";

type Settings = { reminderDays: number; escalateAfterDays: number; checkRequiredWhenSerious: boolean; checkDueDays?: number; revision: number; mayChange: boolean };

/**
 * The actions' settings (docs/specs/actions.md): when the owner is
 * reminded, when the managers are told, and whether the effectiveness
 * check is required of serious sources. Changed only by whoever the API
 * says may (`mayChange`); read by anyone.
 */
export function ActionSettings({ t }: { t: ActionsText }) {
  const session = useSession();
  const toast = useToast();
  const explain = useExplain(t.errors);
  const s = t.settings;
  const [settings, setSettings] = useState<Settings | null>(null);
  const [failed, setFailed] = useState(false);
  const [round, setRound] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let current = true;
    api<Settings>("/actions/settings")
      .then((loaded) => {
        if (!current) return;
        setSettings(loaded);
        setFailed(false);
      })
      .catch(() => current && setFailed(true));
    return () => {
      current = false;
    };
  }, [round]);

  const mayChange = !!settings?.mayChange && !isReviewer(session);

  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!settings) return;
    const data = new FormData(e.currentTarget);
    setBusy(true);
    setError(null);
    try {
      setSettings(
        await api<Settings>("/actions/settings", {
          method: "PUT",
          body: {
            revision: settings.revision,
            reminderDays: Number(data.get("reminderDays")),
            escalateAfterDays: Number(data.get("escalateAfterDays")),
            checkRequiredWhenSerious: data.get("checkRequiredWhenSerious") === "on",
            ...(data.get("checkDueDays") ? { checkDueDays: Number(data.get("checkDueDays")) } : {}),
          },
        }),
      );
      toast(s.saved);
    } catch (err) {
      setError(explain(err));
      // Changed by someone else meanwhile: shown as it is now.
      setRound((r) => r + 1);
    }
    setBusy(false);
  }

  return (
    <>
      <PageHeader title={s.title} description={s.description} />
      {failed ? (
        <ErrorState onRetry={() => setRound((r) => r + 1)}>{s.loadError}</ErrorState>
      ) : !settings ? (
        <Skeleton label={t.loading} rows={3} />
      ) : (
        <>
          {!mayChange && (
            <Banner tone="info" className="mt-4">
              {s.readOnly}
            </Banner>
          )}
          <Panel className="mt-6 max-w-3xl">
            <form key={settings.revision} onSubmit={(e) => void save(e)} className="flex flex-col gap-5 p-4 lg:p-5">
              <Field label={s.reminderDays} help={s.reminderHelp}>
                <input type="number" name="reminderDays" required min={1} max={60} defaultValue={settings.reminderDays} disabled={!mayChange} dir="ltr" className={`${inputClass} max-w-32`} />
              </Field>
              <Field label={s.escalateAfterDays} help={s.escalateHelp}>
                <input type="number" name="escalateAfterDays" required min={1} max={90} defaultValue={settings.escalateAfterDays} disabled={!mayChange} dir="ltr" className={`${inputClass} max-w-32`} />
              </Field>
              {settings.checkDueDays !== undefined && (
                <Field label={s.checkDueDays} help={s.checkDueHelp}>
                  <input type="number" name="checkDueDays" required min={1} max={365} defaultValue={settings.checkDueDays} disabled={!mayChange} dir="ltr" className={`${inputClass} max-w-32`} />
                </Field>
              )}
              <div className="flex flex-col gap-1">
                <label className="flex min-h-11 items-start gap-3 text-sm font-medium">
                  <input type="checkbox" name="checkRequiredWhenSerious" defaultChecked={settings.checkRequiredWhenSerious} disabled={!mayChange} className="mt-0.5 size-4 shrink-0 accent-accent" />
                  {s.checkRequired}
                </label>
                <p className="text-meta text-muted">{s.checkRequiredHelp}</p>
              </div>
              {error && (
                <p role="alert" className="rounded-control border border-danger/40 bg-danger-soft px-3 py-2 text-sm text-danger">
                  {error}
                </p>
              )}
              {mayChange && (
                <div>
                  <Button type="submit" busy={busy}>
                    {busy ? t.saving : t.save}
                  </Button>
                </div>
              )}
            </form>
          </Panel>
        </>
      )}
    </>
  );
}
