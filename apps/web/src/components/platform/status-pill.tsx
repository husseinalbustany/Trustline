import { Pill } from "@/components/ui/pill";
import type { Client } from "@/lib/platform-api";

/** A client's state, as the app's pills show a state: word, colour and icon. */
export function StatusPill({
  status,
  label,
}: {
  status: Client["status"];
  label: string;
}) {
  return <Pill tone={status === "active" ? "good" : "danger"}>{label}</Pill>;
}
