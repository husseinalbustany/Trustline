"use client";

import { useSession } from "@/components/shell/session";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/dialog";
import { Panel } from "@/components/ui/panel";
import { useToast } from "@/components/ui/toast";
import type { Dictionary } from "@/i18n/dictionaries";
import { api, codeOf, statusOf } from "@/lib/api";
import { useState } from "react";

/**
 * Resets someone else's two-factor sign-in (two-factor contract,
 * "Administrators"): their authenticator and recovery codes go, and every
 * session of theirs ends. A reason is required, kept with their record.
 */
export function TwoFactorReset({ lang, t, userId }: { lang: string; t: Dictionary["admin"]["twoFactor"]; userId: string }) {
  const session = useSession();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  // The reason in the reader's language when the client uses it, else in its own.
  const noteLang = session.tenant.locales.includes(lang) ? lang : session.tenant.defaultLocale;
  const explain = (err: unknown) => {
    const code = codeOf(err);
    const e = t.errors as Record<string, string>;
    if (code && Object.hasOwn(e, code)) return e[code];
    return statusOf(err) === 404 ? t.errors.notFound : statusOf(err) === 403 ? t.errors.missing_permission : t.errors.generic;
  };
  return (
    <Panel title={t.title}>
      <div className="flex flex-col items-start gap-3 p-4">
        <p className="text-sm text-muted">{t.help}</p>
        <Button variant="secondary" aria-haspopup="dialog" onClick={() => setOpen(true)}>
          {t.reset}
        </Button>
      </div>
      <ConfirmDialog
        open={open}
        onClose={() => setOpen(false)}
        title={t.confirmTitle}
        confirm={t.reset}
        busyLabel={t.resetting}
        danger
        reason={{ label: t.reason, help: t.reasonHelp }}
        explain={explain}
        onConfirm={async (reason) => {
          await api(`/users/${userId}/two-factor/reset`, { method: "POST", body: { reason: { [noteLang]: reason } } });
          toast(t.done);
        }}
      >
        {t.confirmBody}
      </ConfirmDialog>
    </Panel>
  );
}
