"use client";

import { Search, UserRound, X } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useSession } from "@/components/shell/session";
import { api, retryAfterOf, statusOf } from "@/lib/api";
import { fill, numberFormat } from "@/lib/format";
import { pick, type Localized } from "@/lib/localized";
import { unitOptions } from "@/lib/org-units";
import { Button } from "./button";
import { Dialog } from "./dialog";
import { inputClass } from "./field";
import { Pagination } from "./pagination";
import { useUiWords } from "./words";

/** Who is looked up, and under which reach: see `GET /people?for=`. */
// `risk`, `policy` and `policy_approver` keep the rules of `/risks/people` and `/policies/people` (quality review 9, decision 7).
export type PeoplePurpose = "action" | "committee" | "investigation" | "investigation_signer" | "training" | "risk" | "policy" | "policy_approver" | "incident_assignee" | "provider" | "compliance" | "compliance_reviewer" | "inventory";

/** A person as the picker shows them. Only `id` and `name` are certain. */
export type PersonOption = {
  id: string;
  name: Localized | null;
  unit?: { id: string; name: Localized } | null;
  roles?: { code: string; name: Localized }[];
  jobRoles?: { code: string; name: Localized }[];
};

type Filters = {
  units: { id: string; parentId: string | null; type: "facility" | "department" | "unit"; name: Localized; active?: boolean }[];
  roles: { code: string; name: Localized }[];
  /** Job roles (staff nurse, pharmacist): what a manager means by "role" (quality review 9). */
  jobRoles?: { id: string; code: string; name: Localized }[];
};
type Page = { items: PersonOption[]; total: number };

const PAGE_SIZE = 20;
/** Chips shown before "Show all". */
const FEW = 12;

/**
 * The pop-up people picker (owner's request, 2 Dec): for a hospital with
 * hundreds of staff, a department and a role narrow the list, a name or an
 * employee number finds someone, and the answer comes a page at a time from
 * `GET /people`, within what the reader may choose. One person (radios) or
 * several (ticks). What is ticked is a draft until "Choose"; "Cancel" leaves
 * the field as it was. Drawn over the page, outside any form around it, so
 * its own boxes are never sent.
 */
export function PeoplePickerDialog({
  open,
  onClose,
  title,
  purpose,
  multiple,
  chosen,
  known = [],
  exclude = [],
  everyone = false,
  fileHref,
  onChoose,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  purpose: PeoplePurpose;
  multiple: boolean;
  chosen: PersonOption[];
  /** Offered when the reader may not look people up: those the page already names. */
  known?: PersonOption[];
  exclude?: string[];
  /** Several: a button that adds everyone the filters find, every page of them. */
  everyone?: boolean;
  /** A page about the person, opened in a new tab so the draft is kept (a training file). */
  fileHref?: (id: string) => string;
  onChoose: (people: PersonOption[]) => void;
}) {
  if (!open || typeof document === "undefined") return null;
  return createPortal(
    <PickerBody title={title} purpose={purpose} multiple={multiple} chosen={chosen} known={known} exclude={exclude} everyone={everyone} fileHref={fileHref} onClose={onClose} onChoose={onChoose} />,
    document.body,
  );
}

function PickerBody({
  title,
  purpose,
  multiple,
  chosen,
  known,
  exclude,
  everyone,
  fileHref,
  onClose,
  onChoose,
}: {
  title: string;
  purpose: PeoplePurpose;
  multiple: boolean;
  chosen: PersonOption[];
  known: PersonOption[];
  exclude: string[];
  everyone: boolean;
  fileHref?: (id: string) => string;
  onClose: () => void;
  onChoose: (people: PersonOption[]) => void;
}) {
  const w = useUiWords();
  const session = useSession();
  const { lang } = useParams<{ lang: string }>();
  const inLang = (x: Localized | null | undefined) => pick(x, lang, session.tenant.defaultLocale);
  const numbers = numberFormat(lang);
  const group = useId();
  const [draft, setDraft] = useState<Map<string, PersonOption>>(() => new Map(chosen.map((p) => [p.id, p])));
  const [unitId, setUnitId] = useState("");
  const [role, setRole] = useState("");
  const [jobRoleId, setJobRoleId] = useState("");
  // Names sorted as the page reads them, where the hospital uses its language.
  const locale = session.tenant.locales.includes(lang) ? lang : "";
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [filters, setFilters] = useState<Filters | null>(null);
  const [answer, setAnswer] = useState<{ key: string; page: Page } | null>(null);
  // `wait`: asked too often (429, security review 32); tried again by itself after that many seconds.
  const [failed, setFailed] = useState<{ key: string; refused: boolean; wait?: number } | null>(null);
  const [filtersTry, setFiltersTry] = useState(0);
  const [retry, setRetry] = useState(0);
  const [adding, setAdding] = useState(false);

  useEffect(() => {
    let current = true;
    let again: ReturnType<typeof setTimeout> | undefined;
    api<Filters>(`/people/filters?${new URLSearchParams({ for: purpose })}`).then(
      (f) => current && setFilters(f),
      (err) => {
        if (!current) return;
        // Asked too often: the filters come once the wait is over; the search works meanwhile.
        if (statusOf(err) === 429) again = setTimeout(() => setFiltersTry((n) => n + 1), (retryAfterOf(err) ?? 10) * 1000);
        else setFilters({ units: [], roles: [] });
      },
    );
    return () => {
      current = false;
      clearTimeout(again);
    };
  }, [purpose, filtersTry]);

  const term = q.trim();
  const key = JSON.stringify([purpose, unitId, role, jobRoleId, locale, term, page, retry]);
  useEffect(() => {
    let current = true;
    const params = new URLSearchParams({ for: purpose, page: String(page), pageSize: String(PAGE_SIZE) });
    if (unitId) params.set("unitId", unitId);
    if (role) params.set("role", role);
    if (jobRoleId) params.set("jobRoleId", jobRoleId);
    if (locale) params.set("locale", locale);
    if (term) params.set("q", term);
    const timer = setTimeout(
      () => {
        api<Page>(`/people?${params}`).then(
          (next) => current && setAnswer({ key, page: next }),
          (err) =>
            current &&
            setFailed({ key, refused: statusOf(err) === 403, wait: statusOf(err) === 429 ? (retryAfterOf(err) ?? 10) : undefined }),
        );
      },
      term ? 250 : 0,
    );
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [purpose, unitId, role, jobRoleId, locale, term, page, key]);

  // Asked too often: the same search again once the API's wait is over.
  const waitFor = failed?.key === key ? failed.wait : undefined;
  useEffect(() => {
    if (!waitFor) return;
    const timer = setTimeout(() => setRetry((n) => n + 1), waitFor * 1000);
    return () => clearTimeout(timer);
  }, [waitFor, key]);

  if (!w) return null;
  const p = w.picker;
  const refused = failed?.key === key && failed.refused;
  const error = failed?.key === key && !failed.refused && !failed.wait;
  const throttled = failed?.key === key && !!failed.wait;
  const loading = !refused && !error && !throttled && answer?.key !== key;
  // Refused a search: the people the page already names are all there is.
  // Those the screen already has (the lead, the members) stay listed, so the count is true, but cannot be ticked.
  const rows = refused ? known.filter((x) => !exclude.includes(x.id)) : (answer?.page.items ?? []);
  const taken = (x: PersonOption) => exclude.includes(x.id);
  const total = refused ? rows.length : (answer?.page.total ?? 0);

  const toggle = (x: PersonOption, on: boolean) => {
    const next = multiple ? new Map(draft) : new Map<string, PersonOption>();
    if (on) next.set(x.id, x);
    else next.delete(x.id);
    setDraft(next);
  };
  /** Everyone the filters find, fifty at a time, up to two thousand. */
  async function addEveryone() {
    setAdding(true);
    const next = new Map(draft);
    for (let at = 1; at <= 40; at++) {
      const params = new URLSearchParams({ for: purpose, page: String(at), pageSize: "50" });
      if (unitId) params.set("unitId", unitId);
      if (role) params.set("role", role);
      if (jobRoleId) params.set("jobRoleId", jobRoleId);
      if (locale) params.set("locale", locale);
      if (term) params.set("q", term);
      let r: Page | null = null;
      // Asked too often: wait as the API says, then the same page again (three times at most).
      for (let tries = 0; tries < 3 && !r; tries++) {
        try {
          r = await api<Page>(`/people?${params}`);
        } catch (err) {
          if (statusOf(err) !== 429) break;
          await new Promise((done) => setTimeout(done, (retryAfterOf(err) ?? 10) * 1000));
        }
      }
      if (!r) break;
      for (const x of r.items) if (!exclude.includes(x.id)) next.set(x.id, x);
      if (at * 50 >= r.total) break;
    }
    setDraft(next);
    setAdding(false);
  }
  const narrow = (set: () => void) => {
    set();
    setPage(1);
  };

  // The table and the cards are two groups: one radio checked in each.
  const control = (x: PersonOption, where: "table" | "cards") => (
    <input
      type={multiple ? "checkbox" : "radio"}
      name={multiple ? undefined : `${group}-${where}`}
      checked={draft.has(x.id)}
      disabled={taken(x)}
      onChange={(e) => toggle(x, e.target.checked)}
      className="size-4 shrink-0 accent-accent"
    />
  );
  const already = (x: PersonOption) => taken(x) && <span className="text-meta text-muted">{p.already}</span>;
  const file = (x: PersonOption) =>
    fileHref && (
      <Link
        href={fileHref(x.id)}
        target="_blank"
        rel="noopener"
        aria-label={fill(p.fileOf, { name: inLang(x.name) })}
        className="shrink-0 text-meta font-medium text-accent-text hover:underline"
      >
        {p.file}
      </Link>
    );
  const unitOf = (x: PersonOption) => (x.unit ? inLang(x.unit.name) : "");
  const list = (xs: { name: Localized }[] | undefined) => new Intl.ListFormat(lang, { type: "unit", style: "short" }).format((xs ?? []).map((r) => inLang(r.name)));
  const rolesOf = (x: PersonOption) => list(x.roles);
  const jobOf = (x: PersonOption) => list(x.jobRoles);

  let status: ReactNode;
  if (throttled) status = fill(p.tooMany, { seconds: numbers.format(failed?.wait ?? 0) });
  else if (loading) status = p.loading;
  else if (error) status = p.error;
  else if (rows.length === 0) status = refused ? p.refused : p.none;
  else status = refused ? p.refused : fill(p.found, { count: numbers.format(total) });

  return (
    <Dialog
      open
      onClose={onClose}
      title={title}
      width="xl"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {w.cancel}
          </Button>
          <Button disabled={!multiple && draft.size === 0} onClick={() => onChoose([...draft.values()])}>
            {p.confirm}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <div role="search" className="grid gap-3 sm:grid-cols-4">
          <label className="flex flex-col gap-1.5 text-sm font-medium sm:col-span-4">
            {p.search}
            <span className="relative">
              <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
              <input
                type="search"
                value={q}
                onChange={(e) => narrow(() => setQ(e.target.value))}
                // Enter looks, it never sends a form.
                onKeyDown={(e) => e.key === "Enter" && e.preventDefault()}
                dir="auto"
                autoComplete="off"
                maxLength={100}
                className={`${inputClass} ps-9`}
              />
            </span>
          </label>
          {!refused && (
            <>
              <label className="flex flex-col gap-1.5 text-sm font-medium sm:col-span-2">
                {p.unit}
                <select value={unitId} onChange={(e) => narrow(() => setUnitId(e.target.value))} disabled={!filters} className={inputClass}>
                  <option value="">{p.allUnits}</option>
                  {unitOptions(filters?.units ?? [], (u) => inLang(u.name)).map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1.5 text-sm font-medium">
                {p.role}
                <select value={role} onChange={(e) => narrow(() => setRole(e.target.value))} disabled={!filters} className={inputClass}>
                  <option value="">{p.allRoles}</option>
                  {(filters?.roles ?? []).map((r) => (
                    <option key={r.code} value={r.code}>
                      {inLang(r.name)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1.5 text-sm font-medium">
                {p.job}
                <select value={jobRoleId} onChange={(e) => narrow(() => setJobRoleId(e.target.value))} disabled={!filters} className={inputClass}>
                  <option value="">{p.allJobs}</option>
                  {(filters?.jobRoles ?? []).map((j) => (
                    <option key={j.id} value={j.id}>
                      {inLang(j.name)}
                    </option>
                  ))}
                </select>
              </label>
            </>
          )}
        </div>

        {multiple && (
          <div className="flex flex-col gap-1.5">
            <p className="text-sm font-medium" aria-live="polite">
              {fill(p.chosen, { count: numbers.format(draft.size) })}
            </p>
            {draft.size > 0 && <Chips people={[...draft.values()]} inLang={inLang} removeLabel={p.remove} onRemove={(x) => toggle(x, false)} />}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2">
          <p role="status" className={`text-sm ${error ? "text-danger" : "text-muted"}`}>
            {status}
          </p>
          {error && (
            <Button variant="secondary" size="sm" onClick={() => setRetry((n) => n + 1)}>
              {p.retry}
            </Button>
          )}
          {multiple && everyone && !refused && !loading && total > 0 && (
            <Button variant="secondary" size="sm" busy={adding} onClick={() => void addEveryone()}>
              {fill(p.addAll, { count: numbers.format(total) })}
            </Button>
          )}
        </div>

        {rows.length > 0 && (
          <div aria-busy={loading || undefined} className={loading ? "opacity-60" : ""}>
            {/* A desktop: a table, one person a row. */}
            <table className="hidden w-full text-sm sm:table">
              <caption className="sr-only">{title}</caption>
              <thead>
                <tr className="border-b border-line text-start text-meta text-muted">
                  <th scope="col" className="px-2 py-2 text-start font-medium">
                    {p.col.name}
                  </th>
                  <th scope="col" className="px-2 py-2 text-start font-medium">
                    {p.col.job}
                  </th>
                  <th scope="col" className="px-2 py-2 text-start font-medium">
                    {p.col.unit}
                  </th>
                  <th scope="col" className="px-2 py-2 text-start font-medium">
                    {p.col.roles}
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((x) => (
                  <tr key={x.id} className={`border-b border-line last:border-b-0 ${draft.has(x.id) ? "bg-accent-soft" : ""}`}>
                    <td className="px-2 py-1.5">
                      <div className="flex items-center gap-3">
                        <label className={`flex min-h-9 flex-1 items-center gap-3 ${taken(x) ? "" : "cursor-pointer"}`}>
                          {control(x, "table")}
                          <span className="flex flex-col">
                            <bdi className="font-medium">{inLang(x.name)}</bdi>
                            {already(x)}
                          </span>
                        </label>
                        {file(x)}
                      </div>
                    </td>
                    <td className="px-2 py-1.5 text-muted">
                      <bdi>{jobOf(x)}</bdi>
                    </td>
                    <td className="px-2 py-1.5 text-muted">
                      <bdi>{unitOf(x)}</bdi>
                    </td>
                    <td className="px-2 py-1.5 text-muted">
                      <bdi>{rolesOf(x)}</bdi>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {/* A phone: a card each, the whole card chooses. */}
            <ul className="flex flex-col gap-2 sm:hidden">
              {rows.map((x) => (
                <li key={x.id} className={`flex items-start gap-2 rounded-control border pe-3 text-sm ${draft.has(x.id) ? "border-accent bg-accent-soft" : "border-line"}`}>
                  <label className={`flex flex-1 items-start gap-3 py-2.5 ps-3 ${taken(x) ? "" : "cursor-pointer"}`}>
                    <span className="mt-0.5 flex">{control(x, "cards")}</span>
                    <span className="flex min-w-0 flex-col gap-0.5">
                      <bdi className="font-medium">{inLang(x.name)}</bdi>
                      {already(x)}
                      {jobOf(x) && (
                        <span className="text-meta text-muted">
                          <bdi>{jobOf(x)}</bdi>
                        </span>
                      )}
                      {x.unit && (
                        <span className="text-meta text-muted">
                          <bdi>{unitOf(x)}</bdi>
                        </span>
                      )}
                      {rolesOf(x) && (
                        <span className="text-meta text-muted">
                          <bdi>{rolesOf(x)}</bdi>
                        </span>
                      )}
                    </span>
                  </label>
                  {fileHref && <span className="py-2.5">{file(x)}</span>}
                </li>
              ))}
            </ul>
          </div>
        )}

        {!refused && total > PAGE_SIZE && (
          <div className="-mx-5 -mb-4">
            <Pagination lang={lang} page={page} pageSize={PAGE_SIZE} total={total} onPage={setPage} />
          </div>
        )}
      </div>
    </Dialog>
  );
}

/** The chosen people, each with a button that takes them off. */
function Chips({
  people,
  inLang,
  removeLabel,
  onRemove,
}: {
  people: PersonOption[];
  inLang: (x: Localized | null | undefined) => string;
  removeLabel: string;
  onRemove: (p: PersonOption) => void;
}) {
  return (
    <ul className="flex flex-wrap gap-1.5">
      {people.map((x) => (
        <li key={x.id} className="inline-flex max-w-full items-center gap-1 rounded-full border border-line bg-sunken ps-3 pe-1 text-sm font-normal">
          <bdi className="truncate">{inLang(x.name)}</bdi>
          <button
            type="button"
            onClick={() => onRemove(x)}
            aria-label={fill(removeLabel, { name: inLang(x.name) })}
            className="flex size-7 shrink-0 items-center justify-center rounded-full text-muted hover:bg-hover hover:text-foreground [@media(pointer:coarse)]:size-9"
          >
            <X className="size-3.5" aria-hidden />
          </button>
        </li>
      ))}
    </ul>
  );
}

/**
 * A field that chooses people through the pop-up picker: a button that
 * opens it, then who is chosen as chips that can be taken off. Inside a
 * `<Field>`, which labels the button. Each chosen id goes with the form
 * under `name`. `required`: the form is stopped, with the field's own
 * message, while nobody is chosen.
 *
 * Its own state, from `value`; or held by the screen through `selected`
 * and `onChange` (a screen that empties it after sending).
 */
export function PeopleField({
  name,
  purpose = "action",
  multiple = false,
  required = false,
  value,
  selected,
  known = [],
  exclude = [],
  title,
  describedBy,
  everyone = false,
  fileHref,
  onChange,
}: {
  name?: string;
  purpose?: PeoplePurpose;
  multiple?: boolean;
  required?: boolean;
  /** Who is chosen to begin with. */
  value?: PersonOption[];
  /** Who is chosen, held by the screen. */
  selected?: PersonOption[];
  known?: PersonOption[];
  exclude?: string[];
  /** The picker's title: by default "Choose a person" or "Choose people". */
  title?: string;
  /** The id of help shown beside it: read as the button's description. */
  describedBy?: string;
  /** Several: the picker can add everyone its filters find. */
  everyone?: boolean;
  /** A link to a page about each person found, in a new tab. */
  fileHref?: (id: string) => string;
  onChange?: (people: PersonOption[]) => void;
}) {
  const w = useUiWords();
  const session = useSession();
  const { lang } = useParams<{ lang: string }>();
  const inLang = (x: Localized | null | undefined) => pick(x, lang, session.tenant.defaultLocale);
  const [own, setOwn] = useState<PersonOption[]>(value ?? []);
  const chosen = selected ?? own;
  const [open, setOpen] = useState(false);
  const [missing, setMissing] = useState(false);
  // A long list (a whole department) shows its first dozen until asked.
  const [allShown, setAllShown] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const guard = useRef<HTMLInputElement>(null);
  const errorId = useId();

  const set = (next: PersonOption[]) => {
    setOwn(next);
    // Chosen with no typing: the guard is no longer "required and empty" (a page may have set that message).
    guard.current?.setCustomValidity("");
    if (next.length) setMissing(false);
    onChange?.(next);
  };

  if (!w) return null;
  const p = w.picker;
  const one = !multiple ? chosen[0] : undefined;
  const label = one ? inLang(one.name) : multiple ? (chosen.length ? fill(p.chosen, { count: numberFormat(lang).format(chosen.length) }) : p.chooseMany) : p.chooseOne;

  return (
    <div className="relative flex flex-col gap-2 font-normal">
      <div className="flex items-center gap-2">
        <button
          ref={trigger}
          type="button"
          onClick={() => setOpen(true)}
          aria-haspopup="dialog"
          aria-describedby={[describedBy, missing ? errorId : undefined].filter(Boolean).join(" ") || undefined}
          className={`${inputClass} flex items-center gap-2 text-start`}
        >
          <UserRound className="size-4 shrink-0 text-muted" aria-hidden />
          <bdi className={`min-w-0 flex-1 truncate ${one || chosen.length ? "" : "text-muted"}`}>{label}</bdi>
          <span className="shrink-0 text-meta text-accent-text">{one || chosen.length ? p.change : ""}</span>
        </button>
        {one && !required && (
          <button
            type="button"
            onClick={() => set([])}
            aria-label={fill(p.remove, { name: inLang(one.name) })}
            className="flex size-10 shrink-0 items-center justify-center rounded-control border border-line-strong text-muted hover:bg-hover [@media(pointer:coarse)]:size-11"
          >
            <X className="size-4" aria-hidden />
          </button>
        )}
      </div>
      {/* What goes with the form, and what stops it while nobody is chosen. */}
      {name && chosen.map((x) => <input key={x.id} type="hidden" name={name} value={x.id} />)}
      {required && (
        <input
          ref={guard}
          tabIndex={-1}
          aria-hidden
          required
          value={chosen.length ? chosen[0].id : ""}
          onChange={() => {}}
          onInvalid={(e) => {
            // Said under the field, not in a bubble on a box nobody sees.
            e.preventDefault();
            setMissing(true);
            setTimeout(() => {
              const at = document.activeElement;
              if (!at || at === document.body || (at instanceof HTMLButtonElement && at.type === "submit")) trigger.current?.focus();
            });
          }}
          className="pointer-events-none absolute bottom-0 start-0 h-px w-px opacity-0"
        />
      )}
      {missing && (
        <span id={errorId} className="text-meta text-danger">
          {multiple ? p.requiredMany : p.requiredOne}
        </span>
      )}
      {multiple && chosen.length > 0 && (
        <Chips people={allShown ? chosen : chosen.slice(0, FEW)} inLang={inLang} removeLabel={p.remove} onRemove={(x) => set(chosen.filter((c) => c.id !== x.id))} />
      )}
      {multiple && chosen.length > FEW && (
        <button type="button" onClick={() => setAllShown(!allShown)} aria-expanded={allShown} className="self-start text-meta font-medium text-accent-text hover:underline">
          {allShown ? p.showFewer : fill(p.showAll, { count: numberFormat(lang).format(chosen.length) })}
        </button>
      )}
      <PeoplePickerDialog
        open={open}
        onClose={() => setOpen(false)}
        title={title ?? (multiple ? p.chooseMany : p.chooseOne)}
        purpose={purpose}
        multiple={multiple}
        chosen={chosen}
        known={known}
        exclude={exclude}
        everyone={everyone}
        fileHref={fileHref}
        onChoose={(people) => {
          set(people);
          setOpen(false);
        }}
      />
    </div>
  );
}
