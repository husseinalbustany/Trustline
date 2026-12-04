import type { Localized } from "./localized";

/**
 * The PCI inventory (docs/specs/pci-inventory.md): system components in
 * scope (12.5.1), and the keys and certificates in use (12.3.3, 4.2.1.1,
 * 3.6, 3.7). Shapes from Hadi's contract.
 */
export const componentKinds = ["server", "database", "network_device", "application", "cloud_service", "workstation", "payment_terminal", "other"] as const;
export type ComponentKind = (typeof componentKinds)[number];

export const scopes = ["cde", "connected", "security_impacting", "out_of_scope"] as const;
export type Scope = (typeof scopes)[number];

export const cryptoKinds = ["certificate", "key"] as const;
export type CryptoKind = (typeof cryptoKinds)[number];

/** In use only: ended, or ending within 30 days. */
export type CryptoState = "expiring" | "expired" | null;

export type InventoryPerson = { id: string; name: Localized | null };

export type ComponentItem = {
  id: string;
  reference: string;
  name: Localized;
  kind: ComponentKind;
  scope: Scope;
  location: string | null;
  owner: InventoryPerson;
  active: boolean;
  revision: number;
};

export type CryptoItem = {
  id: string;
  reference: string;
  name: Localized;
  kind: CryptoKind;
  algorithm: string;
  issuer: string | null;
  componentId: string | null;
  component?: { id: string; reference: string; name: Localized };
  owner: InventoryPerson;
  endsOn: string | null;
  state: CryptoState;
  active: boolean;
  revision: number;
};

type Kept = {
  purpose: Localized | null;
  createdAt: string;
  updatedAt: string;
  retiredAt: string | null;
  retiredReason: Localized | null;
};

export type Component = ComponentItem & Kept & { keys: CryptoItem[] };
export type Crypto = CryptoItem & Kept;

export type Page<T> = { items: T[]; total: number; page: number; pageSize: number };

export const componentsPath = (lang: string) => `/${lang}/inventory`;
export const componentPath = (lang: string, id: string) => `/${lang}/inventory/components/${id}`;
export const cryptoListPath = (lang: string) => `/${lang}/inventory/crypto`;
export const cryptoPath = (lang: string, id: string) => `/${lang}/inventory/crypto/${id}`;
