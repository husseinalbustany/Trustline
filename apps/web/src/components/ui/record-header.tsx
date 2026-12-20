"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { pageWidth } from "@/components/shell/page-width";
import { usePhoneBar, useTrail, type Crumb } from "@/components/shell/trail";
import { useBarSpace } from "./bar-space";
import { Menu, type MenuItem } from "./menu";
import { useUiWords } from "./words";

/**
 * The head of a record (ui-refresh 5.5): reference and title; one status
 * pill and, where it applies, one severity or band pill; then up to four
 * key facts as label and value. Its actions: one primary, at most two
 * secondary, the rest in "More actions". When it scrolls away, a slim
 * version stays under the top bar; on a phone the actions sit in a bar at
 * the bottom.
 */
export function RecordHeader({
  reference,
  title,
  status,
  severity,
  tags,
  facts = [],
  primary,
  secondary,
  more = [],
  aside,
  trail = [],
}: {
  reference?: string;
  title: ReactNode;
  status?: ReactNode;
  severity?: ReactNode;
  /** Kinds, not states: shown as tags after the pills. */
  tags?: ReactNode;
  facts?: { label: string; value: ReactNode }[];
  primary?: ReactNode;
  secondary?: ReactNode;
  more?: MenuItem[];
  /** At the inline end of the title: print, edit. */
  aside?: ReactNode;
  /** What the record sits under, for the breadcrumb: a committee, before its meeting. */
  trail?: Crumb[];
}) {
  const w = useUiWords();
  const head = useRef<HTMLDivElement>(null);
  const [away, setAway] = useState(false);

  useEffect(() => {
    const el = head.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    // The latest of what it reports: after a long jump (focus moving from the foot of the page to its top) two
    // changes can arrive together, and the first of them is already out of date.
    const watch = new IntersectionObserver((entries) => setAway(!entries[entries.length - 1].isIntersecting), { rootMargin: "-56px 0px 0px 0px" });
    watch.observe(el);
    return () => watch.disconnect();
  }, []);

  const hasActions = !!(primary || secondary || more.length > 0);
  // The room its own bars take, so focus is never scrolled under them.
  const slim = useRef<HTMLDivElement>(null);
  const foot = useRef<HTMLDivElement>(null);
  useBarSpace(slim, "--bar-record-top", away);
  useBarSpace(foot, "--bar-record-bottom", hasActions);
  // The breadcrumb ends with the record's reference.
  useTrail(reference ? [...trail, { text: reference }] : trail);
  usePhoneBar(hasActions);
  // In the phone's bar at the foot of the screen, the menu opens upwards:
  // below, it would be under the bottom bar and out of reach.
  const actionsAt = (side: "bottom" | "top") => (
    <div className="flex flex-wrap items-center gap-2">
      {primary}
      {secondary}
      {more.length > 0 && w && <Menu label={w.moreActions} items={more} trigger={<>{w.moreActions}</>} side={side} align={side === "top" ? "start" : "end"} />}
    </div>
  );
  const actions = hasActions && actionsAt("bottom");

  return (
    <>
      <div ref={head} className="flex flex-col gap-3 border-b border-line pb-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <h1 className="min-w-0 text-title font-semibold ltr:tracking-tight">
            {/* The margin is set outside the reference, so it follows the
                page's direction, not the reference's. */}
            {/* The reference on its own line: beside a title written in the
                other direction, it would land in the middle of it. */}
            {reference && (
              <span className="mb-0.5 block text-sm font-medium whitespace-nowrap text-muted">
                <bdi dir="ltr">{reference}</bdi>
              </span>
            )}
            <bdi>{title}</bdi>
          </h1>
          {/* Never wider than the page: on a phone its buttons wrap among themselves (three of them in French are wider than the screen). */}
          {aside && <div className="flex max-w-full shrink-0 flex-wrap gap-2 print:hidden">{aside}</div>}
        </div>
        {(status || severity || tags) && (
          <div className="flex flex-wrap items-center gap-2">
            {status}
            {severity}
            {tags}
          </div>
        )}
        {facts.length > 0 && (
          <dl className="grid grid-cols-2 gap-x-6 gap-y-2 sm:grid-cols-4">
            {facts.slice(0, 4).map((f) => (
              <div key={f.label} className="min-w-0">
                <dt className="text-meta text-muted">{f.label}</dt>
                <dd className="truncate text-sm">{f.value}</dd>
              </div>
            ))}
          </dl>
        )}
        {actions && <div className="max-lg:hidden print:hidden">{actions}</div>}
      </div>
      {/* Scrolled away: what you are looking at, and its next step. */}
      {away && (
        <div ref={slim} data-bar="record-top" className="fixed inset-x-0 top-14 z-10 border-b border-line bg-panel/95 shadow-e1 backdrop-blur max-lg:hidden lg:start-64 print:hidden">
          <div className={`mx-auto flex h-12 ${pageWidth.calm} items-center gap-3 px-8`}>
            <p className="flex min-w-0 flex-1 items-baseline gap-2 text-sm font-medium">
              {/* Two boxes side by side, so neither runs into the other. */}
              {reference && (
                <span className="shrink-0 text-muted">
                  <bdi dir="ltr">{reference}</bdi>
                </span>
              )}
              <span className="min-w-0 truncate">
                <bdi>{title}</bdi>
              </span>
            </p>
            {status}
            {primary}
          </div>
        </div>
      )}
      {/* On a phone the actions sit at the bottom, above the bottom bar. */}
      {hasActions && (
        <div ref={foot} data-bar="record-bottom" className="fixed inset-x-0 bottom-[calc(3.5rem+env(safe-area-inset-bottom))] z-20 border-t border-line bg-panel px-4 py-2 shadow-e2 lg:hidden print:hidden">
          {actionsAt("top")}
        </div>
      )}
    </>
  );
}
