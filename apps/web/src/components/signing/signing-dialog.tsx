"use client";

import { useState, type ReactNode } from "react";
import { Dialog } from "@/components/ui/dialog";
import { useToast } from "@/components/ui/toast";
import { useUiWords } from "@/components/ui/words";
import { SignaturePrompt, type SignatureWords } from "./signature-prompt";

/**
 * One way to sign, on every screen that asks for a signature (ui-refresh
 * 5.9): a modal over the page, in this order: the act as the title, who
 * signs, what is signed (reference, version, a short fingerprint), what
 * the signature means, the comment if any, then the password or PIN.
 * Everything the prompt does with the secret is unchanged: it is never
 * held in state, and it is cleared on every answer.
 */
export function SigningDialog({
  open,
  onClose,
  title,
  signer,
  subject,
  meaning,
  confirm,
  words,
  submit,
  explainError,
  comment,
  done,
  children,
}: {
  open: boolean;
  onClose: () => void;
  /** The act: "Sign and issue this pack". */
  title: string;
  /** The signer's name. */
  signer: string;
  /** What is signed. */
  subject?: { reference?: string; version?: string; fingerprint?: string | null };
  /** What the signature means: the screen's present intro sentence. */
  meaning: ReactNode;
  confirm: string;
  words: SignatureWords;
  submit: (password: string, comment: string) => Promise<void>;
  explainError: (err: unknown) => string;
  comment?: { label: string; help?: string; required?: boolean };
  /** Said in a toast once signed. */
  done?: string;
  /** Before the password: a box to tick, a choice. */
  children?: ReactNode;
}) {
  const w = useUiWords();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const short = (f: string) => (f.length > 20 ? `${f.slice(0, 8)}…${f.slice(-8)}` : f);
  return (
    <Dialog open={open} onClose={onClose} title={title} locked={busy}>
      <div className="flex flex-col gap-4 text-sm">
        {w && (
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5">
            <dt className="text-muted">{w.signingAs}</dt>
            <dd className="font-medium">{signer}</dd>
            {subject?.reference && (
              <>
                <dt className="text-muted">{w.signing}</dt>
                <dd>
                  <bdi dir="ltr">{subject.reference}</bdi>
                  {subject.version && <> · {subject.version}</>}
                </dd>
              </>
            )}
            {subject?.fingerprint && (
              <>
                <dt className="text-muted">{w.fingerprint}</dt>
                <dd>
                  <bdi dir="ltr" className="font-mono text-meta">
                    {short(subject.fingerprint)}
                  </bdi>
                </dd>
              </>
            )}
          </dl>
        )}
        {open && (
          <SignaturePrompt
            bare
            words={words}
            intro={meaning}
            confirm={confirm}
            explainError={explainError}
            comment={comment}
            onCancel={onClose}
            submit={async (password, note) => {
              setBusy(true);
              try {
                await submit(password, note);
                onClose();
                if (done) toast(done);
              } finally {
                setBusy(false);
              }
            }}
          >
            {children}
          </SignaturePrompt>
        )}
      </div>
    </Dialog>
  );
}
