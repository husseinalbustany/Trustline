"use client";

import { useToast } from "@/components/ui/toast";
import { ErrorState, Skeleton } from "@/components/ui/states";
import { useEffect, useLayoutEffect, useState, type FormEvent } from "react";
import { useSession } from "@/components/shell/session";
import { Button } from "@/components/ui/button";
import { Field, inputClass } from "@/components/ui/field";
import { PageHeader } from "@/components/ui/page-header";
import { EmptyState, Panel } from "@/components/ui/panel";
import { api } from "@/lib/api";
import { durationFormat, numberFormat } from "@/lib/format";
import { isReviewer } from "@/lib/identity";
import type { TrainingSettings } from "@/lib/training";
import { loadProblem, problemText, useExplain, type TrainingText } from "./common";

const fields = ["defaultDueDays", "renewBeforeDays", "escalateAfterDays", "complianceTarget"] as const;

/**
 * The module's settings, for the whole organization: how long people have,
 * when renewal is asked, when managers are told, and the compliance target.
 * Changed by whoever manages training everywhere; read by other managers.
 */
export function TrainingSettingsPage({ lang, t }: { lang: string; t: TrainingText }) {
  const session = useSession();
  const [settings, setSettings] = useState<TrainingSettings | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [said, setSaid] = useState<{ ok: boolean; text: string } | null>(null);
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const explain = useExplain(t);
  const s = t.settings;
  const reach = session.scope?.["training.manage"];
  const writes = reach === "all" && !isReviewer(session);
  const reads = !!reach || !!session.scope?.["training.view"];
  const numbers = numberFormat(lang);
  const days = (n: number) => durationFormat(lang)(n, "day");
  useLayoutEffect(() => () => setSaid(null), []);

  useEffect(() => {
    if (!reads) return;
    let current = true;
    api<TrainingSettings>("/training/settings")
      .then((next) => current && setSettings(next))
      .catch((err) => current && setFailed(loadProblem(err)));
    return () => {
      current = false;
    };
  }, [reads]);

  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!settings) return;
    const data = new FormData(e.currentTarget);
    const body: Record<string, number> = { revision: settings.revision };
    for (const f of fields) {
      const v = Number(data.get(f));
      if (v !== settings[f]) body[f] = v;
    }
    if (Object.keys(body).length === 1) {
      setSaid(null);
      toast(s.unchanged);
      return;
    }
    setBusy(true);
    setSaid(null);
    try {
      const next = await api<TrainingSettings>("/training/settings", { method: "PATCH", body });
      setSettings(next);
      setSaid(null);
      toast(t.saved);
    } catch (err) {
      setSaid({ ok: false, text: explain(err) });
    }
    setBusy(false);
  }

  const shown = (f: (typeof fields)[number], v: number) =>
    f === "complianceTarget" ? `${numbers.format(v)} %` : days(v);
  return (
    <>
      <PageHeader title={s.title} description={s.description} />
      <div className="mt-6 max-w-2xl">
        {said && (
          <p role={said.ok ? "status" : "alert"} className={`mb-4 text-sm ${said.ok ? "text-accent-text" : "text-danger"}`}>
            {said.text}
          </p>
        )}
        <Panel title={s.title}>
          {!reads ? (
            <EmptyState>{t.errors.missing_permission}</EmptyState>
          ) : failed ? (
            <ErrorState>{problemText(t, failed)}</ErrorState>
          ) : !settings ? (
            <Skeleton label={t.loading} />
          ) : writes ? (
            <form key={settings.revision} onSubmit={save} className="flex flex-col gap-4 p-4">
              {fields.map((f) => (
                <Field key={f} label={s[f]} help={s[`${f}Help`]}>
                  <input
                    name={f}
                    type="number"
                    required
                    min={1}
                    max={f === "complianceTarget" ? 100 : 365}
                    dir="ltr"
                    defaultValue={settings[f]}
                    className={`${inputClass} sm:max-w-40`}
                  />
                </Field>
              ))}
              <div>
                <Button type="submit" disabled={busy}>
                  {t.save}
                </Button>
              </div>
            </form>
          ) : (
            <div className="flex flex-col gap-3 p-4 text-sm">
              <p className="text-muted">{s.readOnly}</p>
              <dl className="flex flex-col gap-3">
                {fields.map((f) => (
                  <div key={f}>
                    <dt className="text-meta text-muted">{s[f]}</dt>
                    <dd>{shown(f, settings[f])}</dd>
                  </div>
                ))}
              </dl>
            </div>
          )}
        </Panel>
      </div>
    </>
  );
}
