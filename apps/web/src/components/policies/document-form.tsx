"use client";

import Link from "next/link";
import { ErrorState, Skeleton } from "@/components/ui/states";
import { useParams, useRouter } from "next/navigation";
import {
  useEffect,
  useLayoutEffect,
  useState,
  type FormEvent,
} from "react";
import { can, canIn, useSession } from "@/components/shell/session";
import {
  ReadOnlyFieldset,
  useReadOnly,
} from "@/components/shell/subscription";
import { Button } from "@/components/ui/button";
import { Field, inputClass } from "@/components/ui/field";
import { PersonSelect } from "@/components/ui/person-select";
import { LocalizedField } from "@/components/ui/localized-field";
import { DraftingOffer } from "@/components/ai/drafting";
import { PageHeader } from "@/components/ui/page-header";
import { EmptyState, Panel } from "@/components/ui/panel";
import { api, codeOf, statusOf } from "@/lib/api";
import { durationFormat, fill, languageNameIn } from "@/lib/format";
import { hasLocale, localeNames } from "@/i18n/config";
import type { OrgUnit } from "@/lib/identity";
import { pick, readForm, type Localized } from "@/lib/localized";
import { unitOptions } from "@/lib/org-units";
import {
  categoriesInOrder,
  documentPath,
  versionPath,
  type DocumentCategory,
  type DocumentType,
  type Named,
  type Person,
  type PolicyRole,
  type PolicySettings,
  type PolicyDocument,
} from "@/lib/policies";
import { textareaClass, type PoliciesProps } from "./types";
import { useExplain } from "./use-explain";

export type Lists = {
  types: DocumentType[];
  categories: DocumentCategory[];
  units: OrgUnit[];
  people: Person[];
  /** Null when this person may not list the roles. */
  roles: PolicyRole[] | null;
  /** The organization's longest review period; null if it could not be read. */
  maxReviewMonths: number | null;
  /** The language that applies by the organization's setting; null if unread. */
  authoritative: string | null;
};

export async function loadLists(): Promise<Lists> {
  const [types, categories, units, people, roles, settings] =
    await Promise.all([
      api<DocumentType[]>("/policies/types"),
      api<DocumentCategory[]>("/policies/categories"),
      api<OrgUnit[]>("/org-units"),
      api<Person[]>("/policies/people").catch(() => []),
      api<PolicyRole[]>("/policies/roles").catch(() => null),
      api<PolicySettings>("/policies/settings").catch(() => null),
    ]);
  return {
    types,
    categories,
    units,
    people,
    roles,
    maxReviewMonths: settings?.maxReviewMonths ?? null,
    authoritative: settings?.authoritative ?? null,
  };
}

/** A new document: its details, then its first version in the editor. */
export function NewDocument({ lang, t }: PoliciesProps) {
  const session = useSession();
  // Documents are created by those who manage them somewhere; anyone else
  // is told so, and nothing is asked of the API.
  const manages = can(session, "policies.manage");
  const [lists, setLists] = useState<Lists | null>(null);
  const [problem, setProblem] = useState(false);
  useEffect(() => {
    if (!manages) return;
    let current = true;
    loadLists()
      .then((l) => current && setLists(l))
      .catch(() => current && setProblem(true));
    return () => {
      current = false;
    };
  }, [manages]);
  return (
    <>
      <PageHeader title={t.form.newTitle} description={t.form.newDescription} />
      {!manages ? (
        <EmptyState>{t.form.noAccess}</EmptyState>
      ) : problem ? (
        <ErrorState>{t.loadError}</ErrorState>
      ) : !lists ? (
        <Skeleton label={t.loading} />
      ) : (
        <>
          {/* Write it by hand, or draft it with the assistant when offered. */}
          <DraftingOffer lang={lang} t={t} />
          <div id="write" className="scroll-mt-20">
            <DocumentForm lang={lang} t={t} lists={lists} doc={null} />
          </div>
        </>
      )}
    </>
  );
}

/** A document's details, edited directly (they are not part of a version). */
export function EditDocument({ lang, t }: PoliciesProps) {
  const { id } = useParams<{ id: string }>();
  const [loaded, setLoaded] = useState<{ doc: PolicyDocument; lists: Lists } | null>(
    null,
  );
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    let current = true;
    Promise.all([api<PolicyDocument>(`/policies/documents/${id}`), loadLists()])
      .then(([doc, lists]) => {
        if (!current) return;
        setLoaded({ doc, lists });
        setProblem(null);
      })
      .catch(
        (err) =>
          current &&
          setProblem(statusOf(err) === 404 ? t.notFound : t.loadError),
      );
    return () => {
      current = false;
    };
  }, [id, t]);
  const shown = loaded?.doc.id === id ? loaded : null;
  if (problem || !shown) return <EmptyState>{problem ?? t.loading}</EmptyState>;
  if (!shown.doc.moves.includes("edit")) {
    return (
      <>
        <EmptyState>{t.form.notEditable}</EmptyState>
        <p className="text-center text-sm">
          <Link
            href={documentPath(lang, shown.doc.id)}
            className="text-accent-text hover:underline"
          >
            {t.review.backToDocument}
          </Link>
        </p>
      </>
    );
  }
  return (
    <>
      <PageHeader
        title={t.form.editTitle}
        description={
          <bdi dir="ltr" className="whitespace-nowrap">
            {shown.doc.number}
          </bdi>
        }
      />
      <DocumentForm
        key={`${shown.doc.id}:${shown.doc.revision}`}
        lang={lang}
        t={t}
        lists={shown.lists}
        doc={shown.doc}
      />
    </>
  );
}

function DocumentForm({
  lang,
  t,
  lists,
  doc,
}: PoliciesProps & { lists: Lists; doc: PolicyDocument | null }) {
  const router = useRouter();
  const readOnly = useReadOnly();
  const explainError = useExplain(t, lang);
  const f = t.form;
  const [typeId, setTypeId] = useState(doc?.type.id ?? "");
  const [whole, setWhole] = useState(doc ? doc.audience.wholeOrganization : true);
  const [ackRequired, setAckRequired] = useState(false);
  // A change of review period is kept with its reason.
  const [periodChanged, setPeriodChanged] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // A refusal about the owner, said at the owner field too.
  const [ownerError, setOwnerError] = useState<string | null>(null);
  useLayoutEffect(
    () => () => {
      setError(null);
      setOwnerError(null);
    },
    [],
  );

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const data = new FormData(form);
    const body = readDocumentBody(form, whole);
    const months = String(data.get("reviewMonths") ?? "").trim();
    if (!body) return setError(f.audienceUnitsMissing);
    setBusy(true);
    setError(null);
    setOwnerError(null);
    try {
      if (!doc) {
        const days = Number(data.get("acknowledgeWithinDays") ?? 14);
        const created = await api<PolicyDocument>("/policies/documents", {
          method: "POST",
          body: {
            ...body,
            typeId,
            acknowledgementRequired: ackRequired,
            ...(ackRequired ? { acknowledgeWithinDays: days } : {}),
          },
        });
        // Visited pages stay mounted: the next new document starts empty.
        form.reset();
        setTypeId("");
        setWhole(true);
        setAckRequired(false);
        router.push(
          created.inProgress
            ? `${versionPath(lang, created.id, created.inProgress.id)}/edit`
            : documentPath(lang, created.id),
        );
        return;
      }
      if (!months) body.reviewMonths = doc.reviewMonths;
      const reason = String(data.get("reason") ?? "").trim();
      if (periodChanged && reason) body.reason = reason;
      const saved = await api<PolicyDocument | { id: string; moved: true }>(
        `/policies/documents/${doc.id}`,
        { method: "PATCH", body: { ...body, revision: doc.revision } },
      );
      router.push(
        "moved" in saved ? `/${lang}/policies` : documentPath(lang, doc.id),
      );
      return;
    } catch (err) {
      const code = codeOf(err);
      // The one who imported it may not own it while its confirmation is
      // awaited: they would confirm their own import.
      if (code === "owner_is_importer") setOwnerError(t.errors.owner_is_importer);
      // A refusal of this module the dictionary has no words for yet,
      // about a version in progress: said in general terms.
      setError(
        statusOf(err) === 409 && code && !Object.hasOwn(t.errors, code)
          ? t.errors.locked_while_in_progress
          : explainError(err),
      );
    }
    setBusy(false);
  }

  return (
    <form onSubmit={submit} className="mt-6 flex max-w-3xl flex-col gap-6">
      <ReadOnlyFieldset>
        <DocumentFields
          lang={lang}
          t={t}
          lists={lists}
          doc={doc}
          typeId={typeId}
          onTypeChange={setTypeId}
          whole={whole}
          onWholeChange={setWhole}
          acknowledgement={
            doc ? null : { required: ackRequired, onChange: setAckRequired }
          }
          onPeriodChange={setPeriodChanged}
          periodChanged={periodChanged}
          ownerError={ownerError}
        />
      </ReadOnlyFieldset>

      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={busy || readOnly}>
          {doc ? f.save : f.create}
        </Button>
        <Link
          href={doc ? documentPath(lang, doc.id) : `/${lang}/policies`}
          className="text-sm text-accent-text hover:underline"
        >
          {t.actions.cancel}
        </Link>
      </div>
    </form>
  );
}

/**
 * A document's details as a form reads them, for creating, editing or
 * importing it; null when "some areas only" is chosen with none ticked.
 */
export function readDocumentBody(
  form: HTMLFormElement,
  whole: boolean,
): Record<string, unknown> | null {
  const data = new FormData(form);
  const fields = readForm(form);
  const list = (name: string, split: RegExp) =>
    String(data.get(name) ?? "")
      .split(split)
      .map((s) => s.trim())
      .filter(Boolean);
  const months = String(data.get("reviewMonths") ?? "").trim();
  const orgUnitIds = whole ? [] : data.getAll("audienceUnit").map(String);
  if (!whole && orgUnitIds.length === 0) return null;
  const body: Record<string, unknown> = {
    title: fields.title,
    ownerId: data.get("ownerId"),
    ownerUnitId: data.get("ownerUnitId"),
    categoryId: data.get("categoryId"),
    confidentiality: data.get("confidentiality"),
    audience: {
      orgUnitIds,
      roleIds: data.getAll("audienceRole").map(String),
    },
    keywords: list("keywords", /[,،]/),
    references: list("references", /\n/),
  };
  if (months) body.reviewMonths = Number(months);
  // Empty: asked once only, when a version is published.
  if (data.has("reacknowledgeMonths")) {
    const again = String(data.get("reacknowledgeMonths")).trim();
    body.reacknowledgeMonths = again ? Number(again) : null;
  }
  // Only where the form asks it (editing a document): "" follows the organization.
  if (data.has("authoritativeLocale")) {
    body.authoritativeLocale = String(data.get("authoritativeLocale")) || null;
  }
  return body;
}

/**
 * The panels of a document's details: what it is, who is responsible, who
 * it applies to, its review and what helps find it. For a new document
 * (or an imported one) also whether its readers are asked to acknowledge
 * it.
 */
export function DocumentFields({
  lang,
  t,
  lists,
  doc,
  typeId,
  onTypeChange,
  whole,
  onWholeChange,
  acknowledgement,
  periodChanged = false,
  onPeriodChange,
  reviewMonthsHelp,
  reacknowledge = true,
  ownerError = null,
  titleDefault = null,
  typeFixed = false,
}: PoliciesProps & {
  lists: Lists;
  doc: PolicyDocument | null;
  typeId: string;
  onTypeChange: (id: string) => void;
  whole: boolean;
  onWholeChange: (whole: boolean) => void;
  /** Null when it is not asked here. */
  acknowledgement: { required: boolean; onChange: (on: boolean) => void } | null;
  periodChanged?: boolean;
  onPeriodChange?: (changed: boolean) => void;
  /** Said under the review period instead of the usual help. */
  reviewMonthsHelp?: string;
  /** False where "acknowledge again every so many months" is not asked (an import). */
  reacknowledge?: boolean;
  /** Why the owner chosen was refused, said at the owner field. */
  ownerError?: string | null;
  /** A title to start from: a draft's, when it becomes a document. */
  titleDefault?: Localized | null;
  /** The type is already chosen (a draft's) and is not offered again. */
  typeFixed?: boolean;
}) {
  const session = useSession();
  const f = t.form;
  const { defaultLocale, locales } = session.tenant;
  const inLang = (text: Localized | null | undefined) =>
    pick(text, lang, defaultLocale);
  const ackRequired = acknowledgement?.required ?? false;
  const named = languageNameIn(lang);
  // "" follows the organization's setting.
  const [language, setLanguage] = useState(doc?.authoritativeLocale ?? "");
  const languageFrom = doc?.authoritativeLocale ?? lists.authoritative;
  const languageTo = language || lists.authoritative;
  const maxMonths = Math.max(
    lists.maxReviewMonths ?? 120,
    // A period set longer before the maximum stays until it changes.
    doc?.reviewMonths ?? 0,
  );
  const people = lists.people;
  const type = lists.types.find((x) => x.id === typeId);
  // Units this person manages documents for: a document is owned there.
  const owningUnits = unitOptions(
    lists.units.filter((u) => canIn(session, "policies.manage", u.id)),
    (u) => inLang(u.name),
    doc ? { id: doc.ownerUnit.id, label: inLang(doc.ownerUnit.name) } : null,
  );
  const audienceUnits = unitOptions(lists.units, (u) => inLang(u.name), null);
  const chosenUnits = new Set(doc?.audience.orgUnits.map((u) => u.id) ?? []);
  const chosenRoles = new Set(doc?.audience.roles.map((r) => r.id) ?? []);
  // A role already on the document stays listed even when the roles
  // cannot be read by this person.
  const roles: Named[] = lists.roles
    ? lists.roles.map((r) => ({ id: r.id, name: r.name }))
    : (doc?.audience.roles ?? []);
  // The owner stays offered, whoever they are.
  const owners = [...people];
  if (doc && !owners.some((p) => p.id === doc.owner.id)) {
    owners.unshift({ id: doc.owner.id, name: doc.owner.name ?? {}, orgUnitId: null });
  }
  if (!doc && !owners.some((p) => p.id === session.user.id)) {
    owners.unshift({ id: session.user.id, name: session.user.name, orgUnitId: session.user.orgUnitId });
  }

  const radioRow = "flex items-start gap-3 rounded-md border border-line p-3 text-sm";

  return (
    <>
        <Panel title={f.what}>
          <div className="flex flex-col gap-5 p-4">
            {doc || typeFixed ? (
              <p className="text-sm">
                <span className="text-muted">{f.type}: </span>
                <bdi>
                  {inLang(doc ? doc.type.name : lists.types.find((x) => x.id === typeId)?.name)}
                </bdi>
                {doc && <span className="block text-meta text-muted">{f.typeFixed}</span>}
              </p>
            ) : (
              <Field label={f.type} help={f.typeHelp}>
                <select
                  name="typeId"
                  required
                  value={typeId}
                  onChange={(e) => onTypeChange(e.target.value)}
                  className={inputClass}
                >
                  <option value="" disabled>
                    {f.choose}
                  </option>
                  {lists.types.map((x) => (
                    <option key={x.id} value={x.id}>
                      {inLang(x.name)}
                    </option>
                  ))}
                </select>
              </Field>
            )}
            <Field label={f.category} help={doc ? f.categoryNumberHelp : f.categoryHelp}>
              <select
                name="categoryId"
                required
                defaultValue={doc?.category.id ?? ""}
                className={inputClass}
              >
                <option value="" disabled>
                  {f.choose}
                </option>
                {categoriesInOrder(lists.categories).map(({ category, depth }) => (
                  <option key={category.id} value={category.id}>
                    {`${"\u00a0\u00a0\u00a0".repeat(depth)}${inLang(category.name)}`}
                  </option>
                ))}
              </select>
            </Field>
            <LocalizedField
              label={f.title}
              name="title"
              locales={locales}
              required={defaultLocale}
              value={doc?.title ?? titleDefault}
              maxLength={300}
            />
            {/* The language that applies, on this document: the organization's
                setting unless it names its own. */}
            {doc && locales.length > 1 && (
              <div className="flex max-w-xl flex-col gap-2">
                <div className="max-w-xs">
                  <Field label={f.authoritative} help={f.authoritativeHelp}>
                    <select
                      name="authoritativeLocale"
                      value={language}
                      onChange={(e) => setLanguage(e.target.value)}
                      className={inputClass}
                    >
                      <option value="">
                        {lists.authoritative
                          ? fill(f.authoritativeFollow, {
                              language: named(lists.authoritative),
                            })
                          : f.authoritativeFollowPlain}
                      </option>
                      {locales.map((l) => (
                        <option key={l} value={l} lang={l}>
                          {hasLocale(l) ? localeNames[l] : l}
                        </option>
                      ))}
                    </select>
                  </Field>
                </div>
                {languageFrom && languageTo && languageFrom !== languageTo && (
                  <p
                    role="note"
                    className="rounded-md border border-warn bg-warn-soft px-3 py-2 text-sm"
                  >
                    {fill(t.settings.authoritativeWillChange, {
                      from: named(languageFrom),
                      to: named(languageTo),
                    })}
                  </p>
                )}
              </div>
            )}
          </div>
        </Panel>

        <Panel title={f.who}>
          <div className="flex flex-col gap-5 p-4">
            <div className="grid gap-5 sm:grid-cols-2">
              <Field label={f.owner} help={f.ownerHelp} error={ownerError}>
                {/* Searched and paged, by department and role, among those who may own a document. */}
                <PersonSelect
                  name="ownerId"
                  required
                  purpose="policy"
                  title={f.owner}
                  known={owners}
                  value={owners.find((x) => x.id === (doc?.owner.id ?? session.user.id)) ?? null}
                />
              </Field>
            </div>
            <Field label={f.ownerUnit} help={f.ownerUnitHelp}>
              <select
                name="ownerUnitId"
                required
                defaultValue={doc?.ownerUnit.id ?? ""}
                className={inputClass}
              >
                <option value="" disabled>
                  {f.choose}
                </option>
                {owningUnits.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.label}
                  </option>
                ))}
              </select>
            </Field>
          </div>
        </Panel>

        <Panel title={f.audience}>
          <div className="flex flex-col gap-4 p-4">
            <fieldset className="flex flex-col gap-2">
              <legend className="mb-1 text-sm font-medium">{f.appliesTo}</legend>
              <label className={radioRow}>
                <input
                  type="radio"
                  checked={whole}
                  onChange={() => onWholeChange(true)}
                  className="mt-0.5 accent-accent"
                />
                {f.wholeOrganization}
              </label>
              <label className={radioRow}>
                <input
                  type="radio"
                  checked={!whole}
                  onChange={() => onWholeChange(false)}
                  className="mt-0.5 accent-accent"
                />
                <span>
                  {f.someUnits}
                  <span className="block text-meta text-muted">{f.someUnitsHelp}</span>
                </span>
              </label>
            </fieldset>
            {!whole && (
              <fieldset className="grid gap-1 sm:grid-cols-2">
                <legend className="mb-1 text-sm font-medium">{f.units}</legend>
                {audienceUnits.map((u) => (
                  <label key={u.id} className="flex min-h-9 items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      name="audienceUnit"
                      value={u.id}
                      defaultChecked={chosenUnits.has(u.id)}
                      className="size-4 accent-accent"
                    />
                    {u.label}
                  </label>
                ))}
              </fieldset>
            )}
            <fieldset className="flex flex-col gap-1">
              <legend className="mb-1 text-sm font-medium">{f.roles}</legend>
              <p className="mb-1 text-meta text-muted">{f.rolesHelp}</p>
              {roles.length === 0 ? (
                <p className="text-meta text-muted">
                  {lists.roles ? f.noRoles : f.rolesUnavailable}
                </p>
              ) : (
                <div className="grid gap-1 sm:grid-cols-2">
                  {roles.map((r) => (
                    <label key={r.id} className="flex min-h-9 items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        name="audienceRole"
                        value={r.id}
                        defaultChecked={chosenRoles.has(r.id)}
                        className="size-4 accent-accent"
                      />
                      <bdi>{inLang(r.name)}</bdi>
                    </label>
                  ))}
                </div>
              )}
              {!lists.roles && roles.length > 0 && (
                <p className="text-meta text-muted">{f.rolesUnavailable}</p>
              )}
            </fieldset>
            <fieldset className="flex flex-col gap-2">
              <legend className="mb-1 text-sm font-medium">{f.confidentiality}</legend>
              {(["all_staff", "restricted"] as const).map((value) => (
                <label key={value} className={radioRow}>
                  <input
                    type="radio"
                    name="confidentiality"
                    value={value}
                    defaultChecked={(doc?.confidentiality ?? "all_staff") === value}
                    className="mt-0.5 accent-accent"
                  />
                  <span>
                    {t.confidentiality[value]}
                    <span className="block text-meta text-muted">
                      {t.confidentialityHelp[value]}
                    </span>
                  </span>
                </label>
              ))}
            </fieldset>
          </div>
        </Panel>

        <Panel title={f.more}>
          <div className="flex flex-col gap-5 p-4">
            <div className="max-w-56">
              <Field
                label={f.reviewMonths}
                help={
                  reviewMonthsHelp ??
                  [
                    type
                      ? fill(f.reviewMonthsHelp, { months: durationFormat(lang)(type.defaultReviewMonths, "month") })
                      : f.reviewMonthsHelpNoType,
                    lists.maxReviewMonths
                      ? fill(f.reviewMonthsMax, {
                          months: durationFormat(lang)(lists.maxReviewMonths, "month"),
                        })
                      : "",
                  ]
                    .filter(Boolean)
                    .join(" ")
                }
              >
                <input
                  name="reviewMonths"
                  type="number"
                  min={1}
                  max={maxMonths}
                  onChange={(e) =>
                    onPeriodChange?.(
                      !!doc &&
                        e.target.value !== "" &&
                        Number(e.target.value) !== doc.reviewMonths,
                    )
                  }
                  inputMode="numeric"
                  dir="ltr"
                  defaultValue={doc ? String(doc.reviewMonths) : ""}
                  required={!!doc}
                  className={inputClass}
                />
              </Field>
            </div>
            {reacknowledge && (
              <div className="max-w-xl">
                <Field label={f.reacknowledgeMonths} help={f.reacknowledgeMonthsHelp}>
                  <input
                    name="reacknowledgeMonths"
                    type="number"
                    min={1}
                    max={60}
                    inputMode="numeric"
                    dir="ltr"
                    defaultValue={doc?.reacknowledgeMonths ? String(doc.reacknowledgeMonths) : ""}
                    className={`${inputClass} max-w-56`}
                  />
                </Field>
              </div>
            )}
            {periodChanged && (
              <Field label={f.reason} help={f.reasonHelp}>
                <textarea
                  name="reason"
                  required
                  rows={2}
                  maxLength={1000}
                  dir="auto"
                  className={textareaClass}
                />
              </Field>
            )}
            <Field label={f.keywords} help={f.keywordsHelp}>
              <input
                name="keywords"
                dir="auto"
                maxLength={2000}
                defaultValue={doc?.keywords.join(", ") ?? ""}
                className={inputClass}
              />
            </Field>
            <Field label={f.references} help={f.referencesHelp}>
              <textarea
                name="references"
                rows={3}
                dir="auto"
                defaultValue={doc?.references.join("\n") ?? ""}
                className={textareaClass}
              />
            </Field>
            {acknowledgement && (
              <>
                <label className="flex items-start gap-3 text-sm">
                  <input
                    type="checkbox"
                    checked={ackRequired}
                    onChange={(e) => acknowledgement.onChange(e.target.checked)}
                    className="mt-0.5 size-4 accent-accent"
                  />
                  <span>
                    <span className="font-medium">{t.editor.ackRequired}</span>
                    <span className="block text-meta text-muted">{t.editor.ackRequiredHelp}</span>
                  </span>
                </label>
                {ackRequired && (
                  <div className="max-w-56">
                    <Field label={t.editor.ackDays}>
                      <input
                        name="acknowledgeWithinDays"
                        type="number"
                        min={1}
                        max={365}
                        defaultValue="14"
                        inputMode="numeric"
                        dir="ltr"
                        className={inputClass}
                      />
                    </Field>
                  </div>
                )}
              </>
            )}
          </div>
        </Panel>
    </>
  );
}
