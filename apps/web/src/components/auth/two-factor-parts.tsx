"use client";

import { Copy, Download } from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import type { Dictionary } from "@/i18n/dictionaries";
import { codeOf } from "@/lib/api";
import { fill } from "@/lib/format";
import { useCopy } from "@/lib/use-copy";

export type TwoFactorText = Dictionary["auth"]["twoFactor"];

/** A base32 secret in groups of four, as it is typed into an app. */
export const groupSecret = (secret: string) => secret.match(/.{1,4}/g)?.join(" ") ?? secret;

/** What the API refused, in words; `fallback` for anything without a code of its own. */
export function twoFactorRefusal(t: TwoFactorText, err: unknown, fallback: string): string {
  const code = codeOf(err);
  const e = t.errors as Record<string, string>;
  return code && Object.hasOwn(e, code) ? e[code] : fallback;
}

/**
 * The secret to add to an authenticator app: as a QR code drawn here (the
 * otpauth address never leaves the browser), and as text for typing in.
 * Shown once: asking again makes a new one.
 */
export function SetupSecret({ t, uri, secret }: { t: TwoFactorText; uri: string; secret: string }) {
  const [copied, copy] = useCopy();
  return (
    <div className="flex flex-col gap-3">
      <ol className="flex list-decimal flex-col gap-1 ps-5 text-sm">
        <li>{t.setup.stepApp}</li>
        <li>{t.setup.stepScan}</li>
        <li>{t.setup.stepCode}</li>
      </ol>
      {/* Black on white whatever the screen is set to: a phone's camera needs the contrast. */}
      <QRCodeSVG value={uri} size={176} marginSize={2} title={t.setup.qrLabel} className="self-center rounded-md border border-line" />
      <div className="flex flex-col gap-1 text-sm">
        <span className="text-meta text-muted">{t.setup.manual}</span>
        <span className="flex flex-wrap items-center gap-2">
          <code dir="ltr" className="rounded-sm bg-sunken px-2 py-1 font-mono text-sm break-all">
            {groupSecret(secret)}
          </code>
          <Button variant="quiet" size="sm" onClick={() => void copy(secret)}>
            <Copy className="size-4" aria-hidden />
            {copied ? t.copied : t.copy}
          </Button>
        </span>
      </div>
    </div>
  );
}

/**
 * The ten recovery codes, shown once: copied or downloaded, then "I have
 * saved them" before going on. They are never shown again.
 */
export function RecoveryCodes({
  t,
  codes,
  appName,
  onDone,
  doneLabel,
}: {
  t: TwoFactorText;
  codes: string[];
  appName: string;
  onDone: () => void;
  doneLabel: string;
}) {
  const [copied, copy] = useCopy();
  const [saved, setSaved] = useState(false);
  const text = codes.join("\n");
  const download = () => {
    const url = URL.createObjectURL(new Blob([`${fill(t.recovery.fileHeading, { app: appName })}\n\n${text}\n`], { type: "text/plain" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = t.recovery.fileName;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm">{t.recovery.intro}</p>
      <ol dir="ltr" className="grid grid-cols-2 gap-x-4 gap-y-1 rounded-control border border-line bg-sunken p-3 font-mono text-sm">
        {codes.map((c) => (
          <li key={c}>{c}</li>
        ))}
      </ol>
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" size="sm" onClick={() => void copy(text)}>
          <Copy className="size-4" aria-hidden />
          {copied ? t.copied : t.recovery.copy}
        </Button>
        <Button variant="secondary" size="sm" onClick={download}>
          <Download className="size-4" aria-hidden />
          {t.recovery.download}
        </Button>
      </div>
      <label className="flex min-h-9 items-start gap-2 text-sm">
        <input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} className="mt-0.5 size-4 accent-accent" />
        {t.recovery.saved}
      </label>
      <Button onClick={onDone} disabled={!saved} className="h-10">
        {doneLabel}
      </Button>
    </div>
  );
}
