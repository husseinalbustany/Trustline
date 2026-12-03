"use client";

import { PeopleField, type PeoplePurpose, type PersonOption } from "./people-picker";

export type { PeoplePurpose, PersonOption };

/**
 * One person, chosen in the pop-up picker (by department, role, name or
 * employee number). The id goes with the form under `name`. Inside a
 * `<Field>`, which labels it.
 */
export function PersonSelect({
  name,
  purpose = "action",
  known = [],
  value,
  required = false,
  exclude = [],
  describedBy,
  title,
  onChange,
}: {
  name: string;
  purpose?: PeoplePurpose;
  /** The id of help shown beside it: read as the button's description. */
  describedBy?: string;
  /** Offered when the reader may not look people up: those the page already names. */
  known?: PersonOption[];
  /** The person chosen to begin with. */
  value?: PersonOption | null;
  required?: boolean;
  exclude?: string[];
  title?: string;
  onChange?: (person: PersonOption | null) => void;
}) {
  return (
    <PeopleField
      name={name}
      purpose={purpose}
      known={known}
      value={value ? [value] : []}
      required={required}
      exclude={exclude}
      describedBy={describedBy}
      title={title}
      onChange={onChange && ((people) => onChange(people[0] ?? null))}
    />
  );
}

/**
 * Several people, chosen in the pop-up picker and shown as chips that can
 * be taken off. Each goes with the form under `name`.
 */
export function PeopleChecklist({
  name,
  legend,
  purpose = "action",
  known = [],
  chosen = [],
  exclude = [],
}: {
  name: string;
  legend: string;
  purpose?: PeoplePurpose;
  known?: PersonOption[];
  chosen?: PersonOption[];
  exclude?: string[];
}) {
  return (
    <fieldset className="flex flex-col gap-1.5">
      <legend className="mb-1.5 text-sm font-medium">{legend}</legend>
      <PeopleField name={name} multiple purpose={purpose} known={known} value={chosen} exclude={exclude} title={legend} />
    </fieldset>
  );
}
