"use client";

import { useSession } from "@/components/shell/session";
import { PeopleField } from "@/components/ui/people-picker";
import type { Localized } from "@/lib/localized";
import type { TrainingText } from "./common";
import { personFilePath } from "./person-file";

/**
 * Choosing people from the reader's training reach, in the pop-up picker:
 * by department, role, name or employee number, or everyone the filters
 * find. Held by the screen, which empties it after sending.
 */
export function PeoplePicker({
  lang,
  legend,
  chosen,
  onChange,
  exclude = [],
}: {
  lang: string;
  t: TrainingText;
  legend: string;
  chosen: Map<string, Localized>;
  onChange: (next: Map<string, Localized>) => void;
  exclude?: string[];
}) {
  const session = useSession();
  // Whoever reads training within a reach may open the files of those it lists.
  const readsFiles = session.permissions.includes("training.view") || session.permissions.includes("training.manage");
  return (
    <fieldset className="flex flex-col gap-1.5">
      <legend className="mb-1.5 text-sm font-medium">{legend}</legend>
      <PeopleField
        multiple
        purpose="training"
        everyone
        fileHref={readsFiles ? (id) => personFilePath(lang, id) : undefined}
        title={legend}
        selected={[...chosen].map(([id, name]) => ({ id, name }))}
        exclude={exclude}
        onChange={(people) => onChange(new Map(people.map((p) => [p.id, p.name ?? {}])))}
      />
    </fieldset>
  );
}
