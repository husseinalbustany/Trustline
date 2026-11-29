"use client";

import { FileDown } from "lucide-react";
import { useLayoutEffect, useState } from "react";
import { useSession } from "@/components/shell/session";
import { Button } from "@/components/ui/button";
import { Field, inputClass } from "@/components/ui/field";
import { download } from "@/lib/api";
import { fill, languageNameIn } from "@/lib/format";
import type { PoliciesProps } from "./types";
import { useExplain } from "./use-explain";

/**
 * "Download PDF" of one version, made by the server: in one language, or
 * two side by side with the language that applies first, when the
 * version has text in more than one. The page's own language and
 * direction go with it.
 */
export function PdfDownload({
  lang,
  t,
  documentId,
  versionId,
  languages,
  applies,
  shown,
}: PoliciesProps & {
  documentId: string;
  versionId: string;
  /** The languages the version has text in. */
  languages: string[];
  /** The language that applies, when one is named. */
  applies: string | null | undefined;
  /** The language shown on the page now. */
  shown: string | null;
}) {
  const session = useSession();
  const explain = useExplain(t, lang);
  const p = t.pdf;
  const name = languageNameIn(lang);
  const first = applies && languages.includes(applies) ? applies : (languages[0] ?? null);
  const start = shown && languages.includes(shown) ? shown : first;
  const [choice, setChoice] = useState<string>(start ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useLayoutEffect(() => () => setError(null), []);

  // One language each, then the pairs with the language that applies.
  const options = [
    ...languages.map((l) => ({ value: l, label: name(l) })),
    ...(first && languages.length > 1
      ? languages
          .filter((l) => l !== first)
          .map((l) => ({
            value: `${first},${l}`,
            label: fill(p.sideBySide, { first: name(first), second: name(l) }),
          }))
      : []),
  ];
  const picked = options.some((o) => o.value === choice) ? choice : (options[0]?.value ?? "");
  // The page in the reader's language when the client works in it.
  const locale = session.tenant.locales.includes(lang) ? lang : session.tenant.defaultLocale;

  async function make() {
    setBusy(true);
    setError(null);
    try {
      await download(
        `/policies/documents/${documentId}/versions/${versionId}/pdf?${new URLSearchParams({
          ...(picked ? { languages: picked } : {}),
          locale,
        })}`,
      );
    } catch (err) {
      setError(explain(err));
    }
    setBusy(false);
  }

  return (
    <div className="flex flex-col gap-1 print:hidden">
      <div className="flex flex-wrap items-end gap-2">
        {options.length > 1 && (
          <div className="min-w-0 basis-56">
            <Field label={p.language}>
              <select value={picked} onChange={(e) => setChoice(e.target.value)} className={inputClass}>
                {options.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </Field>
          </div>
        )}
        <Button variant="secondary" disabled={busy} onClick={() => void make()} className="h-10">
          <FileDown className="size-4" aria-hidden />
          {busy ? p.making : p.download}
        </Button>
      </div>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
