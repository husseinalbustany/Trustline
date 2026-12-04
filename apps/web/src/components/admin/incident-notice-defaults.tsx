"use client";

import { Plus, X } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { inputClass } from "@/components/ui/field";
import { PageHeader } from "@/components/ui/page-header";
import { Panel } from "@/components/ui/panel";
import { EmptyState, ErrorState, Skeleton } from "@/components/ui/states";
import { useToast } from "@/components/ui/toast";
import { api, codeOf, statusOf } from "@/lib/api";
import { fill, numberFormat } from "@/lib/format";
import { SettingsTabs } from "./settings-tabs";
import type { AdminProps } from "./types";

const recipientTypes = ["card_brand", "acquirer", "customer_bank", "regulator", "data_protection_authority", "other"] as const;
type Row = { key: number; recipientType: (typeof recipientTypes)[number]; name: string; hours: number };
const MAX = 20;

/**
 * The organization's starting list of external notifications
 * (incident-notifications.md, decision 4): who must be told, and within how
 * many hours of the suspicion. It starts an infosec incident's log once it
 * turns Critical or Major; each entry there can still be marked not required.
 */
export function IncidentNoticeDefaults({ lang, t }: AdminProps) {
  const toast = useToast();
  const w = t.incidentNotices;
  const n = numberFormat(lang);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [starting, setStarting] = useState(false);
  const [problem, setProblem] = useState<"access" | "failed" | null>(null);
  const [round, setRound] = useState(0);
  const [busy, setBusy] = useState(false);
  const [said, say] = useState<string | null>(null);
  const [next, setNext] = useState(1000);

  useEffect(() => {
    let current = true;
    api<{ defaults: Omit<Row, "key">[]; starting: boolean }>("/settings/incident-notices").then(
      (r) => {
        if (!current) return;
        setRows(r.defaults.map((d, i) => ({ ...d, key: i })));
        setStarting(r.starting);
        setProblem(null);
      },
      (err) => current && setProblem(statusOf(err) === 403 || statusOf(err) === 404 ? "access" : "failed"),
    );
    return () => {
      current = false;
    };
  }, [round]);

  const header = (
    <>
      <PageHeader title={t.settings.title} description={t.settings.description} />
      <SettingsTabs lang={lang} t={t.settings.tabs} current="incidentNotices" />
    </>
  );
  if (problem === "access") {
    return (
      <>
        {header}
        <EmptyState>{w.noAccess}</EmptyState>
      </>
    );
  }
  if (problem) {
    return (
      <>
        {header}
        <ErrorState onRetry={() => setRound((r) => r + 1)}>{w.loadError}</ErrorState>
      </>
    );
  }
  if (!rows) {
    return (
      <>
        {header}
        <Skeleton label={w.loading} rows={4} />
      </>
    );
  }

  const change = (key: number, patch: Partial<Row>) => setRows(rows.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!rows) return;
    setBusy(true);
    say(null);
    try {
      await api("/settings/incident-notices", {
        method: "PUT",
        body: { defaults: rows.map(({ recipientType, name, hours }) => ({ recipientType, name: name.trim(), hours })) },
      });
      toast(w.saved);
      setStarting(false);
    } catch (err) {
      const code = codeOf(err);
      say(code === "card_number_detected" ? w.cardNumber : statusOf(err) === 400 ? w.invalid : w.error);
    }
    setBusy(false);
  }

  return (
    <>
      {header}
      <div className="mt-6 max-w-3xl">
        <Panel title={w.title}>
          <form onSubmit={(e) => void save(e)} className="flex flex-col gap-4 p-4 text-sm">
            <p className="text-muted">{w.intro}</p>
            {starting && <p className="rounded-control border border-line bg-sunken px-3 py-2">{w.starting}</p>}
            {rows.length === 0 ? (
              <p className="text-muted">{w.none}</p>
            ) : (
              <ul className="flex flex-col gap-3">
                {rows.map((r, i) => (
                  <li key={r.key} className="grid items-end gap-2 sm:grid-cols-[minmax(0,12rem)_minmax(0,1fr)_7rem_auto]">
                    <label className="flex flex-col gap-1 font-medium">
                      {w.recipientType}
                      <select value={r.recipientType} onChange={(e) => change(r.key, { recipientType: e.target.value as Row["recipientType"] })} className={inputClass}>
                        {recipientTypes.map((x) => (
                          <option key={x} value={x}>
                            {w.types[x]}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="flex flex-col gap-1 font-medium">
                      {w.name}
                      <input value={r.name} required maxLength={200} dir="auto" onChange={(e) => change(r.key, { name: e.target.value })} className={inputClass} />
                    </label>
                    <label className="flex flex-col gap-1 font-medium">
                      {w.hours}
                      <input type="number" value={r.hours} required min={0} max={8760} dir="ltr" onChange={(e) => change(r.key, { hours: Number(e.target.value) })} className={inputClass} />
                    </label>
                    <Button variant="quiet" size="sm" aria-label={fill(w.removeRow, { n: n.format(i + 1), name: r.name })} onClick={() => setRows(rows.filter((x) => x.key !== r.key))}>
                      <X className="size-4" aria-hidden />
                    </Button>
                  </li>
                ))}
              </ul>
            )}
            {rows.length < MAX ? (
              <div>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    setRows([...rows, { key: next, recipientType: "customer_bank", name: "", hours: 24 }]);
                    setNext((k) => k + 1);
                  }}
                >
                  <Plus className="size-4" aria-hidden />
                  {w.addRow}
                </Button>
              </div>
            ) : (
              <p className="text-meta text-muted">{fill(w.full, { max: n.format(MAX) })}</p>
            )}
            {said && (
              <p role="alert" className="text-danger">
                {said}
              </p>
            )}
            <div>
              <Button type="submit" busy={busy}>
                {busy ? w.saving : w.save}
              </Button>
            </div>
          </form>
        </Panel>
      </div>
    </>
  );
}
