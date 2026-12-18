"use client";

import { useEffect, useState, type ReactNode } from "react";
import { useSession } from "@/components/shell/session";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Panel } from "@/components/ui/panel";
import { Pill } from "@/components/ui/pill";
import { api } from "@/lib/api";
import { dateTimeFormat, fill } from "@/lib/format";
import type { LinkCode, MyWhatsApp } from "@/lib/whatsapp";
import type { Dictionary } from "@/i18n/dictionaries";

type Text = Dictionary["whatsapp"]["mine"];

/** A number shown whole and left to right, inside text of either direction. */
const PhoneNumber = ({ value }: { value: string }) => (
  <bdi dir="ltr" className="whitespace-nowrap">
    {value}
  </bdi>
);

/** Splits a sentence at `{name}` and puts `node` there. */
function withNode(text: string, name: string, node: ReactNode) {
  return text.split(`{${name}}`).map((part, index) => (
    <span key={index}>
      {index > 0 && node}
      {part}
    </span>
  ));
}

/**
 * One's own WhatsApp number (docs/specs/whatsapp-reporting.md, "Linking"):
 * whether it is linked, a one-time code to link it, and unlinking. Shown
 * only where the client has the incidents module.
 */
export function MyWhatsAppNumber({ lang, t }: { lang: string; t: Text }) {
  const session = useSession();
  const [mine, setMine] = useState<MyWhatsApp | null>(null);
  const [problem, setProblem] = useState(false);
  const [round, setRound] = useState(0);
  const [code, setCode] = useState<LinkCode | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const shown = session.tenant.modules.includes("incidents");
  const clock = dateTimeFormat(lang, session.tenant.timeZone, { timeStyle: "short" });

  useEffect(() => {
    if (!shown) return;
    let current = true;
    api<MyWhatsApp>("/me/whatsapp").then(
      (x) => {
        if (!current) return;
        setMine(x);
        setProblem(false);
      },
      () => current && setProblem(true),
    );
    return () => {
      current = false;
    };
  }, [round, shown]);

  if (!shown) return null;

  async function act(run: () => Promise<void>) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await run();
    } catch {
      setError(t.error);
    }
    setBusy(false);
  }

  const getCode = () =>
    act(async () => {
      setCode(await api<LinkCode>("/me/whatsapp/link-code", { method: "POST" }));
    });
  const unlink = () =>
    act(async () => {
      await api("/me/whatsapp", { method: "DELETE" });
      setNotice(t.unlinked);
      setRound((r) => r + 1);
    });
  const done = () => {
    setCode(null);
    setRound((r) => r + 1);
  };

  return (
    <Panel title={t.title}>
      <div className="flex flex-col items-start gap-3 p-4 text-sm">
        {problem ? (
          <p role="alert" className="text-danger">
            {t.error}
          </p>
        ) : !mine ? (
          <p role="status" className="text-muted">
            {t.loading}
          </p>
        ) : !mine.available ? (
          <p className="text-muted">{t.notAvailable}</p>
        ) : (
          <>
            <p className="text-muted">{t.intro}</p>
            {mine.number && <p>{withNode(t.number, "number", <PhoneNumber value={mine.number} />)}</p>}
            {mine.linked ? (
              <>
                <Pill tone="good">{fill(t.linked, { last4: mine.linked.last4 })}</Pill>
                <Button variant="secondary" disabled={busy} onClick={unlink}>
                  {t.unlink}
                </Button>
              </>
            ) : (
              <Button aria-haspopup="dialog" disabled={busy} onClick={getCode}>
                {t.link}
              </Button>
            )}
            <p className="text-muted">{t.privacy}</p>
          </>
        )}
        {notice && <p role="status">{notice}</p>}
        {error && (
          <p role="alert" className="text-danger">
            {error}
          </p>
        )}
      </div>

      <Dialog open={!!code} onClose={done} title={t.codeTitle}>
        {code && (
          <div className="flex flex-col gap-3 text-sm">
            <p>
              {withNode(
                fill(t.codeSteps, { time: clock.format(new Date(code.expiresAt)) }),
                "number",
                <PhoneNumber value={code.number} />,
              )}
            </p>
            <p dir="ltr" className="rounded-control border border-line bg-panel px-3 py-2 text-center font-mono text-lg tracking-widest select-all">
              LINK {code.code}
            </p>
            <p className="text-muted">{t.codeHelp}</p>
            <p className="text-muted">{t.privacy}</p>
            <div>
              <Button onClick={done}>{t.done}</Button>
            </div>
          </div>
        )}
      </Dialog>
    </Panel>
  );
}
