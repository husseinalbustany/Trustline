"use client";

import { Presentation } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/dialog";
import { Panel } from "@/components/ui/panel";
import { Pill } from "@/components/ui/pill";
import { useToast } from "@/components/ui/toast";
import { fill } from "@/lib/format";
import { ApiError, platformApi, type Client } from "@/lib/platform-api";
import type { PlatformProps } from "./types";

/** "Demonstration": a client whose records are invented, in the portal's lists and pages. */
export function DemonstrationPill({ t }: Pick<PlatformProps, "t">) {
  return (
    <Pill tone="warn" icon={<Presentation className="size-3 shrink-0" aria-hidden />}>
      {t.demonstration.badge}
    </Pill>
  );
}

/**
 * Whether the client's records are invented for a demonstration
 * (docs/specs/demonstration-clients.md), for Trustline staff: marked or
 * unmarked after a confirmation that says what everyone signing in will
 * see. Kept in Trustline's log and in the client's own audit trail by the
 * API.
 */
export function ClientDemonstration({
  t,
  client,
  clientName,
  onChanged,
}: Pick<PlatformProps, "t"> & {
  client: Pick<Client, "id" | "demonstration">;
  clientName: string;
  /** Called with the client as it now is, for its page and activity to follow. */
  onChanged: () => void;
}) {
  const w = t.demonstration;
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const marked = !!client.demonstration;

  return (
    <Panel title={w.title}>
      <div className="flex flex-col items-start gap-3 p-4">
        {marked && <DemonstrationPill t={t} />}
        <p className="text-sm text-muted">{marked ? w.onHelp : w.offHelp}</p>
        <Button variant="secondary" aria-haspopup="dialog" onClick={() => setOpen(true)}>
          {marked ? w.unmark : w.mark}
        </Button>
      </div>
      <ConfirmDialog
        open={open}
        onClose={() => setOpen(false)}
        title={marked ? w.confirmUnmarkTitle : w.confirmMarkTitle}
        confirm={marked ? w.unmark : w.mark}
        busyLabel={marked ? w.unmarking : w.marking}
        danger={marked}
        explain={(err) =>
          err instanceof ApiError && err.code === "client_deleted"
            ? t.form.clientDeleted
            : err instanceof ApiError && err.status === 404
              ? t.notFound
              : w.error
        }
        onConfirm={async () => {
          await platformApi(`/tenants/${client.id}/demonstration`, {
            method: "PUT",
            body: { demonstration: !marked },
          });
          toast(marked ? w.unmarked : w.marked);
          onChanged();
        }}
      >
        <p>{fill(marked ? w.confirmUnmarkBody : w.confirmMarkBody, { name: clientName })}</p>
      </ConfirmDialog>
    </Panel>
  );
}
