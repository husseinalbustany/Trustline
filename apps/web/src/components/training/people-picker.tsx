"use client";

import { PeopleField } from "@/components/ui/people-picker";
import type { Localized } from "@/lib/localized";
import type { TrainingText } from "./common";

/**
 * Choosing people from the reader's training reach, in the pop-up picker:
 * by department, role, name or employee number, or everyone the filters
 * find. Held by the screen, which empties it after sending.
 */
export function PeoplePicker({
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
  return (
    <fieldset className="flex flex-col gap-1.5">
      <legend className="mb-1.5 text-sm font-medium">{legend}</legend>
      <PeopleField
        multiple
        purpose="training"
        everyone
        title={legend}
        selected={[...chosen].map(([id, name]) => ({ id, name }))}
        exclude={exclude}
        onChange={(people) => onChange(new Map(people.map((p) => [p.id, p.name ?? {}])))}
      />
    </fieldset>
  );
}
