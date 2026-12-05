"use client";

import { Download, Paperclip, Upload } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { useSession } from "@/components/shell/session";
import { Button } from "@/components/ui/button";
import { CardNotice } from "@/components/ui/card-notice";
import { ConfirmDialog, Dialog } from "@/components/ui/dialog";
import { Panel } from "@/components/ui/panel";
import { Pill } from "@/components/ui/pill";
import { useToast } from "@/components/ui/toast";
import { useUiWords } from "@/components/ui/words";
import type { Dictionary } from "@/i18n/dictionaries";
import {
  api,
  codeOf,
  detailsOf,
  download,
  retryAfterOf,
  statusOf,
  uploadFile,
} from "@/lib/api";
import {
  ACCEPTED,
  MAX_FILE_BYTES,
  type Attachment,
  type AttachmentList,
  type AttachmentPurpose,
  type AttachmentRecordType,
  type ScanStatus,
} from "@/lib/attachments";
import { dateTimeFormat, fill, numberFormat } from "@/lib/format";
import { useCopy } from "@/lib/use-copy";
import { pick, type Localized } from "@/lib/localized";

export type AttachmentsText = Dictionary["ui"]["attachments"];

const scanTone: Record<
  ScanStatus,
  "neutral" | "info" | "good" | "danger" | "warn"
> = {
  not_scanned: "neutral",
  pending: "info",
  clean: "good",
  infected: "danger",
  scan_failed: "warn",
};

/**
 * The files attached to one record as evidence (docs/specs/attachments.md):
 * listed newest first, downloaded (never shown in the page), added by those
 * the record allows, removed with a reason while it is open. Nothing is
 * drawn for a reader the API does not answer (404): the record's own rules
 * decide.
 */
export function AttachmentsPanel({
  lang,
  recordType,
  recordId,
  purpose = "evidence",
  title,
  bare = false,
  readOnly = false,
  onChanged,
}: {
  lang: string;
  recordType: AttachmentRecordType;
  recordId: string;
  /** The purpose new files are added for. */
  purpose?: AttachmentPurpose;
  title?: string;
  /**
   * Within a row of a list (a review's): no panel of its own, and nothing
   * at all when it has no file and none may be added.
   */
  bare?: boolean;
  /** Listed only, nothing added or removed here: in a dialog that signs over these very files. */
  readOnly?: boolean;
  /** A file added or removed: the record's timeline may say so. */
  onChanged?: () => void;
}) {
  const session = useSession();
  const toast = useToast();
  // The words of a shared part, given once by the app's frame.
  const ui = useUiWords();
  const t = ui?.attachments as AttachmentsText;
  const inLang = (x: Localized | null | undefined) =>
    pick(x, lang, session.tenant.defaultLocale);
  const n = numberFormat(lang);
  const when = dateTimeFormat(lang, session.tenant.timeZone, {
    dateStyle: "medium",
    timeStyle: "short",
  });
  const [list, setList] = useState<{
    key: string;
    data: AttachmentList;
  } | null>(null);
  const [failed, setFailed] = useState<{ key: string; hidden: boolean } | null>(
    null,
  );
  const [round, setRound] = useState(0);
  const [busy, setBusy] = useState(false);
  const [said, say] = useState<{ ok: boolean; text: string } | null>(null);
  const [removing, setRemoving] = useState<Attachment | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const hintId = useId();
  // In a row (bare): what may be attached is said in a small dialog, not in the row.
  const [asking, setAsking] = useState(false);
  const key = `${recordType}:${recordId}:${round}`;
  const infosec = session.tenant.industryProfile === "infosec";
  const [copied, copy] = useCopy();
  const [copiedId, setCopiedId] = useState<string | null>(null);

  useEffect(() => {
    let current = true;
    api<AttachmentList>(
      `/attachments?${new URLSearchParams({ recordType, recordId })}`,
    ).then(
      (data) => current && setList({ key, data }),
      (err) =>
        current &&
        setFailed({
          key,
          hidden: statusOf(err) === 404 || statusOf(err) === 403,
        }),
    );
    return () => {
      current = false;
    };
  }, [recordType, recordId, key]);

  const size = (bytes: number) =>
    bytes < 1024 * 1024
      ? fill(t.sizeKb, {
          size: n.format(Math.max(1, Math.round(bytes / 1024))),
        })
      : fill(t.sizeMb, {
          size: n.format(Math.round((bytes / 1024 / 1024) * 10) / 10),
        });

  /** What the API refused, in words. */
  const explain = (err: unknown) => {
    const code = codeOf(err);
    const e = t.errors as Record<string, string>;
    if (code === "file_too_large")
      return fill(t.errors.file_too_large, {
        max: n.format(
          Math.round(
            Number(detailsOf(err).max ?? MAX_FILE_BYTES) / 1024 / 1024,
          ),
        ),
      });
    if (code === "uploads_busy")
      return fill(t.errors.uploads_busy, {
        seconds: n.format(retryAfterOf(err) ?? 5),
      });
    if (code && Object.hasOwn(e, code)) return e[code];
    const status = statusOf(err);
    if (status === 401) return t.errors.signedOut;
    if (status === 404) return t.errors.notFound;
    if (status === 403) return t.errors.missing_permission;
    return status === 400 ? t.errors.invalid : t.errors.generic;
  };

  async function add(file: File) {
    say(null);
    // Said before anything is sent: the API would refuse it anyway.
    if (file.size > MAX_FILE_BYTES) {
      say({
        ok: false,
        text: fill(t.errors.file_too_large, {
          max: n.format(MAX_FILE_BYTES / 1024 / 1024),
        }),
      });
      return;
    }
    setBusy(true);
    try {
      await uploadFile(
        `/attachments?${new URLSearchParams({ recordType, recordId, purpose })}`,
        file,
      );
      toast(fill(t.added, { name: file.name }));
      setRound((r) => r + 1);
      onChanged?.();
    } catch (err) {
      say({ ok: false, text: explain(err) });
    }
    setBusy(false);
    if (picker.current) picker.current.value = "";
  }

  async function fetchFile(a: Attachment) {
    say(null);
    try {
      await download(`/attachments/${a.id}/download`, a.fileName);
    } catch (err) {
      say({ ok: false, text: explain(err) });
      // A verdict may have arrived: the list says so.
      if (statusOf(err) === 409) setRound((r) => r + 1);
    }
  }

  const failedHere = failed?.key === key ? failed : null;
  if (failedHere?.hidden) return null;
  const data = list?.data ?? null;
  // One purpose per panel: an action shows its evidence and its proof of completion apart.
  const mine = (data?.items ?? []).filter((a) => a.purpose === purpose);
  const live = mine.filter((a) => !a.removed);
  const gone = mine.filter((a) => a.removed);
  const adding = !readOnly && !!data?.canAdd && data.purposes.includes(purpose);

  const heading =
    title ??
    (purpose === "completion_evidence"
      ? data && live.length
        ? fill(t.completionTitleCount, { count: n.format(live.length) })
        : t.completionTitle
      : data && live.length
        ? fill(t.titleCount, { count: n.format(live.length) })
        : t.title);
  const actions = adding && (
    <>
      <input
        ref={picker}
        type="file"
        accept={ACCEPTED}
        className="sr-only"
        tabIndex={-1}
        aria-hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) void add(file);
        }}
      />
      <Button
        variant="secondary"
        size="sm"
        busy={busy}
        aria-describedby={bare ? undefined : hintId}
        aria-haspopup={bare ? "dialog" : undefined}
        onClick={() => (bare ? setAsking(true) : picker.current?.click())}
      >
        <Upload className="size-4" aria-hidden />
        {busy ? t.adding : t.add}
      </Button>
    </>
  );
  const body = (
    <div className={`flex flex-col gap-3 ${bare ? "p-3" : "p-4"}`}>
      {adding && !bare && (
        <>
          <p id={hintId} className="text-meta text-muted">
            {t.addHelp}
          </p>
          <CardNotice text={infosec ? t.cardNotice : null} />
        </>
      )}
      {said && (
        <p
          role={said.ok ? "status" : "alert"}
          className={`text-sm ${said.ok ? "text-good" : "text-danger"}`}
        >
          {said.text}
        </p>
      )}
      {failedHere ? (
        <div className="flex flex-wrap items-center gap-2">
          <p role="alert" className="text-sm text-danger">
            {t.loadError}
          </p>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => setRound((r) => r + 1)}
          >
            {t.retry}
          </Button>
        </div>
      ) : !data ? (
        <p role="status" className="text-sm text-muted">
          {t.loading}
        </p>
      ) : live.length === 0 && gone.length === 0 ? (
        <p className="text-sm text-muted">{t.none}</p>
      ) : (
        <ul className="flex flex-col divide-y divide-line">
          {[...live, ...gone].map((a) => (
            <li
              key={a.id}
              className="flex flex-col gap-1 py-2.5 first:pt-0 last:pb-0"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <span
                  className={`flex min-w-0 items-start gap-2 text-sm ${a.removed ? "text-muted" : ""}`}
                >
                  <Paperclip
                    className="mt-0.5 size-4 shrink-0 text-muted"
                    aria-hidden
                  />
                  <bdi
                    className={`font-medium break-all ${a.removed ? "line-through" : ""}`}
                  >
                    {a.fileName}
                  </bdi>
                </span>
                <span className="flex flex-wrap items-center gap-1.5">
                  {a.removed ? (
                    <Pill tone="neutral">{t.removedPill}</Pill>
                  ) : (
                    <Pill tone={scanTone[a.scanStatus]}>
                      {t.scan[a.scanStatus]}
                    </Pill>
                  )}
                </span>
              </div>
              <p className="text-meta text-muted">
                {fill(t.meta, {
                  size: size(a.sizeBytes),
                  name: inLang(a.uploadedBy?.name) || t.someone,
                  date: when.format(new Date(a.uploadedAt)),
                })}
              </p>
              {/* The fingerprint an assessor asks for: shortened, copied whole. */}
              <p className="flex flex-wrap items-center gap-2 text-meta text-muted">
                <span>
                  {t.sha256}{" "}
                  <code
                    dir="ltr"
                    title={a.sha256}
                    className="rounded-sm bg-sunken px-1"
                  >
                    {a.sha256.slice(0, 12)}…
                  </code>
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setCopiedId(a.id);
                    void copy(a.sha256);
                  }}
                  className="font-medium text-accent-text hover:underline"
                  aria-label={fill(t.copyHashOf, { name: a.fileName })}
                >
                  {copied && copiedId === a.id ? t.copied : t.copyHash}
                </button>
              </p>
              {a.removed && (
                <p className="text-meta text-muted">
                  {fill(t.removedBy, {
                    name: inLang(a.removed.by?.name) || t.someone,
                    date: when.format(new Date(a.removed.at)),
                  })}
                  {a.removed.reason && (
                    <>
                      {" "}
                      <bdi>{a.removed.reason}</bdi>
                    </>
                  )}
                </p>
              )}
              {!a.removed && (
                <div className="flex flex-wrap gap-2">
                  {(a.scanStatus === "clean" ||
                    a.scanStatus === "not_scanned") && (
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => void fetchFile(a)}
                      aria-label={fill(t.downloadOf, { name: a.fileName })}
                    >
                      <Download className="size-4" aria-hidden />
                      {t.download}
                    </Button>
                  )}
                  {a.canRemove && !readOnly && (
                    <Button
                      variant="quiet"
                      size="sm"
                      aria-haspopup="dialog"
                      onClick={() => setRemoving(a)}
                      aria-label={fill(t.removeOf, { name: a.fileName })}
                    >
                      {t.remove}
                    </Button>
                  )}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
  const remove = (
    <ConfirmDialog
      open={!!removing}
      onClose={() => setRemoving(null)}
      title={
        removing ? fill(t.removeTitle, { name: removing.fileName }) : t.remove
      }
      confirm={t.remove}
      busyLabel={t.removing}
      danger
      reason={{ label: t.removeReason, help: t.removeReasonHelp }}
      explain={explain}
      onConfirm={async (reason) => {
        if (!removing) return;
        await api(`/attachments/${removing.id}/remove`, {
          method: "POST",
          body: { reason },
        });
        toast(t.removed);
        setRound((r) => r + 1);
        onChanged?.();
      }}
    >
      {t.removeBody}
    </ConfirmDialog>
  );

  if (bare) {
    if (data && !adding && live.length === 0 && gone.length === 0) return null;
    return (
      <section
        aria-label={heading}
        className="mt-2 rounded-control border border-line"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-3 py-1.5">
          <h4 className="text-meta font-medium text-muted">{heading}</h4>
          {actions}
        </div>
        {body}
        {remove}
        <Dialog
          open={asking}
          onClose={() => setAsking(false)}
          title={t.add}
          footer={
            <>
              <Button variant="secondary" onClick={() => setAsking(false)}>
                {ui?.cancel}
              </Button>
              <Button
                onClick={() => {
                  setAsking(false);
                  picker.current?.click();
                }}
              >
                <Upload className="size-4" aria-hidden />
                {t.chooseFile}
              </Button>
            </>
          }
        >
          <div className="flex flex-col gap-3">
            <p className="text-sm">{t.addHelp}</p>
            <CardNotice text={infosec ? t.cardNotice : null} />
          </div>
        </Dialog>
      </section>
    );
  }
  return (
    <Panel title={heading} actions={actions}>
      {body}
      {remove}
    </Panel>
  );
}
