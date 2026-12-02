"use client";

import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useSession } from "@/components/shell/session";
import { Button } from "@/components/ui/button";
import { Field, inputClass } from "@/components/ui/field";
import { codeOf } from "@/lib/api";
import { afterSigningRefusal } from "@/lib/signing";
import { pick } from "@/lib/localized";
import { Dialog } from "@/components/ui/dialog";
import { useUiWords } from "@/components/ui/words";
import type { ComponentProps } from "react";

/** The words of a signature, in the reader's language. */
export type SignatureWords = {
  password: string;
  passwordHelp: string;
  pin: string;
  pinHelp: string;
  pinNeeded: string;
  setPin: string;
  signing: string;
  wrongPassword: string;
  wrongPin: string;
  passwordLocked: string;
  pinPaused: string;
  pinLocked: string;
  cancel: string;
};

const textareaClass =
  "w-full rounded-control border border-line-strong bg-panel px-3 py-2 text-sm font-normal";

/**
 * A signature: the person types their password again, and it goes with the
 * one request that needs it. The password lives only in the input: it is
 * never kept in state, never put in the address (the form posts, and only
 * by script), and the input is emptied as soon as the answer comes, right
 * or wrong, and whenever the page is hidden.
 */
function PromptForm({
  words: w,
  intro,
  confirm,
  submit,
  onCancel,
  comment,
  children,
  explainError,
  bare = false,
}: {
  /** Inside a SigningDialog: no panel of its own. */
  bare?: boolean;
  words: SignatureWords;
  /** What is being signed, in a sentence. */
  intro: ReactNode;
  /** The words on the button: what happens. */
  confirm: string;
  /** Sends the request; throws what the API answered when refused. */
  submit: (password: string, comment: string) => Promise<void>;
  /** What to say for a refusal that is not about the password. */
  explainError: (err: unknown) => string;
  onCancel?: () => void;
  /** A comment that goes with the signature, its label, and whether it must be written. */
  comment?: { label: string; help?: string; required?: boolean };
  /** Shown above the password: a box to tick, for instance. */
  children?: ReactNode;
}) {
  const form = useRef<HTMLFormElement>(null);
  const session = useSession();
  const { lang } = useParams<{ lang: string }>();
  // Someone with no password signs with a PIN, once they have set one.
  const pin = session.signingMethod === "pin" || session.signingMethod === "none";
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const errorId = useId();
  const [needsPin, setNeedsPin] = useState(session.signingMethod === "none");
  // Locked after too many wrong PINs, until an administrator resets it.
  const [locked, setLocked] = useState(false);

  // Hidden pages stay mounted: nothing typed, and no refusal, waits there.
  useLayoutEffect(() => {
    const kept = form.current;
    return () => {
      kept?.reset();
      setError(null);
    };
  }, []);

  async function send(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const el = e.currentTarget;
    const data = new FormData(el);
    const password = String(data.get("password") ?? "");
    const note = String(data.get("comment") ?? "");
    setBusy(true);
    setError(null);
    let said: string | null = null;
    let refusal: Awaited<ReturnType<typeof afterSigningRefusal>> = null;
    try {
      await submit(password, note);
    } catch (err) {
      const code = codeOf(err);
      if (code === "signing_pin_required") setNeedsPin(true);
      refusal = await afterSigningRefusal(err, lang);
      said =
        code === "wrong_password"
          ? pin
            ? w.wrongPin
            : w.wrongPassword
          : code === "password_locked"
            ? pin
              ? w.pinPaused
              : w.passwordLocked
            : explainError(err);
    }
    // Emptied whatever the answer: a password is typed for one request.
    const input = el.elements.namedItem("password");
    if (input instanceof HTMLInputElement) input.value = "";
    // Signed out: on the way to the sign-in page, which says why.
    if (refusal === "gone") return el.reset();
    if (refusal === "locked") setLocked(true);
    if (!said) el.reset();
    setError(said);
    setBusy(false);
  }

  return (
    <form
      ref={form}
      method="post"
      onSubmit={send}
      className={bare ? "flex flex-col gap-4" : "flex flex-col gap-3 rounded-panel border border-line bg-sunken p-4"}
    >
      <div className="text-sm">{intro}</div>
      {children}
      {comment && (
        <Field label={comment.label} help={comment.help}>
          <textarea
            name="comment"
            required={comment.required}
            rows={2}
            maxLength={1000}
            dir="auto"
            className={textareaClass}
          />
        </Field>
      )}
      {/* No signing PIN yet: say where to set it. */}
      {needsPin && (
        <p className="rounded-md border border-warn bg-warn-soft px-3 py-2 text-sm">
          {w.pinNeeded}{" "}
          <Link
            href={`/${lang}/notifications/preferences#signing-pin`}
            className="font-medium text-accent-text hover:underline"
          >
            {w.setPin}
          </Link>
        </p>
      )}
      {/* A refusal is said above the field it is about, and is that field's description (ui-refresh 5.9). */}
      {error && !locked && (
        <p role="alert" id={errorId} className="rounded-control border border-danger/40 bg-danger-soft px-3 py-2 text-sm text-danger">
          {error}
        </p>
      )}
      {locked ? (
        <p role="alert" className="rounded-md border border-danger bg-danger-soft px-3 py-2 text-sm">
          {w.pinLocked}
        </p>
      ) : (
      <Field
        label={pin ? w.pin : w.password}
        help={pin ? w.pinHelp : w.passwordHelp}
        invalid={!!error}
        describedBy={error ? errorId : undefined}
      >
        <input
          name="password"
          type="password"
          required
          autoComplete={pin ? "off" : "current-password"}
          inputMode={pin ? "numeric" : undefined}
          maxLength={1024}
          dir="ltr"
          className={inputClass}
        />
      </Field>
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={busy || locked}>
          {busy ? w.signing : confirm}
        </Button>
        {onCancel && (
          <Button variant="secondary" onClick={onCancel} disabled={busy}>
            {w.cancel}
          </Button>
        )}
      </div>
    </form>
  );
}

/**
 * A signature. Where it can be cancelled it opens over the page (ui-refresh
 * 5.9): the act as the title, who signs, what the signature means, then
 * the password or PIN, the same on every screen. Where it cannot (the
 * check-in page, which is nothing else), it stays in the page. Everything
 * done with the secret is in the form inside, unchanged.
 */
export function SignaturePrompt(props: ComponentProps<typeof PromptForm>) {
  const w = useUiWords();
  const session = useSession();
  const { lang } = useParams<{ lang: string }>();
  const { onCancel, bare } = props;
  if (!onCancel || bare || !w) return <PromptForm {...props} />;
  return (
    <Dialog open onClose={onCancel} title={props.confirm}>
      <div className="flex flex-col gap-4">
        <p className="text-sm">
          <span className="text-muted">{w.signingAs}</span>{" "}
          <span className="font-medium">{pick(session.user.name, lang, session.tenant.defaultLocale)}</span>
        </p>
        <PromptForm {...props} bare />
      </div>
    </Dialog>
  );
}
