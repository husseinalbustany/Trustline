"use client";

import { FileDown } from "lucide-react";
import { useLayoutEffect, useState } from "react";
import { useSession } from "@/components/shell/session";
import { Button } from "@/components/ui/button";
import { Field, inputClass } from "@/components/ui/field";
import { download } from "@/lib/api";
import { languageNameIn } from "@/lib/format";
import { useExplain, type TrainingText } from "./common";

/** CSV and PDF of a training file or an attendance sheet, in one of the client's languages. */
export function Downloads({ lang, t, path }: { lang: string; t: TrainingText; path: string }) {
  const session = useSession();
  const explain = useExplain(t);
  const name = languageNameIn(lang);
  const locales = session.tenant.locales;
  const [locale, setLocale] = useState(locales.includes(lang) ? lang : session.tenant.defaultLocale);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useLayoutEffect(() => () => setError(null), []);

  async function get(format: "csv" | "pdf") {
    setBusy(format);
    setError(null);
    try {
      await download(`${path}?${new URLSearchParams({ format, locale })}`);
    } catch (err) {
      setError(explain(err));
    }
    setBusy(null);
  }

  return (
    <div className="flex flex-col gap-1 print:hidden">
      <div className="flex flex-wrap items-end gap-2">
        {locales.length > 1 && (
          <div className="min-w-0 basis-48">
            <Field label={t.file.language}>
              <select value={locale} onChange={(e) => setLocale(e.target.value)} className={inputClass}>
                {locales.map((l) => (
                  <option key={l} value={l}>
                    {name(l)}
                  </option>
                ))}
              </select>
            </Field>
          </div>
        )}
        <Button variant="secondary" disabled={!!busy} onClick={() => void get("csv")} className="h-10">
          <FileDown className="size-4" aria-hidden />
          {busy === "csv" ? t.records.making : t.file.csv}
        </Button>
        <Button variant="secondary" disabled={!!busy} onClick={() => void get("pdf")} className="h-10">
          <FileDown className="size-4" aria-hidden />
          {busy === "pdf" ? t.records.making : t.file.pdf}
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
