"use client";

import { ChevronDown } from "lucide-react";
import Link from "next/link";
import { useId, useState, type CSSProperties } from "react";
import { useSession } from "@/components/shell/session";
import { visibleSections } from "@/components/shell/sidebar";
import type { NavItemKey } from "@/config/navigation";
import type { Locale } from "@/i18n/config";
import type { Dictionary } from "@/i18n/dictionaries";
import { fill, numberFormat } from "@/lib/format";

/**
 * What Trustline does, in the order it is told: what went wrong and what is
 * done about it, then the documents, the people and the risks, then the rest.
 * Each is the menu item that opens it.
 */
const ORDER = [
  "incidents",
  "policies",
  "training",
  "investigations",
  "actions",
  "risks",
  "committees",
  "reports",
  "compliance",
  "providers",
  "inventory",
  "assistant",
] as const satisfies readonly NavItemKey[];

/** A phone names these many before "Show all", so that the ring is near. */
const FIRST = 6;

/**
 * The opening of the first screen (docs/specs/ring-and-line.md): what
 * Trustline is, in two sentences, then its features by name, each with what
 * it is for and a way in. The menu's own rule says which: only what the
 * client has and this person may open is named, in the sentences too.
 */
export function Features({ lang, t }: { lang: Locale; t: Dictionary["dashboard"]["about"] }) {
  const session = useSession();
  const [all, setAll] = useState(false);
  const list = useId();
  const open = visibleSections({ permissions: session.permissions, modules: session.tenant.modules }).flatMap((s) => s.items);
  const features = ORDER.flatMap((key) => {
    const item = open.find((x) => x.key === key);
    return item ? [{ key, href: item.href, icon: item.icon }] : [];
  });
  const has = (key: NavItemKey) => features.some((f) => f.key === key);
  const about = !has("incidents") ? t.other : has("investigations") && has("policies") && has("training") ? t.whole : t.reporting;
  // One more than the first few is shown at once: a button for one line saves nothing.
  const folds = features.length > FIRST + 1;
  const columns = Math.min(6, features.length > 6 ? Math.ceil(features.length / 2) : features.length);
  return (
    <section aria-label={t.title} data-look={session.tenant.look ?? "calm"} className="now-about print:hidden">
      <div className="now-say">
        <h1>{t.title}</h1>
        <p>{about}</p>
      </div>
      <ul id={list} aria-label={t.list} data-all={all || !folds || undefined} style={{ "--columns": columns, "--fewer": Math.min(4, columns) } as CSSProperties}>
        {features.map(({ key, href, icon: Icon }) => (
          <li key={key}>
            <Link href={`/${lang}${href}`} className="now-feature">
              <Icon aria-hidden />
              <b>{t.features[key].name}</b>
              <span>{t.features[key].text}</span>
            </Link>
          </li>
        ))}
      </ul>
      {folds && (
        <button type="button" aria-expanded={all} aria-controls={list} onClick={() => setAll(!all)} className="now-all">
          {all ? t.fewer : fill(t.more, { count: numberFormat(lang).format(features.length) })}
          <ChevronDown className={`size-4 ${all ? "rotate-180" : ""}`} aria-hidden />
        </button>
      )}
    </section>
  );
}
