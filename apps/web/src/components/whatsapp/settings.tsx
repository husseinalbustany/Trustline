"use client";

import { useEffect, useState } from "react";
import { useSession } from "@/components/shell/session";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/panel";
import { Pill } from "@/components/ui/pill";
import { api } from "@/lib/api";
import type { WhatsAppSettings } from "@/lib/whatsapp";
import type { Dictionary } from "@/i18n/dictionaries";

type Text = Dictionary["whatsapp"]["settings"];

/**
 * The hospital's WhatsApp reporting (docs/specs/whatsapp-reporting.md): its
 * number, as Trustline connected it, and whether anonymous reports are
 * taken. For whoever manages settings for the whole organization.
 */
export function WhatsAppSettingsPanel({ t }: { t: Text }) {
  const session = useSession();
  const [settings, setSettings] = useState<WhatsAppSettings | null>(null);
  const [anonymous, setAnonymous] = useState(true);
  const [problem, setProblem] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const shown = session.tenant.modules.includes("incidents") && session.scope?.["settings.manage"] === "all";

  useEffect(() => {
    if (!shown) return;
    let current = true;
    api<WhatsAppSettings>("/settings/whatsapp").then(
      (x) => {
        if (!current) return;
        setSettings(x);
        setAnonymous(x.anonymousAllowed);
      },
      () => current && setProblem(true),
    );
    return () => {
      current = false;
    };
  }, [shown]);

  if (!shown) return null;

  async function save() {
    setBusy(true);
    setNotice(null);
    setProblem(false);
    try {
      const saved = await api<WhatsAppSettings>("/settings/whatsapp", { method: "PUT", body: { anonymousAllowed: anonymous } });
      setSettings(saved);
      setAnonymous(saved.anonymousAllowed);
      setNotice(t.saved);
    } catch {
      setProblem(true);
    }
    setBusy(false);
  }

  return (
    <Panel title={t.title}>
      <div className="flex flex-col items-start gap-3 p-4 text-sm">
        {!settings ? (
          problem ? (
            <p role="alert" className="text-danger">
              {t.error}
            </p>
          ) : null
        ) : !settings.connected ? (
          <p className="text-muted">{t.notConnected}</p>
        ) : (
          <>
            {settings.number && (
              <p>
                {t.number.split("{number}").map((part, index) => (
                  <span key={index}>
                    {index > 0 && (
                      <bdi dir="ltr" className="whitespace-nowrap">
                        {settings.number}
                      </bdi>
                    )}
                    {part}
                  </span>
                ))}
              </p>
            )}
            {!settings.active && <Pill tone="neutral">{t.off}</Pill>}
            {!settings.serverReady && <p className="text-warn">{t.serverNotReady}</p>}
            <label className="flex items-start gap-3">
              <input
                type="checkbox"
                checked={anonymous}
                onChange={(e) => setAnonymous(e.target.checked)}
                className="mt-0.5 size-4 shrink-0 accent-accent"
              />
              <span>
                <span className="block font-medium">{t.anonymous}</span>
                <span className="block text-muted">{t.anonymousHelp}</span>
              </span>
            </label>
            <Button size="sm" disabled={busy || anonymous === settings.anonymousAllowed} onClick={save}>
              {t.save}
            </Button>
            {notice && <p role="status">{notice}</p>}
            {problem && (
              <p role="alert" className="text-danger">
                {t.error}
              </p>
            )}
          </>
        )}
      </div>
    </Panel>
  );
}
