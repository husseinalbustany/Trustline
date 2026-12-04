"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { useExplain } from "@/components/actions/parts";
import { useSession } from "@/components/shell/session";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/panel";
import { Pill } from "@/components/ui/pill";
import { RecordHeader } from "@/components/ui/record-header";
import { ErrorState, Skeleton } from "@/components/ui/states";
import { api, statusOf } from "@/lib/api";
import { dateTimeFormat, dayFormat, fill } from "@/lib/format";
import {
  componentPath,
  componentsPath,
  cryptoListPath,
  cryptoPath,
  type Component,
  type Crypto,
} from "@/lib/inventory";
import { pick, type Localized } from "@/lib/localized";
import { ComponentDialog } from "./component-dialog";
import { CryptoDialog } from "./crypto-dialog";
import { CryptoPills, inventoryRights, RetireDialog, scopeTone, type InventoryText } from "./parts";

/** One item from the API, read again on demand; 404 and 403 said plainly. */
function useItem<T extends { id: string }>(path: string, id: string, t: InventoryText) {
  const [loaded, setLoaded] = useState<T | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [round, setRound] = useState(0);
  useEffect(() => {
    let current = true;
    api<T>(`${path}/${id}`).then(
      (x) => {
        if (!current) return;
        setLoaded(x);
        setProblem(null);
      },
      (err) => current && setProblem(statusOf(err) === 404 ? t.notFound : statusOf(err) === 403 ? t.noAccess : t.loadErrorOne),
    );
    return () => {
      current = false;
    };
  }, [path, id, round, t]);
  return { item: loaded?.id === id ? loaded : null, problem, reload: () => setRound((n) => n + 1) };
}

function Back({ href, children }: { href: string; children: ReactNode }) {
  return (
    <p className="mt-6 text-sm">
      <Link href={href} className="text-accent-text hover:underline">
        {children}
      </Link>
    </p>
  );
}

function Fact({ label, children, wide = false }: { label: string; children: ReactNode; wide?: boolean }) {
  return (
    <div className={wide ? "sm:col-span-2" : undefined}>
      <dt className="text-meta text-muted">{label}</dt>
      <dd dir="auto" className="break-words whitespace-pre-line">
        {children}
      </dd>
    </div>
  );
}

/** Kept since, and retired when and why. */
function History({ t, lang, item, inLang }: { t: InventoryText; lang: string; item: Component | Crypto; inLang: (x: Localized | null | undefined) => string }) {
  const session = useSession();
  const when = dateTimeFormat(lang, session.tenant.timeZone, { dateStyle: "medium" });
  return (
    <>
      <Fact label={t.fields.createdAt}>{when.format(new Date(item.createdAt))}</Fact>
      <Fact label={t.fields.updatedAt}>{when.format(new Date(item.updatedAt))}</Fact>
      {item.retiredAt && (
        <Fact label={t.fields.retired} wide>
          {fill(t.retire.fact, { date: when.format(new Date(item.retiredAt)), reason: inLang(item.retiredReason) })}
        </Fact>
      )}
    </>
  );
}

/** A system component (12.5.1): its facts, and the keys and certificates serving it. */
export function ComponentPage({ lang, t }: { lang: string; t: InventoryText }) {
  const { id } = useParams<{ id: string }>();
  const session = useSession();
  const rights = inventoryRights(session);
  const explain = useExplain(t.errors);
  const inLang = (x: Localized | null | undefined) => pick(x, lang, session.tenant.defaultLocale);
  const day = dayFormat(lang);
  const { item: c, problem, reload } = useItem<Component>("/inventory/components", id, t);
  const [open, setOpen] = useState<"edit" | "retire" | "key" | null>(null);
  const back = <Back href={componentsPath(lang)}>{t.components.back}</Back>;

  if (problem) {
    return (
      <>
        <ErrorState onRetry={reload}>{problem}</ErrorState>
        {back}
      </>
    );
  }
  if (!c) return <Skeleton label={t.loading} rows={6} />;

  const may = rights.manage && c.active;
  const changed = () => {
    setOpen(null);
    reload();
  };
  const f = t.fields;

  return (
    <>
      <RecordHeader
        reference={c.reference}
        title={<bdi>{inLang(c.name)}</bdi>}
        status={
          <span className="flex flex-wrap gap-1.5">
            <Pill tone={c.active ? "good" : "neutral"}>{c.active ? t.status.active : t.status.retired}</Pill>
            <Pill tone={scopeTone[c.scope]}>{t.scope[c.scope]}</Pill>
          </span>
        }
        primary={
          may && (
            <Button variant="secondary" aria-haspopup="dialog" onClick={() => setOpen("edit")}>
              {t.edit}
            </Button>
          )
        }
        more={may ? [{ key: "retire", label: t.retire.button, onSelect: () => setOpen("retire") }] : []}
        facts={[
          { label: f.kind, value: t.componentKind[c.kind] },
          { label: f.owner, value: <bdi>{inLang(c.owner.name)}</bdi> },
          {
            label: f.location,
            // Its own direction, so a long line is cut at its own end.
            value: c.location ? (
              <span className="block truncate [unicode-bidi:plaintext]">
                {c.location}
              </span>
            ) : (
              t.none
            ),
          },
        ]}
      />

      <div className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] lg:items-start">
        <Panel title={t.sections.details}>
          <dl className="grid gap-x-6 gap-y-3 p-4 text-sm sm:grid-cols-2">
            <Fact label={f.componentPurpose} wide>
              {inLang(c.purpose) || t.none}
            </Fact>
            <Fact label={f.scope} wide>
              {t.scope[c.scope]}
              <span className="block text-meta text-muted">{t.scopeHelp[c.scope]}</span>
            </Fact>
            <History t={t} lang={lang} item={c} inLang={inLang} />
          </dl>
        </Panel>

        <Panel
          title={t.sections.keys}
          actions={
            may && (
              <Button variant="secondary" size="sm" aria-haspopup="dialog" onClick={() => setOpen("key")}>
                {t.crypto.add}
              </Button>
            )
          }
        >
          {c.keys.length === 0 ? (
            <p className="p-4 text-sm text-muted">{t.components.noKeys}</p>
          ) : (
            <ul className="divide-y divide-line">
              {c.keys.map((k) => (
                <li key={k.id} className="flex flex-col gap-1 px-4 py-3 text-sm">
                  <span className="flex flex-wrap items-center justify-between gap-2">
                    <Link href={cryptoPath(lang, k.id)} className="font-medium text-accent-text hover:underline">
                      <bdi>{inLang(k.name)}</bdi>
                    </Link>
                    <CryptoPills t={t} item={k} day={day} />
                  </span>
                  <span className="text-meta text-muted">
                    <bdi dir="ltr">{k.reference}</bdi> · {t.cryptoKind[k.kind]} · <bdi dir="ltr">{k.algorithm}</bdi>
                    {k.endsOn && <> · {fill(t.crypto.endsShort, { date: day(k.endsOn) ?? "" })}</>}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>
      {back}

      {open === "edit" && <ComponentDialog t={t} open item={c} onClose={() => setOpen(null)} onSaved={changed} onStale={reload} />}
      {open === "key" && <CryptoDialog lang={lang} t={t} open componentId={c.id} onClose={() => setOpen(null)} onSaved={changed} />}
      <RetireDialog
        lang={lang}
        t={t}
        open={open === "retire"}
        title={fill(t.retire.componentTitle, { name: inLang(c.name) })}
        body={t.retire.componentBody}
        explain={explain}
        onClose={() => setOpen(null)}
        onRetire={async (reason) => {
          try {
            await api(`/inventory/components/${c.id}/retire`, { method: "POST", body: { revision: c.revision, reason } });
          } catch (err) {
            if (statusOf(err) === 409) reload();
            throw err;
          }
          changed();
        }}
      />
    </>
  );
}

/** A key or certificate: what identifies it, the component it serves, its end date. */
export function CryptoPage({ lang, t }: { lang: string; t: InventoryText }) {
  const { id } = useParams<{ id: string }>();
  const session = useSession();
  const rights = inventoryRights(session);
  const explain = useExplain(t.errors);
  const inLang = (x: Localized | null | undefined) => pick(x, lang, session.tenant.defaultLocale);
  const day = dayFormat(lang);
  const { item: k, problem, reload } = useItem<Crypto>("/inventory/crypto", id, t);
  const [open, setOpen] = useState<"edit" | "retire" | null>(null);
  const back = <Back href={cryptoListPath(lang)}>{t.crypto.back}</Back>;

  if (problem) {
    return (
      <>
        <ErrorState onRetry={reload}>{problem}</ErrorState>
        {back}
      </>
    );
  }
  if (!k) return <Skeleton label={t.loading} rows={6} />;

  const may = rights.manage && k.active;
  const changed = () => {
    setOpen(null);
    reload();
  };
  const f = t.fields;

  return (
    <>
      <RecordHeader
        reference={k.reference}
        title={<bdi>{inLang(k.name)}</bdi>}
        status={
          <span className="flex flex-wrap gap-1.5">
            {k.active && !k.state && <Pill tone="good">{t.status.active}</Pill>}
            <CryptoPills t={t} item={k} day={day} calm />
          </span>
        }
        primary={
          may && (
            <Button variant="secondary" aria-haspopup="dialog" onClick={() => setOpen("edit")}>
              {t.edit}
            </Button>
          )
        }
        more={may ? [{ key: "retire", label: t.retire.button, onSelect: () => setOpen("retire") }] : []}
        facts={[
          { label: f.cryptoKind, value: t.cryptoKind[k.kind] },
          { label: f.algorithm, value: <bdi dir="ltr">{k.algorithm}</bdi> },
          { label: k.kind === "key" ? f.endsOnKey : f.endsOnCertificate, value: day(k.endsOn) ?? t.none },
          { label: f.owner, value: <bdi>{inLang(k.owner.name)}</bdi> },
        ]}
      />

      <div className="mt-6 max-w-3xl">
        <Panel title={t.sections.details}>
          <dl className="grid gap-x-6 gap-y-3 p-4 text-sm sm:grid-cols-2">
            <Fact label={f.cryptoPurpose} wide>
              {inLang(k.purpose) || t.none}
            </Fact>
            {k.kind === "certificate" && <Fact label={f.issuer}>{k.issuer ? <bdi>{k.issuer}</bdi> : t.none}</Fact>}
            <Fact label={f.component}>
              {k.component ? (
                <Link href={componentPath(lang, k.component.id)} className="text-accent-text hover:underline">
                  <bdi dir="ltr">{k.component.reference}</bdi> · <bdi>{inLang(k.component.name)}</bdi>
                </Link>
              ) : (
                t.none
              )}
            </Fact>
            <History t={t} lang={lang} item={k} inLang={inLang} />
          </dl>
        </Panel>
      </div>
      {back}

      {open === "edit" && <CryptoDialog lang={lang} t={t} open item={k} onClose={() => setOpen(null)} onSaved={changed} onStale={reload} />}
      <RetireDialog
        lang={lang}
        t={t}
        open={open === "retire"}
        title={fill(t.retire.cryptoTitle, { name: inLang(k.name) })}
        body={t.retire.cryptoBody}
        explain={explain}
        onClose={() => setOpen(null)}
        onRetire={async (reason) => {
          try {
            await api(`/inventory/crypto/${k.id}/retire`, { method: "POST", body: { revision: k.revision, reason } });
          } catch (err) {
            if (statusOf(err) === 409) reload();
            throw err;
          }
          changed();
        }}
      />
    </>
  );
}
