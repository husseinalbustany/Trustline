"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { pageWidth } from "@/components/shell/page-width";
import { LightHead, type RecordRing } from "@/components/now/light-head";
import { usePhoneBar, useTrail, type Crumb } from "@/components/shell/trail";
import { useBarSpace } from "./bar-space";
import { Menu, type MenuItem } from "./menu";
import { useUiWords } from "./words";

/**
 * The head of a record (ui-refresh 5.5): reference and title; one status
 * pill and, where it applies, one severity or band pill; then up to four
 * key facts as label and value. Its actions: one primary, at most two
 * secondary, the rest in "More actions". It stands in the light, beside a
 * ring where the record has something to close (ring-and-line.md). When it
 * scrolls away, a slim version stays under the top bar; on a phone the
 * actions sit in a bar at the bottom.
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
  ring,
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
  /** At the inline end of the actions: print, edit. */
  aside?: ReactNode;
  /** What the record sits under, for the breadcrumb: a committee, before its meeting. */
  trail?: Crumb[];
  /** How far the record has come, or how much of its time is left. */
  ring?: RecordRing | null;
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
      <div ref={head}>
        <LightHead ring={ring}>
          {/* A plain block, so that on a phone the words run round the ring. */}
          <div className="light-words">
            <h1 className="text-title font-semibold text-balance break-words lg:text-3xl lg:leading-tight ltr:tracking-tight">
              {/* The reference on its own line: beside a title written in the
                  other direction, it would land in the middle of it. */}
              {reference && (
                <span className="mb-1 block text-sm font-medium tracking-normal whitespace-nowrap text-muted">
                  <bdi dir="ltr">{reference}</bdi>
                </span>
              )}
              <bdi>{title}</bdi>
            </h1>
            {(status || severity || tags) && (
              <div className="light-solid mt-3 [&>*]:me-2 [&>*]:mb-1.5">
                {status}
                {severity}
                {tags}
              </div>
            )}
            {facts.length > 0 && (
              <dl className="light-facts grid grid-cols-2 gap-x-6 gap-y-3 pt-3 sm:grid-cols-4 lg:clear-none">
                {facts.slice(0, 4).map((f) => (
                  <div key={f.label} className="min-w-0">
                    <dt className="text-meta text-muted">{f.label}</dt>
                    <dd className="text-sm font-medium break-words">{f.value}</dd>
                  </div>
                ))}
              </dl>
            )}
            {/* Never wider than the page: on a phone its buttons wrap among themselves (three of them in French are wider than the screen). */}
            {(actions || aside) && (
              <div className="mt-5 flex flex-wrap items-center justify-between gap-3 empty:hidden print:hidden">
                {actions && <div className="max-lg:hidden">{actions}</div>}
                {aside && <div className="flex max-w-full flex-wrap gap-2">{aside}</div>}
              </div>
            )}
          </div>
        </LightHead>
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
